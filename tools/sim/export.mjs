// Post-processing of a simulated garment: weld seams, smooth copy (for the wrinkle slider), baked AO, binary export.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import fs from 'node:fs';
import path from 'node:path';

export function weldGroups(N, pairs) {
  const parent = new Int32Array(N);
  for (let i = 0; i < N; i++) parent[i] = i;
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let k = 0; k < pairs.length; k += 2) {
    const a = find(pairs[k]), b = find(pairs[k + 1]);
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  }
  const rep = new Int32Array(N);
  for (let i = 0; i < N; i++) rep[i] = find(i);
  return rep;
}

export function snapWelds(pos, rep) {
  const N = rep.length;
  const acc = new Float64Array(N * 3), cnt = new Float64Array(N);
  for (let i = 0; i < N; i++) { const r = rep[i]; acc[r * 3] += pos[i * 3]; acc[r * 3 + 1] += pos[i * 3 + 1]; acc[r * 3 + 2] += pos[i * 3 + 2]; cnt[r]++; }
  for (let i = 0; i < N; i++) { const r = rep[i]; for (let k = 0; k < 3; k++) pos[i * 3 + k] = acc[r * 3 + k] / cnt[r]; }
}

// adjacency on the welded mesh
function neighbours(N, tris, rep) {
  const nb = Array.from({ length: N }, () => new Set());
  for (let t = 0; t < tris.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = rep[tris[t + e]], b = rep[tris[t + ((e + 1) % 3)]];
      nb[a].add(b); nb[b].add(a);
    }
  }
  return nb;
}

export function smoothCopy(pos, tris, rep, iterations = 30, lambda = 0.5) {
  const N = rep.length;
  const nb = neighbours(N, tris, rep);
  let p = Float64Array.from(pos), q = new Float64Array(p.length);
  for (let it = 0; it < iterations; it++) {
    // Taubin smoothing (shrink-free)
    for (const fac of [lambda, -lambda * 1.04]) {
      for (let i = 0; i < N; i++) {
        if (rep[i] !== i) continue;
        const s = nb[i];
        if (!s.size) { q[i * 3] = p[i * 3]; q[i * 3 + 1] = p[i * 3 + 1]; q[i * 3 + 2] = p[i * 3 + 2]; continue; }
        let x = 0, y = 0, z = 0;
        for (const j of s) { x += p[j * 3]; y += p[j * 3 + 1]; z += p[j * 3 + 2]; }
        x /= s.size; y /= s.size; z /= s.size;
        q[i * 3] = p[i * 3] + fac * (x - p[i * 3]);
        q[i * 3 + 1] = p[i * 3 + 1] + fac * (y - p[i * 3 + 1]);
        q[i * 3 + 2] = p[i * 3 + 2] + fac * (z - p[i * 3 + 2]);
      }
      for (let i = 0; i < N; i++) { const r = rep[i]; p[i * 3] = q[r * 3]; p[i * 3 + 1] = q[r * 3 + 1]; p[i * 3 + 2] = q[r * 3 + 2]; }
    }
  }
  return p;
}

export function vertexNormals(pos, tris, rep) {
  const N = rep.length;
  const n = new Float64Array(N * 3);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [tris[t], tris[t + 1], tris[t + 2]]) { const r = rep[i] * 3; n[r] += nx; n[r + 1] += ny; n[r + 2] += nz; }
  }
  for (let i = 0; i < N; i++) {
    const r = rep[i] * 3;
    const l = Math.hypot(n[r], n[r + 1], n[r + 2]) || 1;
    n[i * 3] = n[r] / l; n[i * 3 + 1] = n[r + 1] / l; n[i * 3 + 2] = n[r + 2] / l;
  }
  return n;
}

// ambient occlusion per vertex (outside and inside), garment + extra occluders (hanger)
export function bakeAO(pos, tris, normals, extra = [], rays = 48, maxDist = 14) {
  const N = pos.length / 3;
  const geo = new THREE.BufferGeometry();
  const allPos = [Array.from(pos)], allIdx = [Array.from(tris)];
  let off = N;
  for (const m of extra) { allPos.push(m.pos); allIdx.push(m.idx.map((i) => i + off)); off += m.pos.length / 3; }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(allPos.flat(), 3));
  geo.setIndex(allIdx.flat());
  const bvh = new MeshBVH(geo);
  const ray = new THREE.Ray();
  const dirs = [];
  // cosine weighted hemisphere samples (fibonacci)
  for (let k = 0; k < rays; k++) {
    const u = (k + 0.5) / rays, phi = k * 2.399963;
    const r = Math.sqrt(u);
    dirs.push([r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(1 - u)]);
  }
  const aoOut = new Uint8Array(N), aoIn = new Uint8Array(N);
  const tmp = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    for (const side of [1, -1]) {
      nn.set(normals[i * 3] * side, normals[i * 3 + 1] * side, normals[i * 3 + 2] * side);
      t1.set(Math.abs(nn.x) < 0.9 ? 1 : 0, Math.abs(nn.x) < 0.9 ? 0 : 1, 0).cross(nn).normalize();
      t2.copy(nn).cross(t1);
      let occ = 0;
      for (const d of dirs) {
        tmp.set(0, 0, 0).addScaledVector(t1, d[0]).addScaledVector(t2, d[1]).addScaledVector(nn, d[2]);
        ray.origin.set(pos[i * 3] + nn.x * 0.08, pos[i * 3 + 1] + nn.y * 0.08, pos[i * 3 + 2] + nn.z * 0.08);
        ray.direction.copy(tmp);
        const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0.02, maxDist);
        if (hit) occ += 1 - Math.pow(hit.distance / maxDist, 0.7);
      }
      const v = Math.round(255 * Math.max(0, 1 - occ / rays));
      if (side > 0) aoOut[i] = v; else aoIn[i] = v;
    }
  }
  return { aoOut, aoIn };
}

export function freeEdges(tris, rep, pairsSet) {
  // boundary edges of the welded mesh (an edge is free if only one triangle uses it after welding)
  const m = new Map();
  for (let t = 0; t < tris.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[t + e], b = tris[t + ((e + 1) % 3)];
      const ra = rep[a], rb = rep[b];
      const k = ra < rb ? ra + ',' + rb : rb + ',' + ra;
      const v = m.get(k);
      if (v) v.n++; else m.set(k, { n: 1, a, b });
    }
  }
  const out = [];
  for (const v of m.values()) if (v.n === 1) out.push(v.a, v.b);
  return out;
}

export function writeGarment(outDir, id, meta, data) {
  fs.mkdirSync(outDir, { recursive: true });
  const parts = [];
  const addArr = (name, arr) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const pad = (4 - (bytes.length % 4)) % 4;
    parts.push({ name, type: arr.constructor.name, length: arr.length, bytes, pad });
  };
  for (const [k, v] of Object.entries(data)) addArr(k, v);
  let offset = 0;
  meta.buffers = {};
  for (const p of parts) { meta.buffers[p.name] = { type: p.type, offset, length: p.length }; offset += p.bytes.length + p.pad; }
  const buf = Buffer.alloc(offset);
  for (const p of parts) Buffer.from(p.bytes).copy(buf, meta.buffers[p.name].offset);
  fs.writeFileSync(path.join(outDir, id + '.bin'), buf);
  fs.writeFileSync(path.join(outDir, id + '.json'), JSON.stringify(meta));
  return offset;
}
