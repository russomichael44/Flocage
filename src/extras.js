// Garment hardware rendered as real geometry: polo buttons, the zipper of the puffer vest (tape, interlocking
// teeth, slider and pull), the fabric-covered button on top of the cap and the strap buckle. Each item is anchored
// on the simulated surface (triangle + barycentric coordinates, or a chain of vertices) and follows it when the
// wrinkle setting changes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const v3 = () => new THREE.Vector3();

function hexMix(a, b, t) {
  return new THREE.Color(a).lerp(new THREE.Color(b), t);
}

export class Extras {
  constructor(geom, meta) {
    this.geom = geom;
    this.meta = meta;
    this.list = meta.extras || [];
    this.group = new THREE.Group();
    this.meshes = [];
    this.colour = '#cccccc';
    this.mats = {
      button: new THREE.MeshPhysicalMaterial({ color: 0xdddddd, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.25, side: THREE.DoubleSide }),
      hole: new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.9 }),
      thread: new THREE.MeshPhysicalMaterial({ color: 0xcccccc, roughness: 0.85, sheen: 0.6, sheenRoughness: 0.6 }),
      tape: new THREE.MeshPhysicalMaterial({ color: 0x777777, roughness: 0.78, sheen: 0.4, sheenRoughness: 0.6, side: THREE.DoubleSide }),
      teeth: new THREE.MeshPhysicalMaterial({ color: 0x555555, roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.3 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x34373b, metalness: 1, roughness: 0.3 }),
      silver: new THREE.MeshStandardMaterial({ color: 0xa4a8ad, metalness: 1, roughness: 0.33 }),
      cloth: new THREE.MeshPhysicalMaterial({ color: 0xcccccc, roughness: 0.92, sheen: 0.55, sheenRoughness: 0.7 }),
    };
    this.update();
  }

  // outside surface position, normal and the pattern frame (right = +x, up = +y of the piece) inside a triangle
  anchor(tri, bary) {
    const { g, base: P, normal: n, half } = this.geom;
    const I = g.index, uv = g.pattern;
    const vs = [I[tri * 3], I[tri * 3 + 1], I[tri * 3 + 2]];
    const pos = v3(), nor = v3();
    const Q = vs.map((v) => new THREE.Vector3(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]));
    vs.forEach((v, k) => {
      const h = half ? half[v] : 0.08;
      pos.x += bary[k] * (P[v * 3] + n[v * 3] * h);
      pos.y += bary[k] * (P[v * 3 + 1] + n[v * 3 + 1] * h);
      pos.z += bary[k] * (P[v * 3 + 2] + n[v * 3 + 2] * h);
      nor.x += bary[k] * n[v * 3]; nor.y += bary[k] * n[v * 3 + 1]; nor.z += bary[k] * n[v * 3 + 2];
    });
    nor.normalize();
    const [a, b, c] = vs;
    const d1x = uv[b * 2] - uv[a * 2], d1y = uv[b * 2 + 1] - uv[a * 2 + 1];
    const d2x = uv[c * 2] - uv[a * 2], d2y = uv[c * 2 + 1] - uv[a * 2 + 1];
    const det = d1x * d2y - d1y * d2x || 1e-9;
    const e1 = Q[1].clone().sub(Q[0]), e2 = Q[2].clone().sub(Q[0]);
    const up = e2.clone().multiplyScalar(d1x).sub(e1.clone().multiplyScalar(d2x)).divideScalar(det);
    up.addScaledVector(nor, -up.dot(nor)).normalize();
    const right = new THREE.Vector3().crossVectors(up, nor).normalize();
    return { pos, nor, up, right };
  }

  frame(a, lift = 0) {
    const m = new THREE.Matrix4().makeBasis(a.right, a.up, a.nor);
    m.setPosition(a.pos.clone().addScaledVector(a.nor, lift));
    return m;
  }

  add(geo, mat) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true; m.receiveShadow = true;
    this.group.add(m);
    this.meshes.push(m);
    return m;
  }

  clear() {
    for (const m of this.meshes) { this.group.remove(m); m.geometry.dispose(); }
    this.meshes = [];
  }

  update() {
    this.clear();
    if (!this.geom.half) return;
    const parts = { button: [], hole: [], thread: [], tape: [], teeth: [], metal: [], silver: [], cloth: [] };
    for (const e of this.list) {
      if (e.type === 'button') this.button(e, parts);
      else if (e.type === 'zipper') this.zipper(e, parts);
      else if (e.type === 'capButton') this.capButton(e, parts);
      else if (e.type === 'buckle') this.buckle(e, parts);
    }
    for (const [k, geos] of Object.entries(parts)) if (geos.length) this.add(mergeGeometries(geos), this.mats[k]);
  }

  // 4-hole shirt button sewn on with a cross of thread
  button(e, parts) {
    const a = this.anchor(e.tri, e.bary);
    const r = e.r || 0.55, k = r / 0.55;
    const prof = [[0, 0], [0.5, 0], [0.555, 0.04], [0.55, 0.11], [0.5, 0.155], [0.41, 0.135], [0.3, 0.075], [0, 0.065]].map(([x, y]) => new THREE.Vector2(x * k, y * k));
    const M = this.frame(a, 0.01);
    const body = new THREE.LatheGeometry(prof, 32).rotateX(Math.PI / 2);
    parts.button.push(body.applyMatrix4(M));
    for (const [hx, hy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const hole = new THREE.CylinderGeometry(0.06 * k, 0.06 * k, 0.02, 12).rotateX(Math.PI / 2).translate(hx * 0.12 * k, hy * 0.12 * k, 0.07 * k);
      parts.hole.push(hole.applyMatrix4(M));
    }
    for (const s of [1, -1]) {
      const th = new THREE.BoxGeometry(0.42 * k, 0.045 * k, 0.04 * k).rotateZ((s * Math.PI) / 4).translate(0, 0, 0.09 * k);
      parts.thread.push(th.applyMatrix4(M));
    }
  }

  // molded-tooth zipper along the centre front: tape, interlocking teeth, slider and pull at the top
  zipper(e, parts) {
    const { base: P, normal: n, half } = this.geom;
    let vs = e.verts.slice();
    if (P[vs[0] * 3 + 1] > P[vs[vs.length - 1] * 3 + 1]) vs.reverse(); // bottom → top
    const pts = [], nrm = [];
    for (const v of vs) {
      const nn = new THREE.Vector3(n[v * 3], n[v * 3 + 1], n[v * 3 + 2]);
      pts.push(new THREE.Vector3(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]).addScaledVector(nn, half[v]));
      nrm.push(nn);
    }
    // arc length
    const L = [0];
    for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const total = L[L.length - 1];
    const at = (d) => {
      let i = 1; while (i < L.length - 1 && L[i] < d) i++;
      const f = Math.max(0, Math.min(1, (d - L[i - 1]) / (L[i] - L[i - 1] || 1)));
      const p = pts[i - 1].clone().lerp(pts[i], f);
      const nn = nrm[i - 1].clone().lerp(nrm[i], f).normalize();
      const t = pts[i].clone().sub(pts[i - 1]).normalize();
      t.addScaledVector(nn, -t.dot(nn)).normalize();
      const s = new THREE.Vector3().crossVectors(t, nn).normalize();
      return { p, n: nn, t, s };
    };
    // tape: a ribbon 2 cm wide lying on the garment
    const steps = Math.max(2, Math.round(total / 0.5));
    const posA = [], uvA = [], idx = [];
    for (let k = 0; k <= steps; k++) {
      const f = at((total * k) / steps);
      for (const side of [-1, 1]) {
        const q = f.p.clone().addScaledVector(f.s, side * 1.0).addScaledVector(f.n, 0.035);
        posA.push(q.x, q.y, q.z); uvA.push(side < 0 ? 0 : 1, k / steps);
      }
      if (k) { const o = (k - 1) * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    }
    const tape = new THREE.BufferGeometry();
    tape.setAttribute('position', new THREE.Float32BufferAttribute(posA, 3));
    tape.setAttribute('uv', new THREE.Float32BufferAttribute(uvA, 2));
    tape.setIndex(idx);
    tape.computeVertexNormals();
    parts.tape.push(tape);
    // teeth: alternate sides, interlocked across the centre line
    const pitch = 0.32;
    const tooth = new THREE.BoxGeometry(0.5, 0.24, 0.2);
    const m = new THREE.Matrix4();
    for (let k = 0, d = 0.4; d < total - 0.3; k++, d += pitch) {
      const f = at(d);
      const c = f.p.clone().addScaledVector(f.s, (k % 2 ? 1 : -1) * 0.1).addScaledVector(f.n, 0.13);
      m.makeBasis(f.s, f.t, f.n).setPosition(c);
      parts.teeth.push(tooth.clone().applyMatrix4(m));
    }
    tooth.dispose();
    // slider just below the top, pull hanging down
    const f = at(Math.max(0, total - 1.0));
    m.makeBasis(f.s, f.t, f.n).setPosition(f.p.clone().addScaledVector(f.n, 0.36));
    parts.metal.push(new THREE.BoxGeometry(1.0, 1.55, 0.36).applyMatrix4(m));
    const cap = new THREE.CylinderGeometry(0.16, 0.16, 0.7, 12).rotateZ(Math.PI / 2).translate(0, -0.45, 0.26);
    parts.metal.push(cap.applyMatrix4(m));
    const pull = new THREE.BoxGeometry(0.62, 2.4, 0.1).translate(0, -1.2, 0).rotateX(-0.12).translate(0, -0.45, 0.42);
    parts.metal.push(pull.applyMatrix4(m));
  }

  // fabric-covered button on the crown of the cap
  capButton(e, parts) {
    const a = this.anchor(e.tri, e.bary);
    const r = e.r || 0.95;
    const dome = new THREE.SphereGeometry(r, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.42, 1).rotateX(Math.PI / 2);
    parts.cloth.push(dome.applyMatrix4(this.frame(a, -0.02)));
  }

  // metal slide buckle on the size adjuster strap
  buckle(e, parts) {
    const a = this.anchor(e.tri, e.bary);
    const M = this.frame(a, 0.1);
    const bars = [
      [0.2, 2.6, 0.62, 0], [0.2, 2.6, -0.62, 0], [0.2, 2.6, 0, 0],
      [1.44, 0.2, 0, 1.2], [1.44, 0.2, 0, -1.2],
    ];
    for (const [w, h, x, y] of bars) parts.silver.push(new THREE.BoxGeometry(w, h, 0.16).translate(x, y, 0).applyMatrix4(M));
  }

  setColor(fabricColour) {
    this.colour = fabricColour;
    const c = new THREE.Color(fabricColour);
    const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    // tone-on-tone trims: buttons a touch off the cloth colour, the zipper tape and teeth matched
    this.mats.button.color.copy(hexMix(fabricColour, lum > 0.5 ? '#000000' : '#ffffff', 0.1));
    this.mats.thread.color.copy(hexMix(fabricColour, lum > 0.5 ? '#000000' : '#ffffff', 0.18));
    this.mats.tape.color.copy(c).multiplyScalar(0.82);
    this.mats.teeth.color.copy(c).multiplyScalar(0.78);
    this.mats.cloth.color.copy(c);
    this.mats.cloth.sheenColor.copy(c).lerp(new THREE.Color(1, 1, 1), 0.5).multiplyScalar(0.7);
  }

  dispose() {
    this.clear();
    for (const m of Object.values(this.mats)) m.dispose();
  }
}
