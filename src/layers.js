// Artwork layers: images (raster / SVG), text and shapes. Each layer renders to a canvas at a requested resolution.
import { store, newId } from './state.js';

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

// text metrics at a reference size (font size 100 px) → aspect of the box
export function measureText(l) {
  const c = makeCanvas(10, 10).getContext('2d');
  const fs = 100;
  c.font = `${l.weight || 400} ${fs}px "${l.font}"`;
  const lines = textLines(l);
  let w = 0;
  for (const ln of lines) w = Math.max(w, c.measureText(ln).width + Math.max(0, ln.length - 1) * (l.spacing || 0) * fs);
  const lh = (l.lineHeight || 1.1) * fs;
  return { w: Math.max(1, w), h: lh * lines.length, fs };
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
    const lw = ctx.measureText(ln).width + Math.max(0, ln.length - 1) * sp;
    let x = l.align === 'left' ? 0 : l.align === 'right' ? m.w - lw : (m.w - lw) / 2;
    const y = lh * i + lh / 2;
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

export function shapePath(ctx, shape, W, H, radius = 0) {
  ctx.beginPath();
  switch (shape) {
    case 'ellipse': ctx.ellipse(W / 2, H / 2, W / 2, H / 2, 0, 0, Math.PI * 2); break;
    case 'triangle': ctx.moveTo(W / 2, 0); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); break;
    case 'star': {
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.42 : 1;
        const x = W / 2 + Math.cos(a) * r * W / 2, y = H / 2 + Math.sin(a) * r * H / 2 + H * 0.05;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath(); break;
    }
    case 'heart': {
      ctx.moveTo(W / 2, H * 0.92);
      ctx.bezierCurveTo(W * -0.15, H * 0.45, W * 0.15, H * -0.12, W / 2, H * 0.24);
      ctx.bezierCurveTo(W * 0.85, H * -0.12, W * 1.15, H * 0.45, W / 2, H * 0.92);
      ctx.closePath(); break;
    }
    case 'line': ctx.rect(0, H * 0.4, W, H * 0.2); break;
    default: {
      const r = Math.min(radius, W / 2, H / 2);
      if (ctx.roundRect) ctx.roundRect(0, 0, W, H, r); else ctx.rect(0, 0, W, H);
    }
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
  const l = { id: newId(), type: 'text', name: text, text, font, weight: 400, color: '#ffffff', fillMode: 'solid', stops: [{ pos: 0, color: '#ffffff' }, { pos: 1, color: '#ffd166' }], gradAngle: 90, gradType: 'linear', spacing: 0, lineHeight: 1.1, align: 'center', strokeColor: '#000000', strokeWidth: 0, piece, side, x, y, w: 24, h: 6, rot: 0, flip: false, opacity: 1, visible: true, locked: false };
  const m = measureText(l);
  l.h = (l.w * m.h) / m.w;
  return l;
}
export function newShapeLayer({ piece, side = 'outside', shape = 'rect', x = 0, y = 14 }) {
  return { id: newId(), type: 'shape', name: shape, shape, color: '#f2c14e', fillMode: 'solid', stops: [{ pos: 0, color: '#f2c14e' }, { pos: 1, color: '#e4572e' }], gradAngle: 90, gradType: 'linear', strokeColor: '#111111', strokeWidth: 0, radius: 0, piece, side, x, y, w: 12, h: shape === 'line' ? 2 : 12, rot: 0, flip: false, opacity: 1, visible: true, locked: false };
}

// file → layer (raster or SVG)
export async function layerFromFile(file, piece, side, at) {
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  const src = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
  let svgText = null;
  if (isSvg) svgText = await file.text();
  const asset = store.addAsset(src, isSvg ? 'svg' : 'raster', svgText ? { svg: svgText } : {});
  const im = await loadAssetImage(asset);
  imageReady.set(asset, im);
  let natW = im.naturalWidth || 1000, natH = im.naturalHeight || 1000;
  if (isSvg && (!natW || !natH)) { natW = 1000; natH = 1000; }
  const l = newImageLayer({ asset, natW, natH, piece, side, name: file.name.replace(/\.[a-z0-9]+$/i, ''), vector: isSvg });
  if (at) { l.x = at.x; l.y = at.y; }
  return l;
}
