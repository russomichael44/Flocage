// Zipped jacket: two fronts closed by a centre front zip, raglan sleeves cut in two halves (seam along the top of
// the arm), stand collar, rib cuffs and a rib waistband open at the centre front (the zip runs through it).
import { L, C, add, sub, mul, norm, len, pathLength, mirrorPath, densify } from './geom2d.mjs';
import { makePlacer } from './patterns.mjs';

export const JACKET = {
  length: 64, chestHalf: 28.5, hemHalf: 27.5, armDepth: 25.5, shoulderHalf: 23.4, shoulderDrop: 4.6, neckHalf: 9.2,
  neckDropFront: 7.6, neckDropBack: 2.3,
  // sleeve: from the shoulder point to the cuff seam along the top of the arm; widths are per half sleeve
  sleeveLen: 58, bicepHalf: 20, sleeveHemHalf: 12, raglanNeckF: 3.6, raglanNeckB: 3.0, shoulderTilt: 16,
  collarH: 6.5, collarRatio: 0.96,
  cuff: { len: 21, h: 6 }, waistband: { h: 6, ratio: 0.9 },
  // slanted welt pockets: centre, length, welt width, angle from horizontal (top toward the centre front)
  pocket: { cx: 16, cy: 15, len: 15, w: 1.6, angle: 74 },
};

function splitAt(part, t) {
  const l = (p, q) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const ab = l(part.a, part.b), bc = l(part.b, part.c), cd = l(part.c, part.d);
  const abc = l(ab, bc), bcd = l(bc, cd), m = l(abc, bcd);
  return [C(part.a, ab, abc, m), C(m, bcd, cd, part.d)];
}
// split a cubic so that the first part has the given length
function splitByLength(part, d) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (pathLength([splitAt(part, m)[0]]) < d) lo = m; else hi = m; }
  return splitAt(part, (lo + hi) / 2);
}

// half bodice (x ≥ 0) with a raglan line from the underarm to the neckline. Returns the parts and the length of
// the neckline taken by the sleeve (from the HPS to the raglan point)
export function raglanHalf(p, back) {
  const H = [p.neckHalf, p.length];
  const T = [p.shoulderHalf, p.length - p.shoulderDrop];
  const U = [p.chestHalf, p.length - p.armDepth];
  const shoulderDir = norm(sub(H, T));
  const down = [shoulderDir[1], -shoulderDir[0]];
  const dn = down[1] > 0 ? mul(down, -1) : down; // pointing down
  const drop = back ? p.neckDropBack : p.neckDropFront;
  const N = [0, p.length - drop];
  const neckFull = C(H, add(H, mul(dn, drop * (back ? 0.45 : 0.55))), [p.neckHalf * 0.5, N[1]], N);
  const sleeveNeck = back ? p.raglanNeckB : p.raglanNeckF;
  const [, neck] = splitByLength(neckFull, sleeveNeck);
  const R = neck.a;
  const hemP = [p.hemHalf, 0];
  // the raglan line leaves the underarm almost level (scooped armhole), then runs straight up to the neck
  const raglan = C(U, [U[0] - 4.6, U[1] + 0.9], [R[0] + (U[0] - R[0]) * 0.36, R[1] - (R[1] - U[1]) * 0.46], R);
  return { hem: L([0, 0], hemP), side: L(hemP, U), raglan, neck, sleeveNeck, H, T };
}

// half sleeve in its own frame: x from the overarm seam (0) to the underarm seam, y from the cuff seam (0) up
// to the neck. Outline (CCW): hem, under, raglan, neck, over
function sleeveHalf(p, raglanLen, neckLen, bw) {
  const hemW = p.sleeveHemHalf, Ls = p.sleeveLen;
  const Lsh = len(sub([p.shoulderHalf, p.length - p.shoulderDrop], [p.neckHalf, p.length]));
  const b = (p.shoulderTilt * Math.PI) / 180;
  const S = [0, Ls];
  const O = add(S, mul([Math.sin(b), Math.cos(b)], Lsh));
  const Rs = add(O, mul([Math.cos(b), -Math.sin(b)], neckLen));
  const rag = (yA) => {
    const A = [bw, yA];
    const d = sub(Rs, A), n = norm([d[1], -d[0]]); // right of the A → Rs direction (outward)
    return C(A, add(A, [-0.6, 3.8]), add(add(Rs, mul(d, -0.42)), mul(n, 0.7)), Rs);
  };
  let lo = 5, hi = Ls;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (pathLength([rag(m)]) > raglanLen) lo = m; else hi = m; }
  const yA = (lo + hi) / 2;
  const A = [bw, yA];
  const under = C([hemW, 0], [hemW + (bw - hemW) * 0.35, yA * 0.4], [bw, yA * 0.7], A);
  // overarm: along the shoulder from the neck, bending at the shoulder point into the arm line
  const S2 = [0, Ls - 9];
  const over = [C(O, add(O, mul(sub(S, O), 0.62)), add(S2, [0, 6]), S2), L(S2, [0, 0])];
  return {
    yA, Ls, Lsh,
    segs: [
      { name: 'hem', path: [L([0, 0], [hemW, 0])] },
      { name: 'under', path: [under] },
      { name: 'raglan', path: [rag(yA)] },
      { name: 'neck', path: [L(Rs, O)] },
      { name: 'over', path: over },
    ],
  };
}

const mirrored = (segs) => segs.slice().reverse().map((s) => ({ name: s.name, path: mirrorPath(s.path) }));

function ribStrip(id, label, parts, width, material = 'rib') {
  // a rib strip whose sewn edge is split in named parts (one per piece it is sewn to): [[name, length], …]
  const total = parts.reduce((s, [, l]) => s + l, 0);
  const segments = [];
  let x = 0;
  for (const [name, l] of parts) { segments.push({ name, path: [L([x, 0], [x + l, 0])] }); x += l; }
  segments.push({ name: 'endA', path: [L([total, 0], [total, width])] });
  segments.push({ name: 'free', path: [L([total, width], [0, width])] });
  segments.push({ name: 'endB', path: [L([0, width], [0, 0])] });
  return { id, label, material, ringLen: total, ribLen: total, parts: parts.map(([n, l]) => [n, l]), segments };
}

export function buildJacket(p) {
  const f = raglanHalf(p, false), b = raglanHalf(p, true);
  const N = f.neck.d;
  const frontP = {
    id: 'frontP', label: { fr: 'Devant gauche', en: 'Left front' }, material: 'main',
    segments: [
      { name: 'hem', path: [f.hem] },
      { name: 'sideP', path: [f.side] },
      { name: 'raglanP', path: [f.raglan] },
      { name: 'neck', path: [f.neck] },
      { name: 'cf', path: [L(N, [0, 0])] },
    ],
  };
  const fm = mirrorPath([f.hem, f.side, f.raglan, f.neck]); // N → hem centre on the −x side
  const frontN = {
    id: 'frontN', label: { fr: 'Devant droit', en: 'Right front' }, material: 'main',
    segments: [
      { name: 'cf', path: [L([0, 0], N)] },
      { name: 'neck', path: [fm[0]] },
      { name: 'raglanN', path: [fm[1]] },
      { name: 'sideN', path: [fm[2]] },
      { name: 'hem', path: [fm[3]] },
    ],
  };
  const bm = mirrorPath([b.hem, b.side, b.raglan, b.neck]);
  const back = {
    id: 'back', label: { fr: 'Dos', en: 'Back' }, material: 'main',
    segments: [
      { name: 'hem', path: [bm[3], b.hem] },
      { name: 'sideP', path: [b.side] },
      { name: 'raglanP', path: [b.raglan] },
      { name: 'neck', path: [b.neck, bm[0]] },
      { name: 'raglanN', path: [bm[1]] },
      { name: 'sideN', path: [bm[2]] },
    ],
  };
  const sF = sleeveHalf(p, pathLength([f.raglan]), f.sleeveNeck, p.bicepHalf - 0.6);
  const sB = sleeveHalf(p, pathLength([b.raglan]), b.sleeveNeck, p.bicepHalf + 0.6);
  // seen from outside: the front half of the +X arm and the back half of the −X arm are mirrored
  const sleeve = (id, fr, en, half, mirror) => ({ id, label: { fr, en }, material: 'main', yA: half.yA, half: mirror ? -1 : 1, segments: mirror ? mirrored(half.segs) : half.segs.map((s) => ({ ...s })) });
  const sleeves = [
    sleeve('sleeveBN', 'Manche D. (dos)', 'R. sleeve (back)', sB, true),
    sleeve('sleeveFN', 'Manche D. (devant)', 'R. sleeve (front)', sF, false),
    sleeve('sleeveFP', 'Manche G. (devant)', 'L. sleeve (front)', sF, true),
    sleeve('sleeveBP', 'Manche G. (dos)', 'L. sleeve (back)', sB, false),
  ];
  const segLen = (pc, n) => pathLength(pc.segments.find((s) => s.name === n).path);
  // stand collar from the left front edge around the neck to the right front edge (one part per neckline piece)
  const neckParts = [['frontP', frontP], ['sleeveFP', sleeves[2]], ['sleeveBP', sleeves[3]], ['back', back], ['sleeveBN', sleeves[0]], ['sleeveFN', sleeves[1]], ['frontN', frontN]];
  const collar = ribStrip('collar', { fr: 'Col montant', en: 'Stand collar' }, neckParts.map(([id, pc]) => ['at_' + id, segLen(pc, 'neck') * p.collarRatio]), p.collarH, 'main');
  // waistband from the right front edge around the back to the left front edge
  const wb = p.waistband.ratio;
  const waistband = ribStrip('waistband', { fr: 'Bord-côte bas', en: 'Waistband' }, [['at_frontN', segLen(frontN, 'hem') * wb], ['at_back', segLen(back, 'hem') * wb], ['at_frontP', segLen(frontP, 'hem') * wb]], p.waistband.h);
  const cuffHalf = p.cuff.len / 2;
  const cuffP = ribStrip('cuffP', { fr: 'Poignet gauche', en: 'Left cuff' }, [['at_sleeveBP', cuffHalf], ['at_sleeveFP', cuffHalf]], p.cuff.h);
  const cuffN = ribStrip('cuffN', { fr: 'Poignet droit', en: 'Right cuff' }, [['at_sleeveFN', cuffHalf], ['at_sleeveBN', cuffHalf]], p.cuff.h);
  const pieces = [frontN, back, frontP, ...sleeves, collar, waistband, cuffP, cuffN];
  const seams = [
    { a: ['frontP.sideP'], b: ['back.sideN'] },
    { a: ['frontN.sideN'], b: ['back.sideP'] },
    { a: ['frontP.cf'], b: ['frontN.cf'], zip: true },
    // raglan seams (the back is turned: its pattern +x half is on −X)
    { a: ['sleeveFP.raglan'], b: ['frontP.raglanP'] },
    { a: ['sleeveBP.raglan'], b: ['back.raglanN'] },
    { a: ['sleeveFN.raglan'], b: ['frontN.raglanN'] },
    { a: ['sleeveBN.raglan'], b: ['back.raglanP'] },
    { a: ['sleeveFP.over'], b: ['sleeveBP.over'] },
    { a: ['sleeveFP.under'], b: ['sleeveBP.under'] },
    { a: ['sleeveFN.over'], b: ['sleeveBN.over'] },
    { a: ['sleeveFN.under'], b: ['sleeveBN.under'] },
    ...neckParts.map(([id]) => ({ a: ['collar.at_' + id], b: [id + '.neck'] })),
    { a: ['collar.endA'], b: ['collar.endB'], zip: true },
    { a: ['waistband.at_frontN'], b: ['frontN.hem'] },
    { a: ['waistband.at_back'], b: ['back.hem'] },
    { a: ['waistband.at_frontP'], b: ['frontP.hem'] },
    { a: ['waistband.endA'], b: ['waistband.endB'], zip: true },
    { a: ['cuffP.at_sleeveBP'], b: ['sleeveBP.hem'] },
    { a: ['cuffP.at_sleeveFP'], b: ['sleeveFP.hem'] },
    { a: ['cuffN.at_sleeveFN'], b: ['sleeveFN.hem'] },
    { a: ['cuffN.at_sleeveBN'], b: ['sleeveBN.hem'] },
    { a: ['cuffP.endA'], b: ['cuffP.endB'] },
    { a: ['cuffN.endA'], b: ['cuffN.endB'] },
  ];
  return { p, pieces, seams, sleeveGeom: { F: sF, B: sB } };
}

export function placeJacket(g, pose) {
  const P = makePlacer(g, pose);
  const p = g.p;
  const body = pose.body;
  const neckY = body.hps + (pose.lift || 0);
  const r = (p.bicepHalf * 2) / (2 * Math.PI);
  return (pieceId, x, y) => {
    if (pieceId === 'frontP' || pieceId === 'frontN') return P.torso(x, y, false);
    if (pieceId === 'back') return P.torso(x, y, true);
    if (pieceId.startsWith('sleeve')) {
      const s = pieceId.endsWith('P') ? 1 : -1;
      if (y <= p.sleeveLen) return P.sleeve(x, y, s);
      // above the shoulder point the half sleeve covers the shoulder up to the neck: a narrowing half tube
      // around the shoulder line, from the shoulder joint to the side of the neck
      const J = [s * (body.shoulderJoint[0] + (pose.sleeveOut ?? 0.5)), body.shoulderJoint[1] + 0.5, body.shoulderJoint[2]];
      const Hn = [s * (p.neckHalf + 0.3), neckY, -0.8];
      const Lsh = len(sub([p.shoulderHalf, p.length - p.shoulderDrop], [p.neckHalf, p.length]));
      const t = Math.min(1.1, (y - p.sleeveLen) / Lsh);
      const base = [J[0] + (Hn[0] - J[0]) * t, J[1] + (Hn[1] - J[1]) * t, J[2] + (Hn[2] - J[2]) * t];
      const d = norm([Hn[0] - J[0], Hn[1] - J[1]]);
      let up = [-d[1], d[0]];
      if (up[1] < 0) up = [-up[0], -up[1]];
      const rr = r * (1 - 0.35 * t);
      const th = -s * x / rr;
      return [base[0] + rr * up[0] * Math.cos(th), base[1] + rr * up[1] * Math.cos(th), base[2] + rr * Math.sin(th)];
    }
    if (pieceId === 'collar') {
      const u = x / g.pieces.find((q) => q.id === 'collar').ringLen;
      const phi = Math.PI / 2 - u * Math.PI * 2;
      const f = Math.sin(phi);
      const drop = f > 0 ? p.neckDropFront * Math.pow(f, 1.5) : p.neckDropBack * Math.pow(-f, 1.5);
      const r0 = p.neckHalf;
      const rx = r0 + 0.2, rz = f > 0 ? r0 + 0.6 + drop * 0.3 : r0 + 0.3;
      return [rx * Math.cos(phi), neckY - drop - 0.6 + y * 0.97, -0.4 + rz * Math.sin(phi)];
    }
    if (pieceId === 'waistband') {
      // from the centre front toward −X (seen from outside the strip runs that way with its sewn edge on top)
      const pc = g.pieces.find((q) => q.id === 'waistband');
      const psi = Math.PI / 2 + (x / pc.ringLen) * Math.PI * 2;
      const rx = P.A * 0.96, rz = P.B * 0.96;
      return [rx * Math.cos(psi), P.yOff - y, rz * Math.sin(psi) + (pose.zOff || 0)];
    }
    if (pieceId === 'cuffP' || pieceId === 'cuffN') {
      const s = pieceId === 'cuffP' ? 1 : -1;
      const pc = g.pieces.find((q) => q.id === pieceId);
      const rc = pc.ringLen / (2 * Math.PI) + 0.4;
      const armAngle = ((pose.armAngle ?? 50) * Math.PI) / 180;
      const d = [s * Math.cos(armAngle), -Math.sin(armAngle), 0];
      const u = [s * Math.sin(armAngle), Math.cos(armAngle), 0];
      const J = [s * (body.shoulderJoint[0] + (pose.sleeveOut ?? 0.5)), body.shoulderJoint[1] + 0.5, 0];
      const along = p.sleeveLen + (pose.sleeveStart ?? 1.5) + y;
      const th = s > 0 ? -Math.PI + (x / pc.ringLen) * Math.PI * 2 : Math.PI - (x / pc.ringLen) * Math.PI * 2;
      const zsq = pose.sleeveFlat ?? 1;
      return [J[0] + d[0] * along + rc * u[0] * Math.cos(th), J[1] + d[1] * along + rc * u[1] * Math.cos(th), body.shoulderJoint[2] + rc * Math.sin(th) * zsq];
    }
    throw new Error('no placement for ' + pieceId);
  };
}

// welt pockets on the merged front (pattern coordinates, centre front at x = 0)
export function weltPockets(k) {
  const deco = [];
  const r2 = (pts) => pts.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]);
  for (const sgn of [1, -1]) {
    const a = (k.angle * Math.PI) / 180;
    // long axis: from the bottom end up toward the centre front
    const ax = [-sgn * Math.cos(a), Math.sin(a)];
    const nx = [sgn * Math.sin(a), Math.cos(a)]; // across the welt, toward the side seam / up
    const c = [sgn * k.cx, k.cy];
    const P = (u, v) => add(add(c, mul(ax, u)), mul(nx, v));
    const h = k.len / 2, w = k.w;
    const rect = [P(-h, 0), P(h, 0), P(h, w), P(-h, w), P(-h, 0)];
    // the welt is a folded strip sewn on its lower edge; the opening is along its upper edge
    deco.push({ t: 'shadow', pts: r2([P(-h, w + 0.15), P(h, w + 0.15)]) });
    deco.push({ t: 'edge', pts: r2(rect) });
    deco.push({ t: 'stitch', pts: r2([P(-h + 0.2, 0.25), P(h - 0.2, 0.25)]) });
    // bar tacks at both ends
    for (const e of [-h + 0.25, h - 0.25]) deco.push({ t: 'stitch', pts: r2([P(e, 0.15), P(e, w - 0.15)]) });
  }
  return deco;
}
