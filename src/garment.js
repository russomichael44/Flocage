// Loads a simulated garment (json + bin) and builds the render geometry: outside / inside surfaces with
// fabric thickness, rounded folded edges at hems, welded smooth normals, atlas UVs from the sewing pattern.
import * as THREE from 'three';

const TYPES = { Float32Array, Int16Array, Uint8Array, Uint32Array, Int32Array };
const base = import.meta.env?.BASE_URL ?? './';

export async function loadGarment(id) {
  const [meta, buf] = await Promise.all([
    fetch(`${base}garments/${id}.json`).then((r) => r.json()),
    fetch(`${base}garments/${id}.bin`).then((r) => r.arrayBuffer()),
  ]);
  return parseGarment(id, meta, buf);
}

export function parseGarment(id, meta, buf) {
  const get = (n) => { const b = meta.buffers[n]; return new TYPES[b.type](buf, b.offset, b.length); };
  const g = {
    meta, id,
    position: get('position'), smooth: get('smooth'), pattern: get('pattern'), piece: get('piece'),
    aoOut: get('aoOut'), aoIn: get('aoIn'), index: get('index'), weld: get('weld'), free: get('free'),
  };
  g.N = meta.vertexCount;
  if (!g.smooth.length) g.smooth = g.position; // rigid object: nothing to smooth
  if (meta.parts) for (const k of ['partPos', 'partNor', 'partAo', 'partIdx', 'floorShade']) g[k] = get(k);
  // which segments are sewn
  const sewn = new Set();
  for (const s of meta.seams) for (const r of [...s.a, ...s.b]) sewn.add(r.replace(/^-/, ''));
  for (const pc of meta.pieces) for (const sg of pc.segments) sg.sewn = sewn.has(pc.id + '.' + sg.name);
  g.hemDist = hemDistance(g);
  return g;
}

// distance (cm, along the surface) from each vertex to the nearest free edge (hem, cuff edge…)
function hemDistance(g) {
  const { N, index, weld, pattern, free } = g;
  const nb = Array.from({ length: N }, () => []);
  for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = weld[index[t + e]], b = weld[index[t + ((e + 1) % 3)]];
    const ia = index[t + e], ib = index[t + ((e + 1) % 3)];
    const d = Math.hypot(pattern[ia * 2] - pattern[ib * 2], pattern[ia * 2 + 1] - pattern[ib * 2 + 1]);
    nb[a].push(b, d); nb[b].push(a, d);
  }
  const dist = new Float32Array(N).fill(1e9);
  // simple bucketed Dijkstra (small graph)
  let frontier = [];
  for (let k = 0; k < free.length; k++) { const r = weld[free[k]]; dist[r] = 0; frontier.push(r); }
  let it = 0;
  while (frontier.length && it++ < 60) {
    const next = [];
    for (const v of frontier) {
      const L = nb[v];
      for (let k = 0; k < L.length; k += 2) {
        const w = L[k], nd = dist[v] + L[k + 1];
        if (nd < dist[w] - 1e-4 && nd < 6) { dist[w] = nd; next.push(w); }
      }
    }
    frontier = next;
  }
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) out[i] = dist[weld[i]];
  return out;
}

// pack pieces into an atlas with a uniform scale (px per cm)
export function atlasLayout(meta, size) {
  const pad = 2.5;
  const items = meta.pieces.map((p, i) => ({ i, w: p.bbox[2] - p.bbox[0] + pad * 2, h: p.bbox[3] - p.bbox[1] + pad * 2 }));
  const total = items.reduce((s, it) => s + it.w * it.h, 0);
  let rowW = Math.max(Math.sqrt(total) * 1.08, ...items.map((it) => it.w));
  let best = null;
  for (let attempt = 0; attempt < 30; attempt++) {
    const sorted = items.slice().sort((a, b) => b.h - a.h);
    let x = 0, y = 0, rowH = 0, maxW = 0;
    const pos = {};
    for (const it of sorted) {
      if (x + it.w > rowW) { x = 0; y += rowH; rowH = 0; }
      pos[it.i] = [x, y]; x += it.w; rowH = Math.max(rowH, it.h); maxW = Math.max(maxW, x);
    }
    const H = y + rowH;
    const side = Math.max(maxW, H);
    if (!best || side < best.side) best = { side, pos };
    rowW *= 1.05;
  }
  const scale = size / best.side; // px per cm
  const rects = meta.pieces.map((p, i) => {
    const [x, y] = best.pos[i];
    return { x: (x + pad) * scale, y: (y + pad) * scale, x0: p.bbox[0], y1: p.bbox[3], w: (p.bbox[2] - p.bbox[0]) * scale, h: (p.bbox[3] - p.bbox[1]) * scale };
  });
  return { size, scale, rects, cm: best.side };
}

// pattern (cm, piece local) → atlas pixel
export const toAtlas = (L, pi, x, y) => { const r = L.rects[pi]; return [r.x + (x - r.x0) * L.scale, r.y + (r.y1 - y) * L.scale]; };

export class GarmentGeometry {
  constructor(g, layout) {
    this.g = g;
    this.layout = layout;
    const { N, meta } = g;
    this.N = N;
    const matIndex = { main: 0, rib: 1, mesh: 2 };
    this.pieceMat = meta.pieces.map((p) => matIndex[p.material] ?? 0);
    // per-piece thickness factor (stiffened cap brim…)
    this.pieceThick = meta.pieces.map((p) => p.thick || 1);
    // weld groups (vertices sewn together), for crease-aware shading across seams
    const groups = new Map();
    for (let i = 0; i < N; i++) { const r = g.weld[i]; let L = groups.get(r); if (!L) groups.set(r, (L = [])); L.push(i); }
    this.weldGroups = [...groups.values()].filter((L) => L.length > 1);
    this.rawNormal = new Float32Array(N * 3);
    this.shadeNormal = new Float32Array(N * 3);
    // atlas uvs
    this.uv = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const [ax, ay] = toAtlas(layout, g.piece[i], g.pattern[i * 2], g.pattern[i * 2 + 1]);
      this.uv[i * 2] = ax / layout.size; this.uv[i * 2 + 1] = ay / layout.size;
    }
    this.base = new Float32Array(N * 3);
    this.normal = new Float32Array(N * 3);
    // boundary info for rims
    this.buildRimTopology();
    this.outside = this.makeSurface(false);
    this.inside = this.makeSurface(true);
    this.rim = this.makeRim();
    this.update({ wrinkles: 0.5, enabled: true });
  }

  buildRimTopology() {
    const { free } = this.g;
    const N = this.N;
    // per boundary vertex: list of free edges
    const verts = new Map();
    for (let k = 0; k < free.length; k += 2) {
      const a = free[k], b = free[k + 1];
      for (const v of [a, b]) if (!verts.has(v)) verts.set(v, verts.size);
    }
    this.rimVerts = [...verts.keys()];
    this.rimIndexOf = verts;
    this.rimEdges = free;
  }

  sortedIndex(flip) {
    const { index, piece, meta } = this.g;
    const groups = [[], [], []];
    for (let t = 0; t < index.length; t += 3) {
      if (flip && meta.pieces[piece[index[t]]].solid) continue; // the hidden inside of a handle
      const m = this.pieceMat[piece[index[t]]];
      if (flip) groups[m].push(index[t], index[t + 2], index[t + 1]);
      else groups[m].push(index[t], index[t + 1], index[t + 2]);
    }
    return groups;
  }

  makeSurface(inside) {
    const geo = new THREE.BufferGeometry();
    const N = this.N;
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2));
    const ao = new Float32Array(N);
    const src = inside ? this.g.aoIn : this.g.aoOut;
    for (let i = 0; i < N; i++) ao[i] = src[i] / 255;
    geo.setAttribute('ao', new THREE.BufferAttribute(ao, 1));
    const groups = this.sortedIndex(inside);
    const idx = [];
    groups.forEach((gr, m) => { if (gr.length) { geo.addGroup(idx.length, gr.length, m); idx.push(...gr); } });
    geo.setIndex(idx);
    return geo;
  }

  makeRim() {
    const K = 6; // segments around the folded edge
    const nv = this.rimVerts.length;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * (K + 1) * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nv * (K + 1) * 3), 3));
    const uv = new Float32Array(nv * (K + 1) * 2), ao = new Float32Array(nv * (K + 1));
    this.rimVerts.forEach((v, r) => {
      for (let k = 0; k <= K; k++) {
        uv[(r * (K + 1) + k) * 2] = this.uv[v * 2]; uv[(r * (K + 1) + k) * 2 + 1] = this.uv[v * 2 + 1];
        ao[r * (K + 1) + k] = (this.g.aoOut[v] * (1 - k / K) + this.g.aoIn[v] * (k / K)) / 255;
      }
    });
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('ao', new THREE.BufferAttribute(ao, 1));
    const idx = [];
    const E = this.rimEdges;
    for (let e = 0; e < E.length; e += 2) {
      const a = this.rimIndexOf.get(E[e]), b = this.rimIndexOf.get(E[e + 1]);
      for (let k = 0; k < K; k++) {
        const a0 = a * (K + 1) + k, a1 = a0 + 1, b0 = b * (K + 1) + k, b1 = b0 + 1;
        // wound so the folded edge faces outward (from the outside surface, around the edge, to the inside)
        idx.push(a0, a1, b0, a1, b1, b0);
      }
    }
    // material groups by piece
    geo.setIndex(idx);
    const groups = [[], [], []];
    for (let e = 0, q = 0; e < E.length; e += 2, q += K * 6) {
      const m = this.pieceMat[this.g.piece[E[e]]];
      groups[m].push(...idx.slice(q, q + K * 6));
    }
    const all = [];
    geo.clearGroups();
    groups.forEach((gr, m) => { if (gr.length) { geo.addGroup(all.length, gr.length, m); all.push(...gr); } });
    geo.setIndex(all);
    this.rimK = K;
    return geo;
  }

  // wrinkles: 0 … 1 (0.5 = simulated), enabled false → smoothed garment
  update({ wrinkles = 0.5, enabled = true, thickness } = {}) {
    const { N, g } = this;
    const k = enabled ? wrinkles * 2 : 0.15;
    const P = this.base;
    for (let i = 0; i < N * 3; i++) P[i] = g.smooth[i] + (g.position[i] - g.smooth[i]) * k;
    // welded normals
    const n = this.normal;
    n.fill(0);
    const idx = g.index, weld = g.weld;
    const raw = this.rawNormal;
    raw.fill(0);
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [idx[t], idx[t + 1], idx[t + 2]]) {
        const r = weld[v] * 3; n[r] += nx; n[r + 1] += ny; n[r + 2] += nz;
        raw[v * 3] += nx; raw[v * 3 + 1] += ny; raw[v * 3 + 2] += nz;
      }
    }
    for (let i = 0; i < N; i++) {
      const r = weld[i] * 3;
      const l = Math.hypot(n[r], n[r + 1], n[r + 2]) || 1;
      if (weld[i] !== i) continue;
      n[r] /= l; n[r + 1] /= l; n[r + 2] /= l;
    }
    for (let i = 0; i < N; i++) { const r = weld[i] * 3; n[i * 3] = n[r]; n[i * 3 + 1] = n[r + 1]; n[i * 3 + 2] = n[r + 2]; }
    // shading normals: sewn pieces meeting at a sharp angle (cap crown on the brim, collar fold) keep their
    // own normal instead of a blurred average across the seam
    const sn = this.shadeNormal;
    sn.set(n);
    for (let i = 0; i < N; i++) { const l = Math.hypot(raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]) || 1; raw[i * 3] /= l; raw[i * 3 + 1] /= l; raw[i * 3 + 2] /= l; }
    for (const G of this.weldGroups) {
      for (const i of G) {
        let x = 0, y = 0, z = 0;
        for (const j of G) {
          const d = raw[i * 3] * raw[j * 3] + raw[i * 3 + 1] * raw[j * 3 + 1] + raw[i * 3 + 2] * raw[j * 3 + 2];
          if (d > 0.5) { x += raw[j * 3]; y += raw[j * 3 + 1]; z += raw[j * 3 + 2]; }
        }
        const l = Math.hypot(x, y, z) || 1;
        sn[i * 3] = x / l; sn[i * 3 + 1] = y / l; sn[i * 3 + 2] = z / l;
        // offsets follow the shared normal unless it is meaningless (pieces folded back to back)
        const d = n[i * 3] * sn[i * 3] + n[i * 3 + 1] * sn[i * 3 + 1] + n[i * 3 + 2] * sn[i * 3 + 2];
        if (d < 0.6) { n[i * 3] = sn[i * 3]; n[i * 3 + 1] = sn[i * 3 + 1]; n[i * 3 + 2] = sn[i * 3 + 2]; }
      }
    }
    const t = (thickness ?? g.meta.thickness ?? 0.16) / 2;
    const pk = this.pieceThick, pieceOf = g.piece;
    const po = this.outside.attributes.position.array, no = this.outside.attributes.normal.array;
    const pi = this.inside.attributes.position.array, ni = this.inside.attributes.normal.array;
    const hd = g.hemDist;
    this.half = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      // hems are folded double: thicker near free edges
      const kp = pk[pieceOf[i]];
      const hem = !g.meta.rigid && hd[i] < 2.6 ? 1 + (0.9 / kp) * (1 - Math.pow(hd[i] / 2.6, 3)) : 1;
      this.half[i] = t * hem * kp;
    }
    // pieces of different thickness sewn together (cap crown on the stiff brim) share one offset along the seam,
    // or their shells would step apart and open a crack
    for (const G of this.weldGroups) {
      let m = 0;
      for (const i of G) m = Math.max(m, this.half[i]);
      for (const i of G) this.half[i] = m;
    }
    for (let i = 0; i < N; i++) {
      const h = this.half[i];
      for (let c = 0; c < 3; c++) {
        po[i * 3 + c] = P[i * 3 + c] + n[i * 3 + c] * h;
        no[i * 3 + c] = sn[i * 3 + c];
        pi[i * 3 + c] = P[i * 3 + c] - n[i * 3 + c] * h;
        ni[i * 3 + c] = -sn[i * 3 + c];
      }
    }
    this.outside.attributes.position.needsUpdate = true; this.outside.attributes.normal.needsUpdate = true;
    this.inside.attributes.position.needsUpdate = true; this.inside.attributes.normal.needsUpdate = true;
    this.outside.computeBoundingSphere(); this.inside.computeBoundingSphere();
    this.updateRim();
    this.onUpdate?.();
  }

  updateRim() {
    const K = this.rimK;
    const E = this.rimEdges, P = this.base, n = this.normal;
    const nv = this.rimVerts.length;
    const edir = new Float32Array(nv * 3);
    for (let e = 0; e < E.length; e += 2) {
      const a = E[e], b = E[e + 1];
      const dx = P[b * 3] - P[a * 3], dy = P[b * 3 + 1] - P[a * 3 + 1], dz = P[b * 3 + 2] - P[a * 3 + 2];
      for (const v of [a, b]) {
        const nx = n[v * 3], ny = n[v * 3 + 1], nz = n[v * 3 + 2];
        // (b − a) × n points out of the surface across the free edge
        const ex = dy * nz - dz * ny, ey = dz * nx - dx * nz, ez = dx * ny - dy * nx;
        const r = this.rimIndexOf.get(v);
        edir[r * 3] += ex; edir[r * 3 + 1] += ey; edir[r * 3 + 2] += ez;
      }
    }
    const pos = this.rim.attributes.position.array, nor = this.rim.attributes.normal.array;
    this.rimVerts.forEach((v, r) => {
      let ex = edir[r * 3], ey = edir[r * 3 + 1], ez = edir[r * 3 + 2];
      const nx = n[v * 3], ny = n[v * 3 + 1], nz = n[v * 3 + 2];
      // keep e perpendicular to n
      const d = ex * nx + ey * ny + ez * nz;
      ex -= d * nx; ey -= d * ny; ez -= d * nz;
      const l = Math.hypot(ex, ey, ez) || 1;
      ex /= l; ey /= l; ez /= l;
      const h = this.half[v];
      for (let k = 0; k <= K; k++) {
        const th = (k / K) * Math.PI;
        const cx = nx * Math.cos(th) + ex * Math.sin(th) * 1.15, cy = ny * Math.cos(th) + ey * Math.sin(th) * 1.15, cz = nz * Math.cos(th) + ez * Math.sin(th) * 1.15;
        const o = (r * (K + 1) + k) * 3;
        pos[o] = P[v * 3] + cx * h; pos[o + 1] = P[v * 3 + 1] + cy * h; pos[o + 2] = P[v * 3 + 2] + cz * h;
        const nl = Math.hypot(cx, cy, cz) || 1;
        nor[o] = cx / nl; nor[o + 1] = cy / nl; nor[o + 2] = cz / nl;
      }
    });
    this.rim.attributes.position.needsUpdate = true; this.rim.attributes.normal.needsUpdate = true;
    this.rim.computeBoundingSphere();
  }

  dispose() { this.outside.dispose(); this.inside.dispose(); this.rim.dispose(); }
}
