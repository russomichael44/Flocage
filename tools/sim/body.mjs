// Collision bodies for the cloth simulation: a mannequin (several sizes / poses), a flat display board and a hanger.
// Everything is voxelized (inside test) and turned into a smoothed signed distance field (cm).

export class SDFGrid {
  constructor(min, max, h) {
    this.min = min; this.h = h;
    this.nx = Math.ceil((max[0] - min[0]) / h) + 1;
    this.ny = Math.ceil((max[1] - min[1]) / h) + 1;
    this.nz = Math.ceil((max[2] - min[2]) / h) + 1;
    this.d = new Float32Array(this.nx * this.ny * this.nz);
  }
  idx(i, j, k) { return (k * this.ny + j) * this.nx + i; }
  // signed distance + gradient (trilinear); out = [d, gx, gy, gz]
  sample(x, y, z, out) {
    const { nx, ny, nz, h, d } = this;
    let fx = (x - this.min[0]) / h, fy = (y - this.min[1]) / h, fz = (z - this.min[2]) / h;
    if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) { out[0] = 100; out[1] = 0; out[2] = 1; out[3] = 0; return out; }
    const i = fx | 0, j = fy | 0, k = fz | 0;
    const tx = fx - i, ty = fy - j, tz = fz - k;
    const sx = 1, sy = nx, sz = nx * ny;
    const b = (k * ny + j) * nx + i;
    const c000 = d[b], c100 = d[b + sx], c010 = d[b + sy], c110 = d[b + sx + sy];
    const c001 = d[b + sz], c101 = d[b + sx + sz], c011 = d[b + sy + sz], c111 = d[b + sx + sy + sz];
    const c00 = c000 + (c100 - c000) * tx, c10 = c010 + (c110 - c010) * tx;
    const c01 = c001 + (c101 - c001) * tx, c11 = c011 + (c111 - c011) * tx;
    const c0 = c00 + (c10 - c00) * ty, c1 = c01 + (c11 - c01) * ty;
    out[0] = c0 + (c1 - c0) * tz;
    // gradient
    const gx0 = (c100 - c000) + ((c110 - c010) - (c100 - c000)) * ty;
    const gx1 = (c101 - c001) + ((c111 - c011) - (c101 - c001)) * ty;
    const gy0 = c10 - c00, gy1 = c11 - c01;
    let gx = gx0 + (gx1 - gx0) * tz, gy = gy0 + (gy1 - gy0) * tz, gz = c1 - c0;
    const l = Math.hypot(gx, gy, gz) || 1;
    out[1] = gx / l; out[2] = gy / l; out[3] = gz / l;
    return out;
  }
}

// 1D squared distance transform (Felzenszwalb & Huttenlocher)
function edt1d(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s;
    while (true) {
      const p = v[k];
      s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
      if (s <= z[k]) { k--; if (k < 0) { k = 0; break; } } else break;
    }
    k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

function edt3d(mask, nx, ny, nz, target) {
  // returns squared distance (in voxels) to nearest voxel where mask == target
  const INF = 1e20;
  const N = nx * ny * nz;
  const g = new Float64Array(N);
  for (let i = 0; i < N; i++) g[i] = mask[i] === target ? 0 : INF;
  const m = Math.max(nx, ny, nz);
  const f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
  // x
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const b = (k * ny + j) * nx;
    for (let i = 0; i < nx; i++) f[i] = g[b + i];
    edt1d(f, nx, d, v, z);
    for (let i = 0; i < nx; i++) g[b + i] = d[i];
  }
  // y
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) f[j] = g[(k * ny + j) * nx + i];
    edt1d(f, ny, d, v, z);
    for (let j = 0; j < ny; j++) g[(k * ny + j) * nx + i] = d[j];
  }
  // z
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) f[k] = g[(k * ny + j) * nx + i];
    edt1d(f, nz, d, v, z);
    for (let k = 0; k < nz; k++) g[(k * ny + j) * nx + i] = d[k];
  }
  return g;
}

function blur3(grid, r) {
  const { nx, ny, nz } = grid;
  const a = grid.d, tmp = new Float32Array(a.length);
  const pass = (src, dst, stride, n, count, base) => {
    for (const b0 of base) {
      let acc = 0;
      for (let t = -r; t <= r; t++) acc += src[b0 + Math.min(n - 1, Math.max(0, t)) * stride];
      for (let t = 0; t < n; t++) {
        dst[b0 + t * stride] = acc / (2 * r + 1);
        const add = Math.min(n - 1, t + r + 1), rem = Math.max(0, t - r);
        acc += src[b0 + add * stride] - src[b0 + rem * stride];
      }
    }
  };
  const basesX = [], basesY = [], basesZ = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) basesX.push((k * ny + j) * nx);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) basesY.push(k * ny * nx + i);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) basesZ.push(j * nx + i);
  pass(a, tmp, 1, nx, 0, basesX);
  pass(tmp, a, nx, ny, 0, basesY);
  pass(a, tmp, nx * ny, nz, 0, basesZ);
  a.set(tmp);
}

export function buildSDF(insideFn, min, max, h = 0.5, smoothCm = 1.5) {
  const g = new SDFGrid(min, max, h);
  const { nx, ny, nz } = g;
  const mask = new Uint8Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    const z = min[2] + k * h;
    for (let j = 0; j < ny; j++) {
      const y = min[1] + j * h;
      for (let i = 0; i < nx; i++) {
        const x = min[0] + i * h;
        if (insideFn(x, y, z)) mask[(k * ny + j) * nx + i] = 1;
      }
    }
  }
  const dOut = edt3d(mask, nx, ny, nz, 1); // distance to inside for outside voxels
  const dIn = edt3d(mask, nx, ny, nz, 0);
  for (let i = 0; i < g.d.length; i++) g.d[i] = (mask[i] ? -(Math.sqrt(dIn[i]) - 0.5) : Math.sqrt(dOut[i]) - 0.5) * h;
  const r = Math.max(1, Math.round(smoothCm / h));
  blur3(g, r); blur3(g, r);
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Mannequin definition. Y up, Z forward (chest), X to the viewer's right when facing the mannequin.
// hps = height of the high point shoulder (base of the neck).

const smoothstep = (a, b, t) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

function interpKeys(keys, y) {
  // Catmull-Rom (C1) interpolation of the keyframes: no terraces on the body surface
  if (y <= keys[0][0]) return keys[0].slice(1);
  if (y >= keys[keys.length - 1][0]) return keys[keys.length - 1].slice(1);
  let i = 1;
  while (keys[i][0] < y) i++;
  const k0 = keys[Math.max(0, i - 2)], k1 = keys[i - 1], k2 = keys[i], k3 = keys[Math.min(keys.length - 1, i + 1)];
  const t = (y - k1[0]) / (k2[0] - k1[0]);
  const out = [];
  for (let c = 1; c < k1.length; c++) {
    const m1 = (k2[c] - k0[c]) / (k2[0] - k0[0] || 1) * (k2[0] - k1[0]);
    const m2 = (k3[c] - k1[c]) / (k3[0] - k1[0] || 1) * (k2[0] - k1[0]);
    const t2 = t * t, t3 = t2 * t;
    out.push((2 * t3 - 3 * t2 + 1) * k1[c] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * k2[c] + (t3 - t2) * m2);
  }
  return out;
}

function distSegment(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2])));
  return { d: Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t), t };
}

export const BODIES = {
  // [Y, half width, half depth, z centre]
  male: {
    hps: 73,
    torso: [[-30, 17.5, 11.5, 0], [0, 16.2, 10.6, 0], [14, 15.2, 10.2, 0], [28, 15.8, 11, 0.3], [40, 17, 12, 0.9], [50, 17.6, 12, 0.9],
      [58, 17.8, 11, 0.4], [64, 17.2, 9.6, 0], [68, 15.5, 8.4, -0.3], [71, 12.5, 7.4, -0.6], [73.5, 8.5, 6.6, -0.8]],
    shoulderSlope: 0.3, neckHalf: 6.4, shoulderJoint: [18.0, 63.0, -0.3], deltoid: 5.6,
    arm: { upper: 28, fore: 26, r0: 5.6, r1: 4.2, r2: 3.0 },
  },
  female: {
    hps: 70,
    torso: [[-30, 18, 11.5, 0], [0, 16.5, 10.5, 0], [12, 14.3, 9.3, 0], [26, 14.2, 9.8, 0.4], [36, 15.6, 12.6, 1.6], [44, 16, 12.2, 1.4],
      [53, 15.8, 10, 0.4], [60, 15.4, 8.8, 0], [65, 13.6, 7.6, -0.3], [68, 11, 6.8, -0.6], [70.5, 7.6, 6, -0.8]],
    shoulderSlope: 0.32, neckHalf: 5.6, shoulderJoint: [16.2, 61, -0.3], deltoid: 5.4,
    arm: { upper: 26, fore: 24, r0: 4.9, r1: 3.8, r2: 2.7 },
  },
};

// pose: { armAngle (deg below horizontal), elbow (deg bend forward), flat (z scale for display board), armLen (cm, for boards) }
export function mannequinInside(bodyName, pose = {}) {
  const B = BODIES[bodyName];
  const armAngle = ((pose.armAngle ?? 50) * Math.PI) / 180;
  const elbow = ((pose.elbow ?? 0) * Math.PI) / 180;
  const zs = pose.flat ? pose.flat : 1; // z squash for flat display boards
  const armScale = pose.armScale ?? 1;
  const cut = pose.armCut ?? Infinity; // arms shorter than full (boards)
  const top = B.hps + 0.5;
  const arms = [];
  for (const s of [1, -1]) {
    const J = [s * B.shoulderJoint[0], B.shoulderJoint[1], B.shoulderJoint[2]];
    const d = [s * Math.cos(armAngle), -Math.sin(armAngle), 0];
    const upperLen = Math.min(B.arm.upper, cut);
    const E = [J[0] + d[0] * upperLen, J[1] + d[1] * upperLen, J[2]];
    // forearm direction: rotate toward forward (z) by elbow angle
    const fd = [d[0] * Math.cos(elbow), d[1] * Math.cos(elbow), Math.sin(elbow)];
    const foreLen = cut > B.arm.upper ? Math.min(B.arm.fore, cut - B.arm.upper) : 0;
    const W = [E[0] + fd[0] * foreLen, E[1] + fd[1] * foreLen, E[2] + fd[2] * foreLen];
    arms.push({ J, E, W, foreLen });
  }
  const neckTop = B.hps + 16;
  return (x, y, z0) => {
    const z = z0 / zs;
    // torso
    if (y < top + 1) {
      let [a, b, c] = interpKeys(B.torso, y);
      if (pose.fill) {
        // layered clothing under an outer garment: a fuller waist and hips
        const w = Math.max(0, Math.min(1, (B.hps - 14 - y) / 12));
        a *= 1 + pose.fill * w; b *= 1 + pose.fill * 0.8 * w;
      }
      const ax = Math.abs(x);
      const ytop = top - B.shoulderSlope * Math.max(0, ax - B.neckHalf) - 0.03 * Math.max(0, ax - 14) ** 2;
      if (y <= ytop) {
        const n = 2.5;
        const f = Math.pow(ax / a, n) + Math.pow(Math.abs(z - c) / b, n);
        if (f <= 1) return true;
      }
      // optional square shoulders: fill the trapezius from the base of the neck to the shoulder joint so the
      // top of the shoulder follows a straight slope (shirts and polos hang from a defined shoulder line)
      if (pose.trap && ax > B.neckHalf - 1 && ax < B.shoulderJoint[0] + 4) {
        const J = B.shoulderJoint[0];
        const yt = top - 0.36 * Math.max(0, ax - B.neckHalf); // straight shoulder slope up to the shoulder point
        const t = yt - y; // depth below the top of the shoulder
        // the end of the shoulder rounds off into the arm
        const e = Math.max(0, ax - J) / 4;
        if (t >= 4.2 * e * e && t < 9) {
          const k = Math.min(1, Math.max(0, (ax - B.neckHalf) / (J - B.neckHalf)));
          const D = 7.2 - 1.6 * k; // half depth (front to back), thinner toward the shoulder point
          const hd = D * Math.sqrt(Math.max(0, 1 - ((9 - t) / 9) ** 2 * 0.92));
          if (Math.abs(z - c) < hd) return true;
        }
      }
    }
    // neck
    if (y > B.hps - 6 && y < neckTop) {
      const nz = (z + 1.2) / 1.05;
      // optional thicker neck (collars lean against it); it widens slightly toward the base
      const nr = pose.neckR || B.neckHalf;
      if (x * x + nz * nz < nr * nr) return true;
    }
    // arms
    for (const arm of arms) {
      const p = [x, y, z];
      const jx = arm.J;
      // deltoid
      const dd = Math.hypot(x - jx[0] * 1.0, y - (jx[1] + 0.3), (z - jx[2]) * 1.08);
      if (dd < B.deltoid * armScale * (pose.trap ? 0.8 : 1)) return true;
      const u = distSegment(p, arm.J, arm.E);
      if (u.d < (B.arm.r0 + (B.arm.r1 - B.arm.r0) * u.t) * armScale) return true;
      if (arm.foreLen > 0) {
        const f = distSegment(p, arm.E, arm.W);
        if (f.d < (B.arm.r1 + (B.arm.r2 - B.arm.r1) * f.t) * armScale) return true;
      }
    }
    return false;
  };
}

// a garment hanger: curved bar from (−w, y−drop) up to (0, y) and down to (w, y−drop), plus a hook (visual only)
export function hangerCurve(w = 21, y = 74, drop = 6.5, n = 64) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * 2 - 1; // −1..1
    const x = t * w;
    const yy = y - drop * Math.pow(Math.abs(t), 1.35) - 0.6 * Math.sin(Math.abs(t) * Math.PI) ;
    pts.push([x, yy, 0]);
  }
  return pts;
}

export function hangerInside(curve, r = 0.9, depth = 1.6) {
  return (x, y, z) => {
    if (Math.abs(z) > depth + r) return false;
    for (let i = 1; i < curve.length; i++) {
      const a = curve[i - 1], b = curve[i];
      if ((x < Math.min(a[0], b[0]) - 3) || (x > Math.max(a[0], b[0]) + 3)) continue;
      const u = distSegment([x, y, 0], [a[0], a[1], 0], [b[0], b[1], 0]);
      // flattened capsule: round in y, wider in z near the shoulder ends
      const zz = Math.max(0, Math.abs(z) - depth * (0.3 + 0.7 * Math.abs(a[0]) / 21));
      if (Math.hypot(u.d, zz) < r) return true;
    }
    return false;
  };
}

export const unionInside = (...fns) => (x, y, z) => fns.some((f) => f(x, y, z));

// flat display board shaped like the garment (front outline shrunk by `margin`), with sleeve boards at the arm angle
import { pointInPoly as _pip, distToPoly as _dtp } from './geom2d.mjs';
export function slabInside({ outline, yOff, half = 1.7, margin = 1.6, sleeves = [] }) {
  const poly = outline;
  let y0 = Infinity, y1 = -Infinity;
  for (const p of poly) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  return (x, y, z) => {
    // torso board: allow the bottom to extend a bit below the hem so the hem drapes over a straight edge
    if (Math.abs(z) < half + 2) {
      const py = y - yOff;
      const zz = Math.abs(z);
      if (py > y0 - 30 && py < y1) {
        const q = [x, Math.max(py, y0 + margin + 0.5)];
        if (_pip(q, poly)) {
          const d = _dtp(q, poly) - margin;
          // rounded edge profile: thinner near the outline
          const t = d > 0 ? half * Math.sqrt(Math.min(1, d / 9)) * (0.35 + 0.65 * Math.min(1, d / 9)) : -1;
          if (zz < t) return true;
        }
      }
      for (const s of sleeves) {
        // local coords along the arm
        const dx = x - s.J[0], dy = y - s.J[1];
        const u = dx * s.d[0] + dy * s.d[1];
        const v = -dx * s.d[1] + dy * s.d[0];
        if (u < -4 || u > s.len) continue;
        const w = s.halfW - margin;
        const av = Math.abs(v);
        if (av > w) continue;
        const d = Math.min(w - av, s.len - u);
        const t = d >= 2 ? half * 0.8 : half * 0.8 * Math.sqrt(Math.max(0, d * (4 - d)) / 4);
        if (zz < t) return true;
      }
    }
    return false;
  };
}
