// Ready-made parts of a printable object (housing, shell, metal, lenses…): everything that is not a print face.
// The coloured parts follow the object colour or its gradient; metal, rubber and lenses keep their own look. The
// light baked on them (`ao`) and the shadow they leave on the table come with the object.
import * as THREE from 'three';
import { MATERIALS } from './fabric.js';
import { gradientStops, brushedSheet, ALU, SHEET } from './colour.js';

const FIXED = {
  rubber: { color: 0x2b2c2f, roughness: 0.7, specularIntensity: 0.6 },
  strap: { color: 0x242528, roughness: 0.86, specularIntensity: 0.4 },
  black: { color: 0x1b1c1f, roughness: 0.38, specularIntensity: 0.9 },
  dark: { color: 0x0a0a0b, roughness: 0.9, specularIntensity: 0.3 },
  steel: { color: 0xb9bdc1, roughness: 0.3, metalness: 1 },
  chrome: { color: 0xd4d7da, roughness: 0.14, metalness: 1 },
  lens: { color: 0xb4b9be, roughness: 0.05, metalness: 1 },
};

export class Parts {
  constructor(g, custom) {
    this.g = g;
    this.group = new THREE.Group();
    this.materials = {};
    const { bounds: { min, max }, zoom } = g.meta, P = g.partPos, n = P.length / 3;
    const uv = new Float32Array(n * 2), body = new Set();
    for (const p of g.meta.parts) if (p.mat === 'body') for (let k = p.start; k < p.start + p.count; k++) body.add(g.partIdx[k]);
    for (let i = 0; i < n; i++) {
      // coloured parts: height in the object (gradient); brushed metal: its place on the sheet
      if (body.has(i)) { uv[i * 2] = 0.5; uv[i * 2 + 1] = (max[1] - P[i * 3 + 1]) / (max[1] - min[1]); }
      else { uv[i * 2] = P[i * 3] / zoom / SHEET[0] + 0.5; uv[i * 2 + 1] = P[i * 3 + 1] / zoom / SHEET[1]; }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(g.partNor, 3, true));
    geo.setAttribute('ao', new THREE.BufferAttribute(g.partAo, 1, true));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(g.partIdx, 1));
    this.canvas = document.createElement('canvas'); this.canvas.width = 4; this.canvas.height = 512;
    this.colour = new THREE.CanvasTexture(this.canvas);
    this.colour.colorSpace = THREE.SRGBColorSpace; this.colour.flipY = false;
    const mats = g.meta.parts.map((p, i) => {
      geo.addGroup(p.start, p.count, i);
      const m = custom(new THREE.MeshPhysicalMaterial(p.mat === 'body' ? { map: this.colour } : p.mat === 'alu' ? { color: 0xffffff, metalness: 1 } : FIXED[p.mat]), 'part-' + p.mat);
      this.materials[p.mat] = m;
      return m;
    });
    const mesh = new THREE.Mesh(geo, mats);
    mesh.castShadow = true; mesh.receiveShadow = true;
    this.group.add(mesh);
    // shadow left on the table
    const F = g.meta.floor, fg = new THREE.PlaneGeometry(F.x1 - F.x0, F.z1 - F.z0, F.nx - 1, F.nz - 1).rotateX(-Math.PI / 2);
    fg.translate((F.x0 + F.x1) / 2, 0.03, (F.z0 + F.z1) / 2);
    const c = new Float32Array(F.nx * F.nz * 4);
    for (let i = 0; i < F.nx * F.nz; i++) c[i * 4 + 3] = Math.pow(g.floorShade[i] / 255, 1.25) * 0.85;
    fg.setAttribute('color', new THREE.BufferAttribute(c, 4));
    this.floor = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: 0x000000, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
    this.group.add(this.floor);
  }

  set shadow(v) { this.floor.material.opacity = v; }

  setAppearance(app, fabric) {
    const x = this.canvas.getContext('2d');
    x.filter = app.brightness !== 1 || app.contrast !== 1 ? `brightness(${app.brightness}) contrast(${app.contrast})` : 'none';
    if (fabric.mode === 'gradient') {
      const gr = x.createLinearGradient(0, 0, 0, 512);
      for (const [p, c] of gradientStops(fabric.stops)) gr.addColorStop(p, c);
      x.fillStyle = gr;
    } else x.fillStyle = fabric.color;
    x.fillRect(0, 0, 4, 512);
    this.colour.needsUpdate = true;
    const M = MATERIALS[app.material] || MATERIALS.plastic, B = M.metal && !M.tinted ? MATERIALS.plastic : M;
    const body = this.materials.body, alu = this.materials.alu;
    if (body) { body.metalness = B.metal ? 1 : 0; body.roughness = B.rough; body.specularIntensity = B.specular ?? 0.85; body.clearcoat = B.coat || 0; body.clearcoatRoughness = B.coatRough || 0; }
    if (alu) {
      alu.roughness = M.metal ? M.rough : 0.36;
      if (!this.brushed) this.brushed = aluTexture(true);
      if (!this.plain) this.plain = aluTexture(false);
      alu.map = M.brushed === false ? this.plain : this.brushed;
      alu.needsUpdate = true;
    }
  }

  dispose() {
    this.group.traverse((o) => { o.geometry?.dispose(); });
    for (const m of [...Object.values(this.materials), this.floor.material]) m.dispose();
    for (const t of [this.colour, this.brushed, this.plain]) t?.dispose();
  }
}

function aluTexture(brushed) {
  let c = brushed ? brushedSheet() : null;
  if (!c) { c = document.createElement('canvas'); c.width = c.height = 4; const x = c.getContext('2d'); x.fillStyle = ALU; x.fillRect(0, 0, 4, 4); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
