// Artwork layers: images (raster / SVG), text and shapes. Each layer renders to a canvas at a requested resolution.
import { store, newId } from './state.js';
import { outlines } from './outlines.js';

const imgCache = new Map(); // assetId → Promise<HTMLImageElement>
export function loadAssetImage(assetId) {
  if (imgCache.has(assetId)) return imgCache.get(assetId);
  const a = store.assets.get(assetId);
  if (!a) return Promise.resolve(null);
  const p = new Promise((res) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = a.src;
  });
  imgCache.set(assetId, p);
  return p;
}
export const imageReady = new Map(); // assetId → HTMLImageElement (sync access once loaded)
export async function ensureImages(layers) {
  await Promise.all(layers.filter((l) => l.type === 'image').flatMap((l) => [l.asset, l.processed].filter(Boolean)).map(async (id) => {
    const im = await loadAssetImage(id);
    if (im) imageReady.set(id, im);
  }));
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}

// gradient helper: stops [{pos, color}], angle (deg), type linear|radial, inside a w×h box
export function gradientFill(ctx, w, h, stops, angle = 90, type = 'linear') {
  let g;
  if (type === 'radial') {
    g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
  } else {
    const a = ((angle - 90) * Math.PI) / 180; // 90° = top → bottom
    const dx = Math.sin(-a), dy = Math.cos(a);
    const L = Math.abs(w * dx) / 2 + Math.abs(h * dy) / 2;
    g = ctx.createLinearGradient(w / 2 - dx * L, h / 2 - dy * L, w / 2 + dx * L, h / 2 + dy * L);
  }
  const ss = stops.slice().sort((a, b) => a.pos - b.pos);
  for (const s of ss) g.addColorStop(Math.min(1, Math.max(0, s.pos)), s.color);
  return g;
}

function fillStyleFor(ctx, w, h, mode, color, stops, angle, type) {
  return mode === 'gradient' && stops?.length > 1 ? gradientFill(ctx, w, h, stops, angle, type) : color;
}

const cache = new Map(); // key → canvas
export function invalidateLayer(id) { for (const k of [...cache.keys()]) if (k.startsWith(id + '|')) cache.delete(k); }

export function layerKey(l) {
  const { x, y, rot, piece, side, visible, locked, name, ...rest } = l;
  return JSON.stringify(rest);
}

// returns a canvas with the layer content drawn into a (w × h cm) box at ppc pixels per cm (no rotation/position)
export function renderLayer(l, ppc) {
  const bucket = Math.pow(2, Math.ceil(Math.log2(Math.max(1, ppc))));
  const key = l.id + '|' + bucket + '|' + layerKey(l);
  if (cache.has(key)) return cache.get(key);
  const W = Math.min(8192, Math.max(2, l.w * bucket)), H = Math.min(8192, Math.max(2, l.h * bucket));
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  if (l.type === 'image') drawImageLayer(ctx, l, c.width, c.height);
  else if (l.type === 'text') drawTextLayer(ctx, l, c.width, c.height);
  else if (l.type === 'shape') drawShapeLayer(ctx, l, c.width, c.height);
  // keep the cache bounded
  if (cache.size > 160) cache.delete(cache.keys().next().value);
  cache.set(key, c);
  return c;
}

function drawImageLayer(ctx, l, W, H) {
  const im = imageReady.get(l.processed || l.asset);
  if (!im) return;
  const cr = l.crop || { x0: 0, y0: 0, x1: 1, y1: 1 };
  const iw = im.naturalWidth || im.width || l.natW, ih = im.naturalHeight || im.height || l.natH;
  const sx = cr.x0 * iw, sy = cr.y0 * ih, sw = (cr.x1 - cr.x0) * iw, sh = (cr.y1 - cr.y0) * ih;
  const rc = l.recolor || {};
  const filters = [];
  if (rc.hue) filters.push(`hue-rotate(${rc.hue}deg)`);
  if (rc.sat !== undefined && rc.sat !== 1) filters.push(`saturate(${rc.sat})`);
  if (filters.length) ctx.filter = filters.join(' ');
  ctx.imageSmoothingQuality = 'high';
  if (l.flip) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  ctx.drawImage(im, sx, sy, sw, sh, 0, 0, W, H);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = 'none';
  if (rc.fill) {
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = rc.fill; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  }
}

export function textLines(l) { return String(l.text || '').split('\n'); }

// Text metrics at a reference font size of 100 px. The box of a text layer is the ink of its letters (what
// gets printed), not the line boxes: a text 200 mm wide measures 200 mm on the garment and in Illustrator.
// Layout: line i has its middle at lh·i + lh/2 and is aligned within the widest line (mw); the ink spans
// x0..x0+w, y0..y0+h in that layout.
export function measureText(l) {
  const c = makeCanvas(10, 10).getContext('2d');
  const fs = 100;
  c.font = `${l.weight || 400} ${fs}px "${l.font}"`;
  c.textBaseline = 'middle';
  const sp = (l.spacing || 0) * fs;
  const lines = textLines(l);
  const lh = (l.lineHeight || 1.1) * fs;
  const adv = (ln) => c.measureText(ln).width + Math.max(0, [...ln].length - 1) * sp;
  // exact letter outlines when the font file is loaded (the browser's text bounds are rounded outwards);
  // they sit on the alphabetic baseline, which lies below the 'middle' baseline the text is drawn on
  const font = outlines(l.font, l.weight || 400);
  const toAlpha = -c.measureText('H').alphabeticBaseline || 0;
  const ink = (s, x, y) => {
    if (font) {
      const p = font.getPath(s, x, y + toAlpha, fs, { kerning: true });
      if (!p.commands.length) return null;
      const b = p.getBoundingBox();
      return [b.x1, b.y1, b.x2, b.y2];
    }
    const m = c.measureText(s);
    return [x - m.actualBoundingBoxLeft, y - m.actualBoundingBoxAscent, x + m.actualBoundingBoxRight, y + m.actualBoundingBoxDescent];
  };
  const mw = Math.max(1, ...lines.map(adv));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  lines.forEach((ln, i) => {
    const lw = adv(ln);
    let x = l.align === 'left' ? 0 : l.align === 'right' ? mw - lw : (mw - lw) / 2;
    const y = lh * i + lh / 2;
    for (const s of sp ? [...ln] : [ln]) {
      const b = ink(s, x, y);
      if (b && b[2] - b[0] > 0.01 && b[3] - b[1] > 0.01) { x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
      x += c.measureText(s).width + sp;
    }
  });
  // nothing printed (spaces only): the line boxes
  if (x1 <= x0) return { w: mw, h: lh * lines.length, x0: 0, y0: 0, mw, lh, fs };
  return { w: x1 - x0, h: y1 - y0, x0, y0, mw, lh, fs };
}

// projects made before the text box followed the ink: same letters, same place, box fitted to the ink
export function migrateTextLayer(l) {
  if (l.type !== 'text' || l.ink) return;
  const m = measureText(l);
  const pad = (l.strokeWidth || 0) * 2;
  const ow = m.mw, oh = m.lh * textLines(l).length;
  const sx = l.w / (ow + pad), sy = l.h / (oh + pad);
  // centre of the ink from the centre of the old box, in cm along the box axes (x right, y down)
  let dx = (m.x0 + m.w / 2 - ow / 2) * sx;
  const dy = (m.y0 + m.h / 2 - oh / 2) * sy;
  if (l.flip) dx = -dx;
  const a = ((l.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  l.x += dx * c - dy * s;
  l.y += dx * s + dy * c;
  l.w = sx * (m.w + pad);
  l.h = sy * (m.h + pad);
  l.ink = 1;
}

function drawTextLayer(ctx, l, W, H) {
  const m = measureText(l);
  const pad = (l.strokeWidth || 0) * 2;
  const sx = W / (m.w + pad), sy = H / (m.h + pad);
  ctx.save();
  ctx.scale(sx, sy);
  ctx.translate(pad / 2, pad / 2);
  if (l.flip) { ctx.translate(m.w, 0); ctx.scale(-1, 1); }
  ctx.font = `${l.weight || 400} ${m.fs}px "${l.font}"`;
  ctx.textBaseline = 'middle';
  const lines = textLines(l);
  const lh = (l.lineHeight || 1.1) * m.fs;
  ctx.fillStyle = fillStyleFor(ctx, m.w, m.h, l.fillMode, l.color, l.stops, l.gradAngle, l.gradType);
  ctx.lineJoin = 'round';
  lines.forEach((ln, i) => {
    const sp = (l.spacing || 0) * m.fs;
    const lw = ctx.measureText(ln).width + Math.max(0, [...ln].length - 1) * sp;
    // the ink box starts at 0,0
    let x = (l.align === 'left' ? 0 : l.align === 'right' ? m.mw - lw : (m.mw - lw) / 2) - m.x0;
    const y = lh * i + lh / 2 - m.y0;
    const draw = (fn) => {
      if (!sp) { fn(ln, x, y); return; }
      let xx = x;
      for (const ch of ln) { fn(ch, xx, y); xx += ctx.measureText(ch).width + sp; }
    };
    if (l.strokeWidth > 0) {
      ctx.strokeStyle = l.strokeColor || '#000';
      ctx.lineWidth = l.strokeWidth * 2;
      draw((s, a, b) => ctx.strokeText(s, a, b));
    }
    draw((s, a, b) => ctx.fillText(s, a, b));
  });
  ctx.restore();
}

// every shape touches the four sides of its box (0..1), so its size is the printed size
export const STAR = (() => {
  const p = [];
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.42 : 1; p.push([Math.cos(a) * r, Math.sin(a) * r]); }
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return p.map(([x, y]) => [(x - x0) / (x1 - x0), (y - y0) / (y1 - y0)]);
})();
// shapes with straight sides, in their box (0..1)
export const POLYGONS = {
  triangle: [[0.5, 0], [1, 1], [0, 1]],
  diamond: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  pentagon: [[0.5, 0], [1, 0.382], [0.809, 1], [0.191, 1], [0, 0.382]],
  hexagon: [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]],
  star: STAR,
  arrow: [[0, 0.28], [0.58, 0.28], [0.58, 0], [1, 0.5], [0.58, 1], [0.58, 0.72], [0, 0.72]],
};
// shapes with curves: start point, then cubic curves (control, control, end)
export const CURVES = {
  heart: [[0.5, 1], [-0.3484, 0.4077], [0.0432, -0.3106], [0.5, 0.1431], [0.9568, -0.3106], [1.3484, 0.4077], [0.5, 1]],
  shield: [[0.5, 0], [0.64, 0.07], [0.82, 0.1], [1, 0.1], [1, 0.23], [1, 0.37], [1, 0.5], [1, 0.78], [0.78, 0.92], [0.5, 1], [0.22, 0.92], [0, 0.78], [0, 0.5], [0, 0.37], [0, 0.23], [0, 0.1], [0.18, 0.1], [0.36, 0.07], [0.5, 0]],
};
// the shapes offered (label = i18n key id); h: height for a width of 1, radius: rounded corners
export const SHAPES = [
  { id: 'square', shape: 'rect', h: 1 }, { id: 'rounded', shape: 'rect', h: 1, radius: 0.2 }, { id: 'round', shape: 'ellipse', h: 1 },
  { id: 'triangle', shape: 'triangle', h: 0.866 }, { id: 'diamond', shape: 'diamond', h: 1 }, { id: 'pentagon', shape: 'pentagon', h: 0.951 },
  { id: 'hexagon', shape: 'hexagon', h: 0.866 }, { id: 'star', shape: 'star', h: 0.951 }, { id: 'heart', shape: 'heart', h: 0.92 },
  { id: 'shield', shape: 'shield', h: 1.15 }, { id: 'arrow', shape: 'arrow', h: 0.6 }, { id: 'line', shape: 'line', h: 1 / 6 },
];

export function shapePath(ctx, shape, W, H, radius = 0) {
  ctx.beginPath();
  if (POLYGONS[shape]) {
    POLYGONS[shape].forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
    ctx.closePath();
  } else if (CURVES[shape]) {
    const [p0, ...cs] = CURVES[shape];
    ctx.moveTo(p0[0] * W, p0[1] * H);
    for (let i = 0; i < cs.length; i += 3) ctx.bezierCurveTo(cs[i][0] * W, cs[i][1] * H, cs[i + 1][0] * W, cs[i + 1][1] * H, cs[i + 2][0] * W, cs[i + 2][1] * H);
    ctx.closePath();
  } else if (shape === 'ellipse') ctx.ellipse(W / 2, H / 2, W / 2, H / 2, 0, 0, Math.PI * 2);
  else if (shape === 'line') ctx.rect(0, H * 0.4, W, H * 0.2);
  else {
    const r = Math.min(radius, W / 2, H / 2);
    if (ctx.roundRect) ctx.roundRect(0, 0, W, H, r); else ctx.rect(0, 0, W, H);
  }
}

function drawShapeLayer(ctx, l, W, H) {
  const ppcx = W / l.w;
  const sw = (l.strokeWidth || 0) * ppcx; // stroke in cm
  ctx.save();
  ctx.translate(sw / 2, sw / 2);
  const w = W - sw, h = H - sw;
  shapePath(ctx, l.shape, w, h, (l.radius || 0) * ppcx);
  if (l.fillMode !== 'none') { ctx.fillStyle = fillStyleFor(ctx, w, h, l.fillMode, l.color, l.stops, l.gradAngle, l.gradType); ctx.fill(); }
  if (sw > 0) { ctx.lineWidth = sw; ctx.strokeStyle = l.strokeColor || '#000'; ctx.stroke(); }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------
// layer factories
export function newImageLayer({ asset, natW, natH, piece, side = 'outside', widthCm = 20, name = 'image', x = 0, y = 12, vector = false }) {
  const w = widthCm, h = (widthCm * natH) / natW;
  return { id: newId(), type: 'image', name, asset, natW, natH, vector, piece, side, x, y, w, h, rot: 0, flip: false, opacity: 1, visible: true, locked: false, crop: null, recolor: { hue: 0, sat: 1, fill: null } };
}
export function newTextLayer({ piece, side = 'outside', text = 'FLOCAGE', font = 'Anton', x = 0, y = 12 }) {
  const l = { id: newId(), type: 'text', ink: 1, name: text, text, font, weight: 400, color: '#ffffff', fillMode: 'solid', stops: [{ pos: 0, color: '#ffffff' }, { pos: 1, color: '#ffd166' }], gradAngle: 90, gradType: 'linear', spacing: 0, lineHeight: 1.1, align: 'center', strokeColor: '#000000', strokeWidth: 0, piece, side, x, y, w: 24, h: 6, rot: 0, flip: false, opacity: 1, visible: true, locked: false };
  const m = measureText(l);
  l.h = (l.w * m.h) / m.w;
  return l;
}
export function newShapeLayer({ piece, side = 'outside', kind = SHAPES[0], name = kind.id, x = 0, y = 14 }) {
  return { id: newId(), type: 'shape', name, shape: kind.shape, color: '#f2c14e', fillMode: 'solid', stops: [{ pos: 0, color: '#f2c14e' }, { pos: 1, color: '#e4572e' }], gradAngle: 90, gradType: 'linear', strokeColor: '#111111', strokeWidth: 0, radius: 12 * (kind.radius || 0), piece, side, x, y, w: 12, h: 12 * kind.h, rot: 0, flip: false, opacity: 1, visible: true, locked: false };
}

// file → layer (raster or SVG)
export const fileDataUrl = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(file); });

// extra: kept with the asset (a logo imported from a PDF keeps the original PDF: { pdf, pdfMap })
export async function layerFromFile(file, piece, side, at, extra = {}) {
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  const src = await fileDataUrl(file);
  let svgText = null;
  if (isSvg) svgText = await file.text();
  const asset = store.addAsset(src, isSvg ? 'svg' : 'raster', { ...(svgText ? { svg: svgText } : {}), ...extra });
  const im = await loadAssetImage(asset);
  imageReady.set(asset, im);
  let natW = im.naturalWidth || 1000, natH = im.naturalHeight || 1000;
  if (isSvg && (!natW || !natH)) { natW = 1000; natH = 1000; }
  const l = newImageLayer({ asset, natW, natH, piece, side, name: file.name.replace(/\.[a-z0-9]+$/i, ''), vector: isSvg });
  // empty transparent margins are left out of the box, so its size is the size of the logo itself
  const box = inkBox(im, natW, natH);
  if (box && (box.x0 > 0 || box.y0 > 0 || box.x1 < 1 || box.y1 < 1)) {
    l.crop = box;
    l.h = (l.w * (box.y1 - box.y0) * natH) / ((box.x1 - box.x0) * natW);
  }
  if (at) { l.x = at.x; l.y = at.y; }
  return l;
}

// visible part of a picture (alpha > 8), as fractions of its size; null when it is empty
export function inkBox(im, natW, natH) {
  const k = Math.min(1, 4096 / Math.max(natW, natH));
  const W = Math.max(1, Math.round(natW * k)), H = Math.max(1, Math.round(natH * k));
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  try { ctx.drawImage(im, 0, 0, W, H); } catch { return null; }
  const d = ctx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    let row = false;
    for (let x = 0, i = y * W * 4 + 3; x < W; x++, i += 4) {
      if (d[i] <= 8) continue;
      row = true;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }
    if (row) { if (y < y0) y0 = y; y1 = y; }
  }
  if (x1 < 0) return null;
  return { x0: x0 / W, y0: y0 / H, x1: (x1 + 1) / W, y1: (y1 + 1) / H };
}
