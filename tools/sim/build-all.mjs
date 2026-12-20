// Builds every garment model: node tools/sim/build-all.mjs [id ...] [--h=0.9] [--fast]
import { SIZES, buildTop, placeTop } from './patterns.mjs';
import { BODIES, buildSDF, mannequinInside, hangerCurve, hangerInside, unionInside, slabInside } from './body.mjs';
import { assemble, simulate } from './cloth.mjs';
import { weldGroups, snapWelds, smoothCopy, vertexNormals, bakeAO, freeEdges, writeGarment } from './export.mjs';
import { densify } from './geom2d.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../public/garments');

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

// garments: id, family, name (fr/en), cut, size key, pose
export const GARMENTS = [
  { id: 'tee-flat', size: 'tee', pose: ['flat', 'male'], name: { fr: 'T-shirt à plat', en: 'T-shirt Flat' }, cut: { fr: 'Homme col rond', en: "Men's crew neck" }, family: 'tee' },
  { id: 'tee-body', size: 'tee', pose: ['body', 'male'], name: { fr: 'T-shirt porté', en: 'T-shirt On body' }, cut: { fr: 'Homme col rond', en: "Men's crew neck" }, family: 'tee' },
  { id: 'tee-women-flat', size: 'teeWomen', pose: ['flat', 'female', { armCut: 12, armAngle: 42 }], name: { fr: 'T-shirt à plat', en: 'T-shirt Flat' }, cut: { fr: 'Femme col rond', en: "Women's crew neck" }, family: 'tee' },
  { id: 'tee-women-body', size: 'teeWomen', pose: ['body', 'female'], name: { fr: 'T-shirt porté', en: 'T-shirt On body' }, cut: { fr: 'Femme col rond', en: "Women's crew neck" }, family: 'tee' },
  { id: 'tee-oversize-flat', size: 'teeOversize', pose: ['flat', 'male', { armCut: 20, armAngle: 36 }], name: { fr: 'T-shirt à plat', en: 'T-shirt Flat' }, cut: { fr: 'Oversize col rond', en: 'Oversize crew neck' }, family: 'tee' },
  { id: 'tee-oversize-body', size: 'teeOversize', pose: ['body', 'male', { armAngle: 50 }], name: { fr: 'T-shirt porté', en: 'T-shirt On body' }, cut: { fr: 'Oversize col rond', en: 'Oversize crew neck' }, family: 'tee' },
  { id: 'tee-vneck-flat', size: 'teeV', pose: ['flat', 'male'], name: { fr: 'T-shirt à plat', en: 'T-shirt Flat' }, cut: { fr: 'Homme col V', en: "Men's V-neck" }, family: 'tee' },
  { id: 'tee-vneck-body', size: 'teeV', pose: ['body', 'male'], name: { fr: 'T-shirt porté', en: 'T-shirt On body' }, cut: { fr: 'Homme col V', en: "Men's V-neck" }, family: 'tee' },
  { id: 'longsleeve-flat', size: 'longSleeve', pose: ['flat', 'male', { armCut: 60, armAngle: 62 }], name: { fr: 'Manches longues à plat', en: 'Long sleeve Flat' }, cut: { fr: 'Homme col rond', en: "Men's crew neck" }, family: 'longsleeve' },
  { id: 'longsleeve-body', size: 'longSleeve', pose: ['body', 'male', { armAngle: 62 }], name: { fr: 'Manches longues porté', en: 'Long sleeve On body' }, cut: { fr: 'Homme col rond', en: "Men's crew neck" }, family: 'longsleeve' },
  { id: 'longsleeve-relaxed-body', size: 'longSleeveRelaxed', pose: ['body', 'male', { armAngle: 64 }], name: { fr: 'Manches longues ample porté', en: 'Relaxed long sleeve On body' }, cut: { fr: 'Coupe ample', en: 'Relaxed fit' }, family: 'longsleeve' },
  { id: 'jersey-body', size: 'jersey', pose: ['body', 'male', { armAngle: 45 }], name: { fr: 'Maillot sport porté', en: 'Sport jersey On body' }, cut: { fr: 'Côtés en maille filet', en: 'Mesh side panels' }, family: 'jersey' },
  { id: 'jersey-down-body', size: 'jersey', pose: ['body', 'male', { armAngle: 68 }], name: { fr: 'Maillot sport bras baissés', en: 'Sport jersey Arms down' }, cut: { fr: 'Côtés en maille filet', en: 'Mesh side panels' }, family: 'jersey' },
  { id: 'sweat-body', size: 'sweat', pose: ['body', 'male', { armAngle: 62 }], name: { fr: 'Sweat col rond porté', en: 'Crewneck sweatshirt On body' }, cut: { fr: 'Molleton', en: 'Fleece' }, family: 'sweat' },
  { id: 'sweat-flat', size: 'sweat', pose: ['flat', 'male', { armCut: 58, armAngle: 62 }], name: { fr: 'Sweat col rond à plat', en: 'Crewneck sweatshirt Flat' }, cut: { fr: 'Molleton', en: 'Fleece' }, family: 'sweat' },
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

export async function buildGarment(def, h) {
  const t0 = Date.now();
  const p = SIZES[def.size];
  const g = buildTop(p);
  const [poseName, bodyName, extra] = def.pose;
  const pose = POSES[poseName](bodyName, extra || {});
  const place = placeTop(g, pose);
  const asm = assemble(g, h, place);
  console.log(`[${def.id}] ${asm.N} vertices, ${asm.tris.length / 3} triangles, ${asm.pairs.length / 2} seam pairs`);
  // collision body
  let inside;
  if (pose.kind === 'flat') {
    const backPc = g.pieces.find((q) => q.id === 'back');
    const outline = [];
    for (const s of backPc.segments) outline.push(...densify(s.path, 24).slice(0, -1));
    const B = pose.body;
    const a = (pose.armAngle * Math.PI) / 180;
    const sleeves = [1, -1].map((s) => ({
      J: [s * (B.shoulderJoint[0] + (pose.sleeveOut ?? 0)), B.shoulderJoint[1] + 1], d: [s * Math.cos(a), -Math.sin(a)],
      len: Math.min(pose.armCut ?? 99, p.sleeveLen - 3) + 3, halfW: p.sleeveHemHalf * 0.5 + 0.6,
    }));
    inside = slabInside({ outline, yOff: B.hps - p.length, half: 3.4, margin: 1.2, sleeves });
  } else {
    inside = mannequinInside(bodyName, { armAngle: pose.armAngle, armCut: pose.armCut });
  }
  let hanger = null;
  if (pose.hanger) {
    const B = pose.body;
    hanger = hangerCurve(p.shoulderHalf - 2.5, B.hps + 0.4, 6.2 + (B.hps - B.shoulderJoint[1] - 9.5) * 0.4);
    inside = unionInside(inside, hangerInside(hanger));
  }
  const sdf = buildSDF(inside, [-70, -45, -30], [70, 100, 30], 0.5, pose.kind === 'flat' ? 0.5 : 1.2);
  console.log(`[${def.id}] sdf ${sdf.nx}x${sdf.ny}x${sdf.nz} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const fast = !!opt.fast;
  const isFlat = pose.kind === 'flat';
  const phases = [
    { name: 'sew', frames: fast ? 120 : 160, gravity: false, sewStep: 0.06, damping: 0.9, bend: 0.03, self: isFlat, friction: isFlat ? 0.3 : 0.1 },
    { name: 'settle', frames: fast ? 150 : 260, gravity: true, damping: 0.985, bend: 0.07, friction: isFlat ? 0.35 : 0.1, compress: 1.0 },
    { name: 'relax', frames: fast ? 60 : 120, gravity: true, damping: 0.93, bend: 0.07, friction: 0.35, compress: 1.0 },
  ];
  if (opt.only) phases.splice(+opt.only);
  simulate(asm, sdf, {
    h, phases, thickness: 0.28, substeps: 12,
    stiffen: (k, a) => {
      for (let i = 0; i < a.N; i++) {
        const pc = g.pieces[a.pieceOf[i]];
        const [, y] = a.all2d[i];
        if (pc.material === 'rib') k[i] = 2.5;
        else if ((pc.id === 'front' || pc.id === 'back' || pc.id.startsWith('side')) && y < 2.6 && !p.waistband) k[i] = 3.5;
        else if (pc.id.startsWith('sleeve') && y < 2.6 && !p.cuff) k[i] = 3.5;
      }
    },
    log: (m) => console.log(`[${def.id}] ${m}`),
  });
  const rep = weldGroups(asm.N, asm.pairs);
  snapWelds(asm.pos, rep);
  const smooth = smoothCopy(asm.pos, asm.tris, rep, 40, 0.55);
  const normals = vertexNormals(asm.pos, asm.tris, rep);
  const extraOcc = hanger ? [hangerMesh(hanger)] : [];
  const { aoOut, aoIn } = bakeAO(asm.pos, asm.tris, normals, extraOcc, fast ? 24 : 64);
  const free = freeEdges(asm.tris, rep);
  // bounds
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < asm.N; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], asm.pos[i * 3 + k]); max[k] = Math.max(max[k], asm.pos[i * 3 + k]); }
  // per piece: outline, pattern bbox and gradient direction (pattern → height)
  const pieces = g.pieces.map((pc, pi) => {
    const outline = [];
    for (const s of pc.segments) { const d = densify(s.path, 24); outline.push(...d.slice(0, -1)); }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of outline) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    // least squares: height ≈ a x + b y + c
    let S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], R = [0, 0, 0];
    for (let i = 0; i < asm.N; i++) if (asm.pieceOf[i] === pi) {
      const v = [asm.all2d[i][0], asm.all2d[i][1], 1], hh = asm.pos[i * 3 + 1];
      for (let r = 0; r < 3; r++) { R[r] += v[r] * hh; for (let c = 0; c < 3; c++) S[r][c] += v[r] * v[c]; }
    }
    const coef = solve3(S, R);
    return {
      id: pc.id, label: pc.label, material: pc.material,
      outline: outline.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]),
      segments: pc.segments.map((s) => ({ name: s.name, pts: densify(s.path, 16).map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]) })),
      bbox: [x0, y0, x1, y1].map((v) => +v.toFixed(2)),
      height: coef.map((v) => +v.toFixed(5)),
    };
  });
  const meta = {
    id: def.id, name: def.name, cut: def.cut, family: def.family, pose: poseName, body: bodyName,
    vertexCount: asm.N, triangleCount: asm.tris.length / 3,
    bounds: { min, max }, hanger: hanger ? hanger.filter((_, i) => i % 2 === 0).map((q) => q.map((v) => +v.toFixed(2))) : null,
    pieces, thickness: def.family === 'sweat' ? 0.32 : 0.16,
    seams: g.seams.map((s) => ({ a: s.a, b: s.b })),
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
  const h = parseFloat(opt.h || '0.9');
  const list = only.length ? GARMENTS.filter((g) => only.includes(g.id)) : GARMENTS;
  for (const def of list) await buildGarment(def, h);
  if (!only.length || opt.catalog) {
    const fs = await import('node:fs');
    const cat = GARMENTS.map((g) => ({ id: g.id, name: g.name, cut: g.cut, family: g.family, pose: g.pose[0] }));
    fs.writeFileSync(path.join(OUT, 'catalog.json'), JSON.stringify(cat, null, 1));
  }
}
