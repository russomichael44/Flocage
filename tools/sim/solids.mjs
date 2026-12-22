// Small solid-modelling kit for the printable objects (tape measures, sunglasses, USB stick): rounded outlines,
// extrusions with rounded edges, bent sheets, tubes and turned parts, with exact normals, plus the baked light
// (ambient occlusion on the object, contact shadow on the table). Units: cm.
import * as THREE from 'three';
import Delaunator from 'delaunator';
import Constrainautor from '@kninnug/constrainautor';
import { MeshBVH } from 'three-mesh-bvh';
import { pointInPoly, distToPoly } from './geom2d.mjs';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------------------------------- outlines
// An outline is a closed counter-clockwise polygon with its outward normals: { pts, nor }.
export function outline(points, radii, step = 0.25, arcStep = 0.14) {
  const n = points.length, pts = [], nor = [];
  const unit = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const R = (i) => (Array.isArray(radii) ? radii[i] : radii) || 0;
  const corner = points.map((p, i) => {
    const u = unit(points[(i + n - 1) % n], p), v = unit(p, points[(i + 1) % n]);
    const turn = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
    const side = Math.sign(u[0] * v[1] - u[1] * v[0]) || 1, r = Math.max(R(i), 1e-3);
    const cut = r * Math.tan(turn / 2);
    const a = [p[0] - u[0] * cut, p[1] - u[1] * cut];
    return { u, v, turn, side, r, a, b: [p[0] + v[0] * cut, p[1] + v[1] * cut], c: [a[0] - u[1] * r * side, a[1] + u[0] * r * side] };
  });
  for (let i = 0; i < n; i++) {
    const k = corner[i], next = corner[(i + 1) % n];
    const m = Math.max(2, Math.ceil(k.turn / arcStep));
    for (let q = 0; q <= m; q++) {
      const t = (k.side * k.turn * q) / m, c = Math.cos(t), s = Math.sin(t), dx = k.a[0] - k.c[0], dy = k.a[1] - k.c[1];
      const nx = k.u[1], ny = -k.u[0];
      pts.push([k.c[0] + dx * c - dy * s, k.c[1] + dx * s + dy * c]);
      nor.push([nx * c - ny * s, nx * s + ny * c]);
    }
    const d = (next.a[0] - k.b[0]) * k.v[0] + (next.a[1] - k.b[1]) * k.v[1], parts = Math.floor(d / step);
    for (let q = 1; q <= parts - 1; q++) { pts.push([k.b[0] + (k.v[0] * d * q) / parts, k.b[1] + (k.v[1] * d * q) / parts]); nor.push([k.v[1], -k.v[0]]); }
  }
  return clean({ pts, nor });
}
// drops points that coincide (corners whose arcs touch)
function clean(o) {
  const pts = [], nor = [];
  o.pts.forEach((p, i) => { const q = pts[pts.length - 1]; if (q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-4) return; pts.push(p); nor.push(o.nor[i]); });
  while (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-4) { pts.pop(); nor.pop(); }
  return { pts, nor };
}
export const circle = (x, y, r, n = 56) => {
  const a = Array.from({ length: n }, (_, k) => (k / n) * TAU);
  return { pts: a.map((t) => [x + r * Math.cos(t), y + r * Math.sin(t)]), nor: a.map((t) => [Math.cos(t), Math.sin(t)]) };
};
export const rrect = (x0, y0, x1, y1, r, step) => outline([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], r, step);
// moved along its normals (d > 0 = larger)
export const grow = (o, d) => ({ pts: o.pts.map((p, i) => [p[0] + (o.off || o.nor)[i][0] * d, p[1] + (o.off || o.nor)[i][1] * d]), nor: o.nor, off: o.off });
// the same outline as the edge of a hole: normals turned towards the opening
export const asHole = (o) => ({ pts: o.pts.slice().reverse(), nor: o.nor.slice().reverse().map(([x, y]) => [-x, -y]) });
export const moved = (o, f) => ({ pts: o.pts.map((p) => f(p)), nor: o.nor.map((v, i) => { const a = f(o.pts[i]), b = f([o.pts[i][0] + v[0] * 1e-3, o.pts[i][1] + v[1] * 1e-3]); const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; }) });
// grip ribs: grooves across the edge between two lengths along the outline
export function ribbed(o, from, to, pitch, depth, step = 0.035) {
  const P = [], N = [];
  let s = 0;
  const n = o.pts.length;
  for (let i = 0; i < n; i++) {
    const a = o.pts[i], b = o.pts[(i + 1) % n], na = o.nor[i], nb = o.nor[(i + 1) % n], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const m = s + d > from && s < to ? Math.max(1, Math.ceil(d / step)) : 1;
    for (let k = 0; k < m; k++) {
      const f = k / m, q = s + d * f;
      let nx = na[0] + (nb[0] - na[0]) * f, ny = na[1] + (nb[1] - na[1]) * f; const l = Math.hypot(nx, ny); nx /= l; ny /= l;
      let g = 0;
      if (q > from && q < to) { const u = ((q - from) / pitch) % 1, w = Math.min(1, Math.max(0, (Math.abs(u - 0.5) - 0.12) / 0.16)); g = -depth * (1 - w * w * (3 - 2 * w)); }
      P.push([a[0] + (b[0] - a[0]) * f + nx * g, a[1] + (b[1] - a[1]) * f + ny * g]); N.push([nx, ny]);
    }
    s += d;
  }
  // shading normals from the ribbed edge, offsets along the smooth one
  const nor = P.map((_, i) => { const a = P[(i + P.length - 1) % P.length], b = P[(i + 1) % P.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, (a[0] - b[0]) / l]; });
  return { pts: P, nor, off: N };
}
export const perimeter = (o) => o.pts.reduce((s, p, i) => { const q = o.pts[(i + 1) % o.pts.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);

// part of a polygon on one side of x = c (keep = 1: x ≥ c, −1: x ≤ c)
export function clipX(pts, c, keep) {
  const out = [], inside = (p) => (p[0] - c) * keep >= -1e-9;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    if (inside(p)) out.push(p);
    if (inside(p) !== inside(q)) { const f = (c - p[0]) / (q[0] - p[0]); out.push([c, p[1] + (q[1] - p[1]) * f]); }
  });
  // the cut is a long straight edge: split it like the rest
  const res = [];
  out.forEach((p, i) => {
    const q = out[(i + 1) % out.length]; res.push(p);
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (Math.abs(p[0] - c) < 1e-9 && Math.abs(q[0] - c) < 1e-9) for (let k = 1, m = Math.ceil(d / 0.12); k < m; k++) res.push([c, p[1] + ((q[1] - p[1]) * k) / m]);
  });
  return res.filter((p, i) => { const q = res[(i + 1) % res.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-5; });
}

// ------------------------------------------------------------------------------------------------------ meshes
// flat region with holes → { pts, tris } (counter-clockwise), evenly filled so the baked light has points to sit on;
// rings: lines of points along an edge, where the light changes quickly
export function fill(outer, holes = [], h = 0.3, rings = []) {
  const loops = [outer, ...holes], pts = [], start = [];
  for (const L of loops) { start.push(pts.length); pts.push(...L); }
  for (const L of rings) pts.push(...L);
  const ok = (p) => pointInPoly(p, outer) && !holes.some((q) => pointInPoly(p, q));
  const xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const dy = (h * Math.sqrt(3)) / 2;
  let row = 0;
  for (let y = y0 + dy * 0.5; y < y1; y += dy, row++) for (let x = x0 + (row % 2 ? h / 2 : h * 0.03); x < x1; x += h) {
    const p = [x, y + 1e-4 * ((x * 37) % 1)];
    if (ok(p) && [...loops, ...rings].every((L) => distToPoly(p, L) > 0.45 * h)) pts.push(p);
  }
  const del = Delaunator.from(pts), con = new Constrainautor(del);
  loops.forEach((L, k) => { for (let i = 0; i < L.length; i++) try { con.constrainOne(start[k] + i, start[k] + ((i + 1) % L.length)); } catch { /* already an edge */ } });
  const tris = [], T = del.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const [a, b, c] = [T[t], T[t + 1], T[t + 2]], A = pts[a], B = pts[b], C = pts[c];
    const area = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]);
    if (Math.abs(area) < 1e-9 || !ok([(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3])) continue;
    if (area > 0) tris.push(a, b, c); else tris.push(a, c, b);
  }
  return { pts, tris };
}

const same = (x, y, z) => [x, y, z];
// normal carried by a bend: normals follow the inverse transpose of its local linear part
function bend(map, p, n) {
  if (map === same) return [p, n];
  const e = 1e-3, q = map(...p);
  const col = [0, 1, 2].map((i) => { const d = p.slice(); d[i] += e; const r = map(...d); return [0, 1, 2].map((c) => (r[c] - q[c]) / e); });
  const x = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const C = [x(col[1], col[2]), x(col[2], col[0]), x(col[0], col[1])];
  const det = col[0][0] * C[0][0] + col[0][1] * C[0][1] + col[0][2] * C[0][2], s = Math.sign(det) || 1;
  const m = [0, 1, 2].map((c) => s * (C[0][c] * n[0] + C[1][c] * n[1] + C[2][c] * n[2])), l = Math.hypot(...m) || 1;
  return [q, m.map((v) => v / l)];
}
const flips = (map) => { // a mirror image turns the triangles over
  const q = map(0.01, 0.02, 0.03), d = [[1e-3, 0, 0], [0, 1e-3, 0], [0, 0, 1e-3]].map((v) => map(0.01 + v[0], 0.02 + v[1], 0.03 + v[2]).map((c, i) => c - q[i]));
  return new THREE.Vector3(...d[0]).cross(new THREE.Vector3(...d[1])).dot(new THREE.Vector3(...d[2])) < 0;
};

export class Solid {
  constructor() { this.parts = new Map(); this.pieces = []; }
  part(mat) { if (!this.parts.has(mat)) this.parts.set(mat, { pos: [], nor: [], idx: [] }); return this.parts.get(mat); }

  // raw surface: verts [[p, n]…] and triangles, bent by `map`
  add(mat, verts, tris, map = same) {
    const P = this.part(mat), o = P.pos.length / 3, turn = flips(map);
    for (const [p, n] of verts) { const [q, m] = bend(map, p, n); P.pos.push(...q); P.nor.push(...m); }
    for (let k = 0; k < tris.length; k += 3) P.idx.push(o + tris[k], o + tris[k + (turn ? 2 : 1)], o + tris[k + (turn ? 1 : 2)]);
    return this;
  }
  // rows of a ring of points: rows[j] = [{ p, n }…]
  loft(mat, rows, map, closed = true) {
    const n = rows[0].length, tris = [];
    for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = j * n + i, b = j * n + ((i + 1) % n), c = a + n, d = b + n;
      tris.push(a, b, d, a, d, c);
    }
    return this.add(mat, rows.flat(), tris, map);
  }
  // extrusion between z0 and z1 with rounded edges (b0, b1); holes are outlines too. front / back: false leaves that
  // side open (a print face goes there), 'window' outlines are recesses cut in the front
  prism(mat, o, { z0, z1, b0 = 0.05, b1 = b0, holes = [], front = true, back = true, h = 0.3, map = same, seg = 4 }) {
    const rowsOf = (L) => {
      const rows = [], put = (inset, z, f) => rows.push(L.pts.map((p, i) => { const q = (L.off || L.nor)[i], m = L.nor[i], c = Math.cos(f), s = Math.sin(f); return [[p[0] - q[0] * inset, p[1] - q[1] * inset, z], [m[0] * c, m[1] * c, s]]; }));
      for (let k = 0; k <= seg; k++) { const f = -Math.PI / 2 + (k / seg) * (Math.PI / 2); put(b0 * (1 - Math.cos(f)), z0 + b0 * (1 + Math.sin(f)), f); }
      const a = z0 + b0, c = z1 - b1, m = Math.max(1, Math.ceil((c - a) / h));
      for (let k = 1; k < m; k++) put(0, a + ((c - a) * k) / m, 0);
      for (let k = 0; k <= seg; k++) { const f = (k / seg) * (Math.PI / 2); put(b1 * (1 - Math.cos(f)), c + b1 * Math.sin(f), f); }
      return rows;
    };
    const H = holes.map(asHole);
    for (const L of [o, ...H]) this.loft(mat, rowsOf(L), map);
    const cap = (b, z, up) => {
      const m = fill(grow(o, -b).pts, H.map((q) => grow(q, -b).pts), h);
      const tris = up ? m.tris : m.tris.map((_, k, T) => T[k - (k % 3) + [0, 2, 1][k % 3]]);
      this.add(mat, m.pts.map(([x, y]) => [[x, y, z], [0, 0, up ? 1 : -1]]), tris, map);
    };
    if (front) cap(b1, z1, true);
    if (back) cap(b0, z0, false);
    return this;
  }
  // flat region of a (bent) sheet at height z
  sheet(mat, outer, holes, z, map = same, h = 0.3) {
    const m = fill(outer, holes, h);
    return this.add(mat, m.pts.map(([x, y]) => [[x, y, z], [0, 0, 1]]), m.tris, map);
  }
  // front surface with an opening whose rounded lip goes down to a floor (the floor itself is a print face)
  window(mat, o, win, { z, depth, lip = 0.08, h = 0.3, map = same, seg = 4 }) {
    const W = asHole(win), rows = [];
    const put = (inset, zz, f) => rows.push(W.pts.map((p, i) => { const n = W.nor[i]; return [[p[0] - n[0] * inset, p[1] - n[1] * inset, zz], [n[0] * Math.cos(f), n[1] * Math.cos(f), Math.sin(f)]]; }));
    put(0, z - depth, 0);
    for (let k = 0; k <= seg; k++) { const f = (k / seg) * (Math.PI / 2); put(lip * (1 - Math.cos(f)), z - lip + lip * Math.sin(f), f); }
    this.loft(mat, rows, map);
    const m = fill(o, [grow(W, -lip).pts], h);
    return this.add(mat, m.pts.map(([x, y]) => [[x, y, z], [0, 0, 1]]), m.tris, map);
  }
  // three.js geometry (tubes, lathes, tori) placed by a matrix
  geo(mat, g, m = new THREE.Matrix4()) {
    g.applyMatrix4(m);
    const p = g.attributes.position, n = g.attributes.normal, verts = [];
    for (let i = 0; i < p.count; i++) verts.push([[p.getX(i), p.getY(i), p.getZ(i)], [n.getX(i), n.getY(i), n.getZ(i)]]);
    return this.add(mat, verts, Array.from(g.index.array));
  }
  tube(mat, points, r, { closed = false, n = 90, sides = 14 } = {}) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), closed);
    this.geo(mat, new THREE.TubeGeometry(curve, n, r, sides, closed));
    if (!closed) for (const k of [0, 1]) this.geo(mat, new THREE.SphereGeometry(r, sides, 8), new THREE.Matrix4().setPosition(curve.getPoint(k)));
    return this;
  }
  // ring: centre, axis, radius, wire
  ring(mat, c, axis, R, r, n = 72) {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...axis).normalize());
    return this.geo(mat, new THREE.TorusGeometry(R, r, 14, n), new THREE.Matrix4().compose(new THREE.Vector3(...c), q, new THREE.Vector3(1, 1, 1)));
  }
  // turned part from a to b: profile [[distance 0…1, radius]…]
  turned(mat, a, b, prof, n = 28) {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), L = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return this.geo(mat, new THREE.LatheGeometry(prof.map(([t, r]) => new THREE.Vector2(Math.max(r, 1e-4), t * L)), n), new THREE.Matrix4().compose(A, q, new THREE.Vector3(1, 1, 1)));
  }

  // turned part around the vertical axis from a dense profile [[radius, y]…]; mod(y, angle) = change of the radius
  // (scalloped edges). Normals come from the surface itself, profile ends excepted
  spin(mat, prof, { n = 160, mod = null } = {}) {
    const at = (j, i) => { const [r, y] = prof[j], a = (i / n) * TAU, q = Math.max(0, r + (mod && r > 0.01 ? mod(y, a, r) : 0)); return [q * Math.sin(a), y, q * Math.cos(a)]; };
    const rows = prof.map((_, j) => Array.from({ length: n }, (_, i) => {
      const p = at(j, i), a = at(Math.max(0, j - 1), i), b = at(Math.min(prof.length - 1, j + 1), i), c = at(j, i - 0.5), d = at(j, i + 0.5);
      const u = b.map((v, k) => v - a[k]), w = d.map((v, k) => v - c[k]);
      let m = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
      const l = Math.hypot(...m);
      m = l > 1e-9 ? m.map((v) => v / l) : [0, p[1] > prof[0][1] ? 1 : -1, 0];
      return [p, m];
    }));
    return this.loft(mat, rows);
  }
  // printable wall of a cylinder (radius R, from y0 to y1), unrolled: front at a quarter of its width, back at minus a
  // quarter, joined on the side
  wall(def, R, y0, y1, { cols = 160, rows = 30 } = {}) {
    const W = TAU * R, H = y1 - y0, pos = [], uv = [], tris = [], pairs = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const x = (i / cols - 0.5) * W, y = (j / rows) * H, a = (x - W / 4) / R;
      pos.push([R * Math.sin(a), y0 + y, R * Math.cos(a)]); uv.push([x, y]);
    }
    const v = (i, j) => j * (cols + 1) + i;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) tris.push(v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j), v(i + 1, j + 1), v(i, j + 1));
    for (let j = 0; j <= rows; j++) pairs.push([v(0, j), v(cols, j)]);
    const w = W / 2, seg = (name, pts) => ({ name, pts });
    this.pieces.push({ pos, uv, tris, pairs, def: {
      material: 'main', solid: true, ...def, outline: [[-w, 0], [w, 0], [w, H], [-w, H]],
      segments: [seg('bottom', [[-w, 0], [w, 0]]), seg('right', [[w, 0], [w, H]]), seg('top', [[w, H], [-w, H]]), seg('left', [[-w, H], [-w, 0]])],
      guides: [{ x: +(W / 4).toFixed(3), label: { fr: 'Devant', en: 'Front' } }, { x: -(W / 4).toFixed(3), label: { fr: 'Dos', en: 'Back' } }],
    } });
    return W;
  }

  // printable face: flat region (local x, y at height z, bent by `map`), seen from the front. flipX: the face is seen
  // from behind, its pattern reads the right way round from there
  face(def, outer, { z, holes = [], h = 0.25, map = same, flipX = false, rings = [] }) {
    const m = fill(outer, holes, h, rings);
    const s = flipX ? -1 : 1, uv = m.pts.map(([x, y]) => [x * s, y]);
    const pos = m.pts.map(([x, y]) => map(x, y, z));
    const tris = flipX ? m.tris.map((_, k, T) => T[k - (k % 3) + [0, 2, 1][k % 3]]) : m.tris;
    const poly = (L) => (flipX ? L.map(([x, y]) => [-x, y]).reverse() : L);
    this.pieces.push({ def: { material: 'main', solid: true, ...def, outline: poly(outer), ...(holes.length ? { holes: holes.map((q) => poly(q.slice().reverse())) } : {}) }, pos, uv, tris });
    return this;
  }
}

// ------------------------------------------------------------------------------------------------- baked light
const hemisphere = (rays) => Array.from({ length: rays }, (_, k) => { const u = (k + 0.5) / rays, a = k * 2.399963, r = Math.sqrt(u); return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]; });

// surfaces: [{ pos, nor, idx }] (3D units). Returns one Uint8Array per surface, and the shadow under the object on a
// grid of the table (0 … 255)
export function bakeLight(surfaces, { rays = 160, maxDist = 60, floor }) {
  const all = [], idx = [];
  for (const s of surfaces) { const o = all.length / 3; for (const v of s.pos) all.push(v); for (const i of s.idx) idx.push(i + o); }
  const object = new THREE.BufferGeometry();
  object.setAttribute('position', new THREE.Float32BufferAttribute(all, 3)); object.setIndex(idx.slice());
  const objBvh = new MeshBVH(object);
  const o = all.length / 3, T = 400;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(all.concat([-T, 0, -T, T, 0, -T, T, 0, T, -T, 0, T]), 3));
  geo.setIndex(idx.concat([o, o + 2, o + 1, o, o + 3, o + 2]));
  const bvh = new MeshBVH(geo), dirs = hemisphere(rays);
  const ray = new THREE.Ray(), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const out = surfaces.map((s) => {
    const N = s.pos.length / 3, ao = new Float32Array(N), hidden = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      n.set(s.nor[i * 3], s.nor[i * 3 + 1], s.nor[i * 3 + 2]);
      a.set(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize(); b.copy(n).cross(a);
      let occ = 0, back = 0;
      for (const d of dirs) {
        ray.origin.set(s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]).addScaledVector(n, 0.06);
        ray.direction.set(0, 0, 0).addScaledVector(a, d[0]).addScaledVector(b, d[1]).addScaledVector(n, d[2]);
        const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, maxDist);
        if (hit) { occ += 0.85 * (1 - Math.pow(hit.distance / maxDist, 0.6)); if (hit.face.normal.dot(ray.direction) > 0) back++; }
      }
      ao[i] = Math.max(0, 1 - occ / rays);
      if (back > rays * 0.35) hidden[i] = 1;
    }
    // points buried in a neighbouring part take the light of the visible ones around them
    const key = new Map(), rep = new Int32Array(N);
    for (let i = 0; i < N; i++) { const k = [0, 1, 2].map((c) => Math.round(s.pos[i * 3 + c] * 200)).join() + '|' + [0, 1, 2].map((c) => Math.round(s.nor[i * 3 + c] * 4)).join(); if (!key.has(k)) key.set(k, i); rep[i] = key.get(k); }
    const nb = Array.from({ length: N }, () => new Set());
    for (let k = 0; k < s.idx.length; k += 3) for (let e = 0; e < 3; e++) { const p = rep[s.idx[k + e]], q = rep[s.idx[k + ((e + 1) % 3)]]; nb[p].add(q); nb[q].add(p); }
    for (let pass = 0; pass < 40; pass++) {
      const set = [];
      for (let i = 0; i < N; i++) if (hidden[i] && rep[i] === i) { const ok = [...nb[i]].filter((j) => !hidden[j]); if (ok.length) set.push([i, ok.reduce((v, j) => v + ao[j], 0) / ok.length]); }
      if (!set.length) break;
      for (const [i, v] of set) { ao[i] = v; hidden[i] = 0; }
    }
    return Uint8Array.from({ length: N }, (_, i) => Math.round(255 * ao[rep[i]]));
  });
  const { x0, z0, x1, z1, nx, nz, reach } = floor;
  const shade = new Uint8Array(nx * nz), up = hemisphere(96);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    let occ = 0;
    for (const d of up) {
      ray.origin.set(x0 + ((x1 - x0) * i) / (nx - 1), -0.02, z0 + ((z1 - z0) * j) / (nz - 1)); ray.direction.set(d[0], d[2], d[1]);
      const hit = objBvh.raycastFirst(ray, THREE.DoubleSide, 0, reach);
      if (hit) occ += 1 - hit.distance / reach;
    }
    const e = Math.min(1, Math.min(i, nx - 1 - i, j, nz - 1 - j) / 6);
    shade[j * nx + i] = Math.round(255 * Math.min(1, (occ / up.length) * e));
  }
  return { ao: out, shade };
}
