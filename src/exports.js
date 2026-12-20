// Exports: catalogue render (path traced), turntable video, print files ZIP (300 DPI PNG + SVG + spec sheet),
// spec sheet PDF, sublimation panels ZIP.
import * as THREE from 'three';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { store } from './state.js';
import { t, tr, getLang } from './i18n.js';
import { h, modal, seg, slider, toast, progressBar } from './ui.js';
import { saveBlob, canvasToBlob, pngWithDpi, isAndroid } from './platform.js';
import { CatalogueRenderer } from './pathtrace.js';
import { layerInstances, drawLayerAt, fabricStyle, piecePath, hexToRgb } from './atlas.js';
import { imageReady, ensureImages, makeCanvas, shapePath } from './layers.js';
import { svgForPlacement } from './svgexport.js';

const PPC300 = 300 / 2.54;
const slug = (s) => String(s || 'flocage').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'flocage';
const projectSlug = (app) => slug(store.project.name || tr(app.entry?.name) || 'flocage');
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);

// ------------------------------------------------------------------------------------------------- placements
// one placement = everything printed on one piece side; bbox in pattern cm (y up), clipped to the piece
export function placements(app) {
  const meta = app.g.meta;
  const inst = layerInstances(meta, store.project.layers);
  const groups = new Map();
  for (const it of inst) {
    const k = it.piece + '|' + it.side;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  const out = [];
  for (const [k, items] of groups) {
    const [pid, side] = k.split('|');
    const pi = meta.pieces.findIndex((p) => p.id === pid);
    const pc = meta.pieces[pi];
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
    out.push({ pid, side, pi, pc, items, bbox: [x0, y0, x1, y1], w: x1 - x0, h: y1 - y0, name: app.editor.pieceLabel(pc) });
  }
  const order = ['front', 'back', 'sleeveP', 'sleeveN'];
  out.sort((a, b) => (order.indexOf(a.pid) + 10) % 14 - (order.indexOf(b.pid) + 10) % 14 || (a.side > b.side ? 1 : -1));
  return out;
}

// reference size of the garment: front width at the chest, measured flat (cm)
export function frontWidth(meta) {
  if (meta.refWidth) return meta.refWidth; // vest: chest, tote: bag width, cap: the two front panels at the base
  const pc = meta.pieces.find((p) => p.id === 'front');
  if (!pc) return 50;
  const side = pc.segments.find((s) => s.name === 'sideP');
  const y = side ? Math.max(...side.pts.map((p) => p[1])) - 2.5 : (pc.bbox[1] + pc.bbox[3]) / 2;
  // width of the outline at height y
  const xs = [];
  const o = pc.outline;
  for (let i = 0; i < o.length; i++) {
    const a = o[i], b = o[(i + 1) % o.length];
    if ((a[1] - y) * (b[1] - y) <= 0 && a[1] !== b[1]) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
  }
  return xs.length >= 2 ? Math.max(...xs) - Math.min(...xs) : pc.bbox[2] - pc.bbox[0];
}

function renderPlacement(app, P, ppc) {
  const [x0, , , y1] = P.bbox;
  const W = Math.max(1, Math.round(P.w * ppc)), H = Math.max(1, Math.round(P.h * ppc));
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const L = { scale: ppc, rects: app.g.meta.pieces.map(() => ({ x: 0, y: 0, x0, y1 })) };
  const layers = store.project.layers;
  // stacking order follows the layer list
  const items = P.items.slice().sort((a, b) => layers.indexOf(a.l) - layers.indexOf(b.l));
  for (const it of items) drawLayerAt(ctx, L, P.pi, P.pc, it.l, it.cx, it.cy, it.rot, ppc);
  return c;
}

export function dpiOf(l, k = 1) {
  if (l.type !== 'image' || l.vector) return Infinity;
  const im = imageReady.get(l.processed || l.asset);
  const px = (im?.naturalWidth || l.natW) * ((l.crop?.x1 ?? 1) - (l.crop?.x0 ?? 0));
  return px / ((l.w * k) / 2.54);
}

const neckCentreY = (pc) => {
  const n = pc.segments.find((s) => s.name === 'neck');
  if (!n) return null;
  return n.pts.reduce((m, p) => (Math.abs(p[0]) < Math.abs(m[0]) ? p : m), n.pts[0])[1];
};

// --------------------------------------------------------------------------------------------- spec sheet PDF
export async function specSheetPdf(app, k = 1) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const A4 = [595.28, 841.89];
  const unit = store.project.units === 'in' ? 'in' : 'cm';
  const U = (cm) => (unit === 'in' ? (cm / 2.54).toFixed(2) : f1(cm));
  const meta = app.g.meta;
  const P = placements(app);
  let page = pdf.addPage(A4);
  const M = 40;
  let y = A4[1] - M;
  const txt = (s, x, yy, size = 10, f = font, color = rgb(0.1, 0.1, 0.1)) => page.drawText(String(s).replace(/[^\x20-\xff]/g, ''), { x, y: yy, size, font: f, color });
  const name = store.project.name || t('untitled');
  txt('Flocage Studio', M, y, 9, bold, rgb(0.25, 0.56, 0.41));
  txt(getLang() === 'fr' ? 'FICHE TECHNIQUE' : 'SPEC SHEET', A4[0] - M - 110, y, 9, bold, rgb(0.4, 0.4, 0.4));
  y -= 26;
  txt(name, M, y, 20, bold);
  y -= 18;
  txt(`${tr(app.entry.name)} · ${tr(app.entry.cut)}`, M, y, 11, font, rgb(0.35, 0.35, 0.35));
  y -= 14;
  const f = store.project.fabric;
  const fabricDesc = f.mode === 'gradient' ? `${t('gradient')} ${f.stops.map((s) => s.color).join(' > ')}` : f.color.toUpperCase();
  txt(`${t('fabric')}: ${fabricDesc} · ${t('material')}: ${t('mats.' + store.project.appearance.material)}${k !== 1 ? ` · ${t('differentSize')}: ×${k.toFixed(3)}` : ''}`, M, y, 9, font, rgb(0.35, 0.35, 0.35));
  y -= 10;
  txt(new Date().toLocaleDateString(getLang() === 'fr' ? 'fr-FR' : 'en-GB'), M, y - 10, 8, font, rgb(0.5, 0.5, 0.5));
  // 3D views front + back
  y -= 24;
  try {
    const shots = app.viewer.renderViews(['front', 'back'], 700, 820);
    const imgW = (A4[0] - M * 2 - 16) / 2, imgH = imgW * (820 / 700);
    for (let i = 0; i < shots.length; i++) {
      const bytes = await (await canvasToBlob(shots[i], 'image/jpeg', 0.9)).arrayBuffer();
      const im = await pdf.embedJpg(bytes);
      page.drawImage(im, { x: M + i * (imgW + 16), y: y - imgH, width: imgW, height: imgH });
      txt(t(i ? 'back' : 'front'), M + i * (imgW + 16), y - imgH - 12, 9, bold, rgb(0.4, 0.4, 0.4));
    }
    y -= imgH + 30;
  } catch (e) { console.warn(e); }
  // placements
  const newPage = () => { page = pdf.addPage(A4); y = A4[1] - M; };
  txt(getLang() === 'fr' ? 'Impressions' : 'Prints', M, y, 14, bold);
  y -= 8;
  if (!P.length) { y -= 16; txt(t('noLayers'), M, y, 10); }
  for (const p of P) {
    const boxH = 150;
    if (y - boxH - 20 < M) newPage();
    y -= 16;
    page.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.5, color: rgb(0.85, 0.85, 0.85) });
    y -= 18;
    txt(`${p.name} · ${t(p.side)}`, M, y, 12, bold);
    const pc = p.pc;
    const cxPiece = (pc.bbox[0] + pc.bbox[2]) / 2;
    const fromCentre = ((p.bbox[0] + p.bbox[2]) / 2 - cxPiece) * k;
    const fromTop = (pc.bbox[3] - p.bbox[3]) * k;
    const nc = neckCentreY(pc);
    const fr = getLang() === 'fr';
    // the high point shoulder is the reference on the body pieces of tops; elsewhere the top of the piece
    const hps = (!meta.kind || meta.kind === 'top' || meta.kind === 'vest') && ['front', 'back', 'frontP', 'frontN'].includes(p.pid);
    const lines = [
      `${t('size')}: ${U(p.w * k)} x ${U(p.h * k)} ${unit}`,
      `${fr ? 'Haut de l’impression' : 'Top of print'}: ${U(fromTop)} ${unit} ${hps ? (fr ? 'sous le point haut épaule (HPS)' : 'below high point shoulder (HPS)') : (fr ? 'depuis le haut de la pièce' : 'from the top of the piece')}`,
      nc !== null && (p.pid === 'front' || p.pid === 'back') ? `${getLang() === 'fr' ? 'Sous l’encolure (milieu)' : 'Below neckline (centre)'}: ${U((nc - p.bbox[3]) * k)} ${unit}` : null,
      `${getLang() === 'fr' ? 'Centre horizontal' : 'Horizontal centre'}: ${Math.abs(fromCentre) < 0.05 ? (getLang() === 'fr' ? 'centré' : 'centred') : `${U(Math.abs(fromCentre))} ${unit} ${fromCentre > 0 ? (getLang() === 'fr' ? 'vers la droite (vu de face)' : 'to the right (as seen)') : (getLang() === 'fr' ? 'vers la gauche (vu de face)' : 'to the left (as seen)')}`}`,
      `${t('layers')}: ${p.items.map((it) => it.l.name || it.l.type).join(', ')}`,
      ...p.items.filter((it) => it.l.type === 'image' && !it.l.vector).map((it) => `${it.l.name}: ${Math.round(dpiOf(it.l, k))} DPI`),
    ].filter(Boolean);
    let ty = y - 18;
    for (const ln of lines) { txt(ln, M, ty, 9); ty -= 13; }
    // diagram: piece outline + print box
    const dW = 170, dH = boxH - 10;
    const pw = pc.bbox[2] - pc.bbox[0], ph = pc.bbox[3] - pc.bbox[1];
    const sc = Math.min(dW / pw, dH / ph);
    const ox = A4[0] - M - dW + (dW - pw * sc) / 2, oy = y - 8 - dH + (dH - ph * sc) / 2;
    const X = (x) => ox + (x - pc.bbox[0]) * sc, Y = (yy) => oy + (yy - pc.bbox[1]) * sc;
    const path = pc.outline.map(([x, yy], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${(A4[1] - Y(yy)).toFixed(1)}`).join(' ') + ' Z';
    page.drawSvgPath(path, { x: 0, y: A4[1], borderColor: rgb(0.45, 0.45, 0.45), borderWidth: 0.8, color: rgb(...hexToRgb(f.color).map((v) => 0.55 + (v / 255) * 0.45)) });
    // print artwork thumbnail
    try {
      const pcan = renderPlacement(app, p, Math.min(30, 600 / Math.max(p.w, p.h)));
      const png = await pdf.embedPng(await (await canvasToBlob(pcan)).arrayBuffer());
      page.drawImage(png, { x: X(p.bbox[0]), y: Y(p.bbox[1]), width: p.w * sc, height: p.h * sc });
    } catch (e) { console.warn(e); }
    page.drawRectangle({ x: X(p.bbox[0]), y: Y(p.bbox[1]), width: p.w * sc, height: p.h * sc, borderColor: rgb(0.25, 0.56, 0.41), borderWidth: 0.8, borderDashArray: [3, 2] });
    y -= boxH;
  }
  // footer
  pdf.getPages().forEach((pg, i, arr) => pg.drawText(`${name} · ${i + 1}/${arr.length}`, { x: M, y: 22, size: 8, font, color: rgb(0.55, 0.55, 0.55) }));
  return pdf.save();
}

export async function exportSpecSheet(app) {
  await ensureImages(store.project.layers);
  const bytes = await specSheetPdf(app);
  await saveBlob(new Blob([bytes], { type: 'application/pdf' }), `${projectSlug(app)}-spec-sheet.pdf`);
  toast(t('fileSaved'));
}

// --------------------------------------------------------------------------------------------- print files ZIP
export function exportPrintFiles(app) {
  const m = modal(t('exportPrint'), { wide: false });
  const ref = frontWidth(app.g.meta);
  const o = { different: false, width: ref, unit: 'cm', type: 'original' };
  const sizeBox = h('div');
  const dpiBox = h('div.dpi-list');
  const k = () => (o.different ? (o.unit === 'in' ? o.width * 2.54 : o.width) / ref : 1);
  const refresh = () => {
    sizeBox.replaceChildren();
    if (o.different) {
      const inp = h('input.input', { type: 'number', step: 0.1, value: (o.unit === 'in' ? o.width / 2.54 : o.width).toFixed(1), style: { width: '120px' } });
      inp.addEventListener('input', () => { const v = parseFloat(inp.value); if (v > 5) { o.width = o.unit === 'in' ? v * 2.54 : v; drawDpi(); } });
      sizeBox.append(h('div.row', {}, h('label', {}, t('refWidth.' + (app.g.meta.kind || 'top'))), inp, seg([['cm', 'cm'], ['in', 'in']], o.unit, (v) => { o.unit = v; refresh(); })),
        h('div.muted', { style: { fontSize: '11px' } }, `${t('differentSize')} · ${tr(app.entry.name)}: ${f1(ref)} cm`));
    }
    drawDpi();
  };
  const P = placements(app);
  const drawDpi = () => {
    dpiBox.replaceChildren(h('b', {}, t('dpiCheck')));
    if (!P.length) dpiBox.append(h('div.empty', {}, t('noLayers')));
    for (const p of P) {
      dpiBox.append(h('div.dpi-item', {}, h('span', {}, `${p.name} · ${t(p.side)}`), h('span', {}, `${f1(p.w * k())} × ${f1(p.h * k())} cm`)));
      for (const it of p.items) {
        if (it.wrapped) continue;
        const d = dpiOf(it.l, k());
        if (d === Infinity) continue;
        dpiBox.append(h('div.dpi-item', {}, h('span', {}, `   ${it.l.name}`), h('span', { class: d >= 150 ? 'ok' : 'bad' }, `${Math.round(d)} DPI · ${d >= 150 ? t('okDpi') : t('lowDpi')}`)));
      }
    }
  };
  const diff = h('input', { type: 'checkbox' });
  diff.addEventListener('change', () => { o.different = diff.checked; refresh(); });
  m.body.append(
    h('p.muted', {}, t('exportPrintSub')),
    h('label.check', {}, diff, t('differentSize')),
    sizeBox,
    h('div.row', {}, h('label', {}, t('fileType')), seg([['original', t('original')], ['png', t('pngOnly')]], o.type, (v) => { o.type = v; })),
    dpiBox,
  );
  refresh();
  const bar = progressBar();
  const go = h('button.btn.primary', { disabled: !P.length }, t('download'));
  go.onclick = async () => {
    go.disabled = true;
    m.body.append(bar);
    try {
      await ensureImages(store.project.layers);
      const zip = new JSZip();
      const kk = k();
      let i = 0;
      for (const p of P) {
        const base = `${slug(p.pid === 'sleeveP' ? 'left-sleeve' : p.pid === 'sleeveN' ? 'right-sleeve' : p.pid)}${p.side === 'inside' ? '-inside' : ''}_${f1(p.w * kk)}x${f1(p.h * kk)}cm`;
        const c = renderPlacement(app, p, PPC300 * kk);
        zip.file(`${base}.png`, await pngWithDpi(c, 300));
        if (o.type === 'original') {
          const svg = await svgForPlacement(app, p, kk);
          if (svg) zip.file(`${base}.svg`, svg);
        }
        bar.set(++i / (P.length + 1));
        await new Promise((r) => setTimeout(r, 0));
      }
      zip.file(`${projectSlug(app)}-spec-sheet.pdf`, await specSheetPdf(app, kk));
      bar.set(1);
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
      await saveBlob(blob, `${projectSlug(app)}-print-files.zip`);
      toast(t('exportsDone'));
      m.close();
    } catch (e) { console.error(e); toast(t('error') + ': ' + e.message); go.disabled = false; }
  };
  m.foot.append(go);
}

// ------------------------------------------------------------------------------------------ sublimation panels
export function exportSublimation(app) {
  const m = modal(t('exportSublim'));
  const o = { bleed: 10, cut: true, mirror: false, dpi: isAndroid() ? 150 : 300 };
  m.body.append(
    h('p.muted', {}, t('exportSublimSub')),
    h('div.row', {}, h('label', {}, t('bleed')), seg([[5, '5 mm'], [10, '10 mm'], [15, '15 mm']], o.bleed, (v) => { o.bleed = v; })),
    h('div.row', {}, h('label', {}, t('dpi')), seg([[150, '150'], [200, '200'], [300, '300']], o.dpi, (v) => { o.dpi = v; })),
    checkRow(t('cutLine'), o.cut, (v) => { o.cut = v; }),
    checkRow(t('mirror'), o.mirror, (v) => { o.mirror = v; }),
  );
  const bar = progressBar();
  const go = h('button.btn.primary', {}, t('download'));
  go.onclick = async () => {
    go.disabled = true; m.body.append(bar);
    try {
      await ensureImages(store.project.layers);
      const zip = new JSZip();
      const meta = app.g.meta;
      const inst = layerInstances(meta, store.project.layers).filter((it) => it.side === 'outside');
      const layers = store.project.layers;
      let i = 0;
      for (const [pi, pc] of meta.pieces.entries()) {
        let dpi = o.dpi;
        const pw = pc.bbox[2] - pc.bbox[0] + (o.bleed / 10) * 2, ph = pc.bbox[3] - pc.bbox[1] + (o.bleed / 10) * 2;
        // keep within the canvas limits of the device
        while ((pw * dpi) / 2.54 > 16000 || (ph * dpi) / 2.54 > 16000 || ((pw * ph * dpi * dpi) / 6.4516) > 2.2e8) dpi -= 25;
        const ppc = dpi / 2.54, b = (o.bleed / 10) * ppc;
        const W = Math.round(pw * ppc), H = Math.round(ph * ppc);
        const c = makeCanvas(W, H);
        const ctx = c.getContext('2d');
        const L = { scale: ppc, rects: meta.pieces.map((p) => ({ x: b, y: b, x0: p.bbox[0], y1: p.bbox[3], w: (p.bbox[2] - p.bbox[0]) * ppc, h: (p.bbox[3] - p.bbox[1]) * ppc })) };
        // background fabric (gradient follows the garment height)
        ctx.fillStyle = fabricStyle(ctx, L, app.g, pi, store.project.fabric, false, true);
        ctx.fillRect(0, 0, W, H);
        for (const it of inst.filter((x) => x.piece === pc.id).sort((a, b2) => layers.indexOf(a.l) - layers.indexOf(b2.l))) drawLayerAt(ctx, L, pi, pc, it.l, it.cx, it.cy, it.rot, ppc, true);
        // keep the piece + bleed only
        const mask = makeCanvas(W, H), mc = mask.getContext('2d');
        mc.fillStyle = '#000'; mc.strokeStyle = '#000'; mc.lineJoin = 'round'; mc.lineWidth = b * 2;
        piecePath(mc, L, pi, pc.outline); mc.fill(); mc.stroke();
        ctx.globalCompositeOperation = 'destination-in';
        ctx.drawImage(mask, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
        if (o.cut) {
          ctx.setLineDash([0.4 * ppc, 0.25 * ppc]);
          ctx.lineWidth = Math.max(2, 0.04 * ppc);
          ctx.strokeStyle = '#ff2d55';
          piecePath(ctx, L, pi, pc.outline); ctx.stroke();
          ctx.setLineDash([]);
        }
        let out = c;
        if (o.mirror) { out = makeCanvas(W, H); const oc = out.getContext('2d'); oc.translate(W, 0); oc.scale(-1, 1); oc.drawImage(c, 0, 0); }
        const name = `${slug(pc.id === 'sleeveP' ? 'left-sleeve' : pc.id === 'sleeveN' ? 'right-sleeve' : pc.id)}_${f1(pw)}x${f1(ph)}cm_${dpi}dpi.png`;
        zip.file(name, await pngWithDpi(out, dpi));
        bar.set(++i / meta.pieces.length);
        await new Promise((r) => setTimeout(r, 0));
      }
      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
      await saveBlob(blob, `${projectSlug(app)}-sublimation.zip`);
      toast(t('exportsDone'));
      m.close();
    } catch (e) { console.error(e); toast(t('error') + ': ' + e.message); go.disabled = false; }
  };
  m.foot.append(go);
}

function checkRow(label, value, onChange) {
  const inp = h('input', { type: 'checkbox', checked: value });
  inp.addEventListener('change', () => onChange(inp.checked));
  return h('label.check', {}, inp, label);
}

// ------------------------------------------------------------------------------------------- catalogue render
export function exportCatalogue(app) {
  const m = modal(t('exportCatalogue'), { wide: true, onClose: () => job?.cancel() });
  const big = !isAndroid();
  const o = { ratio: '4:5', long: 2500, quality: 'good', format: 'png' };
  const sizes = () => {
    const [a, b] = o.ratio.split(':').map(Number);
    return a >= b ? [o.long, Math.round((o.long * b) / a)] : [Math.round((o.long * a) / b), o.long];
  };
  const sizeLabel = h('div.muted');
  const upd = () => { const [w, hh] = sizes(); sizeLabel.textContent = `${w} × ${hh} px${w === 2000 && hh === 2500 ? ' · ' + t('recommended') : ''}`; };
  const preview = h('div.render-preview', { style: { minHeight: '320px' } });
  const snap = app.viewer.snapshot(1);
  preview.append(h('img', { src: snap }));
  const info = h('div.muted', { style: { marginTop: '8px' } }, t('unlimited') + ' · ' + t('renderHere'));
  const bar = progressBar();
  const longs = big ? [[1600, '1600'], [2500, '2500'], [3840, '3840 (4K)']] : [[1600, '1600'], [2500, '2500']];
  const side = h('div', {},
    h('div.row', {}, h('label', {}, t('ratio'))),
    seg([['4:5', '4:5'], ['1:1', '1:1'], ['3:4', '3:4'], ['9:16', '9:16'], ['16:9', '16:9']], o.ratio, (v) => { o.ratio = v; upd(); }),
    h('div.row', {}, h('label', {}, 'px')),
    seg(longs, o.long, (v) => { o.long = v; upd(); }),
    sizeLabel,
    h('div.row', {}, h('label', {}, t('quality')), seg([['good', t('good')], ['max', t('max')]], o.quality, (v) => { o.quality = v; })),
    h('div.row', {}, h('label', {}, 'Format'), seg([['png', 'PNG'], ['webp', 'WebP']], o.format, (v) => { o.format = v; })),
    bar, info,
  );
  upd();
  m.body.append(h('div.render-cols', {}, preview, side));
  let job = null, result = null;
  const go = h('button.btn.primary', {}, t('renderHere'));
  const save = h('button.btn', { disabled: true }, t('download'));
  go.onclick = async () => {
    if (job) { job.cancel(); return; }
    const [w, hh] = sizes();
    const total = o.quality === 'max' ? 1024 : 256;
    job = new CatalogueRenderer();
    go.textContent = t('cancel');
    save.disabled = true;
    try {
      const glMax = app.viewer.renderer.capabilities.maxTextureSize;
      const ts = o.quality === 'max' && big && glMax >= 8192 ? 4096 : 2048;
      const t0 = performance.now();
      result = await job.render(app.viewer, {
        width: w, height: hh, samples: total, textureSize: ts,
        onProgress: (s, tot, canvas) => {
          bar.set(s / tot);
          const el = performance.now() - t0;
          info.textContent = `${t('rendering')} ${Math.floor(s)} / ${tot} ${t('samples')} · ${Math.round(el / 1000)} s`;
          if (preview.firstChild !== canvas) { canvas.style.maxWidth = '100%'; canvas.style.maxHeight = '58vh'; preview.replaceChildren(canvas); }
        },
      });
      if (result) {
        result.style.maxWidth = '100%'; result.style.maxHeight = '58vh';
        preview.replaceChildren(result);
        info.textContent = `${t('done')} · ${w} × ${hh} px`;
        save.disabled = false;
      }
    } catch (e) { console.error(e); toast(t('error') + ': ' + e.message); info.textContent = String(e.message || e); }
    job = null;
    go.textContent = t('renderHere');
  };
  save.onclick = async () => {
    if (!result) return;
    const type = o.format === 'webp' ? 'image/webp' : 'image/png';
    const blob = await canvasToBlob(result, type, 0.95);
    await saveBlob(blob, `${projectSlug(app)}-${result.width}x${result.height}.${o.format}`);
    toast(t('fileSaved'));
  };
  m.foot.append(save, go);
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
        const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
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
      const stream = canvas.captureStream(fps);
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

export { shapePath };
