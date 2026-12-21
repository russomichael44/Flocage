// Paints the texture atlas of the garment (fabric colour / gradient, seam shading, stitching, prints) for the
// outside and the inside, plus the roughness atlas (prints are smoother than the knit).
import { toAtlas } from './garment.js';
import { renderLayer, gradientFill } from './layers.js';
import { MATERIALS } from './fabric.js';

export function piecePath(ctx, L, pi, outline) {
  ctx.beginPath();
  outline.forEach(([x, y], k) => { const [X, Y] = toAtlas(L, pi, x, y); k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
  ctx.closePath();
}

// the same outline pushed outwards by d pixels
function bleedPath(ctx, L, pi, outline, d) {
  const P = outline.map(([x, y]) => toAtlas(L, pi, x, y)), n = P.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const dir = Math.sign(area) * d;
  const normal = (a, b) => { const x = b[1] - a[1], y = a[0] - b[0], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const m = normal(P[(i + n - 1) % n], P[i]), q = normal(P[i], P[(i + 1) % n]);
    const k = dir / Math.max(0.3, 1 + m[0] * q[0] + m[1] * q[1]);
    const x = P[i][0] + (m[0] + q[0]) * k, y = P[i][1] + (m[1] + q[1]) * k;
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath();
}

// parts that take the second colour: the ribs of a garment, the inside and the handle of a mug
export const isTrim = (meta, pc, inside) => pc.material === 'rib' || !!pc.accent || (meta.kind === 'mug' && inside);
export const hasTrims = (meta) => meta.pieces.some((pc) => isTrim(meta, pc, false));

// garment-wide vertical gradient mapped onto a piece (pattern → height fit stored in the garment)
export function fabricStyle(ctx, L, g, pi, fabric, inside, trim) {
  const meta = g.meta;
  const pc = meta.pieces[pi];
  let col = fabric.color;
  // the back of a cloth is a little darker, a glaze or a dyed plastic is the same on both sides
  const dim = inside && !meta.rigid ? 0.86 : 1;
  if (trim && fabric.trims && isTrim(meta, pc, inside)) return shade(fabric.trimColor, dim);
  if (fabric.mode !== 'gradient') return shade(col, dim);
  const ymin = meta.bounds.min[1], ymax = meta.bounds.max[1];
  const [a, b, c] = pc.height;
  // t(x, y) = (ymax − (a x + b y + c)) / (ymax − ymin), linear in atlas pixels
  const r = L.rects[pi], s = L.scale;
  const tAt = (X, Y) => { const x = r.x0 + (X - r.x) / s, y = r.y1 - (Y - r.y) / s; return (ymax - (a * x + b * y + c)) / (ymax - ymin); };
  const X0 = r.x + r.w / 2, Y0 = r.y + r.h / 2;
  const t0 = tAt(X0, Y0), tx = tAt(X0 + 1, Y0) - t0, ty = tAt(X0, Y0 + 1) - t0;
  const g2 = tx * tx + ty * ty || 1e-9;
  if (!tx && !ty) return shade(gradientAt(fabric.stops, t0), dim); // horizontal piece (base of a mug): one colour
  const P0 = [X0 - (t0 * tx) / g2, Y0 - (t0 * ty) / g2];
  const P1 = [P0[0] + tx / g2, P0[1] + ty / g2];
  const gr = ctx.createLinearGradient(P0[0], P0[1], P1[0], P1[1]);
  const stops = fabric.stops.slice().sort((p, q) => p.pos - q.pos);
  // smooth blends: a few intermediate stops with eased mixing (the diamond handle = blend sharpness)
  for (let i = 0; i < stops.length; i++) {
    gr.addColorStop(Math.min(1, Math.max(0, stops[i].pos)), shade(stops[i].color, dim));
    if (i < stops.length - 1) {
      const A = stops[i], B = stops[i + 1];
      const sharp = A.sharp ?? 0.5;
      for (let k = 1; k < 6; k++) {
        const u = k / 6;
        const e = ease(u, sharp);
        gr.addColorStop(Math.min(1, Math.max(0, A.pos + (B.pos - A.pos) * u)), shade(mix(A.color, B.color, e), dim));
      }
    }
  }
  return gr;
}

// colour of the garment-wide gradient at t (0 = top, 1 = bottom)
export function gradientAt(list, t) {
  const stops = list.slice().sort((p, q) => p.pos - q.pos);
  if (t <= stops[0].pos) return stops[0].color;
  for (let i = 0; i < stops.length - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (t <= B.pos) return mix(A.color, B.color, ease((t - A.pos) / (B.pos - A.pos || 1), A.sharp ?? 0.5));
  }
  return stops[stops.length - 1].color;
}

function ease(u, sharp) {
  // sharp 0 → linear, 1 → step
  const k = 1 + sharp * 9;
  const a = Math.pow(u, k), b = Math.pow(1 - u, k);
  return a / (a + b);
}

export function hexToRgb(h) {
  h = h.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
export function mix(a, b, t) { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t); }
export function shade(h, f) { const [r, g, b] = hexToRgb(h); return rgbToHex(r * f, g * f, b * f); }
export function luminance(h) { const [r, g, b] = hexToRgb(h); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }

function offsetPolyline(pts, d) {
  // inward offset (pieces are CCW: inward = left normal)
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    tx /= l; ty /= l;
    out.push([pts[i][0] - ty * d, pts[i][1] + tx * d]);
  }
  return out;
}

function strokePoly(ctx, L, pi, pts) {
  ctx.beginPath();
  pts.forEach(([x, y], k) => { const [X, Y] = toAtlas(L, pi, x, y); k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
  ctx.stroke();
}

// seams and topstitching (drawn in the colour atlas, they read as thread and as the slight valley of a seam)
function drawConstruction(ctx, L, g, pi, base, inside) {
  if (g.meta.rigid) return; // nothing is sewn on a mug or a cup
  const pc = g.meta.pieces[pi];
  const s = L.scale;
  const lum = luminance(base);
  const thread = lum > 0.5 ? 'rgba(0,0,0,0.20)' : 'rgba(255,255,255,0.10)';
  const shadow = 'rgba(0,0,0,0.16)';
  ctx.save();
  piecePath(ctx, L, pi, pc.outline);
  ctx.clip();
  ctx.lineCap = 'round';
  const kind = g.meta.kind;
  // necklines in two halves under a collar or a hood (zipped vest and jacket, hoodie) get the cover stitch too
  const neckSplit = kind === 'vest' || kind === 'jacket' || g.meta.pieces.some((q) => q.id === 'hoodP');
  for (const sg of pc.segments) {
    if (sg.sewn && sg.flag === 'fold') continue; // a folded edge (collar fall) has no seam
    if (sg.sewn) {
      // seam valley: soft shade along the sewn edge
      ctx.strokeStyle = shadow;
      ctx.lineWidth = 0.55 * s;
      ctx.filter = `blur(${Math.max(1, 0.25 * s)}px)`;
      strokePoly(ctx, L, pi, sg.pts);
      ctx.filter = 'none';
      // cover stitch under the neck rib
      if (!inside && (sg.name === 'neck' || (neckSplit && /^neck[PN]$/.test(sg.name)))) {
        ctx.strokeStyle = thread; ctx.lineWidth = Math.max(1, 0.05 * s);
        ctx.setLineDash([0.28 * s, 0.14 * s]);
        strokePoly(ctx, L, pi, offsetPolyline(sg.pts, 0.65));
        strokePoly(ctx, L, pi, offsetPolyline(sg.pts, 0.95));
        ctx.setLineDash([]);
      }
    } else if (pc.material !== 'rib' && sg.name === 'hem' && kind !== 'vest') {
      // twin needle hem
      ctx.strokeStyle = thread; ctx.lineWidth = Math.max(1, 0.05 * s);
      ctx.setLineDash([0.28 * s, 0.14 * s]);
      strokePoly(ctx, L, pi, offsetPolyline(sg.pts, 1.75));
      strokePoly(ctx, L, pi, offsetPolyline(sg.pts, 2.35));
      ctx.setLineDash([]);
      // the folded hem shows a soft line where the fold ends
      ctx.strokeStyle = 'rgba(0,0,0,0.07)'; ctx.lineWidth = 0.3 * s;
      ctx.filter = `blur(${Math.max(1, 0.2 * s)}px)`;
      strokePoly(ctx, L, pi, offsetPolyline(sg.pts, 2.6));
      ctx.filter = 'none';
    }
  }
  if (pc.deco) drawDeco(ctx, L, pi, pc.deco, base, inside);
  ctx.restore();
}

// construction details stored with the pattern: topstitching, quilting, bindings, buttonholes, eyelets
function drawDeco(ctx, L, pi, deco, base, inside) {
  const s = L.scale;
  const lum = luminance(base);
  const dark = lum > 0.5;
  const thread = (a) => (dark ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a * 0.6})`);
  const k = inside ? 0.7 : 1;
  const soft = (style, w, blur, pts) => {
    ctx.strokeStyle = style; ctx.lineWidth = w * s;
    ctx.filter = `blur(${Math.max(1, blur * s)}px)`;
    strokePoly(ctx, L, pi, pts);
    ctx.filter = 'none';
  };
  const stitches = (pts, a, width = 0.055) => {
    // the needle holes pucker the cloth a little: a faint groove under the thread
    soft(`rgba(0,0,0,${0.07 * k})`, 0.2, 0.08, pts);
    ctx.strokeStyle = thread(a * k); ctx.lineWidth = Math.max(1, width * s);
    ctx.setLineDash([0.3 * s, 0.13 * s]);
    strokePoly(ctx, L, pi, pts);
    ctx.setLineDash([]);
  };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const d of deco) {
    if (d.pts && d.pts.length < 2) continue;
    if (d.t === 'stitch') {
      const pts = d.clipTop != null ? d.pts.filter((q) => q[1] <= d.clipTop) : d.pts;
      if (pts.length > 1) stitches(pts, d.soft ? 0.16 : 0.26);
    } else if (d.t === 'quilt') {
      // stitched-through channel: a deep valley with the thread at the bottom
      soft(`rgba(0,0,0,${0.3 * k})`, 1.1, 0.45, d.pts);
      soft(`rgba(0,0,0,${0.18 * k})`, 0.35, 0.12, d.pts);
      stitches(d.pts, 0.22, 0.05);
    } else if (d.t === 'binding') {
      // folded binding over the raw edge, with its stitch line
      soft(`rgba(0,0,0,${0.12 * k})`, 1.7, 0.1, d.pts);
      soft(`rgba(0,0,0,${0.16 * k})`, 0.25, 0.12, offsetPolyline(d.pts, 0.85));
      stitches(offsetPolyline(d.pts, 0.55), 0.24);
    } else if (d.t === 'edge') {
      soft(`rgba(0,0,0,${0.2 * k})`, 0.14, 0.06, d.pts);
    } else if (d.t === 'fold') {
      soft(`rgba(0,0,0,${0.1 * k})`, 0.35, 0.25, d.pts);
    } else if (d.t === 'shadow') {
      soft(`rgba(0,0,0,${0.24 * k})`, 0.45, 0.3, d.pts);
    } else if (d.t === 'buttonhole') {
      // satin-stitched slot along the placket
      const [X, Y] = toAtlas(L, pi, d.x, d.y);
      const w = 0.34 * s, l = d.l * s;
      ctx.fillStyle = thread(0.28 * k);
      ctx.beginPath(); ctx.roundRect(X - w / 2, Y - l / 2, w, l, w / 2); ctx.fill();
      ctx.strokeStyle = `rgba(0,0,0,${0.45 * k})`; ctx.lineWidth = Math.max(1, 0.05 * s);
      ctx.beginPath(); ctx.moveTo(X, Y - l / 2 + w * 0.6); ctx.lineTo(X, Y + l / 2 - w * 0.6); ctx.stroke();
    } else if (d.t === 'eyelet') {
      const [X, Y] = toAtlas(L, pi, d.x, d.y);
      const r = d.r * s;
      ctx.fillStyle = thread(0.32 * k);
      ctx.beginPath(); ctx.arc(X, Y, r * 1.55, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `rgba(0,0,0,${0.62 * k})`;
      ctx.beginPath(); ctx.arc(X, Y, r * 0.75, 0, Math.PI * 2); ctx.fill();
    }
  }
}

// rigid transforms between sewn pieces (pattern coordinates), for artwork that wraps over seams
const wrapCache = new WeakMap();
export function seamTransforms(meta) {
  if (wrapCache.has(meta)) return wrapCache.get(meta);
  const seg = (ref) => {
    const [pid, name] = ref.replace(/^-/, '').split('.');
    const pc = meta.pieces.find((p) => p.id === pid);
    const sg = pc?.segments.find((x) => x.name === name);
    return sg ? { pid, pts: sg.pts } : null;
  };
  const resample = (pts, n) => {
    const L = [0];
    for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const out = [];
    for (let k = 0; k < n; k++) {
      const d = (L[L.length - 1] * k) / (n - 1);
      let i = 1; while (i < L.length - 1 && L[i] < d) i++;
      const f = (d - L[i - 1]) / (L[i] - L[i - 1] || 1);
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]);
    }
    return out;
  };
  const fit = (P, Q) => {
    const n = P.length;
    let px = 0, py = 0, qx = 0, qy = 0;
    for (let i = 0; i < n; i++) { px += P[i][0]; py += P[i][1]; qx += Q[i][0]; qy += Q[i][1]; }
    px /= n; py /= n; qx /= n; qy /= n;
    let sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { const ax = P[i][0] - px, ay = P[i][1] - py, bx = Q[i][0] - qx, by = Q[i][1] - qy; sxx += ax * bx + ay * by; sxy += ax * by - ay * bx; }
    const th = Math.atan2(sxy, sxx), c = Math.cos(th), s = Math.sin(th);
    return { th, c, s, tx: qx - (c * px - s * py), ty: qy - (s * px + c * py) };
  };
  // seams are curved (cap gores, armholes): pieces laid flat only meet along a short stretch, so the transform
  // is fitted on the part of the seam next to the artwork rather than on the whole seam
  const local = (P, Q, len) => (x, y) => {
    let k = 0, best = Infinity;
    for (let i = 0; i < P.length; i++) { const d = (P[i][0] - x) ** 2 + (P[i][1] - y) ** 2; if (d < best) { best = d; k = i; } }
    const w = Math.max(2, Math.round((3 / Math.max(len, 1e-6)) * (P.length - 1))); // ±3 cm
    const i0 = Math.max(0, k - w), i1 = Math.min(P.length, k + w + 1);
    return fit(P.slice(i0, i1), Q.slice(i0, i1));
  };
  const out = {};
  for (const sm of meta.seams) {
    if (sm.a.length !== 1 || sm.b.length !== 1) continue;
    const A = seg(sm.a[0]), B = seg(sm.b[0]);
    if (!A || !B) continue;
    let len = 0;
    for (let i = 1; i < A.pts.length; i++) len += Math.hypot(A.pts[i][0] - A.pts[i - 1][0], A.pts[i][1] - A.pts[i - 1][1]);
    const P = resample(A.pts, 64), Q = resample(B.pts, 64).reverse();
    (out[A.pid] ||= []).push({ to: B.pid, at: local(P, Q, len) });
    (out[B.pid] ||= []).push({ to: A.pid, at: local(Q, P, len) });
  }
  wrapCache.set(meta, out);
  return out;
}

export function drawLayerAt(ctx, L, pi, pc, l, cx, cy, rotDeg, ppcLimit, bleed = 0) {
  const [X, Y] = toAtlas(L, pi, cx, cy);
  const ppc = Math.min(ppcLimit || L.scale, L.scale);
  const can = renderLayer(l, ppc);
  ctx.save();
  if (bleed) bleedPath(ctx, L, pi, pc.outline, bleed); else piecePath(ctx, L, pi, pc.outline);
  ctx.clip();
  ctx.translate(X, Y);
  ctx.rotate((rotDeg * Math.PI) / 180);
  if (l.side === 'inside') ctx.scale(-1, 1); // read from the inside, where the pattern is seen from behind
  ctx.globalAlpha = l.opacity ?? 1;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(can, (-l.w / 2) * L.scale, (-l.h / 2) * L.scale, l.w * L.scale, l.h * L.scale);
  ctx.restore();
}

// every drawn instance of the visible layers (the layer itself + copies wrapped onto sewn neighbours)
export function layerInstances(meta, layers) {
  const out = [];
  const T = seamTransforms(meta);
  for (const l of layers) {
    if (l.visible === false) continue;
    const pc = meta.pieces.find((p) => p.id === l.piece);
    if (!pc) continue;
    const cx = (pc.bbox[0] + pc.bbox[2]) / 2 + l.x, cy = pc.bbox[3] - l.y;
    out.push({ l, piece: pc.id, side: l.side || 'outside', cx, cy, rot: l.rot });
    if (l.wrap) for (const S of T[pc.id] || []) { const t = S.at(cx, cy); out.push({ l, piece: S.to, side: l.side || 'outside', cx: t.c * cx - t.s * cy + t.tx, cy: t.s * cx + t.c * cy + t.ty, rot: l.rot - (t.th * 180) / Math.PI, wrapped: true }); }
  }
  return out;
}

// atlas rectangle [x0, y0, x1, y1] (atlas units) covered by a layer and its copies on the sewn neighbours
export function layerAtlasRect(g, L, l) {
  let r = null;
  for (const it of layerInstances(g.meta, [l])) {
    const pi = g.meta.pieces.findIndex((p) => p.id === it.piece);
    if (pi < 0) continue;
    const [X, Y] = toAtlas(L, pi, it.cx, it.cy);
    const a = (it.rot * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const hw = ((l.w / 2) * c + (l.h / 2) * s) * L.scale + 3, hh = ((l.w / 2) * s + (l.h / 2) * c) * L.scale + 3;
    r = r ? [Math.min(r[0], X - hw), Math.min(r[1], Y - hh), Math.max(r[2], X + hw), Math.max(r[3], Y + hh)] : [X - hw, Y - hh, X + hw, Y + hh];
  }
  return r;
}

// draws one layer into an atlas context (clipped to its piece, and onto the sewn neighbours when it wraps)
export function drawLayerOnPiece(ctx, L, g, l, ppcLimit) {
  const pieces = g.meta.pieces;
  const pi = pieces.findIndex((p) => p.id === l.piece);
  if (pi < 0) return;
  const pc = pieces[pi];
  const cx = (pc.bbox[0] + pc.bbox[2]) / 2 + l.x;
  const cy = pc.bbox[3] - l.y;
  const rot = l.side === 'inside' ? -l.rot : l.rot;
  // a mug or a cup has no stitching over the join of the print: a slight bleed, or a hairline shows through it
  const bleed = g.meta.rigid && l.wrap ? 5 : 0;
  drawLayerAt(ctx, L, pi, pc, l, cx, cy, rot, ppcLimit, bleed);
  if (!l.wrap) return;
  for (const S of seamTransforms(g.meta)[pc.id] || []) {
    const pj = pieces.findIndex((p) => p.id === S.to);
    if (pj < 0) continue;
    const T = S.at(cx, cy);
    const nx = T.c * cx - T.s * cy + T.tx, ny = T.s * cx + T.c * cy + T.ty;
    drawLayerAt(ctx, L, pj, pieces[pj], l, nx, ny, rot - (T.th * 180) / Math.PI, ppcLimit, bleed);
  }
}

const canvasOf = (n) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };

// outside atlas at full size, inside and roughness at half size. The fabric base (colour, gradient, seams,
// stitching) is cached per side and only repainted when the fabric changes, so moving artwork stays fluid.
export class AtlasPainter {
  constructor(size) {
    this.size = size;
    this.outside = canvasOf(size);
    this.inside = canvasOf(size / 2);
    this.baseOut = canvasOf(size);
    this.baseIn = canvasOf(size / 2);
    this.rough = canvasOf(size / 2);
    this.tmp = canvasOf(size / 2);
    this.baseKey = {};
  }

  paintBase(g, L, fabric, side) {
    const key = JSON.stringify([g.id, L.size, fabric]);
    if (this.baseKey[side] === key) return;
    this.baseKey[side] = key;
    const inside = side === 'inside';
    const c = inside ? this.baseIn : this.baseOut;
    const w = c.getContext('2d');
    const k = c.width / this.size;
    w.setTransform(k, 0, 0, k, 0, 0);
    w.fillStyle = shade(fabric.color, inside && !g.meta.rigid ? 0.86 : 1);
    w.fillRect(0, 0, this.size, this.size);
    g.meta.pieces.forEach((pc, pi) => {
      const st = fabricStyle(w, L, g, pi, fabric, inside, true);
      w.fillStyle = st; w.strokeStyle = st;
      piecePath(w, L, pi, pc.outline);
      w.fill();
      w.lineWidth = 2.2 * L.scale; w.lineJoin = 'round';
      w.stroke(); // dilation into the padding: no seams at atlas borders
      drawConstruction(w, L, g, pi, fabric.trims && pc.material === 'rib' ? fabric.trimColor : fabric.color, inside);
    });
    w.setTransform(1, 0, 0, 1, 0, 0);
  }

  // during a drag: redraws only `rect` (atlas units) of one side; returns the area in canvas pixels [x, y, w, h]
  paintRegion(g, L, project, side, rect) {
    const { fabric, appearance } = project;
    this.paintBase(g, L, fabric, side);
    const inside = side === 'inside';
    const cv = inside ? this.inside : this.outside;
    const k = cv.width / this.size;
    const x = Math.max(0, Math.floor(rect[0] * k)), y = Math.max(0, Math.floor(rect[1] * k));
    const x2 = Math.min(cv.width, Math.ceil(rect[2] * k)), y2 = Math.min(cv.height, Math.ceil(rect[3] * k));
    if (x2 <= x || y2 <= y) return null;
    const dst = cv.getContext('2d');
    dst.save();
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.beginPath(); dst.rect(x, y, x2 - x, y2 - y); dst.clip();
    dst.globalCompositeOperation = 'source-over';
    dst.filter = appearance.brightness !== 1 || appearance.contrast !== 1 ? `brightness(${appearance.brightness}) contrast(${appearance.contrast})` : 'none';
    dst.drawImage(inside ? this.baseIn : this.baseOut, x, y, x2 - x, y2 - y, x, y, x2 - x, y2 - y);
    dst.setTransform(k, 0, 0, k, 0, 0);
    for (const l of project.layers) if (l.visible !== false && (l.side || 'outside') === side) drawLayerOnPiece(dst, L, g, l, L.scale * k);
    dst.filter = 'none';
    dst.restore();
    return [x, y, x2 - x, y2 - y];
  }

  paint(g, L, project, { sides = ['outside', 'inside'], rough = true } = {}) {
    const { fabric, appearance } = project;
    const layers = project.layers.filter((l) => l.visible !== false);
    const filter = appearance.brightness !== 1 || appearance.contrast !== 1 ? `brightness(${appearance.brightness}) contrast(${appearance.contrast})` : 'none';
    for (const side of sides) {
      this.paintBase(g, L, fabric, side);
      const inside = side === 'inside';
      const dst = (inside ? this.inside : this.outside).getContext('2d');
      const k = (inside ? this.inside.width : this.size) / this.size;
      dst.setTransform(1, 0, 0, 1, 0, 0);
      dst.globalCompositeOperation = 'source-over';
      // brightness and contrast are affine per pixel: applying them to each draw equals applying them to the result
      dst.filter = filter;
      dst.drawImage(inside ? this.baseIn : this.baseOut, 0, 0);
      dst.setTransform(k, 0, 0, k, 0, 0);
      for (const l of layers) if ((l.side || 'outside') === side) drawLayerOnPiece(dst, L, g, l, L.scale * k);
      dst.filter = 'none';
      dst.setTransform(1, 0, 0, 1, 0, 0);
    }
    // roughness atlas: fabric roughness, prints smoother (plastisol / DTF film); left as is during a drag
    if (!rough) return;
    const R = this.rough.getContext('2d');
    const m = MATERIALS[appearance.material] || MATERIALS.cotton;
    const fr = Math.round(m.rough * 255);
    R.setTransform(1, 0, 0, 1, 0, 0);
    R.fillStyle = `rgb(${fr},${fr},${fr})`;
    R.fillRect(0, 0, this.rough.width, this.rough.height);
    const tmp = this.tmp.getContext('2d');
    tmp.setTransform(1, 0, 0, 1, 0, 0);
    tmp.globalCompositeOperation = 'source-over';
    tmp.clearRect(0, 0, this.tmp.width, this.tmp.height);
    const k = this.tmp.width / this.size;
    tmp.setTransform(k, 0, 0, k, 0, 0);
    for (const l of layers) if ((l.side || 'outside') === 'outside') drawLayerOnPiece(tmp, L, g, l, L.scale / 2);
    tmp.setTransform(1, 0, 0, 1, 0, 0);
    tmp.globalCompositeOperation = 'source-in';
    const pr = Math.round((m.print ?? 0.58) * 255);
    tmp.fillStyle = `rgb(${pr},${pr},${pr})`;
    tmp.fillRect(0, 0, this.tmp.width, this.tmp.height);
    tmp.globalCompositeOperation = 'source-over';
    R.drawImage(this.tmp, 0, 0);
  }
}
