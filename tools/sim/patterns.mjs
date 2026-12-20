// Sewing patterns (cm). Each piece is a closed CCW boundary made of named segments, seen from the outside of the garment.
// Builders return { pieces, seams, place(pieceId, x, y), meta }.
import { L, C, add, sub, mul, norm, len, pathLength, mirrorPath } from './geom2d.mjs';

const perp = (d) => [-d[1], d[0]];

// ---------------------------------------------------------------------------------------------------------------
// bodice (front / back) half outline from the hem centre to the neck centre, x ≥ 0
function bodiceHalf(p, back) {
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

function bodicePiece(id, label, p, back) {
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
      { name: 'neck', path: [right[4], left[0]] },
      { name: 'shoulderN', path: [left[1]] },
      { name: 'armN', path: [left[2]] },
      { name: 'sideN', path: [left[3]] },
    ],
  };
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
    neckDropFront: 9.2, neckDropBack: 2.3, frontCross: 21.4, backCross: 22.3, sleeveLen: 60, bicepHalf: 18, sleeveHemHalf: 11,
    capEase: 1.0, neckRib: 2.0, ribRatio: 0.93, cuff: { len: 21, h: 6 } },
  longSleeveRelaxed: { length: 74, chestHalf: 29, hemHalf: 29, armDepth: 27, shoulderHalf: 26.5, shoulderDrop: 3.8, neckHalf: 9.6,
    neckDropFront: 9.2, neckDropBack: 2.4, frontCross: 24.6, backCross: 25.4, sleeveLen: 58, bicepHalf: 20, sleeveHemHalf: 12,
    capEase: 1.0, neckRib: 2.4, ribRatio: 0.93, cuff: { len: 22, h: 7 } },
  jersey: { length: 74, chestHalf: 20.5, hemHalf: 20.5, sidePanel: 6, armDepth: 24.5, shoulderHalf: 22.5, shoulderDrop: 4.8, neckHalf: 9,
    neckDropFront: 9.4, neckDropBack: 2.2, frontCross: 20.8, backCross: 21.6, sleeveLen: 62, bicepHalf: 16.5, sleeveHemHalf: 9.5,
    capEase: 1.0, neckRib: 1.8, ribRatio: 0.92, cuff: { len: 19, h: 5 } },
  sweat: { length: 70, chestHalf: 28.5, hemHalf: 28.5, armDepth: 26.5, shoulderHalf: 25, shoulderDrop: 4.2, neckHalf: 9.6,
    neckDropFront: 9.0, neckDropBack: 2.4, frontCross: 23.2, backCross: 24, sleeveLen: 58, bicepHalf: 20, sleeveHemHalf: 12.5,
    capEase: 1.0, neckRib: 2.8, ribRatio: 0.88, cuff: { len: 21, h: 7 }, waistband: { h: 7, ratio: 0.88 } },
};

// generic top builder: tee / long sleeve / jersey / sweatshirt
export function buildTop(p, opts = {}) {
  const pieces = [];
  const seams = [];
  const split = !!p.sidePanel;
  const front = bodicePiece('front', 'Devant', p, false);
  const back = bodicePiece('back', 'Dos', p, true);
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
  const neckF = pathLength(front.segments.find((s) => s.name === 'neck').path);
  const neckB = pathLength(back.segments.find((s) => s.name === 'neck').path);
  const ribLen = (neckF + neckB) * p.ribRatio;
  pieces.push(ribPiece('neckRib', 'Bord-côte encolure', ribLen, p.neckRib));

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
  seams.push({ a: ['neckRib.endA'], b: ['neckRib.endB'] });
  seams.push({ a: ['neckRib.attach'], b: ['-back.neck', '-front.neck'], chain: true });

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
