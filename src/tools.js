// Image tools: crop, trim, background removal, DTF halftone, vectorize, upscale. Results are stored as new assets; the original stays.
import ImageTracer from 'imagetracerjs';
import { store } from './state.js';
import { t } from './i18n.js';
import { h, modal, slider, seg, toast } from './ui.js';
import { imageReady, loadAssetImage, invalidateLayer, makeCanvas } from './layers.js';
import { hexToRgb } from './colour.js';

const srcImage = (l) => imageReady.get(l.asset);

function imageData(im, maxPx) {
  const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
  const k = Math.min(1, maxPx / Math.max(iw, ih));
  const c = makeCanvas(iw * k, ih * k);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(im, 0, 0, c.width, c.height);
  return { c, ctx, data: ctx.getImageData(0, 0, c.width, c.height) };
}

async function setProcessed(l, canvas, kind = 'raster', extra = {}) {
  const src = kind === 'svg' ? extra.src : canvas.toDataURL('image/png');
  const id = store.addAsset(src, kind, extra.svg ? { svg: extra.svg } : {});
  const im = await loadAssetImage(id);
  imageReady.set(id, im);
  return id;
}

function previewPair() {
  const before = h('div.ba-box.render-preview'), after = h('div.ba-box.render-preview');
  const el = h('div.before-after', {}, h('figure', {}, h('figcaption', {}, t('before')), before), h('figure', {}, h('figcaption', {}, t('after')), after));
  return { el, before, after };
}

export class Tools {
  constructor(app) { this.app = app; }

  // ----------------------------------------------------------------------------------------------- crop / trim
  crop(l) {
    const im = imageReady.get(l.processed || l.asset);
    if (!im) return;
    const m = modal(t('crop'), { wide: true });
    const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
    const cr = { ...(l.crop || { x0: 0, y0: 0, x1: 1, y1: 1 }) };
    const box = h('div', { style: { position: 'relative', display: 'inline-block', maxWidth: '100%', touchAction: 'none' } });
    const img = h('img', { src: im.src, style: { display: 'block', maxWidth: '100%', maxHeight: '60vh' }, draggable: false });
    const rect = h('div', { style: { position: 'absolute', border: '2px solid #57b085', boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)', cursor: 'move' } });
    box.append(img, rect);
    const handles = ['nw', 'ne', 'sw', 'se'].map((k) => { const d = h('div', { 'data-k': k, style: { position: 'absolute', width: '14px', height: '14px', background: '#fff', border: '2px solid #57b085', borderRadius: '3px', margin: '-8px 0 0 -8px' } }); rect.append(d); return d; });
    const place = () => {
      Object.assign(rect.style, { left: cr.x0 * 100 + '%', top: cr.y0 * 100 + '%', width: (cr.x1 - cr.x0) * 100 + '%', height: (cr.y1 - cr.y0) * 100 + '%' });
      handles[0].style.left = '0'; handles[0].style.top = '0';
      handles[1].style.left = '100%'; handles[1].style.top = '0';
      handles[2].style.left = '0'; handles[2].style.top = '100%';
      handles[3].style.left = '100%'; handles[3].style.top = '100%';
    };
    rect.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const r = img.getBoundingClientRect();
      const k = e.target.dataset.k;
      const s = { ...cr }, x0 = e.clientX, y0 = e.clientY;
      const mv = (ev) => {
        const dx = (ev.clientX - x0) / r.width, dy = (ev.clientY - y0) / r.height;
        const cl = (v) => Math.max(0, Math.min(1, v));
        if (!k) { const w = s.x1 - s.x0, hh = s.y1 - s.y0; cr.x0 = cl(Math.min(1 - w, s.x0 + dx)); cr.y0 = cl(Math.min(1 - hh, s.y0 + dy)); cr.x1 = cr.x0 + w; cr.y1 = cr.y0 + hh; }
        else {
          if (k.includes('w')) cr.x0 = cl(Math.min(s.x0 + dx, cr.x1 - 0.02));
          if (k.includes('e')) cr.x1 = cl(Math.max(s.x1 + dx, cr.x0 + 0.02));
          if (k.includes('n')) cr.y0 = cl(Math.min(s.y0 + dy, cr.y1 - 0.02));
          if (k.includes('s')) cr.y1 = cl(Math.max(s.y1 + dy, cr.y0 + 0.02));
        }
        place();
      };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    place();
    m.body.append(h('div', { style: { textAlign: 'center' } }, box));
    const reset = h('button.btn', {}, t('none'));
    reset.onclick = () => { Object.assign(cr, { x0: 0, y0: 0, x1: 1, y1: 1 }); place(); };
    const ok = h('button.btn.primary', {}, t('apply'));
    ok.onclick = () => { this.applyCrop(l, cr); m.close(); };
    m.foot.append(reset, ok);
    void iw; void ih;
  }

  applyCrop(l, cr) {
    store.checkpoint();
    const old = l.crop || { x0: 0, y0: 0, x1: 1, y1: 1 };
    // keep the print scale: physical size follows the crop
    const ppcX = l.w / (old.x1 - old.x0), ppcY = l.h / (old.y1 - old.y0);
    l.crop = { ...cr };
    l.w = ppcX * (cr.x1 - cr.x0); l.h = ppcY * (cr.y1 - cr.y0);
    invalidateLayer(l.id);
    store.emit({ layers: true });
  }

  trim(l) {
    const im = imageReady.get(l.processed || l.asset);
    if (!im) return;
    const { c, data } = imageData(im, 1600);
    const W = c.width, H = c.height, d = data.data;
    // background = transparent, else the colour of the corners
    const corner = [d[0], d[1], d[2], d[3]];
    const opaque = corner[3] > 200;
    const isBg = (i) => opaque ? Math.abs(d[i] - corner[0]) + Math.abs(d[i + 1] - corner[1]) + Math.abs(d[i + 2] - corner[2]) < 30 : d[i + 3] < 10;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!isBg((y * W + x) * 4)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) { toast(t('done')); return; }
    this.applyCrop(l, { x0: x0 / W, y0: y0 / H, x1: (x1 + 1) / W, y1: (y1 + 1) / H });
    toast(t('trim') + ' ✓');
  }

  // ------------------------------------------------------------------------------------- background removal
  // a JPEG logo or a PDF on a white page comes with its background: take off the plain colour around it
  removeBg(l) {
    const im = srcImage(l);
    if (!im) return;
    const m = modal(t('removeBg'), { wide: true });
    const o = { tol: 12, everywhere: false };
    const pv = previewPair();
    pv.after.classList.add('checker');
    const prev = imageData(im, 700);
    pv.before.append(prev.c);
    const outC = makeCanvas(prev.c.width, prev.c.height);
    pv.after.append(outC);
    const info = h('div.muted', { style: { marginTop: '8px' } });
    let timer;
    const run = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const r = removeBackground(prev.data, o.tol, o.everywhere);
        outC.getContext('2d').putImageData(r.out, 0, 0);
        info.textContent = r.bg ? `${t('bgColour')} : ${r.hex}` : t('bgNone');
      }, 40);
    };
    m.body.append(pv.el, h('div', { style: { marginTop: '14px' } },
      h('div.row', {}, h('label', {}, t('bgWhere')), seg([[false, t('bgAround')], [true, t('bgEverywhere')]], o.everywhere, (v) => { o.everywhere = v; run(); })),
      slider(t('tolerance'), o.tol, { min: 2, max: 40, step: 1, fmt: (v) => Math.round(v) + ' %', onInput: (v) => { o.tol = v; run(); } }),
      info, h('div.muted', { style: { marginTop: '6px', fontSize: '11.5px', lineHeight: '1.4' } }, t('bgHelp'))));
    run();
    const ok = h('button.btn.primary', {}, t('apply'));
    ok.onclick = async () => {
      ok.disabled = true; ok.textContent = t('working');
      await new Promise((r) => setTimeout(r, 30));
      const full = imageData(im, 4096);
      const r = removeBackground(full.data, o.tol, o.everywhere);
      if (!r.bg) { m.close(); toast(t('bgNone')); return; }
      const c = makeCanvas(full.c.width, full.c.height);
      c.getContext('2d').putImageData(r.out, 0, 0);
      const id = await setProcessed(l, c);
      store.checkpoint();
      l.rasterAsset = l.rasterAsset || l.asset;
      l.asset = id; l.processed = null; l.halftone = null; l.natW = c.width; l.natH = c.height;
      invalidateLayer(l.id);
      // the box shrinks to the logo, so its size is the size of the logo itself
      this.trim(l);
      m.close();
      toast(t('removeBg') + ' ✓');
    };
    m.foot.append(ok);
  }

  // ------------------------------------------------------------------------------------------------- halftone
  halftone(l) {
    const im = srcImage(l);
    if (!im) return;
    const m = modal(t('halftone') + ' · DTF', { wide: true });
    const o = Object.assign({ style: 'classic', size: 1.2, shape: 'round', angle: 22.5, threshold: 0.5, colours: 4, ink: '#111111' }, l.halftone || {});
    const pv = previewPair();
    const iw = im.naturalWidth || im.width;
    const prevSrc = imageData(im, 700);
    pv.before.append(prevSrc.c);
    const outC = makeCanvas(10, 10);
    pv.after.append(outC);
    // preview at the scale it will print: cell size in preview pixels
    const cropW = (l.crop ? l.crop.x1 - l.crop.x0 : 1);
    const prevPpc = prevSrc.c.width / (l.w / cropW); // preview px per cm of print
    let timer;
    const run = () => { clearTimeout(timer); timer = setTimeout(() => { const r = halftoneImage(prevSrc.data, o, prevPpc); outC.width = r.width; outC.height = r.height; outC.getContext('2d').putImageData(r, 0, 0); }, 60); };
    const styles = [['classic', t('htClassic')], ['colour', t('htColour')], ['palette', t('htPalette')], ['one', t('htOne')], ['comic', t('htComic')]];
    const shapes = [['round', t('round')], ['square', t('square')], ['diamond', t('diamond')], ['line', t('lineShape')], ['ellipse', t('ellipseShape')]];
    const ink = h('input', { type: 'color', value: o.ink });
    ink.addEventListener('input', () => { o.ink = ink.value; run(); });
    const ctrls = h('div', { style: { marginTop: '14px' } },
      h('div.row', {}, h('label', {}, t('style')), seg(styles, o.style, (v) => { o.style = v; run(); })),
      h('div.row', {}, h('label', {}, t('dotShape')), seg(shapes, o.shape, (v) => { o.shape = v; run(); })),
      slider(t('dotSize'), o.size, { min: 0.4, max: 4, step: 0.05, fmt: (v) => (+v).toFixed(2) + ' mm', onInput: (v) => { o.size = v; run(); } }),
      slider(t('angle'), o.angle, { min: 0, max: 90, step: 0.5, fmt: (v) => (+v).toFixed(1) + '°', onInput: (v) => { o.angle = v; run(); } }),
      slider(t('threshold'), o.threshold, { min: 0, max: 1, step: 0.01, onInput: (v) => { o.threshold = v; run(); } }),
      slider(t('colours'), o.colours, { min: 2, max: 8, step: 1, fmt: (v) => String(Math.round(v)), onInput: (v) => { o.colours = Math.round(v); run(); } }),
      h('div.row', {}, h('label', {}, t('htOne')), ink),
    );
    m.body.append(pv.el, ctrls);
    run();
    const revert = h('button.btn', {}, t('original'));
    revert.onclick = () => { store.checkpoint(); l.processed = null; l.halftone = null; invalidateLayer(l.id); store.emit({ layers: true }); m.close(); };
    const ok = h('button.btn.primary', {}, t('apply'));
    ok.onclick = async () => {
      ok.disabled = true; ok.textContent = t('working');
      await new Promise((r) => setTimeout(r, 30));
      // full resolution: 300 DPI at the printed size (max 3600 px)
      const ppc = 300 / 2.54;
      const target = Math.min(3600, Math.max(Math.min(iw, 3600), (l.w / cropW) * ppc));
      const src = imageData(im, target);
      const res = halftoneImage(src.data, o, src.c.width / (l.w / cropW));
      const c = makeCanvas(res.width, res.height);
      c.getContext('2d').putImageData(res, 0, 0);
      const id = await setProcessed(l, c);
      store.checkpoint();
      l.processed = id; l.halftone = { ...o };
      invalidateLayer(l.id);
      store.emit({ layers: true });
      m.close();
      toast(t('halftone') + ' ✓');
    };
    m.foot.append(revert, ok);
  }

  // ------------------------------------------------------------------------------------------------ vectorize
  vectorize(l) {
    const im = srcImage(l);
    if (!im) return;
    const m = modal(t('vectorize'), { wide: true });
    const o = { colours: 6, detail: 0.6 };
    const pv = previewPair();
    const src = imageData(im, 900);
    pv.before.append(src.c);
    let svg = '';
    const outImg = h('img');
    pv.after.append(outImg);
    let timer;
    const run = () => {
      clearTimeout(timer);
      outImg.style.opacity = 0.4;
      timer = setTimeout(() => {
        svg = traceToSvg(src.data, o);
        outImg.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        outImg.style.opacity = 1;
      }, 80);
    };
    m.body.append(pv.el, h('div', { style: { marginTop: '14px' } },
      slider(t('colours'), o.colours, { min: 2, max: 16, step: 1, fmt: (v) => String(Math.round(v)), onInput: (v) => { o.colours = Math.round(v); run(); } }),
      slider(t('detail'), o.detail, { min: 0, max: 1, step: 0.05, fmt: (v) => Math.round(v * 100) + '%', onInput: (v) => { o.detail = v; run(); } }),
    ));
    run();
    const ok = h('button.btn.primary', {}, t('apply'));
    ok.onclick = async () => {
      if (!svg) return;
      const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      const id = await setProcessed(l, null, 'svg', { src: url, svg });
      store.checkpoint();
      l.rasterAsset = l.rasterAsset || l.asset;
      l.asset = id; l.processed = null; l.vector = true; l.crop = null;
      l.natW = src.c.width; l.natH = src.c.height;
      invalidateLayer(l.id);
      store.emit({ layers: true });
      m.close();
      toast(t('vectorize') + ' ✓');
    };
    m.foot.append(ok);
  }

  // --------------------------------------------------------------------------------------------------- upscale
  upscale(l) {
    const im = srcImage(l);
    if (!im) return;
    const m = modal(t('upscale'), { wide: true });
    const o = { mode: 'crisp', scale: 2 };
    const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
    const pv = previewPair();
    // preview a centre crop at 1:1 so the difference is visible
    const cw = Math.min(iw, 220), ch = Math.min(ih, 220);
    const crop = makeCanvas(cw, ch);
    crop.getContext('2d').drawImage(im, (iw - cw) / 2, (ih - ch) / 2, cw, ch, 0, 0, cw, ch);
    const beforeC = makeCanvas(cw * 2, ch * 2);
    const bctx = beforeC.getContext('2d'); bctx.imageSmoothingEnabled = false; bctx.drawImage(crop, 0, 0, cw * 2, ch * 2);
    pv.before.append(beforeC);
    const afterC = makeCanvas(10, 10);
    pv.after.append(afterC);
    const info = h('div.muted', { style: { marginTop: '8px' } });
    const run = () => {
      const r = upscaleCanvas(crop, o.scale, o.mode);
      afterC.width = cw * 2; afterC.height = ch * 2;
      afterC.getContext('2d').drawImage(r, 0, 0, afterC.width, afterC.height);
      info.textContent = `${iw}×${ih} → ${Math.round(iw * o.scale)}×${Math.round(ih * o.scale)} px · ${Math.round((iw * o.scale) / (l.w / 2.54))} DPI`;
    };
    m.body.append(pv.el, h('div', { style: { marginTop: '14px' } },
      h('div.row', {}, h('label', {}, t('style')), seg([['crisp', t('crisp')], ['creative', t('creative')]], o.mode, (v) => { o.mode = v; run(); })),
      h('div.row', {}, h('label', {}, t('scale')), seg([[2, '×2'], [3, '×3'], [4, '×4']], o.scale, (v) => { o.scale = v; run(); })),
      info));
    run();
    const ok = h('button.btn.primary', {}, t('apply'));
    ok.onclick = async () => {
      ok.disabled = true; ok.textContent = t('working');
      await new Promise((r) => setTimeout(r, 30));
      const s = Math.min(o.scale, 8192 / Math.max(iw, ih));
      const base = makeCanvas(iw, ih); base.getContext('2d').drawImage(im, 0, 0);
      const r = upscaleCanvas(base, s, o.mode);
      const id = await setProcessed(l, r);
      store.checkpoint();
      l.rasterAsset = l.rasterAsset || l.asset;
      l.asset = id; l.processed = null; l.natW = r.width; l.natH = r.height;
      invalidateLayer(l.id);
      store.emit({ layers: true });
      m.close();
      toast(t('upscale') + ' ✓');
    };
    m.foot.append(ok);
  }
}

// -------------------------------------------------------------------------------------------------------------
// halftone screening. ppc = image pixels per cm of print; dot size in mm
// Background removal: the background is the most frequent colour on the border; the pixels close to it
// (tolerance in % of the largest colour distance) that touch the border, or all of them with `everywhere`,
// become transparent. The 1-2 px edge gets partial alpha and loses the background tint, so there is no halo.
export function removeBackground(src, tol, everywhere) {
  const { width: W, height: H, data: d } = src;
  const out = new ImageData(new Uint8ClampedArray(d), W, H);
  const o = out.data, N = W * H;
  const border = (fn) => {
    for (let x = 0; x < W; x++) { fn(x); fn((H - 1) * W + x); }
    for (let y = 1; y < H - 1; y++) { fn(y * W); fn(y * W + W - 1); }
  };
  const counts = new Map();
  let best = -1, bestN = 0;
  border((p) => {
    const i = p * 4;
    if (d[i + 3] < 128) return;
    const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    const n = (counts.get(k) || 0) + 1;
    counts.set(k, n);
    if (n > bestN) { bestN = n; best = i; }
  });
  // nothing opaque on the border: already transparent
  if (best < 0) return { out, bg: null };
  const bg = [d[best], d[best + 1], d[best + 2]];
  const hex = '#' + bg.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  const T = (tol / 100) * 441.7;
  const dist = (i) => Math.hypot(d[i] - bg[0], d[i + 1] - bg[1], d[i + 2] - bg[2]);
  const isBg = new Uint8Array(N);
  if (everywhere) {
    for (let p = 0; p < N; p++) if (d[p * 4 + 3] < 8 || dist(p * 4) <= T) isBg[p] = 1;
  } else {
    const stack = new Int32Array(N);
    let sp = 0;
    const push = (p) => { if (!isBg[p] && (d[p * 4 + 3] < 8 || dist(p * 4) <= T)) { isBg[p] = 1; stack[sp++] = p; } };
    border(push);
    while (sp) {
      const p = stack[--sp], x = p % W;
      if (x > 0) push(p - 1);
      if (x < W - 1) push(p + 1);
      if (p >= W) push(p - W);
      if (p < N - W) push(p + W);
    }
  }
  for (let p = 0; p < N; p++) if (isBg[p]) o[p * 4 + 3] = 0;
  // soft edge: pixels touching the background are a mix of background and logo
  for (let p = 0; p < N; p++) {
    if (isBg[p]) continue;
    const x = p % W, y = (p / W) | 0;
    if (!((x > 0 && isBg[p - 1]) || (x < W - 1 && isBg[p + 1]) || (y > 0 && isBg[p - W]) || (y < H - 1 && isBg[p + W]))) continue;
    // the logo colour nearby: the pixel within 2 px that is the furthest from the background
    let far = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H || isBg[yy * W + xx]) continue;
      far = Math.max(far, dist((yy * W + xx) * 4));
    }
    const i = p * 4, dd = dist(i);
    if (far <= T) continue;
    const a = Math.min(1, Math.max(0, (dd - T * 0.5) / (far - T * 0.5)));
    if (a >= 0.98) continue;
    if (a <= 0.02) { o[i + 3] = 0; continue; }
    for (let c = 0; c < 3; c++) o[i + c] = bg[c] + (d[i + c] - bg[c]) / a;
    o[i + 3] = d[i + 3] * a;
  }
  return { out, bg, hex };
}

export function halftoneImage(src, o, ppc) {
  const W = src.width, H = src.height, s = src.data;
  const out = new ImageData(W, H);
  const d = out.data;
  const cell = Math.max(2, (o.size / 10) * ppc); // px per cell
  const shapeFn = {
    round: (u, v) => Math.PI * (u * u + v * v),
    square: (u, v) => 4 * Math.max(u * u, v * v),
    diamond: (u, v) => 2 * (Math.abs(u) + Math.abs(v)) ** 2,
    line: (u, v) => 2 * Math.abs(v),
    ellipse: (u, v) => Math.PI * (u * u * 0.55 + v * v * 1.8),
  }[o.shape] || ((u, v) => Math.PI * (u * u + v * v));
  // slightly blurred coverage source (avoids aliasing inside cells)
  const blur = boxBlurRGBA(s, W, H, Math.max(1, Math.round(cell * 0.25)));
  const spot = (x, y, angDeg) => {
    const a = (angDeg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    const X = (x * ca + y * sa) / cell, Y = (-x * sa + y * ca) / cell;
    const u = X - Math.floor(X) - 0.5, v = Y - Math.floor(Y) - 0.5;
    return shapeFn(u, v);
  };
  // threshold (0.5 neutral) → coverage gain
  const gain = (c) => Math.max(0, Math.min(1, c + (0.5 - o.threshold) * 0.6));
  let palette = null;
  if (o.style === 'palette' || o.style === 'comic') palette = kmeans(s, o.colours);
  const ink = hexToRgb(o.ink || '#111111');
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const a = blur[i + 3] / 255;
      const r = s[i], g = s[i + 1], b = s[i + 2];
      const lum = (0.2126 * blur[i] + 0.7152 * blur[i + 1] + 0.0722 * blur[i + 2]) / 255;
      let on = false, R = r, G = g, B = b;
      switch (o.style) {
        case 'one': {
          on = gain((1 - lum) * a) > spot(x, y, o.angle);
          R = ink[0]; G = ink[1]; B = ink[2];
          break;
        }
        case 'colour': {
          // CMYK screens at classic angles, composited subtractively on transparent film
          const rr = blur[i] / 255, gg = blur[i + 1] / 255, bb = blur[i + 2] / 255;
          const k = 1 - Math.max(rr, gg, bb);
          const C = k < 1 ? (1 - rr - k) / (1 - k) : 0, M = k < 1 ? (1 - gg - k) / (1 - k) : 0, Y = k < 1 ? (1 - bb - k) / (1 - k) : 0;
          const cOn = gain(C) > spot(x, y, o.angle + 15), mOn = gain(M) > spot(x, y, o.angle + 75), yOn = gain(Y) > spot(x, y, o.angle), kOn = gain(k) > spot(x, y, o.angle + 45);
          on = (cOn || mOn || yOn || kOn) && a > 0.5 ? gain(a) > spot(x, y, o.angle + 30) || a > 0.98 : false;
          R = 255 * (cOn ? 0 : 1) * (kOn ? 0.1 : 1); G = 255 * (mOn ? 0 : 1) * (kOn ? 0.1 : 1); B = 255 * (yOn ? 0 : 1) * (kOn ? 0.1 : 1);
          if (!cOn && !mOn && !yOn && !kOn) on = false;
          break;
        }
        case 'palette': {
          const p = nearest(palette, r, g, b);
          R = p[0]; G = p[1]; B = p[2];
          on = gain(a) > spot(x, y, o.angle);
          break;
        }
        case 'comic': {
          const p = nearest(palette, r, g, b);
          R = p[0]; G = p[1]; B = p[2];
          on = a > 0.5;
          // Ben-Day shading dots in the darker tones
          if (on && gain((0.75 - lum) * 1.4) > spot(x, y, 45)) { R *= 0.35; G *= 0.35; B *= 0.35; }
          break;
        }
        default: // classic: colours kept, transparency and soft edges become dots
          on = gain(a) > spot(x, y, o.angle) || a > 0.995;
      }
      if (on) { d[i] = R; d[i + 1] = G; d[i + 2] = B; d[i + 3] = 255; }
    }
  }
  return out;
}

function boxBlurRGBA(src, W, H, r) {
  const tmp = new Float32Array(W * H * 4), out = new Uint8ClampedArray(W * H * 4);
  // premultiplied blur so transparent pixels do not bleed black
  for (let y = 0; y < H; y++) {
    const acc = [0, 0, 0, 0];
    for (let x = -r; x <= r; x++) { const i = (y * W + Math.min(W - 1, Math.max(0, x))) * 4; const a = src[i + 3] / 255; acc[0] += src[i] * a; acc[1] += src[i + 1] * a; acc[2] += src[i + 2] * a; acc[3] += src[i + 3]; }
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      for (let c = 0; c < 4; c++) tmp[o + c] = acc[c] / (2 * r + 1);
      const ia = (y * W + Math.min(W - 1, x + r + 1)) * 4, ib = (y * W + Math.max(0, x - r)) * 4;
      const aa = src[ia + 3] / 255, ab = src[ib + 3] / 255;
      acc[0] += src[ia] * aa - src[ib] * ab; acc[1] += src[ia + 1] * aa - src[ib + 1] * ab; acc[2] += src[ia + 2] * aa - src[ib + 2] * ab; acc[3] += src[ia + 3] - src[ib + 3];
    }
  }
  for (let x = 0; x < W; x++) {
    const acc = [0, 0, 0, 0];
    for (let y = -r; y <= r; y++) { const i = (Math.min(H - 1, Math.max(0, y)) * W + x) * 4; for (let c = 0; c < 4; c++) acc[c] += tmp[i + c]; }
    for (let y = 0; y < H; y++) {
      const o = (y * W + x) * 4;
      const a = acc[3] / (2 * r + 1);
      out[o + 3] = a;
      const k = a > 0 ? 255 / a : 0;
      for (let c = 0; c < 3; c++) out[o + c] = (acc[c] / (2 * r + 1)) * k;
      const ia = (Math.min(H - 1, y + r + 1) * W + x) * 4, ib = (Math.max(0, y - r) * W + x) * 4;
      for (let c = 0; c < 4; c++) acc[c] += tmp[ia + c] - tmp[ib + c];
    }
  }
  return out;
}

function kmeans(s, k) {
  const pts = [];
  const step = Math.max(1, Math.floor(s.length / 4 / 6000));
  for (let i = 0; i < s.length; i += 4 * step) if (s[i + 3] > 128) pts.push([s[i], s[i + 1], s[i + 2]]);
  if (!pts.length) return [[0, 0, 0]];
  const cs = [];
  for (let j = 0; j < k; j++) cs.push(pts[Math.floor(((j + 0.5) / k) * pts.length)].slice());
  for (let it = 0; it < 10; it++) {
    const sum = cs.map(() => [0, 0, 0, 0]);
    for (const p of pts) { const j = nearestIdx(cs, p[0], p[1], p[2]); sum[j][0] += p[0]; sum[j][1] += p[1]; sum[j][2] += p[2]; sum[j][3]++; }
    sum.forEach((q, j) => { if (q[3]) cs[j] = [q[0] / q[3], q[1] / q[3], q[2] / q[3]]; });
  }
  return cs;
}
function nearestIdx(cs, r, g, b) { let bi = 0, bd = Infinity; cs.forEach((c, j) => { const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (d < bd) { bd = d; bi = j; } }); return bi; }
const nearest = (cs, r, g, b) => cs[nearestIdx(cs, r, g, b)];

// -------------------------------------------------------------------------------------------------------------
export function traceToSvg(imgd, o) {
  const detail = o.detail;
  const svg = ImageTracer.imagedataToSVG(imgd, {
    numberofcolors: o.colours,
    colorquantcycles: 3,
    ltres: 1.6 - detail * 1.4,
    qtres: 1.6 - detail * 1.4,
    pathomit: Math.round(16 - detail * 14),
    rightangleenhance: true,
    blurradius: detail > 0.8 ? 0 : 1,
    blurdelta: 20,
    strokewidth: 0,
    linefilter: true,
    scale: 1,
    roundcoords: 2,
    viewbox: true,
    desc: false,
  });
  // drop fully transparent layers
  return svg.replace(/<path[^>]*opacity="0"[^>]*\/>/g, '');
}

// -------------------------------------------------------------------------------------------------------------
// upscaling: progressive high quality resampling + detail recovery (crisp) or smoothing then edge boost (creative)
export function upscaleCanvas(src, scale, mode) {
  let cur = src;
  if (mode === 'creative' && src.width * src.height <= 2048 * 2048) {
    const c = makeCanvas(src.width, src.height);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    smoothPreserveEdges(img);
    ctx.putImageData(img, 0, 0);
    cur = c;
  }
  let w = src.width, hh = src.height;
  const tw = Math.round(src.width * scale), th = Math.round(src.height * scale);
  while (w < tw) {
    const nw = Math.min(tw, w * 2), nh = Math.min(th, Math.round((hh * nw) / w));
    const c = makeCanvas(nw, nh);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cur, 0, 0, nw, nh);
    // detail recovery after each doubling (skipped on huge sizes to stay fast)
    if (nw * nh <= 4096 * 4096) {
      const img = ctx.getImageData(0, 0, nw, nh);
      unsharp(img, mode === 'creative' ? 0.9 : 0.6, 1);
      ctx.putImageData(img, 0, 0);
    }
    cur = c; w = nw; hh = nh;
  }
  return cur;
}

function unsharp(img, amount, r) {
  const { width: W, height: H, data: d } = img;
  const src = new Uint8ClampedArray(d);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    for (let c = 0; c < 3; c++) {
      let s = 0, n = 0;
      for (let dy = -r; dy <= r; dy += r) for (let dx = -r; dx <= r; dx += r) { const xx = Math.min(W - 1, Math.max(0, x + dx)), yy = Math.min(H - 1, Math.max(0, y + dy)); s += src[(yy * W + xx) * 4 + c]; n++; }
      d[i + c] = src[i + c] + (src[i + c] - s / n) * amount;
    }
  }
}

function smoothPreserveEdges(img) {
  // small bilateral filter: removes JPEG blocks and noise, keeps edges
  const { width: W, height: H, data: d } = img;
  const src = new Uint8ClampedArray(d);
  const sr = 28;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let wsum = 0; const acc = [0, 0, 0];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = Math.min(W - 1, Math.max(0, x + dx)), yy = Math.min(H - 1, Math.max(0, y + dy));
      const j = (yy * W + xx) * 4;
      const dc = Math.abs(src[j] - src[i]) + Math.abs(src[j + 1] - src[i + 1]) + Math.abs(src[j + 2] - src[i + 2]);
      const w = Math.exp(-(dx * dx + dy * dy) / 4.5 - (dc * dc) / (2 * sr * sr * 3));
      wsum += w; acc[0] += src[j] * w; acc[1] += src[j + 1] * w; acc[2] += src[j + 2] * w;
    }
    d[i] = acc[0] / wsum; d[i + 1] = acc[1] / wsum; d[i + 2] = acc[2] / wsum;
  }
}
