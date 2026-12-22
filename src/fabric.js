// Procedural, tileable knit textures: height → normal map, cavity (AO) map, roughness, alpha (mesh holes).
// Every structure is modelled from yarn loops (single jersey V stitches, rib wales, piqué cells, waffle pockets, mesh holes)
// or, for woven cloths, from interlaced warp and weft yarns (ripstop nylon, cotton canvas, twill).
import * as THREE from 'three';

export const MATERIALS = {
  // tile: physical tile size in cm at knit size ×1 ; normal: default strength ; rough: roughness ; sheen: sheen amount
  cotton:    { tile: 0.62, normal: 1.0,  rough: 0.92, sheen: 0.55, sheenRough: 0.75, cavity: 0.55 },
  blend:     { tile: 0.52, normal: 0.65, rough: 0.82, sheen: 0.45, sheenRough: 0.6,  cavity: 0.4 },
  interlock: { tile: 0.48, normal: 0.6,  rough: 0.86, sheen: 0.5,  sheenRough: 0.7,  cavity: 0.4 },
  sport:     { tile: 0.42, normal: 0.55, rough: 0.55, sheen: 0.3,  sheenRough: 0.35, cavity: 0.3, specular: 0.65 },
  pique:     { tile: 0.9,  normal: 1.15, rough: 0.9,  sheen: 0.5,  sheenRough: 0.75, cavity: 0.65 },
  rib:       { tile: 0.62, normal: 1.25, rough: 0.9,  sheen: 0.5,  sheenRough: 0.75, cavity: 0.7 },
  waffle:    { tile: 1.3,  normal: 1.35, rough: 0.92, sheen: 0.5,  sheenRough: 0.75, cavity: 0.8 },
  fleece:    { tile: 0.75, normal: 0.9,  rough: 0.96, sheen: 0.85, sheenRough: 0.5,  cavity: 0.5 },
  mesh:      { tile: 0.9,  normal: 1.1,  rough: 0.6,  sheen: 0.3,  sheenRough: 0.4,  cavity: 0.5, alpha: true, specular: 0.6 },
  // woven cloths
  nylon:     { tile: 1.0,  normal: 0.45, rough: 0.42, sheen: 0.18, sheenRough: 0.3,  cavity: 0.22, specular: 0.85, woven: true },
  canvas:    { tile: 0.55, normal: 1.05, rough: 0.95, sheen: 0.35, sheenRough: 0.8,  cavity: 0.6,  woven: true },
  twill:     { tile: 0.42, normal: 0.95, rough: 0.86, sheen: 0.42, sheenRough: 0.65, cavity: 0.55, woven: true },
  // rigid objects (mug, cup): no weave; `coat` = glaze or gloss over the colour, `print` = roughness of the print
  ceramic:      { tile: 1, normal: 0, rough: 0.5,  sheen: 0, sheenRough: 1, cavity: 0, specular: 0.6, coat: 1, coatRough: 0.05, print: 0.5, rigid: true },
  ceramicMatte: { tile: 1, normal: 0, rough: 0.62, sheen: 0, sheenRough: 1, cavity: 0, specular: 0.7, print: 0.5, rigid: true },
  plastic:      { tile: 1, normal: 0, rough: 0.36, sheen: 0, sheenRough: 1, cavity: 0, specular: 0.85, print: 0.28, rigid: true },
  plasticGloss: { tile: 1, normal: 0, rough: 0.16, sheen: 0, sheenRough: 1, cavity: 0, specular: 1, print: 0.14, rigid: true },
  // see-through plastic with a matte skin: what is behind shows, blurred. `frost` = share of light that goes through
  // the wall, `veil` = how much the far wall covers; the print itself stays opaque
  frosted:      { tile: 1, normal: 0, rough: 0.46, sheen: 0, sheenRough: 1, cavity: 0, specular: 0.8, print: 0.3, frost: 0.8, veil: 0.28, rigid: true },
  // aluminium under the print; the coloured parts of the object stay in satin plastic
  aluBrushed:   { tile: 1, normal: 0, rough: 0.36, sheen: 0, sheenRough: 1, cavity: 0, specular: 1, print: 0.3, metal: true, brushed: true, rigid: true },
  aluMatte:     { tile: 1, normal: 0, rough: 0.52, sheen: 0, sheenRough: 1, cavity: 0, specular: 1, print: 0.4, metal: true, brushed: false, rigid: true },
  // coloured stainless steel (bottle): the metal takes the object colour, or a gloss or powder coat
  metallic:     { tile: 1, normal: 0, rough: 0.3, sheen: 0, sheenRough: 1, cavity: 0, specular: 1, coat: 0.6, coatRough: 0.12, print: 0.3, metal: true, tinted: true, rigid: true },
  lacquer:      { tile: 1, normal: 0, rough: 0.22, sheen: 0, sheenRough: 1, cavity: 0, specular: 1, coat: 1, coatRough: 0.05, print: 0.16, rigid: true },
  powder:       { tile: 1, normal: 0, rough: 0.62, sheen: 0, sheenRough: 1, cavity: 0, specular: 0.8, print: 0.42, rigid: true },
};
export const CLOTHS = Object.keys(MATERIALS).filter((k) => !MATERIALS[k].rigid);
// finishes offered for each rigid object (kind)
export const FINISHES = { mug: ['ceramic', 'ceramicMatte'], cup: ['plastic', 'plasticGloss', 'frosted'], tape: ['plastic', 'plasticGloss'], keytape: ['plastic', 'plasticGloss'], glasses: ['plasticGloss', 'plastic'], usb: ['aluBrushed', 'aluMatte'], bottle: ['metallic', 'lacquer', 'powder'] };

// woven structure: n warp yarns (vertical) × n weft yarns (horizontal) per tile; top(i, j) = warp over weft;
// thick(i) / thickW(j) = relative yarn thickness (ripstop grid)
function wovenField(n, top, opt = {}) {
  const thick = opt.thick || (() => 1), thickW = opt.thickW || thick;
  const fuzz = makeNoise(64, 21), slub = makeNoise(16, 23);
  return (px, py, S) => {
    const u = (px / S) * n, v = (py / S) * n;
    const i = Math.floor(u), j = Math.floor(v);
    const fu = u - i, fv = v - j;
    const wi = ((i % n) + n) % n, wj = ((j % n) + n) % n;
    const tw = thick(wi), tf = thickW(wj);
    // yarn cross-sections (slightly flattened, with slubs along the yarn)
    const sl = 0.88 + 0.24 * slub((wi + 0.5) * 1.0, v * 0.5);
    const sf = 0.88 + 0.24 * slub(u * 0.5, (wj + 0.5) * 1.0 + 7);
    const pw = Math.sqrt(Math.max(0, 1 - Math.pow((fu - 0.5) / (0.47 * Math.min(1.06, tw)), 2))) * sl * tw;
    const pf = Math.sqrt(Math.max(0, 1 - Math.pow((fv - 0.5) / (0.47 * Math.min(1.06, tf)), 2))) * sf * tf;
    // the yarn on top arches over the crossing; ply twist striations run along each yarn
    const plyW = 1 - (opt.twist ?? 0.25) * 0.5 * (1 + Math.sin((v * 6 + fu * 2.4) * Math.PI));
    const plyF = 1 - (opt.twist ?? 0.25) * 0.5 * (1 + Math.sin((u * 6 + fv * 2.4) * Math.PI));
    let hw, hf;
    if (top(wi, wj)) { hw = pw * (0.62 + 0.38 * Math.sin(Math.PI * fv)) * plyW; hf = pf * 0.42 * plyF; }
    else { hf = pf * (0.62 + 0.38 * Math.sin(Math.PI * fu)) * plyF; hw = pw * 0.42 * plyW; }
    return Math.max(hw, hf) + (opt.fuzz ?? 0.06) * fuzz((px / S) * 64, (py / S) * 64);
  };
}

// deterministic hash for tileable per-cell jitter
function hash(i, j, s = 0) {
  let h = (i * 374761393 + j * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// tileable value noise (periodic)
function makeNoise(period, seed) {
  const g = new Float32Array(period * period);
  for (let j = 0; j < period; j++) for (let i = 0; i < period; i++) g[j * period + i] = hash(i, j, seed);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const tx = x - xi, ty = y - yi;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const m = (a) => ((a % period) + period) % period;
    const a = g[m(yi) * period + m(xi)], b = g[m(yi) * period + m(xi + 1)];
    const c = g[m(yi + 1) * period + m(xi)], d = g[m(yi + 1) * period + m(xi + 1)];
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
  };
}

// one yarn leg: rounded profile along a slanted ellipse, with ply twist striations
function leg(px, py, cx, cy, ang, a, b, twist) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const dx = px - cx, dy = py - cy;
  const u = (dx * c + dy * s) / a; // along
  const v = (-dx * s + dy * c) / b; // across
  const r2 = u * u + v * v;
  if (r2 >= 1) return 0;
  const prof = Math.sqrt(1 - v * v) * Math.sqrt(Math.max(0, 1 - u * u * u * u));
  const ply = 1 - twist * 0.5 * (1 + Math.sin((u * 5.5 + v * 2.2) * Math.PI));
  return prof * ply;
}

// single jersey stitch field (V legs), normalized coords: x in wales, y in courses
function jerseyField(x, y, nw, nc, opt) {
  const i0 = Math.floor(x), j0 = Math.floor(y);
  let h = 0;
  for (let j = j0 - 1; j <= j0 + 1; j++) {
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      const wi = ((i % nw) + nw) % nw, cj = ((j % nc) + nc) % nc;
      const jit = opt.jitter || 0.06;
      const cx = i + 0.5 + (hash(wi, cj, 1) - 0.5) * jit, cy = j + 0.5 + (hash(wi, cj, 2) - 0.5) * jit;
      const sz = 1 + (hash(wi, cj, 3) - 0.5) * 0.12;
      const A = opt.legLen * sz, B = opt.legWid * sz;
      // the two legs of the loop, V pointing down
      h = Math.max(h, leg(x, y, cx - opt.legSep, cy, Math.PI / 2 - opt.legAng, A, B, opt.twist));
      h = Math.max(h, leg(x, y, cx + opt.legSep, cy, Math.PI / 2 + opt.legAng, A, B, opt.twist));
    }
  }
  return h;
}

function genHeight(kind, S) {
  const H = new Float32Array(S * S);
  let A = null; // alpha
  const fuzz = makeNoise(64, 7), fuzz2 = makeNoise(16, 11), slub = makeNoise(8, 5);
  const jersey = (nw, nc, extra = {}) => {
    const opt = { legLen: 0.62, legWid: 0.27, legSep: 0.2, legAng: 0.36, twist: 0.35, jitter: 0.08, ...extra };
    return (px, py) => jerseyField((px / S) * nw, (py / S) * nc, nw, nc, opt);
  };
  let f;
  switch (kind) {
    case 'cotton': {
      const J = jersey(8, 11);
      f = (x, y) => J(x, y) * (0.9 + 0.2 * slub((x / S) * 8, (y / S) * 2)) + 0.16 * fuzz((x / S) * 64, (y / S) * 64) + 0.05 * fuzz2((x / S) * 16, (y / S) * 16);
      break;
    }
    case 'blend': {
      const J = jersey(10, 14, { twist: 0.2, legWid: 0.3 });
      f = (x, y) => J(x, y) + 0.06 * fuzz((x / S) * 64, (y / S) * 64);
      break;
    }
    case 'interlock': {
      const J = jersey(12, 16, { twist: 0.25, legWid: 0.32, legSep: 0.18 });
      f = (x, y) => 0.85 * J(x, y) + 0.08 * fuzz((x / S) * 64, (y / S) * 64);
      break;
    }
    case 'sport': {
      const J = jersey(14, 20, { twist: 0.05, legWid: 0.3, jitter: 0.03 });
      f = (x, y) => J(x, y) + 0.02 * fuzz((x / S) * 64, (y / S) * 64);
      break;
    }
    case 'fleece': {
      const J = jersey(7, 9, { twist: 0.45, legWid: 0.3 });
      f = (x, y) => 0.75 * J(x, y) + 0.3 * fuzz((x / S) * 64, (y / S) * 64) + 0.12 * fuzz2((x / S) * 16, (y / S) * 16);
      break;
    }
    case 'rib': {
      // 1×1 rib: knit wales stand out, purl wales sink between them
      const J = jersey(8, 11, { legWid: 0.3 });
      f = (x, y) => {
        const u = (x / S) * 4; // 4 rib pairs per tile (8 wales)
        const col = Math.pow(Math.max(0, Math.cos((u - Math.floor(u) - 0.25) * Math.PI * 2)), 0.6);
        return 0.3 + 0.75 * col * J(x, y) + 0.35 * col + 0.08 * fuzz((x / S) * 64, (y / S) * 64);
      };
      break;
    }
    case 'pique': {
      const J = jersey(12, 16);
      const cx = 6, cy = 8;
      f = (x, y) => {
        const u = (x / S) * cx, v = (y / S) * cy;
        const row = Math.floor(v);
        const uu = u + (row % 2 ? 0.5 : 0);
        const fx = uu - Math.floor(uu) - 0.5, fy = v - row - 0.5;
        const d = Math.min(1, Math.hypot(fx * 1.25, fy * 1.05) * 2);
        const dome = Math.cos(Math.min(1, d) * Math.PI * 0.5) ** 1.5;
        return 0.55 * dome + 0.45 * J(x, y) * (0.6 + 0.4 * dome) + 0.07 * fuzz((x / S) * 64, (y / S) * 64);
      };
      break;
    }
    case 'waffle': {
      const J = jersey(12, 16);
      const n = 5;
      f = (x, y) => {
        const u = (x / S) * n, v = (y / S) * n;
        const fx = Math.abs(u - Math.floor(u) - 0.5) * 2, fy = Math.abs(v - Math.floor(v) - 0.5) * 2;
        const ridge = Math.max(Math.pow(fx, 6), Math.pow(fy, 6));
        const pocket = 1 - Math.pow(Math.max(0, 1 - Math.max(fx, fy)), 0.5) * 0.9;
        return 0.6 * Math.max(ridge, pocket * 0.5) + 0.4 * J(x, y) + 0.06 * fuzz((x / S) * 64, (y / S) * 64);
      };
      break;
    }
    case 'mesh': {
      A = new Float32Array(S * S);
      const J = jersey(16, 22, { twist: 0.1 });
      const cx = 6, cy = 7;
      f = (x, y, idx) => {
        const u = (x / S) * cx, v = (y / S) * cy;
        const row = Math.floor(v);
        const uu = u + (row % 2 ? 0.5 : 0);
        const fx = uu - Math.floor(uu) - 0.5, fy = v - row - 0.5;
        const d = Math.hypot(fx * 1.15, fy) * 2; // 0 centre … 1 edge
        A[idx] = d < 0.62 ? 0 : 1;
        const rim = Math.max(0, Math.min(1, (d - 0.62) / 0.3));
        return 0.6 * Math.sin(rim * Math.PI * 0.5) + 0.4 * J(x, y) * rim;
      };
      break;
    }
    case 'nylon': {
      // ripstop: a fine plain weave reinforced by a grid of doubled yarns every 5 mm
      const n = 32;
      const grid = (i) => (i % 16 === 0 || i % 16 === 1 ? 1.35 : 0.85);
      const W = wovenField(n, (i, j) => (i + j) % 2 === 0, { thick: grid, twist: 0.05, fuzz: 0.015 });
      f = (x, y) => W(x, y, S);
      break;
    }
    case 'canvas': {
      // heavy cotton plain weave, irregular slubby yarns
      const W = wovenField(10, (i, j) => (i + j) % 2 === 0, { twist: 0.3, fuzz: 0.12, thick: (i) => 0.92 + 0.16 * hash(i, 3, 31), thickW: (j) => 0.9 + 0.2 * hash(5, j, 37) });
      f = (x, y) => W(x, y, S) + 0.05 * fuzz2((x / S) * 16, (y / S) * 16);
      break;
    }
    case 'twill': {
      // 2/1 twill: the warp floats over two wefts, shifted by one each row → diagonal wales
      const W = wovenField(12, (i, j) => (((i - j) % 3) + 3) % 3 !== 0, { twist: 0.3, fuzz: 0.07 });
      f = (x, y) => W(x, y, S);
      break;
    }
    default: f = () => 0.5;
  }
  for (let y = 0, k = 0; y < S; y++) for (let x = 0; x < S; x++, k++) H[k] = f(x + 0.5, y + 0.5, k);
  return { H, A };
}

function heightToMaps(H, A, S, strength = 3.0) {
  const nCan = document.createElement('canvas'); nCan.width = nCan.height = S;
  const cCan = document.createElement('canvas'); cCan.width = cCan.height = S;
  const nCtx = nCan.getContext('2d'), cCtx = cCan.getContext('2d');
  const nImg = nCtx.createImageData(S, S), cImg = cCtx.createImageData(S, S);
  // normalize height
  let mn = Infinity, mx = -Infinity;
  for (const v of H) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const rg = mx - mn || 1;
  const h = (x, y) => (H[((y + S) % S) * S + ((x + S) % S)] - mn) / rg;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const k = (y * S + x) * 4;
      // tangent space normal (+Y up in texture space, canvas y goes down)
      nImg.data[k] = Math.round((-dx / l * 0.5 + 0.5) * 255);
      nImg.data[k + 1] = Math.round((dy / l * 0.5 + 0.5) * 255);
      nImg.data[k + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
      nImg.data[k + 3] = 255;
      const hv = h(x, y);
      // cavity: local height compared with the neighbourhood (darker in valleys)
      const cav = Math.max(0, Math.min(1, 0.55 + 0.9 * (hv - 0.5)));
      const c = Math.round(255 * Math.pow(cav, 0.8));
      cImg.data[k] = c; cImg.data[k + 1] = c; cImg.data[k + 2] = c;
      cImg.data[k + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  cCtx.putImageData(cImg, 0, 0);
  let alphaCan = null;
  if (A) {
    alphaCan = document.createElement('canvas'); alphaCan.width = alphaCan.height = S;
    const aCtx = alphaCan.getContext('2d');
    const aImg = aCtx.createImageData(S, S);
    for (let i = 0; i < S * S; i++) { const v = A[i] * 255; aImg.data[i * 4] = v; aImg.data[i * 4 + 1] = v; aImg.data[i * 4 + 2] = v; aImg.data[i * 4 + 3] = 255; }
    aCtx.putImageData(aImg, 0, 0);
  }
  return { normal: nCan, cavity: cCan, alpha: alphaCan };
}

const cache = new Map();
export function getFabricTextures(kind, size = 512) {
  const key = kind + size;
  if (cache.has(key)) return cache.get(key);
  const { H, A } = genHeight(kind, size);
  const maps = heightToMaps(H, A, size, kind === 'waffle' || kind === 'pique' ? 4 : kind === 'canvas' || kind === 'twill' ? 3.6 : 3.2);
  const mk = (can, srgb = false) => {
    if (!can) return null;
    const t = new THREE.CanvasTexture(can);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  };
  const res = { normal: mk(maps.normal), cavity: mk(maps.cavity), alpha: mk(maps.alpha), canvases: maps };
  cache.set(key, res);
  return res;
}

// small swatch preview canvas (for the material picker)
export function swatch(kind, colour = '#cfd3d6', size = 96) {
  if (MATERIALS[kind]?.rigid) return glossSwatch(MATERIALS[kind], colour, size);
  const tex = getFabricTextures(kind);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = colour; ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(tex.canvases.cavity, 0, 0, size * 2, size * 2);
  return c;
}

// rigid finish: a rounded surface under a soft box, sharp when glossy, spread when matte
function glossSwatch(M, colour, size) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = colour; ctx.fillRect(0, 0, size, size);
  if (M.frost) { // something dark behind it, blurred
    ctx.filter = `blur(${size * 0.055}px)`; ctx.fillStyle = 'rgba(40,52,62,0.62)';
    ctx.beginPath(); ctx.arc(size * 0.62, size * 0.34, size * 0.17, 0, Math.PI * 2); ctx.fill();
    ctx.filter = 'none';
  }
  const body = ctx.createLinearGradient(0, 0, size, 0);
  body.addColorStop(0, 'rgba(0,0,0,0.22)'); body.addColorStop(0.35, 'rgba(0,0,0,0)'); body.addColorStop(0.7, 'rgba(0,0,0,0.05)'); body.addColorStop(1, 'rgba(0,0,0,0.3)');
  ctx.fillStyle = body; ctx.fillRect(0, 0, size, size);
  const r = M.coat ? M.coatRough : M.rough;
  ctx.filter = `blur(${(0.5 + r * 26) * (size / 120)}px)`;
  ctx.fillStyle = `rgba(255,255,255,${0.95 - r * 0.9})`;
  ctx.fillRect(size * 0.2, -size * 0.1, size * 0.16, size * 1.2);
  ctx.filter = 'none';
  return c;
}
