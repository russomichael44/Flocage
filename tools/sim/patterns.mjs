// Sewing patterns (cm). Each piece is a closed CCW boundary made of named segments, seen from the outside of the garment.
// Builders return { pieces, seams, place(pieceId, x, y), meta }.
import { L, C, add, sub, mul, norm, len, pathLength, mirrorPath, densify, distToSeg } from './geom2d.mjs';

const perp = (d) => [-d[1], d[0]];

// ---------------------------------------------------------------------------------------------------------------
// bodice (front / back) half outline from the hem centre to the neck centre, x ≥ 0
export function bodiceHalf(p, back) {
  const H = [p.neckHalf, p.length];
  const T = [p.shoulderHalf, p.length - p.shoulderDrop];
  const U = [p.chestHalf, p.length - p.armDepth];
  const hemP = [p.hemHalf, p.hemCurve || 0];
  const shoulderDir = norm(sub(H, T));
  const down = norm([shoulderDir[1], -shoulderDir[0]]); // perpendicular to the shoulder, pointing down/out… adjust sign
  const armIn = down[1] < 0 ? mul(down, -1) : down; // pointing up
  const parts = {};
  // hem (from centre to side): optional curve upward at the side (women)
  parts.hem = p.hemCurve ? C([0, 0], [p.hemHalf * 0.5, 0], [p.hemHalf * 0.85, hemP[1] * 0.6], hemP) : L([0, 0], hemP);
  // side seam: straight or waist shaped
  if (p.waistHalf && p.waistHalf !== p.chestHalf) {
    const wy = p.waistY;
    parts.side = C(hemP, [p.waistHalf + (p.hemHalf - p.waistHalf) * 0.3, wy * 0.55], [p.waistHalf, wy + (U[1] - wy) * 0.35], U);
  } else {
    parts.side = L(hemP, U);
  }
  // armhole from the underarm to the shoulder tip
  const armLen = len(sub(T, U));
  const cross = back ? p.backCross : p.frontCross;
  parts.arm = C(U, [U[0] - (U[0] - cross) * 1.2, U[1] + 0.5], add(T, mul(armIn, -armLen * (back ? 0.34 : 0.4))), T);
  parts.shoulder = L(T, H);
  // neck from the HPS to the centre
  const drop = back ? p.neckDropBack : p.neckDropFront;
  const N = [0, p.length - drop];
  if (!back && p.vneck) {
    parts.neck = C(H, add(H, mul(armIn, -drop * 0.25)), [p.neckHalf * 0.25, N[1] + drop * 0.12], N);
  } else {
    const dn = mul(armIn, -1);
    parts.neck = C(H, add(H, mul(dn, drop * (back ? 0.45 : 0.55))), [p.neckHalf * 0.5, N[1]], N);
  }
  return parts;
}

// splitNeck: the neckline is two segments, from each shoulder to the centre (a hood is sewn on each half)
function bodicePiece(id, label, p, back, splitNeck = false) {
  const h = bodiceHalf(p, back);
  const right = [h.hem, h.side, h.arm, h.shoulder, h.neck];
  const left = mirrorPath(right); // neck centre → hem centre on the −x side
  const hemFull = [left[4], right[0]];
  return {
    id, label, material: 'main',
    segments: [
      { name: 'hem', path: hemFull },
      { name: 'sideP', path: [right[1]] },
      { name: 'armP', path: [right[2]] },
      { name: 'shoulderP', path: [right[3]] },
      ...(splitNeck ? [{ name: 'neckP', path: [right[4]] }, { name: 'neckN', path: [left[0]] }] : [{ name: 'neck', path: [right[4], left[0]] }]),
      { name: 'shoulderN', path: [left[1]] },
      { name: 'armN', path: [left[2]] },
      { name: 'sideN', path: [left[3]] },
    ],
  };
}

// cubic split (de Casteljau) at t: returns the first part
function splitCubic(part, t) {
  const l = (p, q) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const ab = l(part.a, part.b), bc = l(part.b, part.c), cd = l(part.c, part.d);
  const abc = l(ab, bc), bcd = l(bc, cd), m = l(abc, bcd);
  return [C(part.a, ab, abc, m), C(m, bcd, cd, part.d)];
}

// polo front: the neckline is interrupted by the placket opening (a notch at the centre front)
function poloFrontPiece(p) {
  const h = bodiceHalf(p, false);
  const pw = p.placket.w / 2, pl = p.placket.len;
  // neck part from the HPS to the placket edge
  let lo = 0, hi = 1;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; const x = (h.neck.b ? C(h.neck.a, h.neck.b, h.neck.c, h.neck.d) : h.neck); const q = cubicAt(x, m); if (q[0] > pw) lo = m; else hi = m; }
  const [neckPart] = splitCubic(h.neck, (lo + hi) / 2);
  const top = neckPart.d; // [pw, yTop]
  const yB = top[1] - pl;
  const right = [h.hem, h.side, h.arm, h.shoulder, neckPart];
  const left = mirrorPath(right);
  return {
    id: 'front', label: { fr: 'Devant', en: 'Front' }, material: 'main', placketTop: top[1], placketBottom: yB,
    segments: [
      { name: 'hem', path: [left[4], right[0]] },
      { name: 'sideP', path: [right[1]] },
      { name: 'armP', path: [right[2]] },
      { name: 'shoulderP', path: [right[3]] },
      { name: 'neckP', path: [right[4]] },
      { name: 'notchP', path: [L(top, [pw, yB])] },
      { name: 'notchB', path: [L([pw, yB], [-pw, yB])] },
      { name: 'notchN', path: [L([-pw, yB], [-pw, top[1]])] },
      { name: 'neckN', path: [left[0]] },
      { name: 'shoulderN', path: [left[1]] },
      { name: 'armN', path: [left[2]] },
      { name: 'sideN', path: [left[3]] },
    ],
  };
}
const cubicAt = (c, t) => { const u = 1 - t; return [u * u * u * c.a[0] + 3 * u * u * t * c.b[0] + 3 * u * t * t * c.c[0] + t * t * t * c.d[0], u * u * u * c.a[1] + 3 * u * u * t * c.b[1] + 3 * u * t * t * c.c[1] + t * t * t * c.d[1]]; };

function placketPiece(p) {
  const pw = p.placket.w / 2, pl = p.placket.len;
  return {
    id: 'placket', label: { fr: 'Patte de boutonnage', en: 'Button placket' }, material: 'main',
    segments: [
      { name: 'bottom', path: [L([-pw, 0], [pw, 0])] },
      { name: 'sideP', path: [L([pw, 0], [pw, pl])] },
      // split at the centre front: the collar stand starts and ends there (both collar points meet over the buttons)
      { name: 'topP', path: [L([pw, pl], [0, pl])] },
      { name: 'topN', path: [L([0, pl], [-pw, pl])] },
      { name: 'sideN', path: [L([-pw, pl], [-pw, 0])] },
    ],
  };
}

// polo collar: a stand sewn to the neckline and a fall sewn on top of the stand, folded down over it.
// The fall is a curved strip whose outer edge is longer than the fold. It spreads more at the sides, where it
// lies almost flat on the shoulders, than at the front and back, where it hangs against the chest and the back.
// hpsU: position of the shoulder seams along the stand (0..1 from the centre front)
function collarPieces(len, c, hpsU = 0.28) {
  const stand = {
    id: 'collarStand', label: { fr: 'Pied de col', en: 'Collar stand' }, material: 'rib', ringLen: len,
    segments: [
      { name: 'attach', path: [L([0, 0], [len, 0])] },
      { name: 'endA', path: [L([len, 0], [len, c.stand])] },
      { name: 'fold', path: [L([len, c.stand], [0, c.stand])] },
      { name: 'endB', path: [L([0, c.stand], [0, 0])] },
    ],
  };
  const sig = 0.12;
  const bump = (u) => Math.exp(-(((u - hpsU) / sig) ** 2)) + Math.exp(-(((u - 1 + hpsU) / sig) ** 2));
  const flare = (u) => c.flare + ((c.flareSide ?? c.flare) - c.flare) * bump(u);
  const kap = (u) => (flare(u) - 1) / c.fall; // curvature of the fold line
  // walk along the fold line (arc length s), turning left by the local curvature
  const N = 48, ds = len / N, sub = 8;
  let Phi = 0;
  for (let k = 0; k < N * sub; k++) Phi += kap((k + 0.5) / (N * sub)) * (ds / sub);
  let phi = Math.PI - Phi / 2, P = [0, 0];
  const inner = [{ p: P.slice(), phi }];
  for (let k = 0; k < N; k++) {
    for (let j = 0; j < sub; j++) {
      const u = (k * sub + j + 0.5) / (N * sub);
      const h = ds / sub, ph = phi + kap(u) * h / 2;
      P = [P[0] + Math.cos(ph) * h, P[1] + Math.sin(ph) * h];
      phi += kap(u) * h;
    }
    inner.push({ p: P.slice(), phi });
  }
  // centre the piece on x = 0
  const cx = (inner[0].p[0] + inner[N].p[0]) / 2, cy = Math.min(...inner.map((q) => q.p[1]));
  for (const q of inner) { q.p[0] -= cx; q.p[1] -= cy; }
  const nrm = (ph) => [Math.sin(ph), -Math.cos(ph)]; // outward (right of the walking direction)
  const tan = (ph) => [Math.cos(ph), Math.sin(ph)];
  const outer = inner.map((q, k) => ({ p: add(q.p, mul(nrm(q.phi), c.fall)), phi: q.phi, f: flare(k / N) }));
  const hermite = (A, B, la, lb) => C(A.p, add(A.p, mul(tan(A.phi), la / 3)), sub2(B.p, mul(tan(B.phi), lb / 3)), B.p);
  const sub2 = (u, v) => [u[0] - v[0], u[1] - v[1]];
  const innerPath = [], outerPath = [];
  for (let k = 0; k < N; k++) {
    innerPath.push(hermite(inner[k], inner[k + 1], ds, ds));
    outerPath.push(hermite(outer[k], outer[k + 1], ds * outer[k].f, ds * outer[k + 1].f));
  }
  // pointed tips: the outer edge runs on past both ends
  const t0 = add(outer[0].p, mul(tan(outer[0].phi), -c.tip)), t1 = add(outer[N].p, mul(tan(outer[N].phi), c.tip));
  const rev = (path) => path.slice().reverse().map((q) => C(q.d, q.c, q.b, q.a));
  const fall = {
    id: 'collar', label: { fr: 'Col', en: 'Collar' }, material: 'rib', foldLen: len, fallW: c.fall,
    foldPts: inner.map((q) => q.p.map((v) => +v.toFixed(4))),
    segments: [
      { name: 'outer', path: [L(t0, outer[0].p), ...outerPath, L(outer[N].p, t1)] },
      { name: 'endA', path: [L(t1, inner[N].p)] },
      { name: 'inner', path: rev(innerPath) },
      { name: 'endB', path: [L(inner[0].p, t0)] },
    ],
  };
  return [stand, fall];
}

// (u along the fold 0..1, distance from the fold) of a point of the collar fall
export function collarCoords(fa, x, y) {
  const P = fa.foldPts;
  let best = Infinity, bu = 0;
  for (let k = 0; k < P.length - 1; k++) {
    const a = P[k], b = P[k + 1], ab = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ab[0] + (y - a[1]) * ab[1]) / (ab[0] * ab[0] + ab[1] * ab[1])));
    const d = Math.hypot(x - a[0] - ab[0] * t, y - a[1] - ab[1] * t);
    if (d < best) { best = d; bu = (k + t) / (P.length - 1); }
  }
  return { u: bu, d: best };
}

// split bodice (sport jersey): narrower front/back + a side panel (mesh) from the underarm to the hem
function sidePanel(id, label, p) {
  const w = p.sidePanel; // half width of the panel at the chest (each side of the seam line)
  const hgt = p.length - p.armDepth;
  return {
    id, label, material: 'mesh',
    segments: [
      { name: 'hem', path: [L([-w, 0], [w, 0])] },
      { name: 'sideP', path: [L([w, 0], [0.6, hgt])] },
      { name: 'top', path: [L([0.6, hgt], [-0.6, hgt])] },
      { name: 'sideN', path: [L([-0.6, hgt], [-w, 0])] },
    ],
  };
}

function capPath(p, capH) {
  const yB = p.sleeveLen - capH;
  const B = [p.bicepHalf, yB];
  const top = [0, p.sleeveLen];
  // two cubic parts for a natural S-shaped sleeve cap
  const mid = [p.bicepHalf * 0.52, yB + capH * 0.62];
  const tMid = norm([-1, 0.95]);
  const a = C(B, [B[0] - p.bicepHalf * 0.22, yB + capH * 0.02], add(mid, mul(tMid, -capH * 0.28)), mid);
  const b = C(mid, add(mid, mul(tMid, capH * 0.3)), [p.bicepHalf * 0.2, p.sleeveLen], top);
  return [a, b];
}

function sleevePiece(id, label, p, targetCap) {
  // find the cap height so that the cap length matches the armhole (+ ease)
  let lo = 2, hi = p.sleeveLen * 0.9, capH = 10;
  for (let it = 0; it < 40; it++) {
    capH = (lo + hi) / 2;
    const l = pathLength(capPath(p, capH)) * 2;
    if (l < targetCap) lo = capH; else hi = capH;
  }
  const cap = capPath(p, capH);
  const yB = p.sleeveLen - capH;
  const capN = mirrorPath(cap);
  const hemHalf = p.sleeveHemHalf;
  const under = p.sleeveLen > 40
    ? C([hemHalf, 0], [hemHalf + (p.bicepHalf - hemHalf) * 0.35, yB * 0.4], [p.bicepHalf, yB * 0.7], [p.bicepHalf, yB])
    : L([hemHalf, 0], [p.bicepHalf, yB]);
  const underN = mirrorPath([under]);
  return {
    id, label, material: 'main', capH,
    segments: [
      { name: 'hem', path: [L([-hemHalf, 0], [hemHalf, 0])] },
      { name: 'underP', path: [under] },
      { name: 'capP', path: cap },
      { name: 'capN', path: capN },
      { name: 'underN', path: underN },
    ],
  };
}

// hood: two side pieces sewn together along the crown (from the back of the neck over the head to the front),
// the bottom edge of each sewn to half of the neckline, from the centre front to the centre back. The front edge
// is a hemmed opening. Left piece (worn on +x) seen from outside: x from the front edge (0) to the back, y up.
function hoodPieces(p, neckHalfLen) {
  const c = p.hood, H = c.h, rise = c.rise;
  const neckPath = (W) => C([0, 0], [W * 0.4, -0.8], [W * 0.78, rise * 0.25], [W, rise]);
  let lo = 5, hi = 60;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (pathLength([neckPath(m)]) < neckHalfLen) lo = m; else hi = m; }
  const W = (lo + hi) / 2;
  const herm = (A, ta, D, td) => { const l = len(sub(D, A)); return C(A, add(A, mul(norm(ta), l / 3)), sub(D, mul(norm(td), l / 3)), D); };
  const B = [W, rise], K1 = [W + c.back, rise + 12], K2 = [W * 0.52, H], T = [0.6, H - 2.6];
  const crown = [herm(B, [0.45, 1], K1, [0, 1]), herm(K1, [0, 1], K2, [-1, 0]), herm(K2, [-1, 0], T, [-0.55, -1])];
  const right = [neckPath(W), ...crown, L(T, [0, 0])];
  const m = mirrorPath(right); // front edge, crown (top → back), neck (back → front) on the −x side
  const crownPts = densify(crown, 24);
  const common = { material: 'main', hoodW: W, crownPts };
  return [
    { id: 'hoodP', label: { fr: 'Capuche gauche', en: 'Hood left' }, ...common,
      segments: [{ name: 'neck', path: [right[0]] }, { name: 'crown', path: crown }, { name: 'hem', path: [right[4]] }] },
    { id: 'hoodN', label: { fr: 'Capuche droite', en: 'Hood right' }, ...common,
      segments: [{ name: 'hem', path: [m[0]] }, { name: 'crown', path: [m[1], m[2], m[3]] }, { name: 'neck', path: [m[4]] }] },
  ];
}

function ribPiece(id, label, length, width, material = 'rib') {
  return {
    id, label, material, ribLen: length, ringLen: length,
    segments: [
      { name: 'attach', path: [L([0, 0], [length, 0])] },
      { name: 'endA', path: [L([length, 0], [length, width])] },
      { name: 'free', path: [L([length, width], [0, width])] },
      { name: 'endB', path: [L([0, width], [0, 0])] },
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// placement helpers (initial 3D arrangement around the collision body)

function ellipseA(circ, b) {
  // semi axis a such that the ellipse (a, b) has the given circumference (Ramanujan), bisection
  let lo = 0.1, hi = circ;
  for (let i = 0; i < 60; i++) {
    const a = (lo + hi) / 2;
    const c = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
    if (c < circ) lo = a; else hi = a;
  }
  return (lo + hi) / 2;
}

export function makePlacer(g, pose) {
  const body = pose.body;
  const hps = body.hps;
  const yOff = hps - g.p.length + (pose.lift || 0); // garment hps on the body hps
  const B = pose.torsoDepth; // half depth of the initial cylinder
  const W = g.p.chestHalf + (g.p.sidePanel ? g.p.sidePanel * 0.8 : 0);
  const A = ellipseA(4 * W, B);
  const torso = (x, y, back) => {
    const t = Math.max(-1.25, Math.min(1.25, x / W));
    const phi = (t * Math.PI) / 2;
    const yy = y + yOff;
    // squeeze toward the shoulders so the shoulder seams start closer
    const sq = 1 - (pose.shoulderSqueeze ?? 0.45) * Math.max(0, Math.min(1, (y - (g.p.length - g.p.armDepth)) / g.p.armDepth));
    const xx = A * Math.sin(phi) * (back ? -1 : 1);
    const zz = B * Math.cos(phi) * sq * (back ? -1 : 1);
    return [xx, yy, zz + (pose.zOff || 0)];
  };
  const armAngle = ((pose.armAngle ?? 50) * Math.PI) / 180;
  const sleeve = (x, y, s, piece) => {
    const r = (g.p.bicepHalf * 2) / (2 * Math.PI) * (pose.sleeveRadiusScale ?? 1.0);
    const J = [s * (body.shoulderJoint[0] + (pose.sleeveOut ?? 0.5)), body.shoulderJoint[1] + 0.5, body.shoulderJoint[2]];
    const d = [s * Math.cos(armAngle), -Math.sin(armAngle), 0];
    const u = [s * Math.sin(armAngle), Math.cos(armAngle), 0];
    const f = [0, 0, 1];
    const capTop = g.p.sleeveLen;
    const along = capTop - y + (pose.sleeveStart ?? 1.5);
    const theta = -s * x / r; // outward normals: on the +X arm the pattern's +x half goes to the back
    const c = Math.cos(theta), sn = Math.sin(theta);
    const zsq = pose.sleeveFlat ?? 1;
    return [J[0] + d[0] * along + r * (u[0] * c), J[1] + d[1] * along + r * (u[1] * c), J[2] + r * sn * zsq];
  };
  const rib = (x, y, ringLen, ringY, rx, rz, zc) => {
    const psi = -(x / ringLen) * Math.PI * 2; // +X → back → −X → front (outward normals)
    return [rx * Math.cos(psi), ringY + y * 0.6, zc + rz * Math.sin(psi)];
  };
  return { torso, sleeve, rib, yOff, A, B };
}

// ---------------------------------------------------------------------------------------------------------------
export const SIZES = {
  // men's regular crew neck tee (size L)
  tee: { length: 73, chestHalf: 26.5, hemHalf: 26.5, armDepth: 25, shoulderHalf: 23.5, shoulderDrop: 4.6, neckHalf: 9.2,
    neckDropFront: 9.6, neckDropBack: 2.3, frontCross: 21.4, backCross: 22.3, sleeveLen: 22, bicepHalf: 18.4, sleeveHemHalf: 16.8,
    capEase: 1.0, neckRib: 2.0, ribRatio: 0.93 },
  teeWomen: { length: 66, chestHalf: 23, hemHalf: 23.8, waistHalf: 21.4, waistY: 26, armDepth: 21.5, shoulderHalf: 20.2, shoulderDrop: 4.4, neckHalf: 8.6,
    neckDropFront: 9.5, neckDropBack: 2.2, frontCross: 18.6, backCross: 19.2, sleeveLen: 16, bicepHalf: 15.5, sleeveHemHalf: 14.6,
    capEase: 1.0, neckRib: 1.6, ribRatio: 0.93, hemCurve: 0 },
  teeOversize: { length: 76, chestHalf: 30, hemHalf: 30, armDepth: 28.5, shoulderHalf: 29, shoulderDrop: 3.6, neckHalf: 9.8,
    neckDropFront: 9.2, neckDropBack: 2.4, frontCross: 27.2, backCross: 27.8, sleeveLen: 25, bicepHalf: 21.5, sleeveHemHalf: 20,
    capEase: 1.0, neckRib: 2.6, ribRatio: 0.93 },
  teeV: { length: 73, chestHalf: 26.5, hemHalf: 26.5, armDepth: 25, shoulderHalf: 23.5, shoulderDrop: 4.6, neckHalf: 9.6,
    neckDropFront: 17, neckDropBack: 2.3, frontCross: 21.4, backCross: 22.3, sleeveLen: 22, bicepHalf: 18.4, sleeveHemHalf: 16.8,
    capEase: 1.0, neckRib: 1.8, ribRatio: 0.92, vneck: true },
  longSleeve: { length: 72, chestHalf: 26.5, hemHalf: 26.5, armDepth: 25, shoulderHalf: 23.2, shoulderDrop: 4.6, neckHalf: 9.2,
    neckDropFront: 9.2, neckDropBack: 2.3, frontCross: 21.4, backCross: 22.3, sleeveLen: 49, bicepHalf: 18, sleeveHemHalf: 11,
    capEase: 1.0, neckRib: 2.0, ribRatio: 0.93, cuff: { len: 21, h: 6 } },
  longSleeveRelaxed: { length: 74, chestHalf: 29, hemHalf: 29, armDepth: 27, shoulderHalf: 26.5, shoulderDrop: 3.8, neckHalf: 9.6,
    neckDropFront: 9.2, neckDropBack: 2.4, frontCross: 24.6, backCross: 25.4, sleeveLen: 58, bicepHalf: 20, sleeveHemHalf: 12,
    capEase: 1.0, neckRib: 2.4, ribRatio: 0.93, cuff: { len: 22, h: 7 } },
  jersey: { length: 74, chestHalf: 20.5, hemHalf: 20.5, sidePanel: 6, armDepth: 24.5, shoulderHalf: 22.5, shoulderDrop: 4.8, neckHalf: 9,
    neckDropFront: 9.4, neckDropBack: 2.2, frontCross: 20.8, backCross: 21.6, sleeveLen: 62, bicepHalf: 16.5, sleeveHemHalf: 9.5,
    capEase: 1.0, neckRib: 1.8, ribRatio: 0.92, cuff: { len: 19, h: 5 } },
  polo: { length: 74, chestHalf: 27, hemHalf: 27, armDepth: 25, shoulderHalf: 23.2, shoulderDrop: 4.6, neckHalf: 9.3,
    neckDropFront: 8.0, neckDropBack: 2.2, frontCross: 21.6, backCross: 22.4, sleeveLen: 23, bicepHalf: 18.6, sleeveHemHalf: 17.2,
    capEase: 1.0, cuff: { len: 31.6, h: 2.6 }, placket: { w: 3.2, len: 15 }, collar: { stand: 2.8, fall: 4.0, flare: 1.12, flareSide: 1.5, ratio: 0.97, tip: 1.4 } },
  poloLong: { length: 74, chestHalf: 27, hemHalf: 27, armDepth: 25, shoulderHalf: 23.2, shoulderDrop: 4.6, neckHalf: 9.3,
    neckDropFront: 8.0, neckDropBack: 2.2, frontCross: 21.6, backCross: 22.4, sleeveLen: 49, bicepHalf: 18.2, sleeveHemHalf: 11,
    capEase: 1.0, cuff: { len: 21, h: 6 }, placket: { w: 3.2, len: 15 }, collar: { stand: 2.8, fall: 4.0, flare: 1.12, flareSide: 1.5, ratio: 0.97, tip: 1.4 } },
  // oversized hoodie: dropped shoulders, fleece, two-piece hood, kangaroo pocket, rib cuffs and waistband
  hoodie: { length: 70, chestHalf: 30, hemHalf: 30, armDepth: 27.5, shoulderHalf: 27, shoulderDrop: 4.0, neckHalf: 10,
    neckDropFront: 9.5, neckDropBack: 2.5, frontCross: 25.4, backCross: 26.2, sleeveLen: 47, bicepHalf: 21, sleeveHemHalf: 13,
    capEase: 1.0, cuff: { len: 21, h: 7 }, waistband: { h: 7, ratio: 0.86 },
    hood: { h: 35, back: 2.6, rise: 4, ratio: 1.0, side: 9.8, front: 10 },
    pocket: { top: 21, topHalf: 10.5, sideHalf: 15.5, openTo: 9, bottom: 0.8 } },
  sweat: { length: 70, chestHalf: 28.5, hemHalf: 28.5, armDepth: 26.5, shoulderHalf: 25, shoulderDrop: 4.2, neckHalf: 9.6,
    neckDropFront: 9.0, neckDropBack: 2.4, frontCross: 23.2, backCross: 24, sleeveLen: 58, bicepHalf: 20, sleeveHemHalf: 12.5,
    capEase: 1.0, neckRib: 2.8, ribRatio: 0.88, cuff: { len: 21, h: 7 }, waistband: { h: 7, ratio: 0.88 } },
};

// generic top builder: tee / long sleeve / jersey / sweatshirt
export function buildTop(p, opts = {}) {
  const pieces = [];
  const seams = [];
  const split = !!p.sidePanel;
  const front = p.placket ? poloFrontPiece(p) : bodicePiece('front', 'Devant', p, false, !!p.hood);
  const back = bodicePiece('back', 'Dos', p, true, !!p.hood);
  pieces.push(front, back);
  // armhole lengths for the sleeve cap
  const armF = pathLength(front.segments.find((s) => s.name === 'armP').path);
  const armB = pathLength(back.segments.find((s) => s.name === 'armP').path);
  let extraArm = 0;
  if (split) {
    const sp = sidePanel('sideP', 'Côté gauche', p), sn = sidePanel('sideN', 'Côté droit', p);
    pieces.push(sp, sn);
    extraArm = 0;
  }
  const target = (armF + armB + extraArm) * p.capEase;
  const slP = sleevePiece('sleeveP', 'Manche gauche', p, target);
  const slN = sleevePiece('sleeveN', 'Manche droite', p, target);
  pieces.push(slP, slN);
  const segLenOf = (pc, n) => pathLength(pc.segments.find((s) => s.name === n).path);
  if (p.placket) {
    pieces.push(placketPiece(p));
    const neckLen = segLenOf(front, 'neckP') + segLenOf(front, 'neckN') + segLenOf(back, 'neck') + p.placket.w;
    const hpsU = (p.placket.w / 2 + segLenOf(front, 'neckP')) / neckLen;
    pieces.push(...collarPieces(neckLen * p.collar.ratio, p.collar, hpsU));
  } else if (p.hood) {
    pieces.push(...hoodPieces(p, (segLenOf(front, 'neckP') + segLenOf(back, 'neckP')) * p.hood.ratio));
  } else {
    const ribLen = (segLenOf(front, 'neck') + segLenOf(back, 'neck')) * p.ribRatio;
    pieces.push(ribPiece('neckRib', 'Bord-côte encolure', ribLen, p.neckRib));
  }

  seams.push({ a: ['front.shoulderP'], b: ['back.shoulderN'] });
  seams.push({ a: ['front.shoulderN'], b: ['back.shoulderP'] });
  if (split) {
    seams.push({ a: ['front.sideP'], b: ['sideP.sideN'] });
    seams.push({ a: ['sideP.sideP'], b: ['back.sideN'] });
    seams.push({ a: ['front.sideN'], b: ['sideN.sideP'] });
    seams.push({ a: ['sideN.sideN'], b: ['back.sideP'] });
  } else {
    seams.push({ a: ['front.sideP'], b: ['back.sideN'] });
    seams.push({ a: ['front.sideN'], b: ['back.sideP'] });
  }
  {
    // the +X sleeve has its pattern +x half at the back, the −X sleeve at the front
    seams.push({ a: ['sleeveP.capP'], b: ['back.armN'] });
    seams.push({ a: ['sleeveP.capN'], b: ['front.armP'] });
    seams.push({ a: ['sleeveN.capP'], b: ['front.armN'] });
    seams.push({ a: ['sleeveN.capN'], b: ['back.armP'] });
  }
  seams.push({ a: ['sleeveP.underP'], b: ['sleeveP.underN'] });
  seams.push({ a: ['sleeveN.underP'], b: ['sleeveN.underN'] });
  if (p.placket) {
    seams.push({ a: ['placket.sideP'], b: ['front.notchP'] });
    seams.push({ a: ['placket.sideN'], b: ['front.notchN'] });
    seams.push({ a: ['placket.bottom'], b: ['front.notchB'] });
    // the collar goes all around (top button done up): it starts at the centre front of the placket,
    // runs along the neckline and closes back at the centre front, so both collar points are symmetric
    seams.push({ a: ['collarStand.attach'], b: ['-placket.topP', '-front.neckP', '-back.neck', '-front.neckN', '-placket.topN'], chain: true });
    seams.push({ a: ['collarStand.endA'], b: ['collarStand.endB'] });
    seams.push({ a: ['collar.inner'], b: ['collarStand.fold'], fold: true });
  } else if (p.hood) {
    // each hood half from the centre front to the centre back (the back is turned: its pattern −x half is on +X)
    seams.push({ a: ['hoodP.neck'], b: ['-front.neckP', '-back.neckN'], chain: true });
    seams.push({ a: ['hoodN.neck'], b: ['-back.neckP', '-front.neckN'], chain: true });
    seams.push({ a: ['hoodP.crown'], b: ['hoodN.crown'] });
  } else {
    seams.push({ a: ['neckRib.endA'], b: ['neckRib.endB'] });
    seams.push({ a: ['neckRib.attach'], b: ['-back.neck', '-front.neck'], chain: true });
  }

  if (p.cuff) {
    const cuffLen = p.cuff.len;
    pieces.push(ribPiece('cuffP', 'Poignet gauche', cuffLen, p.cuff.h));
    pieces.push(ribPiece('cuffN', 'Poignet droit', cuffLen, p.cuff.h));
    seams.push({ a: ['cuffP.endA'], b: ['cuffP.endB'] });
    seams.push({ a: ['cuffN.endA'], b: ['cuffN.endB'] });
    seams.push({ a: ['cuffP.attach'], b: ['sleeveP.hem'], ring: true });
    seams.push({ a: ['cuffN.attach'], b: ['sleeveN.hem'], ring: true });
  }
  if (p.waistband) {
    const hemLen = 4 * p.hemHalf + (split ? 4 * p.sidePanel : 0);
    pieces.push(ribPiece('waistband', 'Bord-côte bas', hemLen * p.waistband.ratio, p.waistband.h));
    seams.push({ a: ['waistband.endA'], b: ['waistband.endB'] });
    seams.push({ a: ['waistband.attach'], b: split ? ['-front.hem', '-sideN.hem', '-back.hem', '-sideP.hem'] : ['-front.hem', '-back.hem'], chain: true });
  }
  return { p, pieces, seams };
}

export function placeTop(g, pose) {
  const P = makePlacer(g, pose);
  const p = g.p;
  const neckY = pose.body.hps + (pose.lift || 0);
  return (pieceId, x, y) => {
    switch (pieceId) {
      case 'front': return P.torso(x, y, false);
      case 'back': return P.torso(x, y, true);
      case 'sideP': case 'sideN': {
        const s = pieceId === 'sideP' ? 1 : -1;
        const q = P.torso(s * (p.chestHalf + p.sidePanel * 0.8), y, false);
        return [q[0] + 1.2 * s, q[1], -x * s * 0.9];
      }
      case 'sleeveP': return P.sleeve(x, y, 1);
      case 'sleeveN': return P.sleeve(x, y, -1);
      case 'placket': {
        const fr = g.pieces.find((pc) => pc.id === 'front');
        const q = P.torso(x, fr.placketBottom + y, false);
        return [q[0], q[1], q[2] + 0.25];
      }
      case 'collarStand': case 'collar': {
        const st = g.pieces.find((pc) => pc.id === 'collarStand');
        const Lc = st.ringLen;
        const r0 = p.neckHalf + 0.4;
        let u, d = 0, up;
        if (pieceId === 'collarStand') { u = x / Lc; up = y; } else {
          const fa = g.pieces.find((pc) => pc.id === 'collar');
          ({ u, d } = collarCoords(fa, x, y));
          up = p.collar.stand;
        }
        const phi = Math.PI / 2 - u * Math.PI * 2;
        // follow the neckline: lower and further forward at the front
        const f = Math.sin(phi);
        const drop = f > 0 ? p.neckDropFront * Math.pow(f, 1.5) : p.neckDropBack * Math.pow(-f, 1.5);
        const rx = r0 + 0.3, rz = f > 0 ? r0 + 0.8 + drop * 0.3 : r0 + 0.5;
        // the fall starts folded tight over the stand
        const out = pieceId === 'collar' ? 0.5 + d * 0.3 : 0;
        const yy = neckY - drop - 0.8 + up * 0.95 + (pieceId === 'collar' ? 0.2 - d * 0.92 : 0);
        return [(rx + out) * Math.cos(phi), yy, -0.4 + (rz + out) * Math.sin(phi)];
      }
      case 'hoodP': case 'hoodN': {
        // the bottom follows the neckline (front → side → back), higher up the hood stands up on each side of the
        // head, closing toward the crown seam (the simulation then pushes it down onto the back)
        const sgn = pieceId === 'hoodP' ? 1 : -1;
        const pc = g.pieces.find((q) => q.id === pieceId);
        const u = sgn * x, c = p.hood;
        const fr = Math.min(1, Math.max(0, u / pc.hoodW));
        const phi = Math.PI / 2 - fr * Math.PI;
        const f = Math.sin(phi);
        const drop = f > 0 ? p.neckDropFront * Math.pow(f, 1.5) : p.neckDropBack * Math.pow(-f, 1.5);
        const r0 = p.neckHalf;
        const ring = [sgn * (r0 + 0.3) * Math.cos(phi), neckY - drop + y, -0.4 + (f > 0 ? r0 + 0.8 + drop * 0.3 : r0 + 0.5) * Math.sin(phi)];
        let d = Infinity;
        for (let k = 1; k < pc.crownPts.length; k++) d = Math.min(d, distToSeg([u, y], pc.crownPts[k - 1], pc.crownPts[k]));
        const t = Math.min(1, d / 7), taper = t * t * (3 - 2 * t);
        const side = [sgn * c.side * taper, neckY - p.neckDropFront + y, c.front - u];
        const w0 = Math.min(1, Math.max(0, (y - 1) / 9)), w = w0 * w0 * (3 - 2 * w0);
        return [ring[0] + (side[0] - ring[0]) * w, ring[1] + (side[1] - ring[1]) * w, ring[2] + (side[2] - ring[2]) * w];
      }
      case 'neckRib': {
        const L = g.pieces.find((pc) => pc.id === 'neckRib').ribLen;
        return P.rib(x, y, L, neckY - 3, p.neckHalf + 0.6, p.neckHalf + 1.2, -0.5);
      }
      case 'cuffP': case 'cuffN': {
        const s = pieceId === 'cuffP' ? 1 : -1;
        const pc = g.pieces.find((q) => q.id === pieceId);
        const r = pc.ringLen / (2 * Math.PI) + 0.4;
        const armAngle = ((pose.armAngle ?? 50) * Math.PI) / 180;
        const body = pose.body;
        const d = [s * Math.cos(armAngle), -Math.sin(armAngle), 0];
        const u = [s * Math.sin(armAngle), Math.cos(armAngle), 0];
        const J = [s * (body.shoulderJoint[0] + (pose.sleeveOut ?? 0.5)), body.shoulderJoint[1] + 0.5, 0];
        const along = p.sleeveLen + (pose.sleeveStart ?? 1.5) + y;
        const th = s > 0 ? -Math.PI + (x / pc.ringLen) * Math.PI * 2 : Math.PI - (x / pc.ringLen) * Math.PI * 2;
        const zsq = pose.sleeveFlat ?? 1;
        return [J[0] + d[0] * along + r * u[0] * Math.cos(th), J[1] + d[1] * along + r * u[1] * Math.cos(th), body.shoulderJoint[2] + r * Math.sin(th) * zsq];
      }
      case 'waistband': {
        const pc = g.pieces.find((q) => q.id === 'waistband');
        const psi = (x / pc.ringLen) * Math.PI * 2;
        const rx = P.A * 0.96, rz = P.B * 0.96;
        return [rx * Math.cos(psi), P.yOff - y, rz * Math.sin(psi) + (pose.zOff || 0)];
      }
    }
    throw new Error('no placement for ' + pieceId);
  };
}

export { perp };
