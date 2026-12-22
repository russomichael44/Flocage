// Rigid printable objects (ceramic mug, plastic cup): surfaces built directly from their profile, no cloth
// simulation. They are written in the same format as the garments, so the app prints, films and exports them the
// same way: the pattern is the real unrolled surface in cm (what goes through the printer), the 3D position is the
// middle of the wall. A mug is much smaller than a T-shirt: its 3D is enlarged (`zoom`) to fill the same studio;
// the pattern, and so every print size, stays in real cm.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { vertexNormals, writeGarment } from './export.mjs';

const TAU = Math.PI * 2;

export const DRINKWARE = [
  { id: 'mug', kind: 'mug', name: { fr: 'Mug en céramique', en: 'Ceramic mug' }, cut: { fr: 'Classique avec anse, 33 cl', en: 'Classic with handle, 11 oz' }, family: 'drinkware', material: 'ceramic', build: buildMug },
  { id: 'cup', kind: 'cup', name: { fr: 'Gobelet en plastique', en: 'Plastic cup' }, cut: { fr: 'Réutilisable, opaque ou givré, sans bord', en: 'Reusable, opaque or frosted, no lip' }, family: 'drinkware', material: 'plastic', build: buildCup },
];

// ------------------------------------------------------------------------------------------------- profile tools
// polyline [r, y] with rounded corners: radii[i] rounds the corner at points[i]; step = longest straight step
export function roundedPath(points, radii, step, arcStep = 0.12) {
  const out = [points[0]];
  const line = (b) => {
    const a = out[out.length - 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  };
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i], u = unit(points[i - 1], p), v = unit(p, points[i + 1]), r = radii[i] || 0;
    const turn = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));
    if (!r || turn < 1e-3) { line(p); continue; }
    const cut = r * Math.tan(turn / 2), side = Math.sign(u[0] * v[1] - u[1] * v[0]);
    const a = [p[0] - u[0] * cut, p[1] - u[1] * cut];
    line(a);
    const c = [a[0] - u[1] * r * side, a[1] + u[0] * r * side];
    const n = Math.max(3, Math.ceil(turn / arcStep));
    for (let k = 1; k <= n; k++) {
      const t = (side * turn * k) / n, dx = a[0] - c[0], dy = a[1] - c[1];
      out.push([c[0] + dx * Math.cos(t) - dy * Math.sin(t), c[1] + dx * Math.sin(t) + dy * Math.cos(t)]);
    }
  }
  line(points[points.length - 1]);
  return out;
}
const unit = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
const lengths = (pts) => { const L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(...pts[i].map((v, k) => v - pts[i - 1][k]))); return L; };

// --------------------------------------------------------------------------------------------------- mesh builder
class Mesh {
  constructor() { this.pos = []; this.uv = []; this.piece = []; this.tris = []; this.pairs = []; this.free = []; this.pieces = []; }
  get N() { return this.piece.length; }
  vert(p, uv) { this.pos.push(...p); this.uv.push(...uv); this.piece.push(this.pieces.length - 1); return this.N - 1; }
  begin(def) { this.pieces.push(def); return def; }
  // nx × ny grid of points; at(i, j) → { p: [x, y, z], uv: [x, y] }; counter-clockwise in the pattern = outward
  grid(nx, ny, at) {
    const id = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = at(i, j); id.push(this.vert(q.p, q.uv)); }
    const v = (i, j) => id[j * nx + i];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      // alternate the diagonals: no visible bias in the reflections
      if ((i + j) % 2) this.tris.push(v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j), v(i + 1, j + 1), v(i, j + 1));
      else this.tris.push(v(i, j), v(i + 1, j), v(i, j + 1), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1));
    }
    return v;
  }
}

// wall of revolution. prof: [r, y] from bottom to top; phi0 = world angle of the pattern's centre line (0 = front);
// flat(rowIndex, turn) → pattern [x, y] with turn in −π … π
function revolve(M, prof, cols, phi0, flat) {
  const v = M.grid(cols + 1, prof.length, (i, j) => {
    const a = (i / cols - 0.5) * TAU, [r, y] = prof[j];
    return { p: [r * Math.sin(phi0 + a), y, r * Math.cos(phi0 + a)], uv: flat(j, a) };
  });
  for (let j = 0; j < prof.length; j++) M.pairs.push(v(0, j), v(cols, j));
  return v;
}

// base: prof [r, y] from the outer edge to the centre (last point on the axis); seen from below in the pattern
function disc(M, prof, cols, phi0) {
  const L = lengths(prof), R = L[L.length - 1];
  const rows = prof.length - 1;
  const id = [];
  const at = (i, j) => { const a = phi0 + (i / cols - 0.5) * TAU, rho = R - L[j]; return { a, rho }; };
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const { a, rho } = at(i, j), [r, y] = prof[j];
    id.push(M.vert([r * Math.sin(a), y, r * Math.cos(a)], [rho * Math.sin(a), rho * Math.cos(a) + R]));
  }
  const centre = M.vert([0, prof[rows][1], 0], [0, R]);
  const v = (i, j) => id[j * cols + (i % cols)];
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols; i++) {
    M.tris.push(v(i, j + 1), v(i + 1, j + 1), v(i + 1, j), v(i, j + 1), v(i + 1, j), v(i, j));
  }
  for (let i = 0; i < cols; i++) M.tris.push(centre, v(i + 1, rows - 1), v(i, rows - 1));
  const outline = [];
  for (let k = 0; k < 96; k++) { const a = (k / 96) * TAU; outline.push([R * Math.cos(a), R + R * Math.sin(a)]); }
  return { v, R, outline };
}

const round = (q) => q.map((c) => +c.toFixed(3));
const bboxOf = (pts) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
const span = (a, b, n, f) => Array.from({ length: n + 1 }, (_, k) => f(a + ((b - a) * k) / n));

// --------------------------------------------------------------------------------------------------- ceramic mug
// classic 11 oz mug: Ø 8.2 cm, 9.5 cm high, 3.8 mm wall, handle on the right when seen from the front
function buildMug() {
  const M = new Mesh();
  const t = 0.38, RO = 4.1, H = 9.5, R = RO - t / 2, cols = 160;
  const y0 = 1.0; // the wall piece stops above the rounded foot
  const W = TAU * RO;
  // wall: the pattern is the unrolled outside (W × height), centred opposite the handle; the handle is on the seam
  M.begin({ id: 'mugWall', label: { fr: 'Tour du mug', en: 'Mug wrap' }, material: 'main' });
  const prof = roundedPath([[R, y0], [R, H - t / 2]], [], 0.32);
  const wall = revolve(M, prof, cols, -Math.PI / 2, (j, a) => [a * RO, prof[j][1] - y0]);
  const hw = H - t / 2 - y0;
  const seg = (name, pts) => ({ name, pts: pts.map(round) });
  const box = (w, h) => [seg('bottom', [[-w / 2, 0], [w / 2, 0]]), seg('right', [[w / 2, 0], [w / 2, h]]), seg('top', [[w / 2, h], [-w / 2, h]]), seg('left', [[-w / 2, h], [-w / 2, 0]])];
  Object.assign(M.pieces[0], {
    segments: box(W, hw),
    outline: [[-W / 2, 0], [W / 2, 0], [W / 2, hw], [-W / 2, hw]],
    guides: [{ x: W / 4, label: { fr: 'Devant', en: 'Front' } }, { x: -W / 4, label: { fr: 'Dos', en: 'Back' } }],
  });
  // handle: superelliptic section swept along a D curve; its feet follow the wall and flare into it
  M.begin({ id: 'mugHandle', label: { fr: 'Anse', en: 'Handle' }, material: 'main', thick: 0.5, accent: true, solid: true });
  const path = new THREE.CurvePath();
  const flare = 0.44, half = t * 0.5 * 0.5;
  // the feet are sunk a little into the wall: a clean joint instead of two surfaces grazing each other
  const x0 = RO - half - 0.045, reach = 3.2, yT = 7.75, yB = 2.05;
  const V = (x, y) => new THREE.Vector2(x, y);
  path.add(new THREE.CubicBezierCurve(V(x0, yT), V(x0 + 1.75, yT + 0.12), V(x0 + reach, yT - 0.55), V(x0 + reach, 5.35)));
  path.add(new THREE.CubicBezierCurve(V(x0 + reach, 5.35), V(x0 + reach, 3.7), V(x0 + 2.0, yB - 0.05), V(x0, yB)));
  const LH = path.getLength();
  const rows = [];
  for (let k = 0; k <= 10; k++) rows.push(flare * 1.6 * (k / 10) ** 1.6);
  const mid = LH - 2 * rows[10];
  for (let k = 1; k < 60; k++) rows.push(rows[10] + (mid * k) / 60);
  for (let k = 10; k >= 0; k--) rows.push(LH - rows[k]);
  const ring = 48;
  // section: thickness a in the plane of the handle, width b across; [normal offset, z]
  const sect = (th, s) => {
    const mid01 = Math.sin(Math.PI * Math.min(1, Math.max(0, s / LH)));
    const a = 0.47 - 0.05 * mid01, b = 0.7 + 0.08 * mid01, e = 2 / 2.5;
    const c = Math.cos(th), q = Math.sin(th);
    return [Math.sign(c) * Math.abs(c) ** e * (a - half), Math.sign(q) * Math.abs(q) ** e * (b - half), a, b];
  };
  const per = (() => { let L = 0; for (let i = 0; i < 200; i++) { const p = sect((i / 200) * TAU, LH / 2), q = sect(((i + 1) / 200) * TAU, LH / 2); L += Math.hypot(p[0] - q[0], p[1] - q[1]); } return L + TAU * half; })();
  const hv = M.grid(ring + 1, rows.length, (i, j) => {
    const s = rows[j], u = Math.min(1, Math.max(0, s / LH));
    // from the top foot (j = 0) to the bottom foot; pattern: top foot at the top
    const th = (i / ring - 0.5) * TAU + Math.PI;
    let [dn, z, a, b] = sect(th, s);
    const end = Math.min(s, LH - s);
    // quarter-round flare, tangent to the wall at the foot
    const f = end < flare ? flare - Math.sqrt(flare * flare - (flare - end) ** 2) : 0;
    const l = Math.hypot(dn / a, z / b) || 1;
    dn += (dn / a / l) * f; z += (z / b / l) * f;
    const p = path.getPointAt(u), tg = path.getTangentAt(u);
    let x = p.x + tg.y * dn * -1, y = p.y + tg.x * dn;
    // the feet sit on the curved wall instead of a flat plane
    const w = Math.max(0, 1 - end / (flare * 2.2));
    x -= w * (RO - Math.sqrt(Math.max(0, RO * RO - z * z)));
    return { p: [x, y, z], uv: [(0.5 - i / ring) * per, LH - s] };
  });
  for (let j = 0; j < rows.length; j++) M.pairs.push(hv(0, j), hv(ring, j));
  Object.assign(M.pieces[1], { segments: box(per, LH), outline: [[-per / 2, 0], [per / 2, 0], [per / 2, LH], [-per / 2, LH]] });
  // base: rounded foot, then a slightly raised bottom
  M.begin({ id: 'mugBase', label: { fr: 'Fond', en: 'Base' }, material: 'main', edgeY: y0 });
  const base = roundedPath([[R, y0], [R, t / 2], [2.75, t / 2], [2.45, t / 2 + 0.2], [0, t / 2 + 0.2]], [0, 0.62, 0.4, 0.4], 0.22);
  const d = disc(M, base, cols, -Math.PI / 2);
  for (let i = 0; i < cols; i++) M.pairs.push(wall(i, 0), d.v(i, 0));
  M.pieces[2].outline = d.outline;
  M.pieces[2].segments = [{ name: 'edge', pts: d.outline.map(round) }];
  // free edge: the drinking rim
  const top = prof.length - 1;
  for (let i = 0; i < cols; i++) M.free.push(wall(i + 1, top), wall(i, top));
  return {
    M, thickness: t, zoom: 6, shiftX: -0.9, foot: RO - 0.45,
    layout: [['mugWall'], ['mugHandle', 'mugBase']],
    // wrapping artwork continues across the seam behind the handle
    seams: [{ a: ['mugWall.left'], b: ['mugWall.right'], fold: true }],
    mainPlace: { piece: 'mugWall', x: +(W / 4).toFixed(3), y: hw / 2, w: 7, h: 6 },
    backPlace: { piece: 'mugWall', x: -(W / 4).toFixed(3), y: hw / 2, w: 7, h: 6 },
  };
}

// --------------------------------------------------------------------------------------------------- plastic cup
// reusable tapered cup without a lip: Ø 7.6 → 5.6 cm, 11.4 cm high, the wall runs smooth up to its
// rounded edge; 1.4 mm wall, base set inside
function buildCup() {
  const M = new Mesh();
  const t = 0.14, H = 11.4, rb = 2.8, rt = 3.8, cols = 160;
  const yTop = H - t / 2;
  const rAt = (y) => rb + ((rt - rb) * y) / yTop; // outside radius
  const len = Math.hypot(rt - rb, yTop), sin = (rt - rb) / len;
  // middle of the wall, from the foot up
  const prof = roundedPath([[rb - t / 2, t / 2 + 0.01], [rt - t / 2, yTop]], [], 0.32);
  const L = lengths(prof), top = prof.length - 1;
  // unrolled cone: a sector around the apex (its true flat shape)
  M.begin({ id: 'cupWall', label: { fr: 'Tour du gobelet', en: 'Cup wrap' }, material: 'main' });
  const rho0 = rb / sin, R1 = rho0 + L[top];
  const flat = (rho, a) => [rho * Math.sin(a * sin), rho * Math.cos(a * sin) - rho0];
  const wall = revolve(M, prof, cols, 0, (j, a) => flat(rho0 + L[j], a));
  const arc = (rho, a0, a1) => span(a0, a1, 40, (a) => flat(rho, a));
  const side = (a, r0, r1) => span(r0, r1, 12, (r) => flat(r, a));
  const segs = [['bottom', arc(rho0, -Math.PI, Math.PI)], ['right', side(Math.PI, rho0, R1)], ['top', arc(R1, Math.PI, -Math.PI)], ['left', side(-Math.PI, R1, rho0)]];
  Object.assign(M.pieces[0], {
    segments: segs.map(([name, pts]) => ({ name, pts: pts.map(round) })),
    outline: segs.flatMap(([, pts]) => pts.slice(0, -1)),
    guides: [{ x: 0, label: { fr: 'Devant', en: 'Front' } }],
    apex: [0, +(-rho0).toFixed(3)], // of the unrolled cone: "straight" on the cup points away from it
    half: +(Math.PI * sin).toFixed(5), // half angle of the sector
  });
  const mid = flat(rho0 + L[top] * 0.5, Math.PI);
  const y1 = 0.5;
  M.begin({ id: 'cupBase', label: { fr: 'Fond', en: 'Base' }, material: 'main', edgeY: y1 });
  const d = disc(M, roundedPath([[rAt(y1) - t / 2, y1], [0, y1]], [], 0.22), cols, 0);
  M.pieces[1].outline = d.outline;
  M.pieces[1].segments = [{ name: 'edge', pts: d.outline.map(round) }];
  // free edges: the top and the foot
  for (let i = 0; i < cols; i++) M.free.push(wall(i + 1, top), wall(i, top), wall(i, 0), wall(i + 1, 0));
  return {
    M, thickness: t, zoom: 5.4, shiftX: 0, foot: rb,
    layout: [['cupWall'], ['cupBase']],
    seams: [{ a: ['cupWall.left'], b: ['cupWall.right'], fold: true }],
    mainPlace: { piece: 'cupWall', x: 0, y: L[top] * 0.5, w: 5.2, h: 6 },
    // opposite the front: on the join of the wrap, turned with it
    backPlace: { piece: 'cupWall', x: +mid[0].toFixed(3), y: L[top] - mid[1], w: 5.2, h: 6, rot: +((sin * 180).toFixed(3)), wrap: true },
  };
}

// ------------------------------------------------------------------------------------------- ambient occlusion
// baked on the real outside and inside faces (not on the middle of the wall), with the table underneath
function bake(M, normals, thick, weld, rays, maxDist = 60) {
  const N = M.N, P = M.pos;
  const shell = [], idx = [];
  for (const s of [1, -1]) for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) shell.push(P[i * 3 + c] + s * normals[i * 3 + c] * thick[i]);
  for (let k = 0; k < M.tris.length; k++) idx.push(M.tris[k]);
  for (let k = 0; k < M.tris.length; k++) idx.push(M.tris[k] + N);
  // the table
  const o = shell.length / 3, T = 400;
  shell.push(-T, 0, -T, T, 0, -T, T, 0, T, -T, 0, T);
  idx.push(o, o + 2, o + 1, o, o + 3, o + 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(shell, 3));
  geo.setIndex(idx.slice());
  const bvh = new MeshBVH(geo);
  const dirs = [];
  for (let k = 0; k < rays; k++) { const u = (k + 0.5) / rays, a = k * 2.399963, r = Math.sqrt(u); dirs.push([r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]); }
  const res = [new Float32Array(N), new Float32Array(N)];
  const buried = new Uint8Array(N); // wall vertices hidden under a foot of the handle
  const ray = new THREE.Ray(), n = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
  for (let i = 0; i < N; i++) [1, -1].forEach((s, side) => {
    n.set(normals[i * 3] * s, normals[i * 3 + 1] * s, normals[i * 3 + 2] * s);
    t1.set(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize();
    t2.copy(n).cross(t1);
    let occ = 0, back = 0;
    for (const d of dirs) {
      ray.origin.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).addScaledVector(n, thick[i] + 0.05);
      ray.direction.set(0, 0, 0).addScaledVector(t1, d[0]).addScaledVector(t2, d[1]).addScaledVector(n, d[2]);
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, maxDist);
      // light bounces between glossy pale walls: an enclosed point never goes black
      if (hit) occ += 0.85 * (1 - Math.pow(hit.distance / maxDist, 0.6));
      if (hit && hit.face.normal.dot(ray.direction) > 0 && hit.distance < 8) back++;
    }
    res[side][i] = 255 * Math.max(0, 1 - occ / rays);
    if (side === 0 && back > rays * 0.45) buried[i] = 1;
  });
  // buried vertices take the value of the visible ones around them: no dark star around the joint
  const nb = Array.from({ length: N }, () => new Set());
  for (let k = 0; k < M.tris.length; k += 3) for (let e = 0; e < 3; e++) { const a = weld[M.tris[k + e]], b = weld[M.tris[k + ((e + 1) % 3)]]; nb[a].add(b); nb[b].add(a); }
  let left = buried.reduce((s, v) => s + v, 0);
  const count = left;
  for (let pass = 0; left && pass < 60; pass++) {
    const fill = [];
    for (let i = 0; i < N; i++) if (buried[weld[i]] && weld[i] === i) {
      const ok = [...nb[i]].filter((j) => !buried[j]);
      if (ok.length) fill.push([i, ok.reduce((s, j) => s + res[0][j], 0) / ok.length]);
    }
    if (!fill.length) break;
    for (const [i, v] of fill) { res[0][i] = v; buried[i] = 0; left--; }
  }
  for (let i = 0; i < N; i++) res[0][i] = res[0][weld[i]];
  console.log(`  ${count} hidden vertices filled`);
  return res.map((r) => Uint8Array.from(r, Math.round));
}

// ------------------------------------------------------------------------------------------------------- export
export function buildDrinkware(def, outDir, { rays = 160 } = {}) {
  const t0 = Date.now();
  const { M, thickness, zoom, shiftX, foot, layout, seams, mainPlace, backPlace } = def.build();
  const N = M.N;
  for (let i = 0; i < N; i++) { M.pos[i * 3] = (M.pos[i * 3] + shiftX) * zoom; M.pos[i * 3 + 1] *= zoom; M.pos[i * 3 + 2] *= zoom; }
  const weld = Int32Array.from({ length: N }, (_, i) => i);
  const find = (i) => { while (weld[i] !== i) i = weld[i]; return i; };
  for (let k = 0; k < M.pairs.length; k += 2) { const a = find(M.pairs[k]), b = find(M.pairs[k + 1]); if (a !== b) weld[Math.max(a, b)] = Math.min(a, b); }
  for (let i = 0; i < N; i++) weld[i] = find(i);
  let gap = 0;
  for (let k = 0; k < M.pairs.length; k += 2) gap = Math.max(gap, Math.hypot(...[0, 1, 2].map((c) => M.pos[M.pairs[k] * 3 + c] - M.pos[M.pairs[k + 1] * 3 + c])));
  const normals = vertexNormals(M.pos, M.tris, weld);
  const thick = Float32Array.from({ length: N }, (_, i) => (thickness * zoom * (M.pieces[M.piece[i]].thick || 1)) / 2);
  const [aoOut, aoIn] = bake(M, normals, thick, weld, rays);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) {
    const v = M.pos[i * 3 + c], h = normals[i * 3 + c] * thick[i];
    min[c] = Math.min(min[c], v - Math.abs(h)); max[c] = Math.max(max[c], v + Math.abs(h));
  }
  // the rounded edge goes a little over the last row of the wall
  for (const i of M.free) max[1] = Math.max(max[1], M.pos[i * 3 + 1] + thick[i] * 1.15);
  for (const m of [min, max]) for (let c = 0; c < 3; c++) m[c] = +m[c].toFixed(4);
  min[1] = 0;
  // world height as a linear function of the pattern of each piece (vertical gradients)
  const pieces = M.pieces.map((p, pi) => {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (let i = 0; i < N; i++) if (M.piece[i] === pi) {
      const q = [M.uv[i * 2], M.uv[i * 2 + 1], 1], y = M.pos[i * 3 + 1];
      for (let r = 0; r < 3; r++) { b[r] += q[r] * y; for (let c = 0; c < 3; c++) A[r][c] += q[r] * q[c]; }
    }
    // the base takes the colour of the bottom of the wall it is joined to: no step in a gradient
    if (p.edgeY !== undefined) return { ...p, edgeY: undefined, outline: p.outline.map(round), bbox: bboxOf(p.outline).map((v) => +v.toFixed(3)), height: [0, 0, +(p.edgeY * zoom).toFixed(5)] };
    return { ...p, outline: p.outline.map(round), bbox: bboxOf(p.outline).map((v) => +v.toFixed(3)), height: new THREE.Vector3(...b).applyMatrix3(new THREE.Matrix3().set(...A.flat()).invert()).toArray().map((v) => +v.toFixed(5)) };
  });
  const f32 = (a) => Float32Array.from(a);
  const place = (m) => ({ ...m, y: +m.y.toFixed(3) });
  const meta = {
    id: def.id, name: def.name, cut: def.cut, family: def.family, kind: def.kind, pose: 'object', body: null, material: def.material,
    rigid: true, vertexCount: N, triangleCount: M.tris.length / 3, bounds: { min, max }, hanger: null,
    pieces, thickness: thickness * zoom, seams, layout, mainPlace: place(mainPlace), ...(backPlace ? { backPlace: place(backPlace) } : {}),
    // turning axis and radius of the foot on the table (3D units)
    axis: [shiftX * zoom, 0], foot: foot * zoom,
  };
  const position = f32(M.pos);
  const bytes = writeGarment(outDir, def.id, meta, {
    position, smooth: position, pattern: f32(M.uv), piece: Uint8Array.from(M.piece), aoOut, aoIn,
    index: Uint32Array.from(M.tris), weld, free: Uint32Array.from(M.free),
  });
  console.log(`[${def.id}] ${N} vertices, weld gap ${gap.toFixed(4)}, done in ${((Date.now() - t0) / 1000).toFixed(1)}s, ${(bytes / 1024).toFixed(0)} KB`);
  return { meta, M, normals };
}
