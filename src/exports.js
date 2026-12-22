// Exports: the 360° turntable video, a PDF of product photos (the user picks the views) and the Illustrator mockup
// (real-size PDF or SVG: pattern pieces as guides, the flock artwork as vectors, one named group per placement).
import * as THREE from 'three';
import {
  PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix, moveTo, lineTo,
  closePath, clip, endPath, rectangle, drawObject, setGraphicsState,
} from 'pdf-lib';
import { store } from './state.js';
import { t, tr, getLang } from './i18n.js';
import { h, modal, seg, toast, progressBar } from './ui.js';
import { saveBlob, canvasToBlob } from './platform.js';
import { layerInstances, isTrim } from './atlas.js';
import { renderLayer, imageReady } from './layers.js';
import { layerSvg, vectorCapable } from './svgexport.js';

const PPC300 = 300 / 2.54;
// the workshop's logo (PANO sign'service) signs the photos PDF and the 360° video
const LOGO_URL = (import.meta.env?.BASE_URL ?? './') + 'brand/pano-logo.png';
let logoImg = null;
const logoImage = () => (logoImg ||= new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = LOGO_URL; }));
const logoBytes = () => fetch(LOGO_URL).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
const slug = (s) => String(s || 'flocage').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'flocage';
export const projectSlug = (app) => slug(store.project.name || tr(app.entry?.name) || 'flocage');
// a size in the unit chosen in the app (mm, cm or in), from cm
const UNIT_CM = { mm: 0.1, cm: 1, in: 2.54 };
const size2 = (w, h) => {
  const u = UNIT_CM[store.project.units] ? store.project.units : 'cm';
  const one = (cm) => {
    const v = cm / UNIT_CM[u];
    const s = u === 'mm' ? String(Math.round(v * 10) / 10) : v.toFixed(u === 'in' ? 2 : 1);
    return getLang() === 'fr' ? s.replace('.', ',') : s;
  };
  return `${one(w)} × ${one(h)} ${u}`;
};
const nn = (v) => (Math.round(v * 1000) / 1000).toString();
// sizes of placed pictures keep 8 significant digits (they set the printed size)
const k8 = (v) => (+(+v).toPrecision(8)).toString();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// pdf-lib's standard fonts only encode Latin-1
const latin = (s) => String(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\xff]/g, '');

// ------------------------------------------------------------------------------------------------- placements
// one placement = everything printed on one side of one piece; bbox in pattern cm (y up), clipped to the piece
// (a mug or a cup has two faces on the same unrolled piece: a logo on each is two placements, measured separately)
const FACES = { front: { fr: 'devant', en: 'front' }, back: { fr: 'dos', en: 'back' } };
const faceOf = (pc, it) => {
  const l = it.l, x = l.piece === pc.id ? (pc.bbox[0] + pc.bbox[2]) / 2 + l.x : it.cx; // copies over the join: as the original
  if (l.w > (pc.bbox[2] - pc.bbox[0]) / 2) return '';
  if (pc.apex) return Math.abs(Math.atan2(x - pc.apex[0], pc.bbox[3] - l.y - pc.apex[1])) > pc.half / 2 ? 'back' : 'front';
  if (!(pc.guides?.length > 1)) return '';
  return Math.abs(pc.guides[0].x - x) <= Math.abs(pc.guides[1].x - x) ? 'front' : 'back';
};
export function placements(app) {
  const meta = app.g.meta;
  const groups = new Map();
  for (const it of layerInstances(meta, store.project.layers)) {
    const k = it.piece + '|' + it.side + '|' + faceOf(meta.pieces.find((p) => p.id === it.piece), it);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  const out = [];
  for (const [k, items] of groups) {
    const [pid, side, face] = k.split('|');
    const pc = meta.pieces.find((p) => p.id === pid);
    // on an unrolled cone a straight logo is turned: it is measured along its own directions
    const own = items.filter((it) => !(it.wrapped && it.l.piece === pid)); // artwork over the join counts once
    const main = own.length ? own : items;
    const rot = pc.apex && main.every((it) => Math.abs(it.rot - main[0].rot) < 0.01) ? main[0].rot : 0;
    const fa = (-rot * Math.PI) / 180, fc = Math.cos(fa), fs = Math.sin(fa);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of main) {
      const a = (-it.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const dx = (u * it.l.w) / 2, dy = (v * it.l.h) / 2;
        const px = it.cx + dx * c - dy * s, py = it.cy + dx * s + dy * c;
        const x = px * fc + py * fs, y = -px * fs + py * fc;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
    const joined = main.length < items.length;
    if (!rot && !joined) { x0 = Math.max(x0, pc.bbox[0]); x1 = Math.min(x1, pc.bbox[2]); y0 = Math.max(y0, pc.bbox[1]); y1 = Math.min(y1, pc.bbox[3]); }
    if (x1 - x0 < 0.05 || y1 - y0 < 0.05) continue;
    // corners of the measured box, in pattern coordinates
    const box = [[x0, y1], [x1, y1], [x1, y0], [x0, y0]].map(([x, y]) => [x * fc - y * fs, x * fs + y * fc]);
    const near = items.filter((it) => { const r = Math.hypot(it.l.w, it.l.h) / 2; return it.cx + r > pc.bbox[0] && it.cx - r < pc.bbox[2]; });
    out.push({ pid, side, pc, items: near, box, w: x1 - x0, h: y1 - y0, name: app.editor.pieceLabel(pc) + (face ? ` (${tr(FACES[face])})` : '') });
  }
  const order = meta.pieces.map((p) => p.id);
  out.sort((a, b) => order.indexOf(a.pid) - order.indexOf(b.pid) || (a.side > b.side ? 1 : -1));
  return out;
}

// --------------------------------------------------------------------------------------------- photos (PDF)
// views offered for the photos (angles: viewer3d.js VIEW_ANGLES)
// the two views that show the printed faces (sunglasses: both sides)
const mainViews = (app) => app.g.meta.views?.mock || ['front', 'back'];
const PHOTO_VIEWS = ['front', 'threequarter', 'side', 'back', 'threequarterR', 'sideR'];
// phones and small tablets: smaller pictures so the PDF fits in memory
const isMobile = () => /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);

export function exportPhotos(app) {
  const viewer = app.viewer;
  const o = { views: new Set(mainViews(app)), perPage: 2 };
  let cancelled = false, busy = false;
  const m = modal(t('exportPhotos'), { wide: true, onClose: () => { cancelled = true; } });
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
  m.body.append(h('div.render-cols', {},
    h('div', {}, h('div.muted', { style: { marginBottom: '8px' } }, t('choosePhotos')), grid),
    h('div', {},
      h('div.row', {}, h('label', {}, t('photosPerPage'))),
      seg([1, 2, 3, 4, 5, 6].map((n) => [n, String(n)]), o.perPage, (v) => { o.perPage = v; }),
      count, bar, info)));
  refresh();
  go.onclick = async () => {
    busy = true; cancelled = false; refresh();
    try {
      const views = PHOTO_VIEWS.filter((v) => o.views.has(v));
      const bytes = await photosPdf(app, views, o, (f, msg) => { bar.set(f); info.textContent = msg; }, () => cancelled);
      if (bytes) {
        await saveBlob(new Blob([bytes], { type: 'application/pdf' }), `${projectSlug(app)}-photos.pdf`);
        info.textContent = t('done');
        toast(t('fileSaved'));
      }
    } catch (e) { console.error(e); toast(t('error') + ': ' + e.message); info.textContent = String(e.message || e); }
    busy = false; refresh();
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

async function photosPdf(app, views, o, onProgress, isCancelled) {
  const viewer = app.viewer;
  const { portrait, cols, rows } = LAYOUTS[o.perPage] || LAYOUTS[2];
  const PW = portrait ? 595.28 : 841.89, PH = portrait ? 841.89 : 595.28;
  const M = 36, head = 66, foot = 22, gap = 14, cap = 18;
  const cw = (PW - 2 * M - gap * (cols - 1)) / cols;
  const ch = (PH - 2 * M - head - foot - gap * (rows - 1)) / rows - cap;
  // picture size: ≈ 200 dpi, smaller on phones
  const maxSide = isMobile() ? 1600 : 2400;
  const k = Math.min(2.8, maxSide / Math.max(cw, ch));
  const W = Math.round(cw * k), H = Math.round(ch * k);
  // renders
  const shots = [];
  const saved = { rot: viewer.group.rotation.y, pos: viewer.camera.position.clone(), target: viewer.controls.target.clone(), view: viewer.view, turn: viewer.turntable };
  viewer.turntable = false;
  try {
    for (const [i, v] of views.entries()) {
      if (isCancelled()) return null;
      onProgress(i / views.length, `${t('views.' + v)} (${i + 1}/${views.length})`);
      await new Promise((r) => setTimeout(r, 0));
      shots.push(viewer.renderViews([v], W, H)[0]);
    }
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
  const sub = `${tr(app.entry.name)} · ${t(app.g.meta.rigid ? 'colour' : 'fabric')} ${colour} · ${t('mats.' + store.project.appearance.material)}`;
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

// ------------------------------------------------------------------------------------- Illustrator mockup
// One layout, two files. The PDF is the one to use: Illustrator and Photoshop both open it at its real size
// (a PDF is measured in points, which no program reads differently), the artwork stays vector, and a logo
// imported from a PDF is put back as it was in the original file (its vectors, CMYK colours and fonts).
// The SVG is kept for other programs.
export function exportMockup(app) {
  const o = { pattern: true, dims: true, views: true, fmt: 'pdf' };
  const m = modal(t('exportMockup'), { wide: true });
  const preview = h('div.render-preview.mock-preview', { style: { minHeight: '320px' } });
  const P = placements(app);
  const list = h('div.mock-list');
  const renderList = () => {
    list.replaceChildren();
    if (!P.length) list.append(h('div.muted', {}, t('mockNone')));
    for (const pl of P) {
      const nv = pl.items.filter((it) => vectorCapable(it.l, { pdf: o.fmt === 'pdf' })).length, nr = pl.items.length - nv;
      const kinds = [nv ? `${nv} ${t('mockVector')}` : '', nr ? `${nr} ${t('mockRaster')}` : ''].filter(Boolean).join(', ');
      list.append(h('div.mock-row', {},
        h('b', {}, pl.name + (pl.side === 'inside' ? ` (${t('inside').toLowerCase()})` : '')),
        h('span.muted', {}, `${size2(pl.w, pl.h)} · ${kinds}`)));
    }
  };
  let svg = null, url = null, seq = 0, busy = false;
  const save = h('button.btn.primary', { disabled: true });
  const help = h('p.muted', { style: { marginTop: '12px', lineHeight: '1.45' } });
  const setFormat = () => {
    save.textContent = t(o.fmt === 'pdf' ? 'savePdf' : 'saveSvg');
    help.textContent = t(o.fmt === 'pdf' ? 'mockHelpPdf' : 'mockHelp');
    renderList();
  };
  setFormat();
  // the preview is the SVG (same layout as the PDF)
  const build = async () => {
    const my = ++seq;
    save.disabled = true;
    const s = await mockupSvg(app, o);
    if (my !== seq) return;
    svg = s;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    preview.replaceChildren(h('img', { src: url, alt: '' }));
    save.disabled = busy;
  };
  const check = (label, key) => {
    const inp = h('input', { type: 'checkbox', checked: o[key] });
    inp.addEventListener('change', () => { o[key] = inp.checked; build(); });
    return h('label.check', {}, inp, label);
  };
  m.body.append(h('div.render-cols', {}, preview, h('div', {},
    h('div.row', {}, h('label', {}, t('mockFormat')),
      seg([['pdf', t('fmtPdf')], ['svg', 'SVG']], o.fmt, (v) => { o.fmt = v; setFormat(); })),
    h('div.row', {}, h('label', {}, t('mockContent'))),
    check(t('mockPattern'), 'pattern'), check(t('mockDims'), 'dims'), check(t(app.g.meta.faces ? 'mockViewsObject' : 'mockViews'), 'views'),
    h('div.row', {}, h('label', {}, t('mockFlock'))), list, help)));
  save.onclick = async () => {
    if (!svg || busy) return;
    if (o.fmt === 'svg') {
      await saveBlob(new Blob([svg], { type: 'image/svg+xml' }), `${projectSlug(app)}-maquette.svg`);
      toast(t('fileSaved'));
      return;
    }
    busy = true; save.disabled = true; save.textContent = t('pdfBuilding');
    try {
      const bytes = await mockupPdf(app, o);
      await saveBlob(new Blob([bytes], { type: 'application/pdf' }), `${projectSlug(app)}-maquette.pdf`);
      toast(t('fileSaved'));
    } catch (e) {
      console.error(e);
      toast(t('error') + ': ' + e.message, 5000);
    } finally {
      busy = false; save.disabled = false; setFormat();
    }
  };
  m.foot.append(save);
  build().catch((e) => { console.error(e); toast(t('error') + ': ' + e.message); });
}

// Pictures go out as they came in: the bytes of the PNG or JPEG file the user imported (or the PNG an app
// tool made from it: background removed, halftone), never redrawn, resampled or vectorised. Other formats
// (WebP, GIF) and photos turned by their EXIF tag are the decoded picture at its own resolution, without
// loss. null when the app changes the colours (recolour): that artwork is drawn as shown.
function originalImage(l) {
  if (l.type !== 'image') return null;
  const rc = l.recolor || {};
  if (rc.hue || (rc.sat !== undefined && rc.sat !== 1) || rc.fill) return null;
  const id = l.processed || l.asset, a = store.assets.get(id);
  if (!a?.src || a.kind === 'svg') return null;
  try {
    const bytes = dataUrlBytes(a.src), b64 = a.src.slice(a.src.indexOf(',') + 1);
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { kind: 'png', bytes, url: 'data:image/png;base64,' + b64 };
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && jpegOrientation(bytes) <= 1) return { kind: 'jpg', bytes, url: 'data:image/jpeg;base64,' + b64 };
  } catch { /* not base64: decoded below */ }
  const im = imageReady.get(id);
  if (!im?.naturalWidth) return null;
  const c = document.createElement('canvas');
  c.width = im.naturalWidth; c.height = im.naturalHeight;
  c.getContext('2d').drawImage(im, 0, 0);
  const url = c.toDataURL('image/png');
  return { kind: 'png', bytes: dataUrlBytes(url), url };
}

// EXIF orientation of a JPEG (1 = as stored)
function jpegOrientation(b) {
  let i = 2;
  while (i + 10 < b.length && b[i] === 0xff) {
    const marker = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xda) break;
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const t = i + 10, le = b[t] === 0x49;
      const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3])) >>> 0;
      const ifd = t + u32(t + 4);
      for (let k = 0, n = u16(ifd); k < n; k++) { const e = ifd + 2 + k * 12; if (u16(e) === 0x0112) return u16(e + 8); }
      return 1;
    }
    i += 2 + len;
  }
  return 1;
}

// the original picture in the artwork's box: scaled so that its crop fills the box, cut at the box
let imgClip = 0;
function originalMarkup(l, defs) {
  const o = originalImage(l);
  if (!o) return null;
  const cr = l.crop || { x0: 0, y0: 0, x1: 1, y1: 1 };
  const kx = l.w / (cr.x1 - cr.x0), ky = l.h / (cr.y1 - cr.y0);
  const flip = l.flip ? ` transform="translate(${nn(l.w)} 0) scale(-1 1)"` : '';
  const image = `<g${flip}><image x="${k8(-cr.x0 * kx)}" y="${k8(-cr.y0 * ky)}" width="${k8(kx)}" height="${k8(ky)}" preserveAspectRatio="none" xlink:href="${o.url}"/></g>`;
  if (cr.x0 <= 0 && cr.y0 <= 0 && cr.x1 >= 1 && cr.y1 >= 1) return image;
  const id = 'img' + ++imgClip;
  defs.push(`<clipPath id="${id}"><rect x="0" y="0" width="${k8(l.w)}" height="${k8(l.h)}"/></clipPath>`);
  return `<g clip-path="url(#${id})">${image}</g>`;
}

// artwork the app has to draw (recoloured images) at its real size, up to 300 DPI; already mirrored when flipped
function rasterCanvas(l) {
  let ppc = PPC300;
  if (l.type === 'image') {
    const im = imageReady.get(l.processed || l.asset);
    const px = (im?.naturalWidth || l.natW || 0) * ((l.crop?.x1 ?? 1) - (l.crop?.x0 ?? 0));
    if (px) ppc = Math.min(PPC300, Math.max(24, px / l.w));
  }
  return renderLayer(l, ppc);
}
const rasterMarkup = (l) => `<image x="0" y="0" width="${nn(l.w)}" height="${nn(l.h)}" preserveAspectRatio="none" xlink:href="${rasterCanvas(l).toDataURL('image/png')}"/>`;

// namespaces declared by an imported SVG (Inkscape, Illustrator…), so its content still parses inside ours
const nsDecls = (txt) => [...new Set((String(txt || '').match(/<svg[^>]*>/i)?.[0].match(/\sxmlns:(?!xlink\b)[\w.-]+="[^"]*"/g)) || [])];

// The layout, in cm from the top left corner (y down). The pieces sit as on the pattern screen.
function mockupModel(app, o) {
  const E = app.editor;
  const M = 3, small = app.g.meta.small; // small print faces: smaller writing, larger 3D views
  const sheetW = E.sheet.w, sheetH = E.sheet.h;
  const S = (pc, x, y) => [M + pc.ox + (x - pc.bbox[0]), M + pc.oy + (pc.bbox[3] - y)];
  const outline = (pc) => pc.outline.map(([x, y]) => S(pc, x, y));
  const holes = (pc) => (pc.holes || []).map((q) => q.map(([x, y]) => S(pc, x, y)));
  const fab = store.project.fabric;
  const cloth = fab.mode === 'gradient' ? fab.stops.slice().sort((a, b) => a.pos - b.pos)[0].color : fab.color;
  const name = store.project.name || t('untitled');
  // 3D views on the right of the pattern, as tall as the pattern sheet
  const leftW = small ? Math.max(sheetW, 11) : sheetW; // room for the 100 mm reference
  let views = null, viewsW = 0, viewsH = 0;
  if (o.views) {
    const names = mainViews(app), shots = app.viewer.renderViews(names, 700, 840);
    viewsH = small ? 14 : Math.min(sheetH, 70);
    const vh = viewsH, vw = (vh * 700) / 840;
    const x0 = M + leftW + 4;
    viewsW = 4 + vw * 2 + 2;
    views = shots.map((c, i) => ({ c, x: x0 + i * (vw + 2), y: M, w: vw, h: vh, label: t('views.' + names[i]) }));
  }
  const bodyH = small ? Math.max(sheetH, viewsH + 1.4) : sheetH;
  const W = M * 2 + leftW + viewsW, H = M * 2 + bodyH + 3;
  // pattern pieces: cutting guides in the fabric colour, with their names and sizes on two lines, smaller on
  // narrow pieces (cap panels) so neighbours do not overlap
  const pieces = !o.pattern ? [] : E.pieces.map((pc) => {
    const label = E.pieceLabel(pc), size = size2(pc.w, pc.h);
    const fs = small ? 0.42 : Math.max(0.5, Math.min(1.05, (pc.w + 4) / (0.56 * Math.max(label.length, size.length))));
    const gap = small ? (o.dims ? 0.7 : 0.25) : 1.2;
    return { id: pc.id, pts: outline(pc), holes: holes(pc), fill: pc.color ? pc.color : fab.trims && isTrim(app.g.meta, pc, false) ? fab.trimColor : cloth, label, size, fs, cx: M + pc.ox + pc.w / 2, y0: M + pc.oy + pc.h + gap + fs };
  });
  // flock: one group per placement, each artwork at its place on the piece; artwork running over a seam is
  // cut at the edge of each piece, everything else stays whole
  const groups = [], dims = [];
  const layers = store.project.layers;
  for (const pl of placements(app)) {
    const pc = E.pieceById(pl.pid);
    if (!pc) continue;
    const items = pl.items.slice().sort((a, b) => layers.indexOf(a.l) - layers.indexOf(b.l)).map((it) => {
      const [X, Y] = S(pc, it.cx, it.cy);
      return { l: it.l, X, Y, rot: it.rot, clip: it.l.wrap ? { id: pc.id, pts: outline(pc) } : null };
    });
    groups.push({ name: t('mockFlockId') + ' ' + pl.name + (pl.side === 'inside' ? ' ' + t('inside') : ''), items });
    if (o.dims) {
      const pts = pl.box.map(([x, y]) => S(pc, x, y));
      dims.push({ d: 'M' + pts.map(([x, y]) => `${nn(x)} ${nn(y)}`).join('L') + 'Z', x: (pts[0][0] + pts[2][0]) / 2, y: small ? M + pc.oy + pc.h + 0.5 : Math.max(...pts.map((p) => p[1])) + 1.3, fs: small ? 0.42 : 0.9, text: size2(pl.w, pl.h) });
    }
  }
  return {
    W, H, name, pieces, views, groups, dims,
    // 100 mm reference: measured in Illustrator or Photoshop it must read 100 mm (the file opened at 1:1)
    ref: { x: M, y: M + bodyH + 1.2, fs: small ? 0.55 : 0.8 },
    info: { x: M, y: M - 1.2, text: `${name} · ${tr(app.entry.name)} · ${t('mockScale')}` },
  };
}

const pathOf = (pts) => pts.map(([X, Y], i) => `${i ? 'L' : 'M'}${nn(X)} ${nn(Y)}`).join('') + 'Z';

// SVG: drawn in cm and scaled to points. The size is given without a unit: Illustrator and Photoshop read
// SVG units at 72 per inch (1 unit = 1 point), so the file opens at 1:1 in both (a size in "pt" is turned
// into 96-per-inch pixels by some of them, which made everything a third bigger).
export async function mockupSvg(app, o) {
  const md = mockupModel(app, o);
  const PT = 72 / 2.54;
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
  const defs = [], ns = new Map(); // prefix → declaration (the first one wins)
  let viewsG = '';
  if (md.views) {
    viewsG = `<g id="${ident(t('mockViewsId'))}">` + md.views.map((v) =>
      `<image x="${nn(v.x)}" y="${nn(v.y)}" width="${nn(v.w)}" height="${nn(v.h)}" preserveAspectRatio="xMidYMid meet" xlink:href="${v.c.toDataURL('image/jpeg', 0.9)}"/>`
      + `<text x="${nn(v.x + v.w / 2)}" y="${nn(v.y + v.h + 1.6)}" ${font} font-size="1.1" text-anchor="middle" fill="#666666">${esc(v.label)}</text>`).join('') + '</g>';
  }
  let patternG = '';
  if (md.pieces.length) {
    patternG = `<g id="${ident(t('mockPatternId'))}">`;
    for (const p of md.pieces) {
      const cx = nn(p.cx);
      patternG += `<g id="${ident(p.label)}"><path d="${[p.pts, ...p.holes].map(pathOf).join('')}" fill="${p.fill}" stroke="#4d4d4d" stroke-width="0.04"/>`
        + `<text ${font} font-size="${nn(p.fs)}" text-anchor="middle" fill="#666666"><tspan x="${cx}" y="${nn(p.y0)}">${esc(p.label)}</tspan><tspan x="${cx}" y="${nn(p.y0 + p.fs * 1.2)}">${p.size}</tspan></text></g>`;
    }
    patternG += '</g>';
  }
  const clips = new Set();
  let flockG = '';
  for (const g of md.groups) {
    let body = '';
    for (const it of g.items) {
      const l = it.l;
      const asset = l.type === 'image' ? store.assets.get(l.asset) : null;
      let inner = vectorCapable(l) ? await layerSvg({ ...l, svg: asset?.svg }, defs) : null;
      if (inner === null) inner = originalMarkup(l, defs) ?? rasterMarkup(l);
      else if (asset?.svg) for (const d of nsDecls(asset.svg)) { const k = d.match(/xmlns:([\w.-]+)/)[1]; if (!ns.has(k)) ns.set(k, d); }
      const clipAttr = it.clip ? ` clip-path="url(#clip_${it.clip.id})"` : '';
      if (it.clip && !clips.has(it.clip.id)) { clips.add(it.clip.id); defs.push(`<clipPath id="clip_${it.clip.id}"><path d="${pathOf(it.clip.pts)}"/></clipPath>`); }
      body += `<g${clipAttr}><g transform="translate(${nn(it.X)} ${nn(it.Y)}) rotate(${nn(it.rot)}) translate(${nn(-l.w / 2)} ${nn(-l.h / 2)})"${(l.opacity ?? 1) < 1 ? ` opacity="${nn(l.opacity)}"` : ''}>${inner}</g></g>`;
    }
    flockG += `<g id="${ident(g.name)}">${body}</g>`;
  }
  const dimsG = md.dims.map((d) => `<path d="${d.d}" fill="none" stroke="#e0457b" stroke-width="0.04" stroke-dasharray="0.3 0.2"/>`
    + `<text x="${nn(d.x)}" y="${nn(d.y)}" ${font} font-size="${d.fs}" text-anchor="middle" fill="#e0457b">${d.text}</text>`).join('');
  const { x: rx, y: ry } = md.ref;
  const ref = `<g id="${ident(t('mockRefId'))}"><rect x="${nn(rx)}" y="${nn(ry)}" width="10" height="0.35" fill="#111111"/>`
    + `<text x="${nn(rx)}" y="${nn(ry + 1.4)}" ${font} font-size="${md.ref.fs}" fill="#333333">${esc(t('mockRef'))}</text></g>`;
  const info = `<g id="${ident('Infos')}"><text x="${nn(md.info.x)}" y="${nn(md.info.y)}" ${font} font-size="1.2" fill="#333333">${esc(md.info.text)}</text></g>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${[...ns.values()].join('')} version="1.1" width="${nn(md.W * PT)}" height="${nn(md.H * PT)}" viewBox="0 0 ${nn(md.W * PT)} ${nn(md.H * PT)}">
<title>${esc(md.name)}</title>
<defs>${defs.join('')}</defs>
<g transform="scale(${(+PT.toPrecision(10)).toString()})">
${info}
${patternG}
${dimsG ? `<g id="${ident(t('mockDimsId'))}">${dimsG}</g>` : ''}
${flockG}
${viewsG}
${ref}
</g>
</svg>
`;
}

// PDF -------------------------------------------------------------------------------------------------------
const dataUrlBytes = (u) => {
  const b = atob(String(u).slice(String(u).indexOf(',') + 1));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
};
const hexRgb = (c) => {
  let s = String(c || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.replace(/./g, (x) => x + x);
  if (!/^[0-9a-f]{6}$/i.test(s)) return rgb(0.5, 0.5, 0.5);
  const v = parseInt(s, 16);
  return rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
};
// jsPDF + svg2pdf turn the vector artwork (text outlines, shapes, SVG files) into PDF; loaded on first use
let svgPdfLib = null;
const svgPdf = () => (svgPdfLib ||= Promise.all([import('jspdf'), import('svg2pdf.js')]).then(([j, s]) => ({ jsPDF: j.jsPDF, svg2pdf: s.svg2pdf })));

// one vector artwork as a one-page PDF exactly its size (w × h cm)
async function vectorLayerPdf(l, asset) {
  const PT = 72 / 2.54;
  const defs = [];
  const inner = await layerSvg({ ...l, svg: asset?.svg }, defs);
  if (inner === null) return null;
  const { jsPDF, svg2pdf } = await svgPdf();
  const wPt = l.w * PT, hPt = l.h * PT;
  const doc = new jsPDF({ unit: 'pt', format: [wPt, hPt], orientation: wPt > hPt ? 'landscape' : 'portrait', compress: true, putOnlyUsedFonts: true });
  const txt = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${nsDecls(asset?.svg).join('')} width="${wPt}" height="${hPt}" viewBox="0 0 ${l.w} ${l.h}"><defs>${defs.join('')}</defs>${inner}</svg>`;
  const el = new DOMParser().parseFromString(txt, 'image/svg+xml').documentElement;
  if (el.nodeName !== 'svg' || el.getElementsByTagName('parsererror').length) return null;
  await svg2pdf(el, doc, { x: 0, y: 0, width: wPt, height: hPt });
  return doc.output('arraybuffer');
}

// The same layout as the SVG, in a PDF page of the same size. Everything is drawn in cm from the top left,
// through one matrix to PDF points.
export async function mockupPdf(app, o) {
  const md = mockupModel(app, o);
  const PT = 72 / 2.54;
  const pdf = await PDFDocument.create();
  pdf.setTitle(latin(md.name));
  pdf.setCreator('Flocage Studio');
  pdf.setProducer('Flocage Studio');
  const Wp = md.W * PT, Hp = md.H * PT;
  const page = pdf.addPage([Wp, Hp]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const text = (s, x, y, size, color, middle = false) => {
    s = latin(s);
    const sz = size * PT;
    page.drawText(s, { x: x * PT - (middle ? font.widthOfTextAtSize(s, sz) / 2 : 0), y: Hp - y * PT, size: sz, font, color });
  };
  // paths in cm, y down
  const shape = (d, opts) => page.drawSvgPath(d, { x: 0, y: Hp, scale: PT, ...opts });
  const grey = hexRgb('#666666');

  text(md.info.text, md.info.x, md.info.y, 1.2, hexRgb('#333333'));
  for (const p of md.pieces) {
    shape([p.pts, ...p.holes].map(pathOf).join(''), { color: hexRgb(p.fill), borderColor: hexRgb('#4d4d4d'), borderWidth: 0.04 });
    text(p.label, p.cx, p.y0, p.fs, grey, true);
    text(p.size, p.cx, p.y0 + p.fs * 1.2, p.fs, grey, true);
  }
  const pink = hexRgb('#e0457b');
  for (const d of md.dims) {
    shape(d.d, { borderColor: pink, borderWidth: 0.04, borderDashArray: [0.3, 0.2] });
    text(d.text, d.x, d.y, d.fs, pink, true);
  }

  // artwork
  const logos = new Map(); // asset → the original PDF page, embedded once
  const images = new Map(); // asset → the original picture, embedded once
  const logoPage = async (id) => {
    if (logos.has(id)) return logos.get(id);
    let emb = null;
    try {
      const src = await PDFDocument.load(dataUrlBytes(store.assets.get(id).pdf), { ignoreEncryption: true, updateMetadata: false });
      if (!src.isEncrypted) {
        const sp = src.getPage(0), mb = sp.getMediaBox();
        // the page in its own coordinates (no shift), which the import's map is written in
        emb = await pdf.embedPage(sp, { left: mb.x, bottom: mb.y, right: mb.x + mb.width, top: mb.y + mb.height }, [1, 0, 0, 1, 0, 0]);
      }
    } catch (e) { console.warn('PDF logo', e); }
    logos.set(id, emb);
    return emb;
  };
  // what to draw in the artwork's box (0..w, 0..h cm, y down): an XObject and the matrices that take it there
  const content = async (l) => {
    const asset = l.type === 'image' ? store.assets.get(l.asset) : null;
    const w = l.w, h = l.h;
    if (vectorCapable(l, { pdf: true })) {
      try {
        if (asset?.pdf && asset.pdfMap && !l.vector) {
          const emb = await logoPage(l.asset);
          if (emb) {
            // PDF page → picture (fractions) → crop → box, mirrored when flipped; cut at the box like in the app
            const cr = l.crop || { x0: 0, y0: 0, x1: 1, y1: 1 };
            const kx = w / (cr.x1 - cr.x0), ky = h / (cr.y1 - cr.y0);
            const mats = [l.flip ? [-1, 0, 0, 1, w, 0] : null, [kx, 0, 0, ky, -cr.x0 * kx, -cr.y0 * ky], asset.pdfMap].filter(Boolean);
            return { ref: emb.ref, mats, clipBox: true };
          }
        } else {
          const bytes = await vectorLayerPdf(l, asset);
          if (bytes) {
            const [emb] = await pdf.embedPdf(bytes, [0]);
            return { ref: emb.ref, mats: [[1 / PT, 0, 0, -1 / PT, 0, h]] };
          }
        }
      } catch (e) { console.warn('vector artwork', e); }
    }
    const o = originalImage(l);
    if (o) {
      try {
        // the file's own picture (a JPEG goes in byte for byte), embedded once however often it is used
        const key = l.processed || l.asset;
        if (!images.has(key)) images.set(key, await (o.kind === 'jpg' ? pdf.embedJpg(o.bytes) : pdf.embedPng(o.bytes)));
        const cr = l.crop || { x0: 0, y0: 0, x1: 1, y1: 1 };
        const kx = w / (cr.x1 - cr.x0), ky = h / (cr.y1 - cr.y0);
        // unit square of the picture (y up) → its crop filling the box (y down), mirrored when flipped
        const mats = [l.flip ? [-1, 0, 0, 1, w, 0] : null, [kx, 0, 0, -ky, -cr.x0 * kx, ky * (1 - cr.y0)]].filter(Boolean);
        return { ref: images.get(key).ref, mats, clipBox: true };
      } catch (e) { console.warn('original picture', e); }
    }
    const img = await pdf.embedPng(rasterCanvas(l).toDataURL('image/png'));
    return { ref: img.ref, mats: [[w, 0, 0, -h, 0, h]] };
  };
  const cm = (m) => concatTransformationMatrix(...m);
  for (const g of md.groups) {
    for (const it of g.items) {
      const l = it.l;
      const c = await content(l);
      const name = page.node.newXObject('Art', c.ref);
      const ops = [pushGraphicsState(), cm([PT, 0, 0, -PT, 0, Hp])];
      if (it.clip) {
        it.clip.pts.forEach(([x, y], i) => ops.push(i ? lineTo(x, y) : moveTo(x, y)));
        ops.push(closePath(), clip(), endPath());
      }
      const a = (it.rot * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
      ops.push(cm([1, 0, 0, 1, it.X, it.Y]), cm([co, si, -si, co, 0, 0]), cm([1, 0, 0, 1, -l.w / 2, -l.h / 2]));
      const op = l.opacity ?? 1;
      if (op < 1) ops.push(setGraphicsState(page.node.newExtGState('GS', pdf.context.obj({ Type: 'ExtGState', ca: op, CA: op }))));
      if (c.clipBox) ops.push(rectangle(0, 0, l.w, l.h), clip(), endPath());
      for (const m of c.mats) ops.push(cm(m));
      ops.push(drawObject(name), popGraphicsState());
      page.pushOperators(...ops);
    }
  }

  for (const v of md.views || []) {
    const img = await pdf.embedJpg(v.c.toDataURL('image/jpeg', 0.9));
    page.drawImage(img, { x: v.x * PT, y: Hp - (v.y + v.h) * PT, width: v.w * PT, height: v.h * PT });
    text(v.label, v.x + v.w / 2, v.y + v.h + 1.6, 1.1, grey, true);
  }
  shape(`M${nn(md.ref.x)} ${nn(md.ref.y)}h10v0.35h-10Z`, { color: hexRgb('#111111') });
  text(t('mockRef'), md.ref.x, md.ref.y + 1.4, md.ref.fs, hexRgb('#333333'));
  return pdf.save();
}

// ---------------------------------------------------------------------------------------------- turntable video
export function exportVideo(app) {
  const m = modal(t('exportVideo'), { wide: true, onClose: () => { cancelled = true; } });
  const o = { ratio: '9:16', dur: 8 };
  let cancelled = false, blob = null, ext = 'mp4';
  const preview = h('div.render-preview', { style: { minHeight: '320px' } }, h('img', { src: app.viewer.snapshot(1) }));
  const bar = progressBar();
  const info = h('div.muted', { style: { marginTop: '8px' } });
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
  renderer.transmissionResolutionScale = viewer.renderer.transmissionResolutionScale;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = viewer.renderer.shadowMap.type;
  const cam = viewer.camera.clone();
  cam.aspect = W / H;
  // fit the garment vertically for portrait formats
  const target = viewer.center.clone();
  const fov = THREE.MathUtils.degToRad(cam.fov / 2);
  const b = viewer.meta.bounds;
  const gh = (b.max[1] - b.min[1]) + (viewer.hanger?.visible ? 12 : 0);
  const gw = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2], viewer.meta.rigid ? viewer.turnWidth(b) : 0);
  // (an object on a table is seen from above: its near edge comes closer to the camera)
  const d = Math.max((gh * 0.6) / Math.tan(fov), (gw * 0.6) / (Math.tan(fov) * cam.aspect)) * (viewer.meta.rigid ? 1.12 : 1);
  const near = viewer.fitPoints ? viewer.fitDistance(cam.fov, cam.aspect, 0.88) : 0; // objects made of parts: measured on the object
  if (near) cam.position.set(target.x, target.y + near * viewer.framing.el, target.z + near);
  else cam.position.set(target.x, target.y + d * (viewer.meta.rigid ? viewer.framing.el : 0.04), target.z + d);
  cam.lookAt(target);
  cam.updateProjectionMatrix();
  // the prefiltered studio light belongs to the graphics context of the preview: this renderer needs its own, or the
  // video comes out dark and without reflections
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromEquirectangular(viewer.envEquirect).texture;
  pm.dispose();
  const shoot = () => {
    const kept = viewer.scene.environment;
    viewer.scene.environment = env;
    renderer.render(viewer.scene, cam);
    viewer.scene.environment = kept;
  };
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
        shoot();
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
          shoot();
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
