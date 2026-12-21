// Position based cloth simulation (small-steps XPBD) used offline to drape the sewn pattern pieces.
import { parseRef, segmentCounts, meshPiece } from './mesh2d.mjs';
import { resample } from './geom2d.mjs';

export function assemble(g, h, place) {
  const counts = segmentCounts(g, h);
  const pieces = [];
  let base = 0;
  const all2d = [], pieceOf = [], tris = [];
  g.pieces.forEach((pc, pi) => {
    const m = meshPiece(pc, counts, h, 0.32, pi + 3);
    m.base = base;
    pieces.push({ id: pc.id, mesh: m, def: pc });
    for (const p of m.pts) { all2d.push(p); pieceOf.push(pi); }
    for (const t of m.tris) tris.push(t + base);
    base += m.pts.length;
  });
  const N = all2d.length;
  const pos = new Float64Array(N * 3);
  for (let i = 0; i < N; i++) {
    const pc = g.pieces[pieceOf[i]];
    const q = place(pc.id, all2d[i][0], all2d[i][1]);
    pos[i * 3] = q[0]; pos[i * 3 + 1] = q[1]; pos[i * 3 + 2] = q[2];
  }
  // seams: list of particle pairs
  const pairs = [];
  const segChain = (refs) => {
    const out = [];
    refs.forEach((ref, k) => {
      const pc = pieces.find((p) => p.id === ref.piece);
      let v = pc.mesh.segVerts[ref.seg].map((i) => i + pc.mesh.base);
      if (ref.rev) v = v.slice().reverse();
      if (k > 0) v = v.slice(1); // shared junction
      out.push(...v);
    });
    return out;
  };
  for (const seam of g.seams) {
    const A = seam.a.map(parseRef), B = seam.b.map(parseRef);
    let va = segChain(A), vb = segChain(B);
    if (va.length !== vb.length) throw new Error(`seam size mismatch ${seam.a} ${seam.b}: ${va.length} vs ${vb.length}`);
    const explicit = seam.a.concat(seam.b).some((r) => r.startsWith('-')) || seam.chain || A.length > 1 || B.length > 1;
    if (!explicit) {
      // orient by initial proximity (sampled along the seam)
      const score = (rev) => {
        let s = 0;
        for (let k = 0; k <= 8; k++) {
          const ia = va[Math.round((k / 8) * (va.length - 1))];
          const kb = Math.round((k / 8) * (vb.length - 1));
          const ib = vb[rev ? vb.length - 1 - kb : kb];
          s += Math.hypot(pos[ia * 3] - pos[ib * 3], pos[ia * 3 + 1] - pos[ib * 3 + 1], pos[ia * 3 + 2] - pos[ib * 3 + 2]);
        }
        return s;
      };
      if (score(true) < score(false)) vb = vb.slice().reverse();
    }
    for (let k = 0; k < va.length; k++) if (va[k] !== vb[k]) pairs.push(va[k], vb[k]);
  }
  return { N, all2d, pieceOf, tris, pos, pairs, pieces, counts };
}

function buildConstraints(N, tris, all2d) {
  const edgeMap = new Map();
  const key = (a, b) => (a < b ? a * N + b : b * N + a);
  const stretch = [], bend = [];
  const triOfEdge = new Map();
  for (let t = 0; t < tris.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[t + e], b = tris[t + ((e + 1) % 3)], c = tris[t + ((e + 2) % 3)];
      const k = key(a, b);
      if (!edgeMap.has(k)) { edgeMap.set(k, [a, b]); triOfEdge.set(k, [c]); } else triOfEdge.get(k).push(c);
    }
  }
  const d2 = (a, b) => Math.hypot(all2d[a][0] - all2d[b][0], all2d[a][1] - all2d[b][1]);
  for (const [k, [a, b]] of edgeMap) {
    stretch.push(a, b, d2(a, b));
    const opp = triOfEdge.get(k);
    if (opp.length === 2) bend.push(opp[0], opp[1], d2(opp[0], opp[1]));
  }
  // boundary flags
  const boundary = new Uint8Array(N);
  for (const [k, [a, b]] of edgeMap) if (triOfEdge.get(k).length === 1) { boundary[a] = 1; boundary[b] = 1; }
  return { stretch: Float64Array.from(stretch), bend: Float64Array.from(bend), boundary, edgeMap };
}

export function simulate(asm, sdf, opts = {}) {
  const { N, tris, all2d, pairs, pieceOf } = asm;
  const x = asm.pos, prev = Float64Array.from(x);
  const { stretch, bend, boundary } = buildConstraints(N, tris, all2d);
  asm.boundary = boundary;
  const h = opts.h;
  // per-particle bending multiplier (hems are double layers: stiffer)
  const bendK = new Float64Array(N).fill(1);
  if (opts.stiffen) opts.stiffen(bendK, asm);
  const thickness = opts.thickness ?? 0.3;
  const friction = opts.friction ?? 0.4;
  const substeps = opts.substeps ?? 14;
  const dtF = 1 / 60;
  const dt = dtF / substeps;
  const g = -981 * dt * dt;
  const out = [0, 0, 0, 0];
  const seamNear = new Uint8Array(N);
  for (let k = 0; k < pairs.length; k++) seamNear[pairs[k]] = 1;
  // self collision setup
  const rSelf = opts.selfRadius ?? h * 0.42;
  const cell = rSelf * 2.2;
  const hash = new Map();
  let selfPairs = [];
  const selfOn = opts.selfCollision !== false;
  const phases = opts.phases;
  let frame = 0;
  const log = opts.log || (() => {});
  const kStretch = opts.stretchK ?? 1.0;
  // pinned particles (rigid parts such as a cap brim) keep their initial position
  const pinned = opts.pinned || null;
  const pinPos = pinned ? Float64Array.from(x) : null;
  for (const ph of phases) {
    for (let f = 0; f < ph.frames; f++, frame++) {
      const grav = ph.gravity ? g : 0;
      const damp = ph.damping ?? 0.985;
      const sewStep = ph.sewStep ?? 0; // max closing per substep (cm), 0 = rigid
      const bendStiff = ph.bend ?? opts.bend ?? 0.08;
      // optional extra acceleration (cm/s²) on a subset of particles, e.g. to push a hood down onto the back
      const acc = ph.accel && opts.accelMask ? ph.accel.map((a) => a * dt * dt) : null;
      // self collision candidates
      if (selfOn && ph.self !== false && frame % 2 === 0) {
        hash.clear();
        for (let i = 0; i < N; i++) {
          const cx = Math.floor(x[i * 3] / cell), cy = Math.floor(x[i * 3 + 1] / cell), cz = Math.floor(x[i * 3 + 2] / cell);
          const kk = (cx * 73856093) ^ (cy * 19349663) ^ (cz * 83492791);
          let arr = hash.get(kk); if (!arr) { arr = []; hash.set(kk, arr); } arr.push(i);
        }
        selfPairs = [];
        const lim = (rSelf * 2 + 0.3) ** 2;
        for (let i = 0; i < N; i++) {
          const cx = Math.floor(x[i * 3] / cell), cy = Math.floor(x[i * 3 + 1] / cell), cz = Math.floor(x[i * 3 + 2] / cell);
          for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (let oz = -1; oz <= 1; oz++) {
            const kk = ((cx + ox) * 73856093) ^ ((cy + oy) * 19349663) ^ ((cz + oz) * 83492791);
            const arr = hash.get(kk); if (!arr) continue;
            for (const j of arr) {
              if (j <= i) continue;
              const dx = x[i * 3] - x[j * 3], dy = x[i * 3 + 1] - x[j * 3 + 1], dz = x[i * 3 + 2] - x[j * 3 + 2];
              if (dx * dx + dy * dy + dz * dz > lim) continue;
              if (pieceOf[i] === pieceOf[j]) {
                const r2 = Math.hypot(all2d[i][0] - all2d[j][0], all2d[i][1] - all2d[j][1]);
                if (r2 < rSelf * 2 * 1.6) continue;
              } else if (seamNear[i] || seamNear[j] || (boundary[i] && boundary[j])) {
                continue;
              }
              selfPairs.push(i, j);
            }
          }
        }
      }
      for (let s = 0; s < substeps; s++) {
        // integrate
        for (let i = 0; i < N; i++) {
          const i3 = i * 3;
          const vx = (x[i3] - prev[i3]) * damp, vy = (x[i3 + 1] - prev[i3 + 1]) * damp, vz = (x[i3 + 2] - prev[i3 + 2]) * damp;
          prev[i3] = x[i3]; prev[i3 + 1] = x[i3 + 1]; prev[i3 + 2] = x[i3 + 2];
          x[i3] += vx; x[i3 + 1] += vy + grav; x[i3 + 2] += vz;
          if (acc && opts.accelMask[i]) { x[i3] += acc[0]; x[i3 + 1] += acc[1]; x[i3 + 2] += acc[2]; }
        }
        // stretch
        for (let c = 0; c < stretch.length; c += 3) {
          const a = stretch[c] * 3, b = stretch[c + 1] * 3, r = stretch[c + 2];
          const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2];
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
          let C = d - r;
          // fabric resists stretching more than compression (compression makes folds)
          const k = C > 0 ? kStretch : kStretch * (ph.compress ?? 0.9);
          const corr = (0.5 * k * C) / d;
          x[a] += dx * corr; x[a + 1] += dy * corr; x[a + 2] += dz * corr;
          x[b] -= dx * corr; x[b + 1] -= dy * corr; x[b + 2] -= dz * corr;
        }
        // bending (distance across edge pairs)
        for (let c = 0; c < bend.length; c += 3) {
          const ia = bend[c], ib = bend[c + 1];
          const a = ia * 3, b = ib * 3, r = bend[c + 2];
          const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2];
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
          const C = d - r;
          if (C > 0) continue; // only resist folding (stretch handled above)
          const k = bendStiff * 0.5 * (bendK[ia] + bendK[ib]);
          const corr = (0.5 * Math.min(1, k) * C) / d;
          x[a] += dx * corr; x[a + 1] += dy * corr; x[a + 2] += dz * corr;
          x[b] -= dx * corr; x[b + 1] -= dy * corr; x[b + 2] -= dz * corr;
        }
        // seams
        for (let c = 0; c < pairs.length; c += 2) {
          const a = pairs[c] * 3, b = pairs[c + 1] * 3;
          const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2];
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d < 1e-9) continue;
          const target = sewStep > 0 ? Math.max(0, d - sewStep) : 0;
          const corr = (0.5 * (d - target)) / d;
          x[a] += dx * corr; x[a + 1] += dy * corr; x[a + 2] += dz * corr;
          x[b] -= dx * corr; x[b + 1] -= dy * corr; x[b + 2] -= dz * corr;
        }
        // self collision
        if (selfOn && ph.self !== false) {
          const md = rSelf * 2;
          for (let c = 0; c < selfPairs.length; c += 2) {
            const a = selfPairs[c] * 3, b = selfPairs[c + 1] * 3;
            const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2];
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 >= md * md || d2 < 1e-12) continue;
            const d = Math.sqrt(d2);
            const corr = (0.5 * (d - md)) / d;
            x[a] += dx * corr; x[a + 1] += dy * corr; x[a + 2] += dz * corr;
            x[b] -= dx * corr; x[b + 1] -= dy * corr; x[b + 2] -= dz * corr;
          }
        }
        // extra garment-specific constraints (e.g. a pressed collar stays folded down)
        if (opts.constrain) opts.constrain(x);
        if (pinned) for (let i = 0; i < N; i++) if (pinned[i]) {
          const i3 = i * 3;
          x[i3] = prev[i3] = pinPos[i3]; x[i3 + 1] = prev[i3 + 1] = pinPos[i3 + 1]; x[i3 + 2] = prev[i3 + 2] = pinPos[i3 + 2];
        }
        // body collision + friction
        if (ph.collide !== false) {
          for (let i = 0; i < N; i++) {
            const i3 = i * 3;
            if (pinned && pinned[i]) continue;
            sdf.sample(x[i3], x[i3 + 1], x[i3 + 2], out);
            const pen = thickness - out[0];
            if (pen > 0) {
              const nx = out[1], ny = out[2], nz = out[3];
              x[i3] += nx * pen; x[i3 + 1] += ny * pen; x[i3 + 2] += nz * pen;
              // friction: remove part of the tangential motion of this substep
              const mx = x[i3] - prev[i3], my = x[i3 + 1] - prev[i3 + 1], mz = x[i3 + 2] - prev[i3 + 2];
              const mn = mx * nx + my * ny + mz * nz;
              const tx = mx - mn * nx, ty = my - mn * ny, tz = mz - mn * nz;
              const fr = ph.friction ?? friction;
              x[i3] -= tx * fr; x[i3 + 1] -= ty * fr; x[i3 + 2] -= tz * fr;
            }
          }
        }
      }
      if (frame % 50 === 0) {
        let maxSeam = 0, worst = 0;
        for (let c = 0; c < pairs.length; c += 2) {
          const a = pairs[c] * 3, b = pairs[c + 1] * 3;
          const gap = Math.hypot(x[b] - x[a], x[b + 1] - x[a + 1], x[b + 2] - x[a + 2]);
          if (gap > maxSeam) { maxSeam = gap; worst = c; }
        }
        const nm = (i) => asm.pieces?.[pieceOf[i]]?.id ?? pieceOf[i];
        log(`frame ${frame} phase ${ph.name} maxSeamGap ${maxSeam.toFixed(2)} (${nm(pairs[worst])}/${nm(pairs[worst + 1])}) self ${selfPairs.length / 2}`);
      }
    }
  }
  // final: snap seam pairs together
  for (let c = 0; c < pairs.length; c += 2) {
    const a = pairs[c] * 3, b = pairs[c + 1] * 3;
    const pa = pinned && pinned[pairs[c]], pb = pinned && pinned[pairs[c + 1]];
    for (let k = 0; k < 3; k++) { const m = pa ? x[a + k] : pb ? x[b + k] : (x[a + k] + x[b + k]) / 2; x[a + k] = m; x[b + k] = m; }
  }
  return asm;
}
