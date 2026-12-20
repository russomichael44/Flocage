// Exports: the 360° turntable video, a PDF of product photos (the user picks the views) and the Illustrator mockup
// (real-size SVG: pattern pieces as guides, the flock artwork as vectors, one named group per placement).
import * as THREE from 'three';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { store } from './state.js';
import { t, tr, getLang } from './i18n.js';
import { h, modal, seg, toast, progressBar } from './ui.js';
import { saveBlob, canvasToBlob } from './platform.js';
import { CatalogueRenderer, pathTraceBudget } from './pathtrace.js';
import { layerInstances } from './atlas.js';
import { renderLayer, imageReady } from './layers.js';
import { layerSvg, vectorCapable } from './svgexport.js';

const PPC300 = 300 / 2.54;
// the workshop's logo (PANO sign'service) signs the photos PDF and the 360° video
const LOGO_URL = (import.meta.env?.BASE_URL ?? './') + 'brand/pano-logo.png';
let logoImg = null;
const logoImage = () => (logoImg ||= new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = LOGO_URL; }));
const logoBytes = () => fetch(LOGO_URL).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
const slug = (s) => String(s || 'flocage').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'flocage';
const projectSlug = (app) => slug(store.project.name || tr(app.entry?.name) || 'flocage');
const f1 = (v) => { const s = (Math.round(v * 10) / 10).toFixed(1); return getLang() === 'fr' ? s.replace('.', ',') : s; };
const nn = (v) => (Math.round(v * 1000) / 1000).toString();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// pdf-lib's standard fonts only encode Latin-1
const latin = (s) => String(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\xff]/g, '');

// ------------------------------------------------------------------------------------------------- placements
// one placement = everything printed on one side of one piece; bbox in pattern cm (y up), clipped to the piece
export function placements(app) {
  const meta = app.g.meta;
  const groups = new Map();
  for (const it of layerInstances(meta, store.project.layers)) {
    const k = it.piece + '|' + it.side;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  const out = [];
  for (const [k, items] of groups) {
    const [pid, side] = k.split('|');
    const pc = meta.pieces.find((p) => p.id === pid);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of items) {
      const a = (-it.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const dx = (u * it.l.w) / 2, dy = (v * it.l.h) / 2;
        const x = it.cx + dx * c - dy * s, y = it.cy + dx * s + dy * c;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
    x0 = Math.max(x0, pc.bbox[0]); x1 = Math.min(x1, pc.bbox[2]); y0 = Math.max(y0, pc.bbox[1]); y1 = Math.min(y1, pc.bbox[3]);
    if (x1 - x0 < 0.05 || y1 - y0 < 0.05) continue;
    out.push({ pid, side, pc, items, bbox: [x0, y0, x1, y1], w: x1 - x0, h: y1 - y0, name: app.editor.pieceLabel(pc) });
  }
  const order = meta.pieces.map((p) => p.id);
  out.sort((a, b) => order.indexOf(a.pid) - order.indexOf(b.pid) || (a.side > b.side ? 1 : -1));
  return out;
}

// --------------------------------------------------------------------------------------------- photos (PDF)
// views offered for the photos (angles: viewer3d.js VIEW_ANGLES)
const PHOTO_VIEWS = ['front', 'threequarter', 'side', 'back', 'threequarterR', 'sideR'];

export function exportPhotos(app) {
  const viewer = app.viewer;
  const o = { views: new Set(['front', 'back']), perPage: 2, quality: 'standard' };
  let job = null, cancelled = false, busy = false;
  const m = modal(t('exportPhotos'), { wide: true, onClose: () => { cancelled = true; job?.cancel(); } });
  const go = h('button.btn.primary', {}, t('createPdf'));
  const count = h('div.muted', { style: { marginTop: '8px' } });
  const refresh = () => {
    count.textContent = t('photosSelected').replace('{n}', o.views.size);
    go.disabled = busy || !o.views.size;
  };
  // every view as a thumbnail: a click puts it in or takes it out of the PDF
  const thumbs = viewer.renderViews(PHOTO_VIEWS, 300, 360);
  const grid = h('div.view-pick');
  PHOTO_VIEWS.forEach((v, i) => {
    const card = h('button.view-card' + (o.views.has(v) ? '.on' : ''), { type: 'button' },
      h('img', { src: thumbs[i].toDataURL('image/jpeg', 0.85), alt: '' }), h('span', {}, t('views.' + v)));
    card.onclick = () => {
      if (busy) return;
      if (o.views.has(v)) o.views.delete(v); else o.views.add(v);
      card.classList.toggle('on', o.views.has(v));
      refresh();
    };
    grid.append(card);
  });
  const bar = progressBar();
  const info = h('div.muted', { style: { marginTop: '8px' } });
  const hint = h('div.muted', { style: { marginTop: '6px', fontSize: '11.5px', lineHeight: '1.4' } }, t(pathTraceBudget().mobile ? 'qPhotoHintMobile' : 'qPhotoHint'));
  hint.hidden = o.quality !== 'photo';
  m.body.append(h('div.render-cols', {},
    h('div', {}, h('div.muted', { style: { marginBottom: '8px' } }, t('choosePhotos')), grid),
    h('div', {},
      h('div.row', {}, h('label', {}, t('photosPerPage'))),
      seg([1, 2, 3, 4, 5, 6].map((n) => [n, String(n)]), o.perPage, (v) => { o.perPage = v; }),
      h('div.row', {}, h('label', {}, t('quality'))),
      seg([['standard', t('qStandard')], ['photo', t('qPhoto')]], o.quality, (v) => { o.quality = v; hint.hidden = v !== 'photo'; }),
      hint,
      count, bar, info)));
  refresh();
  go.onclick = async () => {
    busy = true; cancelled = false; refresh();
    try {
      const views = PHOTO_VIEWS.filter((v) => o.views.has(v));
      const bytes = await photosPdf(app, views, o, (f, msg) => { bar.set(f); info.textContent = msg; }, () => cancelled, (j) => { job = j; });
      if (bytes) {
        await saveBlob(new Blob([bytes], { type: 'application/pdf' }), `${projectSlug(app)}-photos.pdf`);
        info.textContent = t('done');
        toast(t('fileSaved'));
      }
    } catch (e) { console.error(e); toast(t('error') + ': ' + e.message); info.textContent = String(e.message || e); }
    job = null; busy = false; refresh();
  };
  m.foot.append(go);
}

// page layouts by photos per page: orientation and grid (an incomplete row is centred)
const LAYOUTS = {
  1: { portrait: true, cols: 1, rows: 1 },
  2: { portrait: false, cols: 2, rows: 1 },
  3: { portrait: false, cols: 3, rows: 1 },
  4: { portrait: true, cols: 2, rows: 2 },
  5: { portrait: false, cols: 3, rows: 2 },
  6: { portrait: false, cols: 3, rows: 2 },
};

async function photosPdf(app, views, o, onProgress, isCancelled, setJob) {
  const viewer = app.viewer;
  const { portrait, cols, rows } = LAYOUTS[o.perPage] || LAYOUTS[2];
  const PW = portrait ? 595.28 : 841.89, PH = portrait ? 841.89 : 595.28;
  const M = 36, head = 66, foot = 22, gap = 14, cap = 18;
  const cw = (PW - 2 * M - gap * (cols - 1)) / cols;
  const ch = (PH - 2 * M - head - foot - gap * (rows - 1)) / rows - cap;
  // picture size: ≈ 200 dpi, within what this device can render (phones: smaller pictures for the path tracer)
  const budget = pathTraceBudget();
  const maxSide = o.quality === 'photo' ? budget.maxSide : budget.mobile ? 1600 : 2400;
  const k = Math.min(2.8, maxSide / Math.max(cw, ch));
  const W = Math.round(cw * k), H = Math.round(ch * k);
  // renders
  let shots = [];
  const saved = { rot: viewer.group.rotation.y, pos: viewer.camera.position.clone(), target: viewer.controls.target.clone(), view: viewer.view, turn: viewer.turntable };
  viewer.turntable = false;
  const standard = async () => {
    const out = [];
    for (const [i, v] of views.entries()) {
      if (isCancelled()) return null;
      onProgress(i / views.length, t('views.' + v));
      await new Promise((r) => setTimeout(r, 0));
      out.push(viewer.renderViews([v], W, H)[0]);
    }
    return out;
  };
  try {
    if (o.quality === 'photo') {
      // one GPU context for all the views; if the device gives up, the PDF is made with the standard render
      const job = new CatalogueRenderer();
      setJob(job);
      try {
        shots = await job.renderSeries(viewer, views.length, {
          width: W, height: H, samples: budget.samples, textureSize: budget.textureSize, bounces: budget.bounces, tile: budget.tile,
          prepare: (i) => viewer.setView(views[i], false),
          onProgress: (i, s, tot) => onProgress((i + s / tot) / views.length, `${t('views.' + views[i])} (${i + 1}/${views.length}) · ${Math.floor(s)} / ${tot} ${t('samples')}`),
        });
      } catch (e) {
        console.warn('photoreal render failed', e);
        if (isCancelled()) return null;
        toast(t('photoFallback'), 5000);
        await new Promise((r) => setTimeout(r, 300));
        shots = await standard();
      }
    } else shots = await standard();
    if (!shots) return null;
  } finally {
    viewer.group.rotation.y = saved.rot;
    viewer.camera.position.copy(saved.pos);
    viewer.controls.target.copy(saved.target);
    viewer.controls.update();
    viewer.view = saved.view;
    viewer.turntable = saved.turn;
    viewer.requestRender();
  }
  onProgress(1, t('working'));
  const pdf = await PDFDocument.create();
  pdf.setTitle(latin(store.project.name || tr(app.entry.name)));
  pdf.setCreator('Flocage Studio');
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const name = store.project.name || t('untitled');
  const f = store.project.fabric;
  const colour = f.mode === 'gradient' ? f.stops.map((s) => s.color.toUpperCase()).join(' > ') : f.color.toUpperCase();
  const sub = `${tr(app.entry.name)} · ${t('fabric')} ${colour} · ${t('mats.' + store.project.appearance.material)}`;
  const date = new Date().toLocaleDateString(getLang() === 'fr' ? 'fr-FR' : 'en-GB');
  const grey = (v) => rgb(v, v, v);
  const lb = await logoBytes();
  const logo = lb ? await pdf.embedPng(lb) : null;
  const pages = Math.ceil(shots.length / o.perPage);
  for (let p = 0; p < pages; p++) {
    const page = pdf.addPage([PW, PH]);
    const txt = (s, x, y, size, fnt = font, color = grey(0.12)) => page.drawText(latin(s), { x, y, size, font: fnt, color });
    const right = (s, x, y, size, fnt = font, color) => txt(s, x - fnt.widthOfTextAtSize(latin(s), size), y, size, fnt, color);
    const top = PH - M;
    // logo on the left of the title block
    const L = 48, tx = logo ? M + L + 12 : M;
    if (logo) page.drawImage(logo, { x: M, y: top - L, width: L, height: L });
    right(date, PW - M, top - 8, 8, font, grey(0.5));
    txt(name, tx, top - 22, 17, bold);
    txt(sub, tx, top - 39, 9, font, grey(0.4));
    page.drawLine({ start: { x: M, y: top - head + 8 }, end: { x: PW - M, y: top - head + 8 }, thickness: 0.5, color: grey(0.85) });
    for (let q = 0; q < o.perPage; q++) {
      const idx = p * o.perPage + q;
      if (idx >= shots.length) break;
      const row = Math.floor(q / cols), inRow = Math.min(cols, Math.min(o.perPage, shots.length - p * o.perPage) - row * cols);
      const x = M + (q % cols) * (cw + gap) + ((cols - inRow) * (cw + gap)) / 2;
      const yTop = top - head - row * (ch + cap + gap);
      const jpg = await pdf.embedJpg(await (await canvasToBlob(shots[idx], 'image/jpeg', 0.92)).arrayBuffer());
      page.drawImage(jpg, { x, y: yTop - ch, width: cw, height: ch });
      const label = latin(t('views.' + views[idx]));
      txt(label, x + cw / 2 - font.widthOfTextAtSize(label, 9.5) / 2, yTop - ch - 13, 9.5, font, grey(0.3));
    }
    right(`${p + 1} / ${pages}`, PW - M, M - 6, 8, font, grey(0.55));
  }
  return pdf.save();
}

// ------------------------------------------------------------------------------------- Illustrator mockup (SVG)
export function exportMockup(app) {
  const o = { pattern: true, dims: true, views: true };
  const m = modal(t('exportMockup'), { wide: true });
  const preview = h('div.render-preview.mock-preview', { style: { minHeight: '320px' } });
  const P = placements(app);
  const list = h('div.mock-list');
  if (!P.length) list.append(h('div.muted', {}, t('mockNone')));
  for (const pl of P) {
    const nv = pl.items.filter((it) => vectorCapable(it.l)).length, nr = pl.items.length - nv;
    const kinds = [nv ? `${nv} ${t('mockVector')}` : '', nr ? `${nr} ${t('mockRaster')}` : ''].filter(Boolean).join(', ');
    list.append(h('div.mock-row', {},
      h('b', {}, pl.name + (pl.side === 'inside' ? ` (${t('inside').toLowerCase()})` : '')),
      h('span.muted', {}, `${f1(pl.w)} × ${f1(pl.h)} cm · ${kinds}`)));
  }
  let svg = null, url = null, seq = 0;
  const save = h('button.btn.primary', { disabled: true }, t('saveSvg'));
  const build = async () => {
    const my = ++seq;
    save.disabled = true;
    const s = await mockupSvg(app, o);
    if (my !== seq) return;
    svg = s;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    preview.replaceChildren(h('img', { src: url, alt: '' }));
    save.disabled = false;
  };
  const check = (label, key) => {
    const inp = h('input', { type: 'checkbox', checked: o[key] });
    inp.addEventListener('change', () => { o[key] = inp.checked; build(); });
    return h('label.check', {}, inp, label);
  };
  m.body.append(h('div.render-cols', {}, preview, h('div', {},
    h('div.row', {}, h('label', {}, t('mockContent'))),
    check(t('mockPattern'), 'pattern'), check(t('mockDims'), 'dims'), check(t('mockViews'), 'views'),
    h('div.row', {}, h('label', {}, t('mockFlock'))), list,
    h('p.muted', { style: { marginTop: '12px', lineHeight: '1.45' } }, t('mockHelp')))));
  save.onclick = async () => {
    if (!svg) return;
    await saveBlob(new Blob([svg], { type: 'image/svg+xml' }), `${projectSlug(app)}-maquette.svg`);
    toast(t('fileSaved'));
  };
  m.foot.append(save);
  build().catch((e) => { console.error(e); toast(t('error') + ': ' + e.message); });
}

// raster artwork (photos, recoloured images) embedded at its real size, up to 300 DPI
async function rasterMarkup(l) {
  let ppc = PPC300;
  if (l.type === 'image') {
    const im = imageReady.get(l.processed || l.asset);
    const px = (im?.naturalWidth || l.natW || 0) * ((l.crop?.x1 ?? 1) - (l.crop?.x0 ?? 0));
    if (px) ppc = Math.min(PPC300, Math.max(24, px / l.w));
  }
  const c = renderLayer(l, ppc); // already mirrored when the layer is flipped
  return `<image x="0" y="0" width="${nn(l.w)}" height="${nn(l.h)}" preserveAspectRatio="none" xlink:href="${c.toDataURL('image/png')}"/>`;
}

// Real size: the drawing is laid out in cm and scaled to points, so Illustrator (which reads SVG user units as
// points) and every other program open it at 1:1. The pieces sit as on the pattern screen.
async function mockupSvg(app, o) {
  const meta = app.g.meta, E = app.editor;
  const PT = 72 / 2.54;
  const M = 3;
  const sheetW = E.sheet.w, sheetH = E.sheet.h;
  const S = (pc, x, y) => [M + pc.ox + (x - pc.bbox[0]), M + pc.oy + (pc.bbox[3] - y)];
  const pathOf = (pc) => pc.outline.map(([x, y], i) => { const [X, Y] = S(pc, x, y); return `${i ? 'L' : 'M'}${nn(X)} ${nn(Y)}`; }).join('') + 'Z';
  const used = new Set();
  const ident = (s) => {
    let id = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'groupe';
    if (/^\d/.test(id)) id = '_' + id;
    let u = id, i = 2;
    while (used.has(u)) u = id + '_' + i++;
    used.add(u);
    return u;
  };
  const font = 'font-family="Arial, Helvetica, sans-serif"';
  const defs = [];
  const fab = store.project.fabric;
  const cloth = fab.mode === 'gradient' ? fab.stops.slice().sort((a, b) => a.pos - b.pos)[0].color : fab.color;
  const name = store.project.name || t('untitled');
  // 3D views on the right of the pattern, as tall as the pattern sheet
  let viewsW = 0, viewsG = '';
  if (o.views) {
    const shots = app.viewer.renderViews(['front', 'back'], 700, 840);
    const vh = Math.min(sheetH, 70), vw = (vh * 700) / 840;
    const x0 = M + sheetW + 4;
    viewsW = 4 + vw * 2 + 2;
    viewsG = `<g id="${ident(t('mockViewsId'))}">` + shots.map((c, i) => {
      const x = x0 + i * (vw + 2);
      return `<image x="${nn(x)}" y="${nn(M)}" width="${nn(vw)}" height="${nn(vh)}" preserveAspectRatio="xMidYMid meet" xlink:href="${c.toDataURL('image/jpeg', 0.9)}"/>`
        + `<text x="${nn(x + vw / 2)}" y="${nn(M + vh + 1.6)}" ${font} font-size="1.1" text-anchor="middle" fill="#666666">${esc(t(i ? 'views.back' : 'views.front'))}</text>`;
    }).join('') + '</g>';
  }
  const W = M * 2 + sheetW + viewsW, H = M * 2 + sheetH;
  // pattern pieces: cutting guides in the fabric colour, with their names and sizes
  let patternG = '';
  if (o.pattern) {
    patternG = `<g id="${ident(t('mockPatternId'))}">`;
    for (const pc of E.pieces) {
      const label = E.pieceLabel(pc), size = `${f1(pc.w)} × ${f1(pc.h)} cm`;
      // name and size on two lines, smaller on narrow pieces (cap panels) so neighbours do not overlap
      const fs = Math.max(0.5, Math.min(1.05, (pc.w + 4) / (0.56 * Math.max(label.length, size.length))));
      const cx = nn(M + pc.ox + pc.w / 2), y0 = M + pc.oy + pc.h + 1.2 + fs;
      patternG += `<g id="${ident(label)}"><path d="${pathOf(pc)}" fill="${cloth}" stroke="#4d4d4d" stroke-width="0.04"/>`
        + `<text ${font} font-size="${nn(fs)}" text-anchor="middle" fill="#666666"><tspan x="${cx}" y="${nn(y0)}">${esc(label)}</tspan><tspan x="${cx}" y="${nn(y0 + fs * 1.2)}">${size}</tspan></text></g>`;
    }
    patternG += '</g>';
  }
  // flock: one group per placement, the artwork in vectors (text converted to outlines) at its place on the piece
  const clips = new Set();
  let flockG = '', dimsG = '';
  const layers = store.project.layers;
  for (const pl of placements(app)) {
    const pc = E.pieceById(pl.pid);
    if (!pc) continue;
    let body = '';
    for (const it of pl.items.slice().sort((a, b) => layers.indexOf(a.l) - layers.indexOf(b.l))) {
      const l = it.l;
      const asset = l.type === 'image' ? store.assets.get(l.asset) : null;
      let inner = vectorCapable(l) ? await layerSvg({ ...l, svg: asset?.svg }, defs) : null;
      if (inner === null) inner = await rasterMarkup(l);
      const [X, Y] = S(pc, it.cx, it.cy);
      // artwork running over a seam is cut at the edge of each piece; everything else stays whole
      const clip = l.wrap ? ` clip-path="url(#clip_${pc.id})"` : '';
      if (l.wrap && !clips.has(pc.id)) { clips.add(pc.id); defs.push(`<clipPath id="clip_${pc.id}"><path d="${pathOf(pc)}"/></clipPath>`); }
      body += `<g${clip}><g transform="translate(${nn(X)} ${nn(Y)}) rotate(${nn(it.rot)}) translate(${nn(-l.w / 2)} ${nn(-l.h / 2)})"${(l.opacity ?? 1) < 1 ? ` opacity="${nn(l.opacity)}"` : ''}>${inner}</g></g>`;
    }
    const gname = t('mockFlockId') + ' ' + pl.name + (pl.side === 'inside' ? ' ' + t('inside') : '');
    flockG += `<g id="${ident(gname)}">${body}</g>`;
    if (o.dims) {
      const [ax, ay] = S(pc, pl.bbox[0], pl.bbox[3]), [bx, by] = S(pc, pl.bbox[2], pl.bbox[1]);
      dimsG += `<rect x="${nn(ax)}" y="${nn(ay)}" width="${nn(bx - ax)}" height="${nn(by - ay)}" fill="none" stroke="#e0457b" stroke-width="0.04" stroke-dasharray="0.3 0.2"/>`
        + `<text x="${nn((ax + bx) / 2)}" y="${nn(by + 1.3)}" ${font} font-size="0.9" text-anchor="middle" fill="#e0457b">${f1(pl.w)} × ${f1(pl.h)} cm</text>`;
    }
  }
  const info = `<g id="${ident('Infos')}"><text x="${nn(M)}" y="${nn(M - 1.2)}" ${font} font-size="1.2" fill="#333333">${esc(name)} · ${esc(tr(app.entry.name))} · ${esc(t('mockScale'))}</text></g>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="${nn(W * PT)}pt" height="${nn(H * PT)}pt" viewBox="0 0 ${nn(W * PT)} ${nn(H * PT)}">
<title>${esc(name)}</title>
<defs>${defs.join('')}</defs>
<g transform="scale(${nn(PT)})">
${info}
${patternG}
${dimsG ? `<g id="${ident(t('mockDimsId'))}">${dimsG}</g>` : ''}
${flockG}
${viewsG}
</g>
</svg>
`;
}

// ---------------------------------------------------------------------------------------------- turntable video
export function exportVideo(app) {
  const m = modal(t('exportVideo'), { wide: true, onClose: () => { cancelled = true; } });
  const o = { ratio: '9:16', dur: 8 };
  let cancelled = false, blob = null, ext = 'mp4';
  const preview = h('div.render-preview', { style: { minHeight: '320px' } }, h('img', { src: app.viewer.snapshot(1) }));
  const bar = progressBar();
  const info = h('div.muted', { style: { marginTop: '8px' } });
  const hint = h('div.muted', { style: { marginTop: '6px', fontSize: '11.5px', lineHeight: '1.4' } }, t(pathTraceBudget().mobile ? 'qPhotoHintMobile' : 'qPhotoHint'));
  hint.hidden = o.quality !== 'photo';
  m.body.append(h('div.render-cols', {}, preview, h('div', {},
    h('div.row', {}, h('label', {}, t('ratio'))),
    seg([['9:16', '9:16'], ['4:5', '4:5'], ['1:1', '1:1']], o.ratio, (v) => { o.ratio = v; }),
    h('div.row', {}, h('label', {}, t('duration'))),
    seg([[6, '6 s'], [8, '8 s'], [10, '10 s']], o.dur, (v) => { o.dur = v; }),
    bar, info)));
  const go = h('button.btn.primary', {}, t('record'));
  const save = h('button.btn', { disabled: true }, t('download'));
  go.onclick = async () => {
    go.disabled = true; save.disabled = true; cancelled = false;
    const [W, H] = { '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080] }[o.ratio];
    try {
      const r = await recordTurntable(app.viewer, W, H, o.dur, (f) => { bar.set(f); info.textContent = `${t('recording')} ${Math.round(f * 100)}%`; }, () => cancelled);
      if (!r) return;
      blob = r.blob; ext = r.ext;
      const v = h('video', { src: URL.createObjectURL(blob), controls: true, autoplay: true, loop: true, muted: true, playsInline: true });
      preview.replaceChildren(v);
      info.textContent = `${t('done')} · ${W}×${H} · ${o.dur} s · ${ext.toUpperCase()}`;
      save.disabled = false;
    } catch (e) { console.error(e); toast(t('error') + ': ' + e.message); info.textContent = String(e.message || e); }
    go.disabled = false;
  };
  save.onclick = async () => { if (blob) { await saveBlob(blob, `${projectSlug(app)}-360.${ext}`); toast(t('fileSaved')); } };
  m.foot.append(save, go);
}

async function recordTurntable(viewer, W, H, dur, onProgress, isCancelled) {
  const fps = 30, frames = dur * fps;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  // each frame is copied onto a 2D canvas with the logo in the top left corner (clear of the Reels / stories
  // captions at the bottom and the buttons on the right)
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const octx = out.getContext('2d');
  const logo = await logoImage();
  const ls = Math.round(Math.min(W, H) * 0.16), lm = Math.round(Math.min(W, H) * 0.05);
  const compose = () => {
    octx.drawImage(canvas, 0, 0);
    if (logo) octx.drawImage(logo, lm, lm, ls, ls);
  };
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = viewer.renderer.toneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = viewer.renderer.shadowMap.type;
  const cam = viewer.camera.clone();
  cam.aspect = W / H;
  // fit the garment vertically for portrait formats
  const target = viewer.center.clone();
  const fov = THREE.MathUtils.degToRad(cam.fov / 2);
  const b = viewer.meta.bounds;
  const gh = (b.max[1] - b.min[1]) + (viewer.hanger?.visible ? 12 : 0), gw = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]);
  const d = Math.max((gh * 0.6) / Math.tan(fov), (gw * 0.6) / (Math.tan(fov) * cam.aspect));
  cam.position.set(target.x, target.y + d * 0.04, target.z + d);
  cam.lookAt(target);
  cam.updateProjectionMatrix();
  const rot0 = 0;
  // flat garments swing (a full turn would show the edge of the board), worn garments turn 360°
  const angleAt = viewer.meta.pose === 'flat' ? (f) => Math.sin(f * Math.PI * 2) * 0.62 : (f) => f * Math.PI * 2;
  const rotSaved = viewer.group.rotation.y;
  const wasTurn = viewer.turntable;
  viewer.turntable = false;
  let result = null;
  try {
    const useCodecs = typeof window.VideoEncoder === 'function' && (await VideoEncoder.isConfigSupported({ codec: 'avc1.640028', width: W, height: H, bitrate: 12e6, framerate: fps })).supported;
    if (useCodecs) {
      const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
      const target2 = new ArrayBufferTarget();
      const muxer = new Muxer({ target: target2, video: { codec: 'avc', width: W, height: H, frameRate: fps }, fastStart: 'in-memory' });
      const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { throw e; } });
      enc.configure({ codec: 'avc1.640028', width: W, height: H, bitrate: 12e6, framerate: fps });
      for (let i = 0; i < frames; i++) {
        if (isCancelled()) { enc.close(); return null; }
        viewer.group.rotation.y = rot0 + angleAt(i / frames);
        renderer.render(viewer.scene, cam);
        compose();
        const vf = new VideoFrame(out, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        enc.encode(vf, { keyFrame: i % 60 === 0 });
        vf.close();
        if (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
        if (i % 5 === 0) { onProgress(i / frames); await new Promise((r) => setTimeout(r, 0)); }
      }
      await enc.flush();
      muxer.finalize();
      result = { blob: new Blob([target2.buffer], { type: 'video/mp4' }), ext: 'mp4' };
    } else {
      // fallback: real-time capture
      const mime = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((x) => window.MediaRecorder?.isTypeSupported?.(x));
      const stream = out.captureStream(fps);
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12e6 });
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const done = new Promise((r) => { rec.onstop = r; });
      rec.start();
      const t0 = performance.now();
      await new Promise((res) => {
        const step = () => {
          const f = (performance.now() - t0) / (dur * 1000);
          if (f >= 1 || isCancelled()) { res(); return; }
          viewer.group.rotation.y = rot0 + angleAt(f);
          renderer.render(viewer.scene, cam);
          compose();
          onProgress(f);
          requestAnimationFrame(step);
        };
        step();
      });
      rec.stop();
      await done;
      if (isCancelled()) return null;
      const ext = mime.includes('mp4') ? 'mp4' : 'webm';
      result = { blob: new Blob(chunks, { type: mime.split(';')[0] }), ext };
    }
    onProgress(1);
  } finally {
    viewer.group.rotation.y = rotSaved;
    viewer.turntable = wasTurn;
    viewer.requestRender();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return result;
}
