// Non-tee products: puffer vest, tote bag, baseball cap (patterns, initial placement, collision bodies).
import { L, C, sub, norm, len, pathLength, mirrorPath, densify, pointInPoly, distToPoly } from './geom2d.mjs';
import { bodiceHalf, makePlacer } from './patterns.mjs';

// ------------------------------------------------------------------------------------------------ puffer vest
export const VEST = {
  length: 68, chestHalf: 27, hemHalf: 25.2, armDepth: 25.5, shoulderHalf: 19.6, shoulderDrop: 4.4, neckHalf: 9.4,
  neckDropFront: 7.2, neckDropBack: 2.4, frontCross: 18.4, backCross: 19.2, collarH: 6.4, channel: 8.4, collarRatio: 0.98,
};

export function buildVest(p) {
  const r = bodiceHalf(p, false);
  const N = r.neck.d;
  const frontP = {
    id: 'frontP', label: { fr: 'Devant gauche', en: 'Left front' }, material: 'main',
    segments: [
      { name: 'hem', path: [r.hem] },
      { name: 'sideP', path: [r.side] },
      { name: 'armP', path: [r.arm] },
      { name: 'shoulderP', path: [r.shoulder] },
      { name: 'neck', path: [r.neck] },
      { name: 'cf', path: [L(N, [0, 0])] },
    ],
  };
  const m = mirrorPath([r.hem, r.side, r.arm, r.shoulder, r.neck]); // N → hem centre on the −x side
  const frontN = {
    id: 'frontN', label: { fr: 'Devant droit', en: 'Right front' }, material: 'main',
    segments: [
      { name: 'cf', path: [L([0, 0], [N[0], N[1]])] },
      { name: 'neck', path: [m[0]] },
      { name: 'shoulderN', path: [m[1]] },
      { name: 'armN', path: [m[2]] },
      { name: 'sideN', path: [m[3]] },
      { name: 'hem', path: [m[4]] },
    ],
  };
  const b = bodiceHalf(p, true);
  const bl = mirrorPath([b.hem, b.side, b.arm, b.shoulder, b.neck]);
  const back = {
    id: 'back', label: { fr: 'Dos', en: 'Back' }, material: 'main',
    segments: [
      { name: 'hem', path: [bl[4], b.hem] },
      { name: 'sideP', path: [b.side] },
      { name: 'armP', path: [b.arm] },
      { name: 'shoulderP', path: [b.shoulder] },
      { name: 'neck', path: [b.neck, bl[0]] },
      { name: 'shoulderN', path: [bl[1]] },
      { name: 'armN', path: [bl[2]] },
      { name: 'sideN', path: [bl[3]] },
    ],
  };
  const neckLen = pathLength(frontP.segments[4].path) * 2 + pathLength(back.segments[4].path);
  const cl = neckLen * p.collarRatio, ch = p.collarH;
  const collar = {
    id: 'collar', label: { fr: 'Col montant', en: 'Stand collar' }, material: 'main', ringLen: cl,
    segments: [
      { name: 'attach', path: [L([0, 0], [cl, 0])] },
      { name: 'endA', path: [L([cl, 0], [cl, ch])] },
      { name: 'top', path: [L([cl, ch], [0, ch])] },
      { name: 'endB', path: [L([0, ch], [0, 0])] },
    ],
  };
  const pieces = [frontN, back, frontP, collar];
  const seams = [
    { a: ['frontP.shoulderP'], b: ['back.shoulderN'] },
    { a: ['frontN.shoulderN'], b: ['back.shoulderP'] },
    { a: ['frontP.sideP'], b: ['back.sideN'] },
    { a: ['frontN.sideN'], b: ['back.sideP'] },
    { a: ['frontP.cf'], b: ['frontN.cf'], zip: true },
    { a: ['collar.endA'], b: ['collar.endB'], zip: true },
    { a: ['collar.attach'], b: ['-frontP.neck', '-back.neck', '-frontN.neck'], chain: true },
  ];
  return { p, pieces, seams };
}

// The two front halves are cut, sewn and zipped apart (that is how the vest is simulated), but for the artwork they
// make one front, like the tee's: both halves share the pattern frame (centre front at x = 0), so the front shown in
// the app is their union. Returns the pattern used for the exported metadata, and the old → new piece index map.
export function mergeVestFront(g) {
  const piece = (id) => g.pieces.find((q) => q.id === id);
  const fP = piece('frontP'), fN = piece('frontN');
  const seg = (pc, n) => pc.segments.find((s) => s.name === n).path;
  // outline: both hems, then the +x half from the side seam to the neck, then the −x half from the neck down
  const rn = (pc, suffix) => pc.segments.filter((s) => s.name !== 'hem' && s.name !== 'cf').map((s) => ({ name: s.name === 'neck' ? 'neck' + suffix : s.name, path: s.path }));
  const front = {
    id: 'front', label: { fr: 'Devant', en: 'Front' }, material: 'main',
    segments: [{ name: 'hem', path: [...seg(fN, 'hem'), ...seg(fP, 'hem')] }, ...rn(fP, 'P'), ...rn(fN, 'N')],
  };
  const pieces = [front, ...g.pieces.filter((q) => q !== fP && q !== fN)];
  const renamed = { 'frontP.neck': 'front.neckP', 'frontN.neck': 'front.neckN', 'frontP.cf': null, 'frontN.cf': null };
  const ref = (r) => {
    const neg = r.startsWith('-'), k = neg ? r.slice(1) : r;
    const v = k in renamed ? renamed[k] : k.replace(/^front[PN]\./, 'front.');
    return v && (neg ? '-' + v : v);
  };
  // the centre front zip becomes a line inside the merged piece
  let seams = g.seams.filter((s) => [...s.a, ...s.b].every((r) => ref(r) !== null)).map((s) => ({ ...s, a: s.a.map(ref), b: s.b.map(ref) }));
  // a jacket waistband is sewn to each front hem: one seam with the merged hem
  const onHem = seams.filter((s) => s.b.length === 1 && s.b[0] === 'front.hem');
  if (onHem.length > 1) {
    seams = seams.filter((s) => !onHem.includes(s));
    seams.push({ a: onHem.flatMap((s) => s.a), b: ['front.hem'], chain: true });
  }
  const index = g.pieces.map((q) => pieces.indexOf(q === fP || q === fN ? front : q));
  return { p: g.p, pieces, seams, index };
}

export function placeVest(g, pose) {
  const P = makePlacer(g, pose);
  const p = g.p;
  const neckY = pose.body.hps + (pose.lift || 0);
  return (pieceId, x, y) => {
    switch (pieceId) {
      case 'frontP': case 'frontN': return P.torso(x, y, false);
      case 'back': return P.torso(x, y, true);
      case 'collar': {
        const u = x / g.pieces.find((q) => q.id === 'collar').ringLen;
        const phi = Math.PI / 2 - u * Math.PI * 2;
        const f = Math.sin(phi);
        const drop = f > 0 ? p.neckDropFront * Math.pow(f, 1.5) : p.neckDropBack * Math.pow(-f, 1.5);
        const r0 = p.neckHalf;
        const rx = r0 + 0.2, rz = f > 0 ? r0 + 0.6 + drop * 0.3 : r0 + 0.3;
        return [rx * Math.cos(phi), neckY - drop - 0.6 + y * 0.97, -0.4 + rz * Math.sin(phi)];
      }
    }
    throw new Error('no placement for ' + pieceId);
  };
}

// quilting: horizontal channels on the body, one seam in the middle of the collar
export function quiltLines(pc, p) {
  if (pc.id === 'collar') return [p.collarH / 2];
  const out = [];
  for (let y = p.channel; y < p.length - 1.5; y += p.channel) out.push(y);
  return out;
}

// puff: the down filling swells each channel between two quilting lines (displacement along the normal, cm)
export function puffAmount(pc, p, x, y, outline) {
  const lines = [0, ...quiltLines(pc, p), pc.id === 'collar' ? p.collarH : 1e9];
  let k = 1;
  while (k < lines.length - 1 && lines[k] < y) k++;
  const y0 = lines[k - 1], y1 = Math.min(lines[k], pc.id === 'collar' ? p.collarH : p.length + 4);
  const t = Math.max(0, Math.min(1, (y - y0) / Math.max(1e-3, y1 - y0)));
  const A = pc.id === 'collar' ? 0.55 : 1.45;
  const edge = Math.min(1, distToPoly([x, y], outline) / 2.2);
  const e = edge * edge * (3 - 2 * edge);
  return A * Math.pow(Math.sin(Math.PI * t), 0.62) * (0.35 + 0.65 * e);
}

// ------------------------------------------------------------------------------------------------ tote bag
export const TOTE = { w: 38, h: 42, handleW: 2.6, handleLen: 62, handleGap: 13, insert: 2.6 };

function totePanel(id, label, p) {
  const W = p.w / 2, H = p.h, hx = p.handleGap / 2, hw = p.handleW / 2;
  return {
    id, label, material: 'main',
    segments: [
      { name: 'bottom', path: [L([-W, 0], [W, 0])] },
      { name: 'sideP', path: [L([W, 0], [W, H])] },
      { name: 'topA', path: [L([W, H], [hx + hw, H])] },
      { name: 'handleP', path: [L([hx + hw, H], [hx - hw, H])] },
      { name: 'topB', path: [L([hx - hw, H], [-hx + hw, H])] },
      { name: 'handleN', path: [L([-hx + hw, H], [-hx - hw, H])] },
      { name: 'topC', path: [L([-hx - hw, H], [-W, H])] },
      { name: 'sideN', path: [L([-W, H], [-W, 0])] },
    ],
  };
}

function handlePiece(id, label, p) {
  const w = p.handleW, l = p.handleLen;
  return {
    id, label, material: 'main',
    segments: [
      { name: 'endA', path: [L([0, 0], [w, 0])] },
      { name: 'sideP', path: [L([w, 0], [w, l])] },
      { name: 'endB', path: [L([w, l], [0, l])] },
      { name: 'sideN', path: [L([0, l], [0, 0])] },
    ],
  };
}

export function buildTote(p) {
  const pieces = [
    totePanel('front', { fr: 'Devant', en: 'Front' }, p),
    totePanel('back', { fr: 'Dos', en: 'Back' }, p),
    handlePiece('handleF', { fr: 'Anse avant', en: 'Front handle' }, p),
    handlePiece('handleB', { fr: 'Anse arrière', en: 'Back handle' }, p),
  ];
  const seams = [
    { a: ['front.sideP'], b: ['back.sideN'] },
    { a: ['front.sideN'], b: ['back.sideP'] },
    { a: ['front.bottom'], b: ['back.bottom'] },
    { a: ['handleF.endA'], b: ['front.handleP'], tack: true },
    { a: ['handleF.endB'], b: ['front.handleN'], tack: true },
    { a: ['handleB.endA'], b: ['back.handleP'], tack: true },
    { a: ['handleB.endB'], b: ['back.handleN'], tack: true },
  ];
  return { p, pieces, seams };
}

// the bag lies in the plane z ≈ 0 (front toward +z), the handles loop above it, an insert keeps it gently filled
export function placeTote(g) {
  const p = g.p;
  const hx = p.handleGap / 2;
  // handle loop: two legs and an arc, in the xy plane; tilt (rad) turns the loop around its base centre
  const loop = (s, t, tilt, z, side) => {
    const legs = (p.handleLen - Math.PI * hx) / 2;
    let cx, cy, tx, ty, psi = 0;
    if (t < legs) { cx = hx; cy = t; tx = 0; ty = 1; } else if (t > legs + Math.PI * hx) { cx = -hx; cy = p.handleLen - t; tx = 0; ty = -1; } else {
      const a = (t - legs) / hx; // 0..π
      cx = hx * Math.cos(a); cy = legs + hx * Math.sin(a); tx = -Math.sin(a); ty = Math.cos(a);
      // a flat strap cannot bend within its own plane: it twists a quarter turn over the arch
      const u = a / Math.PI, ss = (e) => e * e * (3 - 2 * e);
      psi = (Math.PI / 2) * ss(Math.min(1, Math.min(u, 1 - u) / 0.3));
    }
    // across the strap: in-plane normal (right of the tangent), turned toward z by the twist
    const off = s - p.handleW / 2;
    const c0 = Math.cos(psi), s0 = Math.sin(psi);
    let X = (cx + ty * off * c0) * side, Y = cy - tx * off * c0, Z = z + off * s0;
    const c = Math.cos(tilt), sn = Math.sin(tilt);
    return [X * c - Y * sn, p.h + 0.3 + X * sn + Y * c, Z];
  };
  return (pieceId, x, y) => {
    switch (pieceId) {
      case 'front': return [x, y, 0.35 + 0.25 * insertProfile(p, x, y) * p.insert * 4];
      case 'back': return [-x, y, -0.35 - 0.25 * insertProfile(p, -x, y) * p.insert * 4];
      case 'handleF': return loop(x, y, -0.05, 1.1, 1);
      case 'handleB': return loop(x, y, -0.09, -1.1, -1);
    }
    throw new Error('no placement for ' + pieceId);
  };
}

// 0..1 dome over the bag (the filling), 0 at the edges
export function insertProfile(p, x, y) {
  const W = p.w / 2 - 2.2, y0 = 2.2, y1 = p.h - 4.5;
  const u = x / W, v = ((y - y0) / (y1 - y0)) * 2 - 1;
  if (Math.abs(u) >= 1 || Math.abs(v) >= 1) return 0;
  const su = 1 - Math.pow(Math.abs(u), 3.5), sv = 1 - Math.pow(Math.abs(v), 3.5);
  return Math.sqrt(su * sv);
}

export function toteInside(p) {
  // a soft pillow inside the bag (both faces domed): the panels drape over it
  return (x, y, z) => Math.abs(z) < p.insert * insertProfile(p, x, y);
}

// ------------------------------------------------------------------------------------------------ cap
export const CAP = {
  a: 8.7, b: 9.9, c: 10.6, pw: 2.7, back: 1.3, brimDepth: 7.2, brimHalf: 60, archW: 3.2, archH: 4.9, strapH: 2.4,
};

// head form: horizontal cross-sections are ellipses that shrink toward the top and slide back
export function capDome(p) {
  const s = (y) => (y <= 0 ? 1 : Math.pow(Math.max(0, 1 - Math.pow(y / p.c, p.pw)), 1 / p.pw));
  const zc = (y) => -p.back * Math.pow(Math.max(0, y) / p.c, 2);
  const point = (th, y, off = 0) => {
    const k = s(y);
    // offset along the horizontal normal of the ellipse (good enough for a small offset)
    const ex = p.a * k * Math.sin(th), ez = p.b * k * Math.cos(th);
    const nx = Math.sin(th) / p.a, nz = Math.cos(th) / p.b, nl = Math.hypot(nx, nz) || 1;
    return [ex + (nx / nl) * off, y, zc(y) + ez + (nz / nl) * off];
  };
  const inside = (x, y, z) => {
    if (y > p.c + 0.01 || y < -9) return false;
    const k = s(y);
    if (k <= 0) return false;
    const X = x / (p.a * k), Z = (z - zc(y)) / (p.b * k);
    return X * X + Z * Z <= 1;
  };
  return { s, zc, point, inside };
}

// development of one gore of the dome between angles th0..th1: width w(Y) at meridian length Y
function goreTable(p, th0, th1, n = 60) {
  const D = capDome(p);
  const thc = (th0 + th1) / 2;
  const rows = [];
  let Y = 0, prev = D.point(thc, 0);
  for (let k = 0; k <= n; k++) {
    const y = (p.c * k) / n;
    const q = D.point(thc, y);
    if (k) Y += Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]);
    prev = q;
    // arc length of the cross-section between th0 and th1
    let w = 0, a = D.point(th0, y);
    for (let j = 1; j <= 24; j++) { const b = D.point(th0 + ((th1 - th0) * j) / 24, y); w += Math.hypot(b[0] - a[0], b[2] - a[2]); a = b; }
    rows.push({ y, Y, w });
  }
  // cut the panels a little tight: the structured crown is stretched taut over the form
  for (const r of rows) { r.Y *= 0.965; r.w *= 0.985; }
  return rows;
}

const deg = Math.PI / 180;
export const CAP_PANELS = [
  { id: 'panelFR', th: [0, 60], label: { fr: 'Panneau avant droit', en: 'Front right panel' } },
  { id: 'panelSR', th: [60, 120], label: { fr: 'Panneau côté droit', en: 'Right side panel' } },
  { id: 'panelBR', th: [120, 180], label: { fr: 'Panneau arrière droit', en: 'Back right panel' } },
  { id: 'panelBL', th: [-180, -120], label: { fr: 'Panneau arrière gauche', en: 'Back left panel' } },
  { id: 'panelSL', th: [-120, -60], label: { fr: 'Panneau côté gauche', en: 'Left side panel' } },
  { id: 'panelFL', th: [-60, 0], label: { fr: 'Panneau avant gauche', en: 'Front left panel' } },
];

export function buildCap(p) {
  const pieces = [], seams = [];
  const tables = {};
  for (const def of CAP_PANELS) {
    const rows = goreTable(p, def.th[0] * deg, def.th[1] * deg);
    tables[def.id] = rows;
    const top = rows[rows.length - 1].Y;
    // right side (increasing angle) from the base up to the apex, then the left side back down
    const right = [], left = [];
    for (let k = 0; k < rows.length; k++) right.push([rows[k].w / 2, rows[k].Y]);
    right[right.length - 1] = [0, top];
    for (let k = rows.length - 1; k >= 0; k--) left.push([-rows[k].w / 2, rows[k].Y]);
    left[0] = [0, top];
    const poly = (pts) => pts.slice(1).map((q, i) => L(pts[i], q));
    const w0 = rows[0].w / 2;
    const segs = [];
    // the two back panels have the half arch of the size adjuster opening at the centre back
    const archSide = def.id === 'panelBR' ? 1 : def.id === 'panelBL' ? -1 : 0;
    if (archSide) {
      const yA = p.archH;
      let kA = rows.findIndex((r) => r.Y >= yA);
      const wA = rows[kA].w / 2;
      const xa = archSide * (w0 - p.archW);
      // half arch: vertical part (strap attachment) then a curve to the centre back seam at height yA
      const archPts = [[xa, 0], [xa, p.strapH]];
      for (let j = 1; j <= 10; j++) {
        const t = j / 10;
        const ang = (t * Math.PI) / 2;
        archPts.push([xa + archSide * (Math.abs(archSide * wA - xa)) * (1 - Math.cos(ang)), p.strapH + (yA - p.strapH) * Math.sin(ang)]);
      }
      archPts[archPts.length - 1] = [archSide * wA, rows[kA].Y];
      const sideFrom = (pts, k0) => pts.slice(k0);
      if (archSide > 0) {
        segs.push({ name: 'base', path: [L([-w0, 0], [xa, 0])] });
        segs.push({ name: 'strapSide', path: [L(archPts[0], archPts[1])] });
        segs.push({ name: 'arch', path: poly(archPts.slice(1)) });
        segs.push({ name: 'right', path: poly([archPts[archPts.length - 1], ...sideFrom(right, kA + 1)]) });
        segs.push({ name: 'left', path: poly(left) });
      } else {
        const rev = archPts.slice().reverse();
        const lft = left.slice(0, left.length - kA - 1); // apex → just above the arch top
        segs.push({ name: 'base', path: [L([xa, 0], [w0, 0])] });
        segs.push({ name: 'right', path: poly(right) });
        segs.push({ name: 'left', path: poly([...lft, rev[0]]) });
        segs.push({ name: 'arch', path: poly(rev.slice(0, rev.length - 1)) });
        segs.push({ name: 'strapSide', path: [L(rev[rev.length - 2], rev[rev.length - 1])] });
      }
    } else {
      segs.push({ name: 'base', path: [L([-w0, 0], [w0, 0])] });
      segs.push({ name: 'right', path: poly(right) });
      segs.push({ name: 'left', path: poly(left) });
    }
    pieces.push({ id: def.id, label: def.label, material: 'main', th: def.th, top, segments: segs, structured: def.id.startsWith('panelF') });
  }
  // neighbouring panels: right side of a panel ↔ left side of the next one (increasing angle)
  const order = ['panelFR', 'panelSR', 'panelBR', 'panelBL', 'panelSL', 'panelFL'];
  for (let i = 0; i < 6; i++) {
    const A = order[i], B = order[(i + 1) % 6];
    seams.push({ a: [A + '.right'], b: [B + '.left'] });
  }
  // brim (visor): crescent in top view, inner edge on the base of the two front panels
  const D = capDome(p);
  const tb = p.brimHalf * deg;
  const n = 40;
  const inner = [], outer = [];
  for (let k = 0; k <= n; k++) {
    const th = -tb + (2 * tb * k) / n;
    const q = D.point(th, 0, 0.4); // just outside the head form, where the crown sits
    // a real visor is a smooth half-moon: full depth at the centre front, tapering to pointed tips
    // where it meets the crown. It points forward rather than out sideways: its wings stay within the
    // width of the crown.
    const nx0 = Math.sin(th) / p.a, nz0 = Math.cos(th) / p.b, nl0 = Math.hypot(nx0, nz0);
    const fw = 0.45, dx = (nx0 / nl0) * (1 - fw), dz = (nz0 / nl0) * (1 - fw) + fw, dl = Math.hypot(dx, dz);
    const depth = p.brimDepth * Math.pow(Math.max(0, Math.cos((Math.PI / 2) * Math.abs(th / tb))), 0.6);
    inner.push([q[0], -q[2]]);
    outer.push([q[0] + (dx / dl) * depth, -(q[2] + (dz / dl) * depth)]);
  }
  // CCW in pattern (x, −z): outer edge left → right, then the inner edge back right → left
  const poly = (pts) => pts.slice(1).map((q, i) => L(pts[i], q));
  const brim = {
    id: 'brim', label: { fr: 'Visière', en: 'Brim' }, material: 'main', thick: 2.6,
    segments: [
      { name: 'outer', path: poly(outer.slice(0, n).concat([inner[n]])) },
      { name: 'inner', path: poly(inner.slice().reverse()) },
    ],
  };
  // close the outline: outer runs from inner[0] (= outer[0], zero depth) to inner[n]
  brim.segments[0].path = poly(outer);
  pieces.push(brim);
  seams.push({ a: ['-brim.inner'], b: ['panelFL.base', 'panelFR.base'], chain: true });
  // size adjuster strap across the arch
  const brP = pieces.find((q) => q.id === 'panelBR');
  const strapLen = p.archW * 2 * 0.98;
  pieces.push({
    id: 'strap', label: { fr: 'Patte de serrage', en: 'Adjuster strap' }, material: 'main',
    segments: [
      { name: 'bottom', path: [L([0, 0], [strapLen, 0])] },
      { name: 'endA', path: [L([strapLen, 0], [strapLen, p.strapH])] },
      { name: 'top', path: [L([strapLen, p.strapH], [0, p.strapH])] },
      { name: 'endB', path: [L([0, p.strapH], [0, 0])] },
    ],
  });
  void brP;
  seams.push({ a: ['strap.endA'], b: ['panelBL.strapSide'] });
  seams.push({ a: ['strap.endB'], b: ['panelBR.strapSide'] });
  return { p, pieces, seams, tables };
}

// brim surface: slight downward tilt toward the front, curved down at the sides (pre-curved visor)
export function brimPoint(p, X, Yp) {
  const x = X, z = -Yp;
  // depth from the base ring (approx.): distance outside the ellipse along z/x
  const ang = Math.atan2(x / p.a, z / p.b);
  const D = capDome(p);
  const q = D.point(ang, 0, 0.4);
  const d = Math.max(0, Math.hypot(x - q[0], z - q[2]));
  const fx = Math.min(1, d / p.brimDepth);
  // pre-curved visor: bent side to side like a section of a cylinder (the wings come down), and tilted
  // a little downward toward the front
  // the bend starts flat at the seam (the crown sits on it without a gap) and is full at the outer edge
  const bend = fx * fx * (3 - 2 * fx);
  const y = -0.17 * d - 0.05 * x * x * bend;
  return [x, y, z];
}

export function placeCap(g) {
  const p = g.p;
  const D = capDome(p);
  return (pieceId, x, y) => {
    if (pieceId === 'brim') return brimPoint(p, x, y);
    if (pieceId === 'strap') {
      // across the opening at the centre back, on the head form
      const t = x / (p.archW * 2 * 0.98); // 0..1, from the right back panel to the left one
      const half = (p.archW / (p.a * 0.95));
      const th = Math.PI - half + t * 2 * half;
      return D.point(th, y * 0.95 + 0.05, 0.45);
    }
    const pc = g.pieces.find((q) => q.id === pieceId);
    const rows = g.tables[pieceId];
    // meridian length → height level
    let k = 1;
    while (k < rows.length - 1 && rows[k].Y < y) k++;
    const r0 = rows[k - 1], r1 = rows[k];
    const f = Math.max(0, Math.min(1, (y - r0.Y) / (r1.Y - r0.Y || 1)));
    const yy = r0.y + (r1.y - r0.y) * f, w = r0.w + (r1.w - r0.w) * f;
    const th0 = pc.th[0] * deg, th1 = pc.th[1] * deg;
    const u = w > 1e-3 ? Math.max(-1, Math.min(1, x / (w / 2))) : 0;
    const th = (th0 + th1) / 2 + (u * (th1 - th0)) / 2;
    return D.point(th, yy, 0.45);
  };
}

export { pointInPoly, densify, sub, norm, len, C };
