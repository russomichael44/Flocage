// Vector print files: shapes, text (converted to outlines with opentype.js) and SVG artwork, at real size in cm.
import { parse as parseFont } from 'opentype.js';
import { FONTS, fontFile } from './fonts.js';
import { textLines } from './layers.js';
import { store } from './state.js';

const base = import.meta.env?.BASE_URL ?? './';
const fontCache = new Map();
async function loadFont(family, weight) {
  const f = FONTS.find((x) => x.family === family) || FONTS[0];
  const w = f.weights.includes(weight) ? weight : f.weights[0];
  const key = f.pkg + w;
  if (!fontCache.has(key)) fontCache.set(key, fetch(base + fontFile(f, w, 'woff')).then((r) => r.arrayBuffer()).then((b) => parseFont(b)).catch(() => null));
  return fontCache.get(key);
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const n = (v) => (Math.round(v * 1000) / 1000).toString();

function vectorCapable(l) {
  if (l.type === 'text' || l.type === 'shape') return true;
  if (l.type === 'image' && l.vector) {
    const rc = l.recolor || {};
    return !(rc.hue || (rc.sat !== undefined && rc.sat !== 1) || rc.fill);
  }
  return false;
}

let gid = 0;
function gradientDef(defs, w, h, stops, angle = 90, type = 'linear') {
  const id = 'g' + gid++;
  const ss = stops.slice().sort((a, b) => a.pos - b.pos).map((s) => `<stop offset="${n(Math.min(1, Math.max(0, s.pos)))}" stop-color="${s.color}"/>`).join('');
  if (type === 'radial') defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${n(w / 2)}" cy="${n(h / 2)}" r="${n(Math.hypot(w, h) / 2)}">${ss}</radialGradient>`);
  else {
    const a = ((angle - 90) * Math.PI) / 180;
    const dx = Math.sin(-a), dy = Math.cos(a);
    const L = Math.abs(w * dx) / 2 + Math.abs(h * dy) / 2;
    defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(w / 2 - dx * L)}" y1="${n(h / 2 - dy * L)}" x2="${n(w / 2 + dx * L)}" y2="${n(h / 2 + dy * L)}">${ss}</linearGradient>`);
  }
  return `url(#${id})`;
}

function shapeD(shape, W, H, r = 0) {
  switch (shape) {
    case 'ellipse': return `M${n(W)} ${n(H / 2)}A${n(W / 2)} ${n(H / 2)} 0 1 1 0 ${n(H / 2)}A${n(W / 2)} ${n(H / 2)} 0 1 1 ${n(W)} ${n(H / 2)}Z`;
    case 'triangle': return `M${n(W / 2)} 0L${n(W)} ${n(H)}L0 ${n(H)}Z`;
    case 'star': {
      let d = '';
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 0.42 : 1;
        d += (i ? 'L' : 'M') + n(W / 2 + Math.cos(a) * rr * W / 2) + ' ' + n(H / 2 + Math.sin(a) * rr * H / 2 + H * 0.05);
      }
      return d + 'Z';
    }
    case 'heart': return `M${n(W / 2)} ${n(H * 0.92)}C${n(-0.15 * W)} ${n(0.45 * H)} ${n(0.15 * W)} ${n(-0.12 * H)} ${n(W / 2)} ${n(0.24 * H)}C${n(0.85 * W)} ${n(-0.12 * H)} ${n(1.15 * W)} ${n(0.45 * H)} ${n(W / 2)} ${n(0.92 * H)}Z`;
    case 'line': return `M0 ${n(H * 0.4)}H${n(W)}V${n(H * 0.6)}H0Z`;
    default: {
      const R = Math.min(r, W / 2, H / 2);
      if (!R) return `M0 0H${n(W)}V${n(H)}H0Z`;
      return `M${n(R)} 0H${n(W - R)}A${n(R)} ${n(R)} 0 0 1 ${n(W)} ${n(R)}V${n(H - R)}A${n(R)} ${n(R)} 0 0 1 ${n(W - R)} ${n(H)}H${n(R)}A${n(R)} ${n(R)} 0 0 1 0 ${n(H - R)}V${n(R)}A${n(R)} ${n(R)} 0 0 1 ${n(R)} 0Z`;
    }
  }
}

// content of one layer in its own box (0..w, 0..h, cm)
async function layerSvg(l, defs) {
  const w = l.w, h = l.h;
  if (l.type === 'shape') {
    const sw = l.strokeWidth || 0;
    const iw = w - sw, ih = h - sw;
    const fill = l.fillMode === 'none' ? 'none' : l.fillMode === 'gradient' ? gradientDef(defs, iw, ih, l.stops, l.gradAngle, l.gradType) : l.color;
    return `<g transform="translate(${n(sw / 2)} ${n(sw / 2)})"><path d="${shapeD(l.shape, iw, ih, l.radius || 0)}" fill="${fill}"${sw > 0 ? ` stroke="${l.strokeColor || '#000'}" stroke-width="${n(sw)}" stroke-linejoin="round"` : ''}/></g>`;
  }
  if (l.type === 'text') {
    const font = await loadFont(l.font, l.weight || 400);
    if (!font) return null;
    const fs = 100;
    const sp = (l.spacing || 0) * fs;
    const lines = textLines(l);
    const lw = (s) => font.getAdvanceWidth(s, fs, { kerning: true }) + Math.max(0, [...s].length - 1) * sp;
    const mw = Math.max(1, ...lines.map(lw));
    const lh = (l.lineHeight || 1.1) * fs;
    const mh = lh * lines.length;
    const pad = (l.strokeWidth || 0) * 2;
    const sx = w / (mw + pad), sy = h / (mh + pad);
    const asc = (font.ascender / font.unitsPerEm) * fs, desc = (-font.descender / font.unitsPerEm) * fs;
    let d = '';
    lines.forEach((ln, i) => {
      const width = lw(ln);
      let x = l.align === 'left' ? 0 : l.align === 'right' ? mw - width : (mw - width) / 2;
      const yb = lh * i + lh / 2 + (asc - desc) / 2;
      if (!sp) d += font.getPath(ln, x, yb, fs, { kerning: true }).toPathData(2);
      else for (const ch of ln) { d += font.getPath(ch, x, yb, fs).toPathData(2); x += font.getAdvanceWidth(ch, fs) + sp; }
    });
    const fill = l.fillMode === 'gradient' ? gradientDef(defs, mw, mh, l.stops, l.gradAngle, l.gradType) : l.color;
    const flip = l.flip ? `translate(${n(mw)} 0) scale(-1 1)` : '';
    const stroke = l.strokeWidth > 0 ? `<path d="${d}" fill="none" stroke="${l.strokeColor || '#000'}" stroke-width="${n(l.strokeWidth * 2)}" stroke-linejoin="round"/>` : '';
    return `<g transform="scale(${n(sx)} ${n(sy)}) translate(${n(pad / 2)} ${n(pad / 2)}) ${flip}">${stroke}<path d="${d}" fill="${fill}"/></g>`;
  }
  if (l.type === 'image' && l.svg) {
    const txt = l.svg;
    const m = txt.match(/<svg[^>]*>/i);
    if (!m) return null;
    const head = m[0];
    const vb = head.match(/viewBox="([^"]+)"/i);
    let [vx, vy, vw, vh] = vb ? vb[1].trim().split(/[\s,]+/).map(Number) : [0, 0, parseFloat(head.match(/width="([\d.]+)/)?.[1] || l.natW), parseFloat(head.match(/height="([\d.]+)/)?.[1] || l.natH)];
    const cr = l.crop || { x0: 0, y0: 0, x1: 1, y1: 1 };
    const cvx = vx + cr.x0 * vw, cvy = vy + cr.y0 * vh, cvw = (cr.x1 - cr.x0) * vw, cvh = (cr.y1 - cr.y0) * vh;
    const inner = txt.slice(txt.indexOf(head) + head.length, txt.lastIndexOf('</svg>'));
    const flip = l.flip ? `transform="translate(${n(w)} 0) scale(-1 1)"` : '';
    return `<g ${flip}><svg x="0" y="0" width="${n(w)}" height="${n(h)}" viewBox="${n(cvx)} ${n(cvy)} ${n(cvw)} ${n(cvh)}" preserveAspectRatio="none" overflow="hidden">${inner}</svg></g>`;
  }
  return null;
}

// placement P (see exports.placements) → SVG text, or null when some artwork is raster only
export async function svgForPlacement(app, P, k = 1) {
  if (!P.items.every((it) => vectorCapable(it.l))) return null;
  const [x0, , , y1] = P.bbox;
  const W = P.w * k, H = P.h * k;
  const defs = [];
  const X = (x) => (x - x0) * k, Y = (y) => (y1 - y) * k;
  const clip = P.pc.outline.map(([x, y], i) => `${i ? 'L' : 'M'}${n(X(x))} ${n(Y(y))}`).join('') + 'Z';
  defs.push(`<clipPath id="piece"><path d="${clip}"/></clipPath>`);
  const items = P.items.slice().sort((a, b) => store.project.layers.indexOf(a.l) - store.project.layers.indexOf(b.l));
  let body = '';
  for (const it of items) {
    const l = it.l;
    const asset = l.type === 'image' ? store.assets.get(l.asset) : null;
    const inner = await layerSvg({ ...l, svg: asset?.svg }, defs);
    if (inner === null) return null;
    body += `<g transform="translate(${n(X(it.cx))} ${n(Y(it.cy))}) rotate(${n(it.rot)}) scale(${n(k)}) translate(${n(-l.w / 2)} ${n(-l.h / 2)})" opacity="${n(l.opacity ?? 1)}">${inner}</g>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${n(W)}cm" height="${n(H)}cm" viewBox="0 0 ${n(W)} ${n(H)}">\n<title>${esc(P.name)}</title>\n<defs>${defs.join('')}</defs>\n<g clip-path="url(#piece)">${body}</g>\n</svg>\n`;
}
