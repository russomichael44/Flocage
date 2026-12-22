// Studio lighting environment as an HDR equirectangular map: soft boxes (key, fill, top, rim) in a grey room.
// The map lights the real-time view (through PMREM).
import * as THREE from 'three';

const PANELS = [
  // centre (direction from the garment), width, height, intensity, softness
  { c: [-14, 10, 14], w: 16, h: 12, I: 6.0, soft: 2.5 }, // key soft box, front left
  { c: [16, 4, 10], w: 12, h: 10, I: 2.4, soft: 3 },     // fill, front right
  { c: [0, 22, -4], w: 30, h: 8, I: 2.8, soft: 4 },      // top strip
  { c: [4, 6, -24], w: 10, h: 16, I: 2.2, soft: 3 },     // rim behind
  { c: [-22, 4, -8], w: 6, h: 18, I: 1.4, soft: 2 },     // kicker left
];
// metal and mirror lenses show the room itself: light cards low in front, as on a product photo table
const TABLE_CARDS = [
  { c: [0, -5, 20], w: 20, h: 17, I: 0.95, soft: 8 },
  { c: [20, -4, 1], w: 24, h: 16, I: 0.72, soft: 9 },
  { c: [-20, -4, 1], w: 24, h: 16, I: 0.72, soft: 9 },
];

export function makeStudioEquirect(table = false, W = 1024, H = 512) {
  const data = new Uint16Array(W * H * 4);
  const panels = [...PANELS, ...(table ? TABLE_CARDS : [])].map((p) => {
    const c = new THREE.Vector3(...p.c);
    const n = c.clone().normalize().negate();
    const right = new THREE.Vector3(0, 1, 0).cross(n).normalize();
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    const up = n.clone().cross(right).normalize();
    return { ...p, c, n, right, up, cc: c.lengthSq() };
  });
  const d = new THREE.Vector3(), q = new THREE.Vector3();
  const sm = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  for (let j = 0; j < H; j++) {
    const v = (j + 0.5) / H;
    const lat = (v - 0.5) * Math.PI;
    const y = Math.sin(lat), r = Math.cos(lat);
    for (let i = 0; i < W; i++) {
      const u = (i + 0.5) / W;
      const th = (u - 0.5) * Math.PI * 2;
      d.set(r * Math.cos(th), y, r * Math.sin(th));
      // room: warm grey walls, darker floor, lighter ceiling
      let L = y > 0 ? 0.32 + 0.18 * y : 0.2 + 0.12 * (1 + y);
      let R = L * 1.0, G = L * 0.985, B = L * 0.965;
      for (const p of panels) {
        const dc = d.dot(p.c);
        if (dc <= 0) continue;
        const t = p.cc / dc;
        q.copy(d).multiplyScalar(t).sub(p.c);
        const a = Math.abs(q.dot(p.right)), b = Math.abs(q.dot(p.up));
        const k = sm(p.w / 2 + p.soft * 0.5, p.w / 2 - p.soft * 0.5, a) * sm(p.h / 2 + p.soft * 0.5, p.h / 2 - p.soft * 0.5, b);
        if (k > 0) { R += p.I * k; G += p.I * k * 0.995; B += p.I * k * 0.985; }
      }
      const o = (j * W + i) * 4;
      data[o] = THREE.DataUtils.toHalfFloat(R);
      data[o + 1] = THREE.DataUtils.toHalfFloat(G);
      data[o + 2] = THREE.DataUtils.toHalfFloat(B);
      data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}
