// Builds every garment model: node tools/sim/build-all.mjs [id ...] [--h=0.9] [--fast]
import { SIZES, buildTop, placeTop, collarCoords } from './patterns.mjs';
import { BODIES, buildSDF, mannequinInside, hangerCurve, hangerInside, unionInside, slabInside } from './body.mjs';
import { assemble, simulate } from './cloth.mjs';
import { weldGroups, snapWelds, smoothCopy, vertexNormals, bakeAO, freeEdges, writeGarment } from './export.mjs';
import { OBJECTS, buildObject } from './objects.mjs';
import { DRINKWARE, buildDrinkware } from './drinkware.mjs';
import { densify, distToPoly, pointInPoly, C } from './geom2d.mjs';
import { VEST, buildVest, placeVest, mergeVestFront, quiltLines, puffAmount, TOTE, buildTote, placeTote, toteInside, CAP, buildCap, placeCap, capDome } from './products.mjs';
import { JACKET, buildJacket, placeJacket, weltPockets } from './jacket.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// GARMENT_OUT: write the models somewhere else (trial runs)
const OUT = process.env.GARMENT_OUT ? path.resolve(process.env.GARMENT_OUT) : path.resolve(here, '../../public/garments');

const args = process.argv.slice(2);
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const only = args.filter((a) => !a.startsWith('--'));

// ---------------------------------------------------------------------------------------------------------------
// poses
const POSES = {
  body: (b, extra = {}) => ({ kind: 'body', body: BODIES[b], bodyName: b, armAngle: 52, torsoDepth: 14, sleeveOut: 0.4, ...extra }),
  flat: (b, extra = {}) => ({ kind: 'flat', body: BODIES[b], bodyName: b, armAngle: 38, torsoDepth: 5.2, armCut: 16, sleeveFlat: 0.75,
    shoulderSqueeze: 0.1, hanger: true, sleeveOut: 2.5, ...extra }),
};

// the catalogue: id, kind (pattern family), name (fr/en), cut, size key, pose, default material
export const GARMENTS = [
  { id: 'tee', kind: 'top', size: 'tee', pose: ['body', 'male', { trap: true }], name: { fr: 'T-shirt manches courtes', en: 'Short sleeve T-shirt' }, cut: { fr: 'Jersey coton, col rond', en: 'Cotton jersey, crew neck' }, family: 'tee', material: 'cotton' },
  { id: 'longsleeve', kind: 'top', size: 'longSleeve', pose: ['body', 'male', { armAngle: 62, trap: true }], name: { fr: 'T-shirt manches longues', en: 'Long sleeve T-shirt' }, cut: { fr: 'Jersey coton, poignets côtelés', en: 'Cotton jersey, rib cuffs' }, family: 'longsleeve', material: 'cotton' },
  { id: 'hoodie', kind: 'top', size: 'hoodie', pose: ['body', 'male', { armAngle: 62, trap: true }], name: { fr: 'Sweat à capuche', en: 'Hoodie' }, cut: { fr: 'Molleton, capuche et poche kangourou', en: 'Fleece, hood and kangaroo pocket' }, family: 'sweat', material: 'fleece' },
  { id: 'polo-longsleeve', kind: 'top', size: 'poloLong', pose: ['body', 'male', { armAngle: 62, neckR: 6.7, trap: true }], name: { fr: 'Polo manches longues', en: 'Long sleeve polo' }, cut: { fr: 'Piqué, col et patte boutonnée', en: 'Piqué, collar and button placket' }, family: 'polo', material: 'pique' },
  { id: 'polo', kind: 'top', size: 'polo', pose: ['body', 'male', { armAngle: 54, neckR: 6.7, trap: true }], name: { fr: 'Polo manches courtes', en: 'Short sleeve polo' }, cut: { fr: 'Piqué, col et patte boutonnée', en: 'Piqué, collar and button placket' }, family: 'polo', material: 'pique' },
  { id: 'jacket', kind: 'jacket', pose: ['body', 'male', { armAngle: 62, neckR: 7.0, trap: true }], name: { fr: 'Veste zippée', en: 'Zip jacket' }, cut: { fr: 'Maille sport, manches raglan, col montant', en: 'Sport knit, raglan sleeves, stand collar' }, family: 'jacket', material: 'sport', noSelf: true },
  { id: 'puffer-vest', kind: 'vest', pose: ['body', 'male', { armAngle: 66, neckR: 7.0, torsoDepth: 15, fill: 0.14 }], name: { fr: 'Doudoune sans manches', en: 'Puffer vest' }, cut: { fr: 'Nylon matelassé, col montant zippé', en: 'Quilted nylon, zipped stand collar' }, family: 'vest', material: 'nylon' },
  { id: 'tote', kind: 'tote', name: { fr: 'Tote bag', en: 'Tote bag' }, cut: { fr: 'Toile de coton 38 × 42 cm', en: 'Cotton canvas 38 × 42 cm' }, family: 'bag', material: 'canvas' },
  { id: 'cap', kind: 'cap', name: { fr: 'Casquette', en: 'Cap' }, cut: { fr: '6 panneaux, visière incurvée', en: '6 panels, curved brim' }, family: 'cap', material: 'twill' },
];

function hangerMesh(curve, r = 0.7) {
  const pos = [], idx = [];
  const seg = 8;
  for (let i = 0; i < curve.length; i++) {
    const p = curve[i];
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      pos.push(p[0], p[1] + Math.cos(a) * r, p[2] + Math.sin(a) * r * 1.6);
    }
  }
  for (let i = 0; i < curve.length - 1; i++) for (let k = 0; k < seg; k++) {
    const a = i * seg + k, b = i * seg + ((k + 1) % seg), c = a + seg, d = b + seg;
    idx.push(a, c, b, b, c, d);
  }
  return { pos, idx };
}

// ---------------------------------------------------------------------------------------------------------------
// per kind: pattern, placement, collision body, simulation settings
function setupKind(def) {
  if (def.kind === 'top' || def.kind === 'vest') {
    const p = def.kind === 'vest' ? VEST : SIZES[def.size];
    const g = def.kind === 'vest' ? buildVest(p) : buildTop(p);
    const [poseName, bodyName, extra] = def.pose;
    const pose = POSES[poseName](bodyName, extra || {});
    const place = def.kind === 'vest' ? placeVest(g, pose) : placeTop(g, pose);
    return { p, g, pose, poseName, bodyName, place, h: 0.9 };
  }
  if (def.kind === 'jacket') {
    const g = buildJacket(JACKET);
    const [poseName, bodyName, extra] = def.pose;
    const pose = POSES[poseName](bodyName, extra || {});
    return { p: JACKET, g, pose, poseName, bodyName, place: placeJacket(g, pose), h: 0.9 };
  }
  if (def.kind === 'tote') { const g = buildTote(TOTE); return { p: TOTE, g, pose: { kind: 'tote' }, poseName: 'flat', bodyName: null, place: placeTote(g), h: 0.75 }; }
  if (def.kind === 'cap') { const g = buildCap(CAP); return { p: CAP, g, pose: { kind: 'cap' }, poseName: 'object', bodyName: null, place: placeCap(g), h: 0.5 }; }
  throw new Error('unknown kind ' + def.kind);
}

// pattern point → triangle + barycentric coordinates (anchors for buttons and other hardware)
function anchorAt(asm, pieceIndex, x, y) {
  const P = asm.all2d, T = asm.tris;
  let best = null;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t], b = T[t + 1], c = T[t + 2];
    if (asm.pieceOf[a] !== pieceIndex) continue;
    const [ax, ay] = P[a], [bx, by] = P[b], [cx, cy] = P[c];
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-12) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
    const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
    const l3 = 1 - l1 - l2;
    const m = Math.min(l1, l2, l3);
    if (!best || m > best.m) best = { m, tri: t / 3, bary: [l1, l2, l3].map((v) => +v.toFixed(4)) };
    if (m >= 0) break;
  }
  return { tri: best.tri, bary: best.bary };
}

// atlas decorations (pattern coordinates): topstitching, quilting, buttonholes, eyelets…
function lineAcross(outline, y) {
  const xs = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    if ((a[1] - y) * (b[1] - y) < 0) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
  }
  xs.sort((u, v) => u - v);
  return xs.length >= 2 ? [[xs[0], y], [xs[xs.length - 1], y]] : null;
}
const r2 = (pts) => pts.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]);

function decorations(def, g, pc, outline) {
  const deco = [];
  const p = g.p;
  const seg = (n) => pc.segments.find((s) => s.name === n);
  const pts = (n) => densify(seg(n).path, 16);
  if (pc.id === 'placket') {
    const pw = p.placket.w / 2, pl = p.placket.len;
    deco.push({ t: 'stitch', pts: r2([[-pw + 0.2, pl], [-pw + 0.2, 0.2], [pw - 0.2, 0.2], [pw - 0.2, pl]]) });
    deco.push({ t: 'stitch', pts: r2([[-pw + 0.2, 1.1], [pw - 0.2, 1.1]]) });
    deco.push({ t: 'edge', pts: r2([[0.05, pl], [0.05, 1.1]]) });
    for (const by of poloButtons(p)) deco.push({ t: 'buttonhole', x: 0.05, y: by, l: 1.5 });
  }
  if (p.pocket && pc.id === 'front') deco.push(...(def.kind === 'jacket' ? weltPockets(p.pocket) : kangarooPocket(p.pocket)));
  if (def.kind === 'jacket') {
    // zip topstitching on each side of the centre front, and along the top of the stand collar
    if (pc.id === 'front') {
      const top = p.length - p.neckDropFront - 0.4;
      for (const sgn of [1, -1]) deco.push({ t: 'stitch', pts: r2([[sgn * 0.9, 0.3], [sgn * 0.9, top]]) });
    }
    if (pc.id === 'collar') deco.push({ t: 'stitch', pts: r2([[0.3, p.collarH - 0.35], [pc.ringLen - 0.3, p.collarH - 0.35]]) });
  }
  if (pc.id.startsWith('hood')) {
    // hemmed opening: twin needle stitching along the front edge
    const q = pts('hem');
    deco.push({ t: 'stitch', pts: r2(offsetIn(q, 1.6)) }, { t: 'stitch', pts: r2(offsetIn(q, 2.2)) });
  }
  if (def.kind === 'vest' && pc.id !== 'collar' || pc.id === 'collar' && def.kind === 'vest') {
    for (const y of quiltLines(pc, p)) { const l = lineAcross(outline, y); if (l) deco.push({ t: 'quilt', pts: r2(l) }); }
    // elastic binding on the free edges
    for (const s of pc.segments) if (/^(hem|arm[PN])$/.test(s.name)) deco.push({ t: 'binding', pts: r2(densify(s.path, 16)) });
  }
  if (def.kind === 'tote') {
    if (pc.id === 'front' || pc.id === 'back') {
      const W = p.w / 2, H = p.h, hx = p.handleGap / 2, hw = p.handleW / 2;
      deco.push({ t: 'stitch', pts: r2([[-W, H - 2.6], [W, H - 2.6]]) });
      deco.push({ t: 'fold', pts: r2([[-W, H - 3.0], [W, H - 3.0]]) });
      for (const cx of [hx, -hx]) {
        const x0 = cx - hw + 0.15, x1 = cx + hw - 0.15, y0 = H - 2.4, y1 = H - 0.25;
        deco.push({ t: 'stitch', pts: r2([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0], [x1, y1]]) });
        deco.push({ t: 'stitch', pts: r2([[x1, y0], [x0, y1]]) });
        deco.push({ t: 'shadow', pts: r2([[cx - hw, H - 0.1], [cx + hw, H - 0.1]]) });
      }
    } else {
      const w = p.handleW, l = p.handleLen;
      deco.push({ t: 'stitch', pts: r2([[0.3, 0], [0.3, l]]) });
      deco.push({ t: 'stitch', pts: r2([[w - 0.3, 0], [w - 0.3, l]]) });
    }
  }
  if (def.kind === 'cap') {
    if (pc.id.startsWith('panel')) {
      for (const n of ['left', 'right']) if (seg(n)) {
        const q = pts(n);
        deco.push({ t: 'stitch', pts: r2(offsetIn(q, 0.28)), clipTop: pc.top - 0.6 });
      }
      deco.push({ t: 'stitch', pts: r2(densify(seg('base').path, 8).map(([x, y]) => [x, y + 1.3])) });
      deco.push({ t: 'eyelet', x: 0, y: +(pc.top - 4.6).toFixed(2), r: 0.32 });
      if (seg('arch')) {
        // along the outline order of the piece (CCW), so the binding runs in one stroke
        const ix = (n) => pc.segments.findIndex((s) => s.name === n);
        deco.push({ t: 'binding', pts: r2(['strapSide', 'arch'].sort((a, b) => ix(a) - ix(b)).flatMap((n) => pts(n))) });
      }
    }
    if (pc.id === 'brim') {
      const q = pts('outer');
      for (let k = 1; k <= 8; k++) deco.push({ t: 'stitch', pts: r2(offsetIn(q, 0.62 * k)), soft: true });
    }
    if (pc.id === 'strap') deco.push({ t: 'stitch', pts: r2([[0, 0.25], [p.archW * 2, 0.25]]) }, { t: 'stitch', pts: r2([[0, p.strapH - 0.25], [p.archW * 2, p.strapH - 0.25]]) });
  }
  return deco;
}

// kangaroo pocket of the hoodie, a patch on the lower front: sewn along the top and the sides, open on the two
// slanted edges, caught in the waistband seam at the bottom
function kangarooPocket(k) {
  const right = densify([C([k.topHalf, k.top], [k.topHalf + 2.6, k.top - 0.5], [k.sideHalf, k.top - 4.5], [k.sideHalf, k.openTo])], 16);
  const opening = (sgn) => right.map(([x, y]) => [sgn * x, y]);
  const sideP = [[k.sideHalf, k.openTo], [k.sideHalf, k.bottom]], sideN = sideP.map(([x, y]) => [-x, y]);
  const top = [[-k.topHalf, k.top], [k.topHalf, k.top]];
  const deco = [];
  // the patch stands a little off the front: soft shadow just outside its sewn edges, a crisp edge all around
  for (const e of [top, sideP, sideN]) deco.push({ t: 'shadow', pts: r2(e.map(([x, y]) => [x + Math.sign(x) * (e === top ? 0 : 0.25), y + (e === top ? 0.25 : 0)])) });
  for (const e of [top, opening(1), opening(-1), sideP, sideN]) deco.push({ t: 'edge', pts: r2(e) });
  // the openings: dark gap under the folded edge, and its hem stitching
  for (const sgn of [1, -1]) {
    const o = opening(sgn);
    deco.push({ t: 'shadow', pts: r2(o.map(([x, y]) => [x - sgn * 0.35, y - 0.2])) });
    deco.push({ t: 'stitch', pts: r2(o.map(([x, y]) => [x - sgn * 1.3, y - 0.6])) });
  }
  // topstitching along the sewn edges
  deco.push({ t: 'stitch', pts: r2([[-k.topHalf + 0.4, k.top - 0.5], [k.topHalf - 0.4, k.top - 0.5]]) });
  deco.push({ t: 'stitch', pts: r2([[k.sideHalf - 0.5, k.openTo - 0.4], [k.sideHalf - 0.5, k.bottom + 0.2]]) });
  deco.push({ t: 'stitch', pts: r2([[-k.sideHalf + 0.5, k.openTo - 0.4], [-k.sideHalf + 0.5, k.bottom + 0.2]]) });
  return deco;
}

function offsetIn(pts, d) {
  // inward offset of an open polyline of a CCW piece (left normal)
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    tx /= l; ty /= l;
    out.push([pts[i][0] - ty * d, pts[i][1] + tx * d]);
  }
  return out;
}

const poloButtons = (p) => [p.placket.len - 3.1, p.placket.len - 9.4];

export async function buildGarment(def, hOverride) {
  const t0 = Date.now();
  const K = setupKind(def);
  const { p, g, pose, poseName, bodyName, place } = K;
  const h = hOverride || K.h;
  const asm = assemble(g, h, place);
  console.log(`[${def.id}] ${asm.N} vertices, ${asm.tris.length / 3} triangles, ${asm.pairs.length / 2} seam pairs`);
  // collision body
  let inside, box, voxel = 0.5, smoothCm = 1.2;
  if (def.kind === 'tote') {
    inside = toteInside(p); box = [[-26, -4, -8], [26, 90, 8]]; voxel = 0.3; smoothCm = 0.6;
  } else if (def.kind === 'cap') {
    inside = capDome(p).inside; box = [[-14, -11, -14], [14, 14, 22]]; voxel = 0.25; smoothCm = 0.5;
  } else {
    inside = mannequinInside(bodyName, { armAngle: pose.armAngle, armCut: pose.armCut, neckR: pose.neckR, fill: pose.fill, trap: pose.trap });
    box = [[-70, -45, -30], [70, 100, 30]];
  }
  let hanger = null;
  if (pose.hanger) {
    const B = pose.body;
    hanger = hangerCurve(p.shoulderHalf - 2.5, B.hps + 0.4, 6.2 + (B.hps - B.shoulderJoint[1] - 9.5) * 0.4);
    inside = unionInside(inside, hangerInside(hanger));
  }
  const sdf = buildSDF(inside, box[0], box[1], voxel, smoothCm);
  console.log(`[${def.id}] sdf ${sdf.nx}x${sdf.ny}x${sdf.nz} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const fast = !!opt.fast;
  const isFlat = pose.kind === 'flat';
  let phases;
  if (def.kind === 'tote') {
    phases = [
      { name: 'sew', frames: fast ? 100 : 140, gravity: false, sewStep: 0.05, damping: 0.9, bend: 0.1, self: true, friction: 0.2 },
      { name: 'settle', frames: fast ? 100 : 200, gravity: false, damping: 0.95, bend: 0.12, friction: 0.3, compress: 1.0 },
    ];
  } else if (def.kind === 'cap') {
    phases = [
      { name: 'sew', frames: fast ? 100 : 140, gravity: false, sewStep: 0.04, damping: 0.9, bend: 0.02, self: false, friction: 0.2 },
      { name: 'settle', frames: fast ? 80 : 160, gravity: false, damping: 0.95, bend: 0.03, friction: 0.4, compress: 1.0 },
    ];
  } else {
    phases = [
      { name: 'sew', frames: fast ? 120 : 160, gravity: false, sewStep: 0.06, damping: 0.9, bend: 0.03, self: isFlat, friction: isFlat ? 0.3 : 0.1 },
      { name: 'settle', frames: fast ? 150 : 260, gravity: true, damping: 0.985, bend: 0.07, friction: isFlat ? 0.35 : 0.1, compress: 1.0 },
      { name: 'relax', frames: fast ? 60 : 120, gravity: true, damping: 0.93, bend: 0.07, friction: 0.35, compress: 1.0 },
    ];
  }
  // hoodie: the hood is sewn standing up, then pushed back and down so that it lies on the back, as worn down
  let accelMask = null;
  if (g.pieces.some((q) => q.id === 'hoodP')) {
    accelMask = new Uint8Array(asm.N);
    for (let i = 0; i < asm.N; i++) if (g.pieces[asm.pieceOf[i]].id.startsWith('hood')) accelMask[i] = 1;
    phases.splice(1, 0,
      { name: 'hoodBack', frames: 60, gravity: true, accel: [0, +981, -700], damping: 0.95, bend: 0.07, friction: 0.1, compress: 1.0 },
      { name: 'hoodDown', frames: 80, gravity: true, accel: [0, 0, -250], damping: 0.95, bend: 0.07, friction: 0.1, compress: 1.0 });
  }
  if (opt.only) phases.splice(+opt.only);
  let pinned = null;
  if (def.kind === 'cap') {
    const bi = g.pieces.findIndex((q) => q.id === 'brim');
    pinned = new Uint8Array(asm.N);
    for (let i = 0; i < asm.N; i++) if (asm.pieceOf[i] === bi) pinned[i] = 1;
  }
  // polo collar: the fall is pressed folded down over the stand. Keep it below its fold line so that it does
  // not turn up when the garment settles under gravity (its outer edge catches on the shoulders)
  let constrain = null;
  if (p && p.placket) {
    const si = g.pieces.findIndex((q) => q.id === 'collarStand'), fi = g.pieces.findIndex((q) => q.id === 'collar');
    const st = g.pieces[si], fa = g.pieces[fi];
    const foldV = [];
    for (let i = 0; i < asm.N; i++) if (asm.pieceOf[i] === si && Math.abs(asm.all2d[i][1] - p.collar.stand) < 1e-3) foldV.push([asm.all2d[i][0] / st.ringLen, i]);
    const fv = [], fj = [], fd = [];
    if (foldV.length) for (let i = 0; i < asm.N; i++) {
      if (asm.pieceOf[i] !== fi) continue;
      const { u, d } = collarCoords(fa, asm.all2d[i][0], asm.all2d[i][1]);
      if (d < 0.8) continue;
      let best = foldV[0][1], bd = Infinity;
      for (const [uu, j] of foldV) { const e = Math.abs(uu - u); if (e < bd) { bd = e; best = j; } }
      fv.push(i); fj.push(best); fd.push(d);
    }
    constrain = (x) => {
      for (let k = 0; k < fv.length; k++) {
        const i3 = fv[k] * 3, lim = x[fj[k] * 3 + 1] - 0.5 * fd[k];
        if (x[i3 + 1] > lim) x[i3 + 1] = lim;
      }
    };
  }
  simulate(asm, sdf, {
    h, phases, thickness: def.kind === 'cap' ? 0.2 : 0.28, substeps: 12, pinned, constrain, accelMask, selfCollision: !def.noSelf,
    stiffen: (k, a) => {
      for (let i = 0; i < a.N; i++) {
        const pc = g.pieces[a.pieceOf[i]];
        const [, y] = a.all2d[i];
        if (def.kind === 'vest') { k[i] = 14; continue; }
        if (def.kind === 'jacket') { k[i] = pc.material === 'rib' ? 2.5 : pc.id === 'collar' ? 8 : 1.6; continue; }
        if (def.kind === 'tote') { k[i] = pc.id.startsWith('handle') ? 6 : 2.5; continue; }
        if (def.kind === 'cap') { k[i] = pc.structured ? 3 : 2; continue; }
        if (pc.material === 'rib') k[i] = 2.5;
        else if (pc.id === 'placket') k[i] = 4;
        else if ((pc.id === 'front' || pc.id === 'back' || pc.id.startsWith('side')) && y < 2.6 && !p.waistband) k[i] = 3.5;
        else if (pc.id.startsWith('sleeve') && y < 2.6 && !p.cuff) k[i] = 3.5;
        if (pc.id === 'collarStand') k[i] = 8;
        // lined hood, firmer along the hemmed opening
        if (pc.id.startsWith('hood')) k[i] = Math.abs(a.all2d[i][0]) < 2.6 ? 9 : 6;
        if (pc.id === 'collar') k[i] = 5; // knitted polo collars are firm: the fall lies flat instead of crumpling
      }
    },
    log: (m) => console.log(`[${def.id}] ${m}`),
  });
  const rep = weldGroups(asm.N, asm.pairs);
  snapWelds(asm.pos, rep);
  const smooth = smoothCopy(asm.pos, asm.tris, rep, def.kind === 'cap' ? 12 : 40, 0.55);
  // piece outlines (pattern space)
  const outlines = g.pieces.map((pc) => { const o = []; for (const s of pc.segments) o.push(...densify(s.path, 24).slice(0, -1)); return o; });
  if (def.kind === 'cap') {
    // a structured cap is stretched taut over its form: project the crown back onto the form,
    // keeping only a trace of the simulated relief (seam valleys, slight puckering)
    const D = capDome(p);
    const O = [0, p.c * 0.35, D.zc(p.c * 0.35)];
    const bi = g.pieces.findIndex((q) => q.id === 'brim');
    const project = (P, i, keep) => {
      const x = P[i * 3] - O[0], y = P[i * 3 + 1] - O[1], z = P[i * 3 + 2] - O[2];
      const l = Math.hypot(x, y, z) || 1, dx = x / l, dy = y / l, dz = z / l;
      let lo = 0, hi = 30;
      for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (D.inside(O[0] + dx * m, O[1] + dy * m, O[2] + dz * m)) lo = m; else hi = m; }
      const t = lo + 0.45;
      const S = [O[0] + dx * t, O[1] + dy * t, O[2] + dz * t];
      for (let k = 0; k < 3; k++) P[i * 3 + k] = S[k] + (P[i * 3 + k] - S[k]) * keep;
    };
    // edge of the size adjuster opening on the two back panels (strap attachment + arch), pattern space
    const openEdge = {};
    for (const id of ['panelBR', 'panelBL']) {
      const pc = g.pieces.find((q) => q.id === id);
      openEdge[id] = ['strapSide', 'arch'].flatMap((n) => densify(pc.segments.find((sg) => sg.name === n).path, 24));
    }
    const distTo = (pts, x, y) => { let m = Infinity; for (const q of pts) m = Math.min(m, (q[0] - x) ** 2 + (q[1] - y) ** 2); return Math.sqrt(m); };
    for (let i = 0; i < asm.N; i++) {
      if (asm.pieceOf[i] === bi) continue;
      project(asm.pos, i, 0.18);
      project(smooth, i, 0);
      // along the base the crown is sewn flat onto the brim, and around the back opening the free edge is
      // bound with tape: use the pattern laid on the form there, free of the gathering the simulation leaves at
      // the base and of the pull that lifts the unsupported edge of the opening
      const pc = g.pieces[asm.pieceOf[i]];
      const [xb, yb] = asm.all2d[i];
      let r = pc.id === 'strap' ? 0 : Math.min(1, Math.max(0, (yb - 0.4) / 3.2));
      if (openEdge[pc.id]) r = Math.min(r, Math.max(0, (distTo(openEdge[pc.id], xb, yb) - 0.3) / 4));
      const w = r * r * (3 - 2 * r);
      if (w >= 1) continue;
      const q = place(pc.id, xb, yb);
      for (const P of [asm.pos, smooth]) for (let k = 0; k < 3; k++) P[i * 3 + k] = q[k] + (P[i * 3 + k] - q[k]) * w;
    }
    snapWelds(asm.pos, rep);
    snapWelds(smooth, rep);
  }
  if (def.kind === 'vest' && !opt.nopuff) {
    // a down jacket barely creases: keep only part of the drape folds before adding the filling
    for (let i = 0; i < asm.pos.length; i++) asm.pos[i] = smooth[i] + (asm.pos[i] - smooth[i]) * 0.35;
    // down filling: each quilted channel swells along the normal (on the draped and on the smooth copy)
    // displacement direction from the smooth surface: drape folds do not modulate the puff
    const nSmooth = vertexNormals(smooth, asm.tris, rep);
    for (const P of [asm.pos, smooth]) {
      const n = nSmooth;
      const amt = new Float64Array(asm.N);
      for (let i = 0; i < asm.N; i++) { const pc = g.pieces[asm.pieceOf[i]]; amt[i] = puffAmount(pc, p, asm.all2d[i][0], asm.all2d[i][1], outlines[asm.pieceOf[i]]); }
      // welded vertices move together (average)
      const acc = new Float64Array(asm.N), cnt = new Float64Array(asm.N);
      for (let i = 0; i < asm.N; i++) { acc[rep[i]] += amt[i]; cnt[rep[i]]++; }
      for (let i = 0; i < asm.N; i++) { const a = acc[rep[i]] / cnt[rep[i]]; for (let k = 0; k < 3; k++) P[i * 3 + k] += n[i * 3 + k] * a; }
    }
  }
  const normals = vertexNormals(asm.pos, asm.tris, rep);
  const extraOcc = hanger ? [hangerMesh(hanger)] : [];
  const { aoOut, aoIn } = bakeAO(asm.pos, asm.tris, normals, extraOcc, fast ? 24 : 64, def.kind === 'cap' ? 6 : 14);
  const free = freeEdges(asm.tris, rep);
  // bounds
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < asm.N; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], asm.pos[i * 3 + k]); max[k] = Math.max(max[k], asm.pos[i * 3 + k]); }
  // pattern shown in the app: the vest's zipped front halves become one front, like the tee's
  let pat = g, outs = outlines;
  if (def.kind === 'vest' || def.kind === 'jacket') {
    pat = mergeVestFront(g);
    for (let i = 0; i < asm.N; i++) asm.pieceOf[i] = pat.index[asm.pieceOf[i]];
    outs = pat.pieces.map((pc) => { const o = []; for (const s of pc.segments) o.push(...densify(s.path, 24).slice(0, -1)); return o; });
  }
  // seam flags per segment (fold lines show no seam, zips, tacks)
  const segFlag = {};
  for (const sm of pat.seams) for (const r of [...sm.a, ...sm.b]) { const k = r.replace(/^-/, ''); if (sm.fold) segFlag[k] = 'fold'; else if (sm.zip) segFlag[k] = 'zip'; }
  // per piece: outline, pattern bbox and gradient direction (pattern → height)
  const pieces = pat.pieces.map((pc, pi) => {
    const outline = outs[pi];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of outline) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    // least squares: height ≈ a x + b y + c
    let S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], R = [0, 0, 0];
    for (let i = 0; i < asm.N; i++) if (asm.pieceOf[i] === pi) {
      const v = [asm.all2d[i][0], asm.all2d[i][1], 1], hh = asm.pos[i * 3 + 1];
      for (let r = 0; r < 3; r++) { R[r] += v[r] * hh; for (let c = 0; c < 3; c++) S[r][c] += v[r] * v[c]; }
    }
    const coef = solve3(S, R);
    const out = {
      id: pc.id, label: pc.label, material: pc.material,
      outline: outline.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]),
      segments: pc.segments.map((s) => ({ name: s.name, pts: densify(s.path, 16).map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]), ...(segFlag[pc.id + '.' + s.name] ? { flag: segFlag[pc.id + '.' + s.name] } : {}) })),
      bbox: [x0, y0, x1, y1].map((v) => +v.toFixed(2)),
      height: coef.map((v) => +v.toFixed(5)),
    };
    const deco = decorations(def, pat, pc, outline);
    if (deco.length) out.deco = deco;
    if (pc.thick) out.thick = pc.thick;
    return out;
  });
  // hardware: buttons, zipper, cap button, strap buckle
  const extras = [];
  const pIdx = (id) => pat.pieces.findIndex((q) => q.id === id);
  if (p.placket) for (const by of poloButtons(p)) extras.push({ type: 'button', r: 0.55, ...anchorAt(asm, pIdx('placket'), 0.05, by) });
  if (def.kind === 'vest') {
    const segV = (pid, name) => { const pc = asm.pieces.find((q) => q.id === pid); return pc.mesh.segVerts[name].map((i) => i + pc.mesh.base); };
    const chain = segV('frontP', 'cf').slice().reverse().concat(segV('collar', 'endA').slice(1));
    extras.push({ type: 'zipper', verts: chain });
  }
  if (def.kind === 'jacket') {
    // from the bottom of the waistband up the left front to the top of the collar
    const segV = (pid, name) => { const pc = asm.pieces.find((q) => q.id === pid); return pc.mesh.segVerts[name].map((i) => i + pc.mesh.base); };
    const chain = segV('waistband', 'endA').slice().reverse().concat(segV('frontP', 'cf').slice().reverse().slice(1), segV('collar', 'endB').slice().reverse().slice(1));
    extras.push({ type: 'zipper', verts: chain });
  }
  if (def.kind === 'cap') {
    const fr = g.pieces.find((q) => q.id === 'panelFR');
    extras.push({ type: 'capButton', r: 0.95, ...anchorAt(asm, pIdx('panelFR'), 0, fr.top - 0.05) });
    extras.push({ type: 'buckle', ...anchorAt(asm, pIdx('strap'), p.archW * 0.55, p.strapH / 2) });
  }
  const layouts = {
    vest: [['collar'], ['front', 'back']],
    jacket: [['waistband'], ['collar', 'cuffN', 'cuffP'], ['sleeveBN', 'sleeveFN', 'sleeveFP', 'sleeveBP'], ['front', 'back']],
    tote: [['handleF', 'handleB'], ['front', 'back']],
    cap: [['brim', 'strap'], ['panelFL', 'panelFR', 'panelSR', 'panelBR', 'panelBL', 'panelSL']],
  };
  // default print area. x: from the centre of the piece's bounding box, y: from its top (as layers are placed)
  const mainPlace = {
    // left chest logo (wearer's left = +x), centred 9.5 cm from the centre front zip
    vest: { piece: 'front', x: 9.5, y: 14 },
    jacket: { piece: 'front', x: 10, y: 16, w: 9 },
    cap: { piece: 'panelFR', seamX: true, y: 10.6, wrap: true },
  };
  // polos: left chest (wearer's left = +x), clear of the button placket
  if (p.placket) mainPlace.top = { piece: 'front', x: 9.5, y: 17, w: 9 };
  const refWidth = def.kind === 'vest' || def.kind === 'jacket' ? p.chestHalf * 2 : def.kind === 'tote' ? p.w : def.kind === 'cap' ? 2 * (g.pieces.find((q) => q.id === 'panelFR').segments[0].path[0].d[0] - g.pieces.find((q) => q.id === 'panelFR').segments[0].path[0].a[0]) : undefined;
  const meta = {
    id: def.id, name: def.name, cut: def.cut, family: def.family, kind: def.kind, pose: poseName, body: bodyName, material: def.material,
    vertexCount: asm.N, triangleCount: asm.tris.length / 3,
    bounds: { min, max }, hanger: hanger ? hanger.filter((_, i) => i % 2 === 0).map((q) => q.map((v) => +v.toFixed(2))) : null,
    pieces, thickness: def.kind === 'vest' ? 0.42 : def.kind === 'tote' ? 0.2 : def.kind === 'cap' ? 0.16 : def.family === 'sweat' ? 0.32 : def.kind === 'jacket' ? 0.24 : 0.16,
    seams: pat.seams.map((s) => ({ a: s.a, b: s.b, ...(s.fold ? { fold: true } : {}), ...(s.zip ? { zip: true } : {}) })),
    ...(extras.length ? { extras } : {}),
    ...(layouts[def.kind] ? { layout: layouts[def.kind] } : {}),
    ...(mainPlace[def.kind] ? { mainPlace: mainPlace[def.kind] } : {}),
    ...(refWidth ? { refWidth: +refWidth.toFixed(1) } : {}),
  };
  const f32 = (a) => Float32Array.from(a);
  const bytes = writeGarment(OUT, def.id, meta, {
    position: f32(asm.pos),
    smooth: f32(smooth),
    pattern: f32(asm.all2d.flat()),
    piece: Uint8Array.from(asm.pieceOf),
    aoOut, aoIn,
    index: Uint32Array.from(asm.tris),
    weld: Int32Array.from(rep),
    free: Uint32Array.from(free),
  });
  console.log(`[${def.id}] done in ${((Date.now() - t0) / 1000).toFixed(1)}s, ${(bytes / 1024).toFixed(0)} KB`);
  return meta;
}

function solve3(A, b) {
  const m = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    [m[c], m[piv]] = [m[piv], m[c]];
    if (Math.abs(m[c][c]) < 1e-12) return [0, 0, 0];
    for (let r = 0; r < 3; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < 4; k++) m[r][k] -= f * m[c][k]; }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const h = opt.h ? parseFloat(opt.h) : 0;
  const wanted = (g) => !only.length || only.includes(g.id);
  for (const def of GARMENTS.filter(wanted)) await buildGarment(def, h);
  for (const def of DRINKWARE.filter(wanted)) buildDrinkware(def, OUT, opt.fast ? { rays: 32 } : {});
  for (const def of OBJECTS.filter(wanted)) buildObject(def, OUT, opt.fast ? { rays: 32 } : {});
  if (!only.length || opt.catalog) {
    const fs = await import('node:fs');
    const cat = [...GARMENTS, ...DRINKWARE, ...OBJECTS].map((g) => ({ id: g.id, category: GARMENTS.includes(g) ? 'textile' : 'object', name: g.name, cut: g.cut, family: g.family, kind: g.kind, material: g.material }));
    fs.writeFileSync(path.join(OUT, 'catalog.json'), JSON.stringify(cat, null, 1));
  }
}
