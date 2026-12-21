// Vector artwork for the Illustrator mockup: shapes, text (converted to outlines with opentype.js) and SVG images, in cm.
import { textLines, STAR, HEART } from './layers.js';
import { loadOutlines } from './outlines.js';
import { store } from './state.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const n = (v) => (Math.round(v * 1000) / 1000).toString();
// scale factors keep 8 significant digits (3 decimals would change a 200 mm text by a few tenths of a mm)
const k8 = (v) => (+(+v).toPrecision(8)).toString();

// pdf: the PDF mockup also takes logos imported from a PDF as vectors (their original page is embedded);
// recoloured or halftoned pictures go as the image shown in the app
export function vectorCapable(l, { pdf = false } = {}) {
  if (l.type === 'text' || l.type === 'shape') return true;
  if (l.type !== 'image' || l.processed) return false;
  const rc = l.recolor || {};
  if (rc.hue || (rc.sat !== undefined && rc.sat !== 1) || rc.fill) return false;
  if (l.vector) return true;
  return pdf && !!store.assets.get(l.asset)?.pdf;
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
    case 'star': return STAR.map(([x, y], i) => (i ? 'L' : 'M') + n(x * W) + ' ' + n(y * H)).join('') + 'Z';
    case 'heart': {
      const P = HEART.map(([x, y]) => n(x * W) + ' ' + n(y * H));
      return `M${P[0]}C${P[1]} ${P[2]} ${P[3]}C${P[4]} ${P[5]} ${P[6]}Z`;
    }
    case 'line': return `M0 ${n(H * 0.4)}H${n(W)}V${n(H * 0.6)}H0Z`;
    default: {
      const R = Math.min(r, W / 2, H / 2);
      if (!R) return `M0 0H${n(W)}V${n(H)}H0Z`;
      return `M${n(R)} 0H${n(W - R)}A${n(R)} ${n(R)} 0 0 1 ${n(W)} ${n(R)}V${n(H - R)}A${n(R)} ${n(R)} 0 0 1 ${n(W - R)} ${n(H)}H${n(R)}A${n(R)} ${n(R)} 0 0 1 0 ${n(H - R)}V${n(R)}A${n(R)} ${n(R)} 0 0 1 ${n(R)} 0Z`;
    }
  }
}

// An imported SVG goes inside the mockup next to others: its class names and ids get a prefix of their own,
// or two logos saved from Illustrator (both using .cls-1, #linear-gradient…) would take each other's colours
function scopeSvg(txt, p) {
  const sel = (css) => css.replace(/([^{}]+)\{/g, (m, s) => s.replace(/\.(-?[_a-zA-Z][\w-]*)/g, `.${p}$1`).replace(/#([_a-zA-Z][\w-]*)/g, `#${p}$1`) + '{');
  return txt
    .replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, css, b) => a + sel(css.replace(/<!\[CDATA\[|\]\]>/g, '')) + b)
    .replace(/\sclass="([^"]*)"/g, (m, c) => ` class="${c.trim().split(/\s+/).map((k) => p + k).join(' ')}"`)
    .replace(/\sid="([^"]*)"/g, (m, id) => ` id="${p}${id}"`)
    .replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g, (m, q, id) => `url(#${p}${id})`)
    .replace(/(\s(?:xlink:)?href=")#([^"]+)"/g, (m, a, id) => `${a}#${p}${id}"`);
}

// content of one layer in its own box (0..w, 0..h, cm)
export async function layerSvg(l, defs) {
  const w = l.w, h = l.h;
  if (l.type === 'shape') {
    const sw = l.strokeWidth || 0;
    const iw = w - sw, ih = h - sw;
    const fill = l.fillMode === 'none' ? 'none' : l.fillMode === 'gradient' ? gradientDef(defs, iw, ih, l.stops, l.gradAngle, l.gradType) : l.color;
    return `<g transform="translate(${n(sw / 2)} ${n(sw / 2)})"><path d="${shapeD(l.shape, iw, ih, l.radius || 0)}" fill="${fill}"${sw > 0 ? ` stroke="${l.strokeColor || '#000'}" stroke-width="${n(sw)}" stroke-linejoin="round"` : ''}/></g>`;
  }
  if (l.type === 'text') {
    const font = await loadOutlines(l.font, l.weight || 400);
    if (!font) return null;
    const fs = 100;
    const sp = (l.spacing || 0) * fs;
    const lines = textLines(l);
    const lw = (s) => font.getAdvanceWidth(s, fs, { kerning: true }) + Math.max(0, [...s].length - 1) * sp;
    const mw = Math.max(1, ...lines.map(lw));
    const lh = (l.lineHeight || 1.1) * fs;
    const pad = (l.strokeWidth || 0) * 2;
    const asc = (font.ascender / font.unitsPerEm) * fs, desc = (-font.descender / font.unitsPerEm) * fs;
    // outlines of every line, then moved so that their ink starts at 0,0: the box is the ink, as in the app,
    // so the letters measure in Illustrator exactly the size shown in the app
    const glyphs = (ox, oy) => {
      const out = [];
      lines.forEach((ln, i) => {
        const width = lw(ln);
        let x = (l.align === 'left' ? 0 : l.align === 'right' ? mw - width : (mw - width) / 2) - ox;
        const yb = lh * i + lh / 2 + (asc - desc) / 2 - oy;
        if (!sp) out.push(font.getPath(ln, x, yb, fs, { kerning: true }));
        else for (const ch of ln) { out.push(font.getPath(ch, x, yb, fs)); x += font.getAdvanceWidth(ch, fs) + sp; }
      });
      return out;
    };
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const p of glyphs(0, 0)) {
      if (!p.commands.length) continue;
      const b = p.getBoundingBox();
      bx0 = Math.min(bx0, b.x1); by0 = Math.min(by0, b.y1); bx1 = Math.max(bx1, b.x2); by1 = Math.max(by1, b.y2);
    }
    if (bx1 <= bx0) { bx0 = 0; by0 = 0; bx1 = mw; by1 = lh * lines.length; }
    const mwI = bx1 - bx0, mhI = by1 - by0;
    const sx = w / (mwI + pad), sy = h / (mhI + pad);
    const d = glyphs(bx0, by0).map((p) => p.toPathData(3)).join('');
    const fill = l.fillMode === 'gradient' ? gradientDef(defs, mwI, mhI, l.stops, l.gradAngle, l.gradType) : l.color;
    const flip = l.flip ? `translate(${n(mwI)} 0) scale(-1 1)` : '';
    const stroke = l.strokeWidth > 0 ? `<path d="${d}" fill="none" stroke="${l.strokeColor || '#000'}" stroke-width="${n(l.strokeWidth * 2)}" stroke-linejoin="round"/>` : '';
    return `<g transform="scale(${k8(sx)} ${k8(sy)}) translate(${n(pad / 2)} ${n(pad / 2)}) ${flip}">${stroke}<path d="${d}" fill="${fill}"/></g>`;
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
    const inner = scopeSvg(txt.slice(txt.indexOf(head) + head.length, txt.lastIndexOf('</svg>')), `s${gid++}_`);
    const flip = l.flip ? `translate(${n(w)} 0) scale(-1 1) ` : '';
    // the visible part of the drawing scaled into the box, cut at the box
    const id = 'c' + gid++;
    defs.push(`<clipPath id="${id}"><rect x="0" y="0" width="${n(w)}" height="${n(h)}"/></clipPath>`);
    return `<g clip-path="url(#${id})"><g transform="${flip}scale(${k8(w / cvw)} ${k8(h / cvh)}) translate(${n(-cvx)} ${n(-cvy)})">${inner}</g></g>`;
  }
  return null;
}
