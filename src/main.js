// Flocage Studio: wires the sewing-pattern editor, the 3D view, the sidebar, tools and exports together.
import './style.css';
import { store, newId } from './state.js';
import { t, tr, getLang, setLang } from './i18n.js';
import { loadGarment, atlasLayout, GarmentGeometry } from './garment.js';
import { AtlasPainter, layerAtlasRect } from './atlas.js';
import { Viewer3D } from './viewer3d.js';
import { PatternEditor } from './pattern2d.js';
import { Panels } from './panels.js';
import { Tools } from './tools.js';
import { h, modal, seg, toast, initTips, confirmBox, icon, I } from './ui.js';
import { ensureImages, layerFromFile, fileDataUrl, newTextLayer, newShapeLayer, invalidateLayer, imageReady, loadAssetImage, measureText, migrateTextLayer } from './layers.js';
import { listProjects, getProject, putProject, deleteProject } from './projects.js';
import { saveBlob } from './platform.js';
import { exportVideo, exportPhotos, exportMockup, projectSlug } from './exports.js';
import { exportModel } from './export3d.js';
import { isPdf, pdfToPng } from './pdfimport.js';
import { loadOutlines } from './outlines.js';
import { adaptLayers } from './placement.js';
import { pickText, pickShape } from './picker.js';
import { FONTS } from './fonts.js';
import { MATERIALS } from './fabric.js';

const base = import.meta.env?.BASE_URL ?? './';
const mobile = matchMedia('(max-width: 900px)').matches || /Android|iPhone|iPad/i.test(navigator.userAgent);
const ATLAS = mobile ? 2048 : 4096;
const $ = (s) => document.querySelector(s);

const app = {
  g: null, geom: null, layout: null, entry: null, catalog: [],
  painter: new AtlasPainter(ATLAS),
};
window.flocageApp = app; // handy for debugging

// --------------------------------------------------------------------------------------------------- i18n / theme
function applyI18n() {
  document.documentElement.lang = getLang();
  document.querySelectorAll('[data-i]').forEach((el) => { el.textContent = t(el.dataset.i); });
  $('#langSel').value = getLang();
  updateTitles();
}
function setTheme(th) {
  document.documentElement.classList.toggle('light', th === 'light');
  localStorage.setItem('fs.theme', th);
  document.querySelectorAll('#themeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.theme === th));
  if (app.editor) app.editor.needs = true;
}
function updateTitles() {
  if (!app.entry) return;
  $('#gName').textContent = tr(app.entry.name);
  $('#gCut').textContent = tr(app.entry.cut);
  $('#mpName').textContent = tr(app.entry.name);
  $('#mpCut').textContent = tr(app.entry.cut);
  const n = app.g?.meta.pieces.length || 0;
  $('#pieceCount').textContent = `${n} ${t(n > 1 ? 'pieces' : 'piece')}`;
  // a mug has a print template, not a sewing pattern
  const rigid = !!app.g?.meta.rigid;
  document.querySelector('[data-i=sewingPattern]').textContent = t(rigid ? 'printTemplate' : 'sewingPattern');
  document.querySelectorAll('[data-i=viewPattern]').forEach((el) => { el.textContent = t(rigid ? 'viewTemplate' : 'viewPattern'); });
  // an object with print faces only has no inside; its view buttons show those faces
  const meta = app.g?.meta, cams = meta?.views?.buttons || ['front', 'back', 'side'];
  $('#sideSeg').style.display = meta?.faces ? 'none' : '';
  document.querySelectorAll('#camSeg button').forEach((b, i) => { b.dataset.cam = cams[i]; b.textContent = meta?.views?.labels?.[cams[i]] ? tr(meta.views.labels[cams[i]]) : t(cams[i]); });
  document.title = `${store.project.name ? store.project.name + ' · ' : ''}Flocage Studio`;
}

// ------------------------------------------------------------------------------------------------- garments
async function setGarment(id, { keepView = false } = {}) {
  const entry = app.catalog.find((c) => c.id === id) || app.catalog[0];
  $('#loading3d').classList.add('show');
  try {
    const g = await loadGarment(entry.id);
    const prev = app.g?.meta;
    app.geom?.dispose();
    app.g = g; app.entry = entry;
    app.layout = atlasLayout(g.meta, ATLAS);
    app.geom = new GarmentGeometry(g, app.layout);
    store.project.garmentId = entry.id;
    app.viewer.setGarment(app.geom, g.meta);
    app.editor.setGarment(g.meta);
    // artwork on pieces this product does not have goes to its main print area
    if (g.meta.faces) app.setSide('outside');
    adaptLayers(store.project.layers, g.meta, prev, app.editor.defaultPlacement());
    applyAppearance();
    applyScene();
    app.painter.baseKey = {};
    await repaintNow();
    updateTitles();
    store.emit({ garment: true });
    void keepView;
  } catch (e) {
    console.error(e);
    toast(t('error') + ': ' + e.message);
  }
  $('#loading3d').classList.remove('show');
}

function applyAppearance() {
  const a = store.project.appearance;
  app.viewer.setAppearance(a, store.project.fabric, app.layout.cm);
  app.geom.update({ wrinkles: a.wrinkles, enabled: a.wrinklesOn });
  app.viewer.requestRender();
}
function applyScene() {
  const sc = store.project.scene;
  app.viewer.setScene(sc);
  app.viewer.setHanger(sc.hanger, sc.hangerColor);
  $('#btnHanger').classList.toggle('on', !!sc.hanger);
  $('#btnHanger').style.display = app.g?.meta.hanger ? '' : 'none';
}

// --------------------------------------------------------------------------------------------- atlas painting
// While artwork is being dragged, only the area it leaves and the area it enters are redrawn and sent to the
// graphics card (the whole texture is 4096 px), at most every LIVE_GAP ms: the pattern stays fluid under the
// mouse or the finger and the 3D follows. Everything is redrawn when the drag ends.
const LIVE_GAP = mobile ? 66 : 33; // ms between two 3D updates during a drag
let paintQueued = false, liveTimer = 0, liveReadyAt = 0;
function schedulePaint(live = false) {
  if (!app.g) return;
  if (live) {
    if (liveTimer || paintQueued) return;
    liveTimer = setTimeout(() => {
      liveTimer = 0;
      const t0 = performance.now();
      paint({ live: true });
      liveReadyAt = performance.now() + Math.max(LIVE_GAP, (performance.now() - t0) * 3);
    }, Math.max(0, liveReadyAt - performance.now()));
    return;
  }
  if (liveTimer) { clearTimeout(liveTimer); liveTimer = 0; }
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => { paintQueued = false; paint(); });
}
const drawnAt = new Map(); // layer id → atlas rectangle where the last 3D update drew it
const unionRect = (a, b) => (!a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
function paint({ live = false } = {}) {
  if (live && paintLive()) return;
  app.painter.paint(app.g, app.layout, store.project);
  app.viewer.setAtlas(app.painter.outside, app.painter.inside, app.painter.rough);
  drawnAt.clear();
  for (const l of store.project.layers) drawnAt.set(l.id, layerAtlasRect(app.g, app.layout, l));
}
function paintLive() {
  const sel = store.selected;
  if (!sel.length) return false;
  const bySide = new Map();
  for (const l of sel) {
    const side = l.side || 'outside';
    bySide.set(side, unionRect(unionRect(bySide.get(side), drawnAt.get(l.id)), layerAtlasRect(app.g, app.layout, l)));
  }
  for (const [side, rect] of bySide) {
    if (!rect) continue;
    const px = app.painter.paintRegion(app.g, app.layout, store.project, side, rect);
    if (!px) continue;
    const canvas = side === 'inside' ? app.painter.inside : app.painter.outside;
    // see-through plastic: the opaque area under the artwork moves with it
    const rough = side === 'outside' && MATERIALS[store.project.appearance.material]?.frost ? app.painter.paintRough(app.g, app.layout, store.project, rect) : null;
    if (!app.viewer.updateAtlasRegion(side, canvas, px) || (rough && !app.viewer.updateAtlasRegion('rough', app.painter.rough, rough))) app.viewer.setAtlas(app.painter.outside, app.painter.inside, app.painter.rough, { sides: [side], rough: !!rough });
  }
  for (const l of sel) drawnAt.set(l.id, layerAtlasRect(app.g, app.layout, l));
  return true;
}
async function repaintNow() {
  await ensureImages(store.project.layers);
  await loadFontsFor(store.project.layers);
  paint();
}

async function loadFont(family, weight = 400) {
  // the browser font draws the text, the outlines give its exact printed size
  try { await Promise.all([document.fonts.load(`${weight} 100px "${family}"`), loadOutlines(family, weight)]); } catch { /* offline: fallback font */ }
}
async function loadFontsFor(layers) {
  await Promise.all(layers.filter((l) => l.type === 'text').map((l) => loadFont(l.font, l.weight)));
}
// older projects: text boxes fitted to the printed letters (needs the fonts)
async function migrateProject() {
  const texts = store.project.layers.filter((l) => l.type === 'text' && !l.ink);
  if (!texts.length) return;
  await loadFontsFor(texts);
  for (const l of texts) { migrateTextLayer(l); invalidateLayer(l.id); }
}
app.loadFont = loadFont;

// ------------------------------------------------------------------------------------------------ layer actions
function addLayer(l, select = true) {
  store.checkpoint();
  store.project.layers.push(l);
  if (select) store.selection = [l.id];
  store.emit({ layers: true, selection: true });
}
app.pickImage = () => $('#fileInput').click();
// logos: PNG, JPEG, PDF, SVG, WebP (by type, or by name when the phone gives no type)
const IMAGE_NAME = /\.(png|jpe?g|jfif|webp|svg|pdf)$/i;
app.addImages = async (files, at) => {
  const list = [...files].filter((f) => /^image\//.test(f.type) || isPdf(f) || IMAGE_NAME.test(f.name || ''));
  for (const [i, f0] of list.entries()) {
    let f = f0, extra = {};
    if (isPdf(f0)) {
      // PDF: first page → transparent PNG cropped to the logo; the PDF itself is kept for the vector mockup
      try {
        toast(t('pdfReading'));
        const r = await pdfToPng(f0);
        f = r.file;
        extra = { pdf: await fileDataUrl(f0), pdfMap: r.map };
        if (r.pages > 1) toast(t('pdfFirstPage').replace('{n}', r.pages), 4500);
      } catch (e) {
        console.error(e);
        toast(t('pdfError') + ' (' + f0.name + ')', 5000);
        continue;
      }
    }
    const pl = at || app.editor.defaultPlacement();
    const l = await layerFromFile(f, pl.piece, app.editor.side, undefined, extra);
    const pc = app.g.meta.pieces.find((p) => p.id === pl.piece);
    const pw = pc.bbox[2] - pc.bbox[0], ph = pc.bbox[3] - pc.bbox[1];
    // a sensible starting size: 28 cm wide on the front/back of a top, a chest logo on the vest,
    // a front logo across the seam of the cap, smaller on sleeves
    const kind = app.g.meta.kind;
    const big = pl.piece === 'front' || pl.piece === 'back';
    let target = pl.w || (kind === 'cap' ? 8.5 : kind === 'vest' ? 9.5 : kind === 'tote' ? 24 : big ? 28 : pw * 0.6);
    if (!pl.wrap) target = Math.min(target, pw * 0.75);
    const k = target / l.w;
    l.w *= k; l.h *= k;
    const hMax = pl.h || (kind === 'cap' ? 5.5 : ph * 0.7);
    if (l.h > hMax) { const k2 = hMax / l.h; l.w *= k2; l.h *= k2; }
    const step = i * (app.g.meta.small ? 0.25 : 2); // several files at once: side by side, not on top
    l.x = (pl.x || 0) + step;
    l.y = at || pl.fixedY ? pl.y + step : Math.max(pl.y, l.h / 2 + (pl.piece === 'front' ? 9 : 6)) + i * 2;
    if (pl.wrap && !at) l.wrap = true;
    addLayer(l);
  }
};
app.addText = async ({ text = 'FLOCAGE', font = 'Anton' } = {}) => {
  await loadFont(font);
  const pl = app.editor.defaultPlacement();
  const l = newTextLayer({ piece: pl.piece, side: app.editor.side, text, font });
  l.name = textName(text);
  if (pl.wrap) l.wrap = true;
  fitSmall(l, pl);
  const lum = parseInt((app.g.meta.pieces.find((p) => p.id === pl.piece)?.color || store.project.fabric.color).slice(1), 16);
  const L = (0.2126 * ((lum >> 16) & 255) + 0.7152 * ((lum >> 8) & 255) + 0.0722 * (lum & 255)) / 255;
  l.color = L > 0.6 ? '#151515' : '#ffffff';
  l.y = pl.fixedY ? pl.y : pl.y + l.h / 2;
  addLayer(l);
};
const textName = (s) => s.trim().split('\n')[0].slice(0, 30) || 'text';
app.addShape = (kind) => {
  const pl = app.editor.defaultPlacement();
  const l = newShapeLayer({ piece: pl.piece, side: app.editor.side, kind, name: kind && t(kind.id) });
  if (pl.wrap) l.wrap = true;
  const w = l.w;
  fitSmall(l, pl);
  l.radius *= l.w / w;
  l.y = pl.fixedY ? pl.y : pl.y + l.h / 2;
  addLayer(l);
};
// the buttons ask first: which text in which font, which shape
app.pickText = () => pickText({}, (text, font) => app.addText({ text, font }));
app.pickShape = (anchor) => pickShape(anchor, app.addShape);
// another text or font for a text already placed: the letters keep their size, within the piece
app.editText = (l) => pickText({ text: l.text, font: l.font, title: t('editText'), ok: t('apply') }, async (text, font) => {
  const weights = FONTS.find((f) => f.family === font).weights, weight = weights.includes(l.weight) ? l.weight : weights[0];
  await loadFont(font, weight);
  store.checkpoint();
  const pad = (l.strokeWidth || 0) * 2, a = measureText(l), k = l.w / (a.w + pad);
  Object.assign(l, { text, font, weight, name: textName(text) });
  const b = measureText(l), pc = app.g.meta.pieces.find((p) => p.id === l.piece);
  const w = Math.min(k * (b.w + pad), Math.max(l.w, (pc.bbox[2] - pc.bbox[0]) * 0.9));
  l.h = (w * (b.h + pad)) / (b.w + pad); l.w = w;
  invalidateLayer(l.id);
  store.emit({ layers: true, selection: true });
});
// text and shapes on small print areas (cap front, chest logo of the vest)
function fitSmall(l, pl) {
  const kind = app.g.meta.kind;
  const maxW = pl.h ? pl.w : pl.w ? pl.w + 1 : kind === 'cap' ? 9 : kind === 'vest' ? 10 : null, maxH = pl.h || (kind === 'cap' ? 5.5 : 8);
  if (pl.x) l.x = pl.x;
  // on a garment: a short text (a number) is not taller than a big back number
  const k = maxW ? Math.min(1, maxW / l.w, maxH / l.h) : Math.min(1, 20 / l.h);
  l.w *= k; l.h *= k;
}
app.deleteLayers = (ids) => {
  if (!ids.length) return;
  store.checkpoint();
  store.project.layers = store.project.layers.filter((l) => !ids.includes(l.id));
  store.selection = store.selection.filter((i) => !ids.includes(i));
  store.emit({ layers: true, selection: true });
};
app.duplicate = (ids) => {
  store.checkpoint();
  const copies = [];
  for (const id of ids) {
    const l = store.layer(id);
    if (!l) continue;
    const c = JSON.parse(JSON.stringify(l));
    c.id = newId(); c.x += 1.5; c.y += 1.5; c.name = (l.name || l.type) + ' 2';
    store.project.layers.push(c);
    copies.push(c.id);
  }
  store.selection = copies;
  store.emit({ layers: true, selection: true });
};
app.setSide = (side) => {
  app.editor.side = side;
  document.querySelectorAll('#sideSeg button').forEach((b) => b.classList.toggle('on', b.dataset.side === side));
  app.editor.needs = true;
};

// ---------------------------------------------------------------------------------------------- store events
let autosaveTimer;
function onStore(w) {
  if (!app.g) return;
  if (w.all) {
    if (store.project.garmentId !== app.g.id) { setGarment(store.project.garmentId); return; }
    for (const l of store.project.layers) invalidateLayer(l.id);
    applyAppearance(); applyScene(); repaintNow();
  }
  if (w.layers || w.fabric) schedulePaint(!!w.live && !w.fabric);
  if (w.appearance) {
    const p = w.path || '';
    if (p.includes('wrinkles') || w.all) app.geom.update({ wrinkles: store.project.appearance.wrinkles, enabled: store.project.appearance.wrinklesOn });
    app.viewer.setAppearance(store.project.appearance, store.project.fabric, app.layout.cm);
    if (/brightness|contrast|material/.test(p)) schedulePaint();
    app.viewer.requestRender();
  }
  if (w.fabric) app.viewer.setAppearance(store.project.appearance, store.project.fabric, app.layout.cm);
  if (w.scene) applyScene();
  if (w.units) app.editor.needs = true;
  app.editor.needs = true;
  $('#btnUndo').disabled = !store.undoStack.length;
  $('#btnRedo').disabled = !store.redoStack.length;
  if (!w.live) {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(autosave, 1500);
  }
}

async function autosave() {
  try { await putProject({ id: '__autosave', name: store.project.name, updated: Date.now(), projectId: store.projectId, data: store.serialize() }); } catch (e) { console.warn('autosave', e); }
}

// ----------------------------------------------------------------------------------------------- projects
async function loadProjectData(data, projectId = null) {
  store.load(data);
  store.projectId = projectId;
  await migrateProject();
  for (const id of store.assets.keys()) { const im = await loadAssetImage(id); if (im) imageReady.set(id, im); }
  if (store.project.garmentId !== app.g?.id) await setGarment(store.project.garmentId);
  else { applyAppearance(); applyScene(); await repaintNow(); }
  $('#workspace').dataset.view; // keep the current view
  document.querySelectorAll('#unitSeg button').forEach((b) => b.classList.toggle('on', b.dataset.unit === store.project.units));
  updateTitles();
}

async function saveProject({ silent = false } = {}) {
  if (!store.project.name) {
    const name = await askName(store.project.name || tr(app.entry.name));
    if (name === null) return;
    store.project.name = name;
  }
  const id = store.projectId || newId('p');
  store.projectId = id;
  const thumb = app.viewer.renderViews([app.viewer.startView], 360, 300)[0].toDataURL('image/jpeg', 0.82);
  await putProject({ id, name: store.project.name, updated: Date.now(), garment: store.project.garmentId, thumb, data: store.serialize() });
  store.dirty = false;
  updateTitles();
  if (!silent) toast(t('saved'));
}

function askName(value) {
  return new Promise((res) => {
    const m = modal(t('projectName'), { onClose: () => res(null) });
    const inp = h('input.input', { value: value || '', placeholder: t('untitled') });
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') ok.click(); });
    m.body.append(inp);
    const ok = h('button.btn.primary', {}, t('save'));
    ok.onclick = () => { const v = inp.value.trim() || t('untitled'); m.close(); res(v); };
    m.foot.append(ok);
    setTimeout(() => inp.focus(), 50);
  });
}

async function openProjects() {
  const m = modal(t('projects'), { wide: true });
  const grid = h('div.proj-grid');
  const draw = async () => {
    const list = (await listProjects()).filter((p) => p.id !== '__autosave');
    grid.replaceChildren();
    if (!list.length) grid.append(h('div.empty', {}, t('noProjects')));
    for (const p of list) {
      const img = h('img', { src: p.thumb || '', alt: '' });
      img.onclick = async () => { const rec = await getProject(p.id); m.close(); await loadProjectData(rec.data, p.id); };
      const del = h('button.ib', { title: t('delete') }, icon(I.trash, 16));
      del.onclick = async () => { if (await confirmBox(t('confirmDelete'))) { await deleteProject(p.id); draw(); } };
      grid.append(h('div.proj', {}, img, h('div', {}, h('span', { title: p.name }, p.name), h('small.muted', {}, new Date(p.updated).toLocaleDateString()), del)));
    }
  };
  await draw();
  const newBtn = h('button.btn', {}, t('newProject'));
  newBtn.onclick = async () => {
    if (store.dirty && !(await confirmBox(t('confirmNew')))) return;
    m.close();
    const garmentId = store.project.garmentId;
    store.load({ project: { garmentId } });
    const c = app.catalog.find((x) => x.id === garmentId);
    if (c?.material) store.project.appearance.material = c.material;
    applyAppearance();
    store.projectId = null;
    await repaintNow();
    updateTitles();
  };
  const exp = h('button.btn', {}, t('exportProject'));
  exp.onclick = () => saveBlob(new Blob([JSON.stringify(store.serialize())], { type: 'application/json' }), `${(store.project.name || 'flocage').replace(/[^\w-]+/g, '-')}.flocage`);
  const imp = h('button.btn', {}, t('importProject'));
  imp.onclick = () => $('#projectInput').click();
  m.body.prepend(grid);
  m.foot.append(newBtn, imp, exp);
}

// -------------------------------------------------------------------------------------------------- models
function openModels() {
  const m = modal(t('chooseModel'), { wide: true });
  // two categories, opened on the one of the current product
  const cats = [['textile', t('catTextile')], ['object', t('catObject')]], catOf = (c) => c.category || 'textile';
  const grids = Object.fromEntries(cats.map(([k]) => [k, h('div.models')]));
  const show = (k) => { for (const [id, g] of Object.entries(grids)) g.style.display = id === k ? '' : 'none'; m.body.scrollTop = 0; };
  const current = catOf(app.catalog.find((c) => c.id === app.g?.id) || {});
  for (const c of app.catalog) {
    const img = h('img', { src: `${base}garments/thumbs/${c.id}.webp`, alt: '', loading: 'lazy' });
    img.onerror = () => { img.replaceWith(h('div.ph')); };
    const card = h('button.model-card' + (c.id === app.g?.id ? '.on' : ''), {}, img, h('div', {}, h('b', {}, tr(c.name)), h('small', {}, tr(c.cut))));
    card.onclick = async () => {
      m.close();
      if (c.id === app.g.id) return;
      store.checkpoint();
      // each product comes in its own cloth (jersey, piqué, ripstop nylon, canvas, twill)
      if (c.material) store.project.appearance.material = c.material;
      await setGarment(c.id);
      store.emit({ appearance: true, path: 'appearance.material' });
    };
    grids[catOf(c)].append(card);
  }
  m.body.append(seg(cats, current, show, 'cats'), ...Object.values(grids));
  show(current);
}

// --------------------------------------------------------------------------------------------- export menu
function buildExportMenu() {
  const menu = $('#exportMenu');
  const item = (title, sub, fn) => { const b = h('button', {}, h('span', {}, h('b', {}, title), h('small', {}, sub))); b.onclick = () => { menu.classList.remove('open'); fn(); }; return b; };
  // four exports: the 3D file to turn oneself, the turning video, the photos PDF and the Illustrator mockup (project
  // files are in "My projects")
  menu.replaceChildren(
    item(t('exportModel'), t('exportModelSub'), () => exportModel(app, projectSlug(app))),
    item(t('exportVideo'), t('exportVideoSub'), () => exportVideo(app)),
    item(t('exportPhotos'), t('exportPhotosSub'), () => exportPhotos(app)),
    item(t('exportMockup'), t('exportMockupSub'), () => exportMockup(app)),
  );
}

// ------------------------------------------------------------------------------------------------ wiring
function bindUI() {
  // views
  const setView = (v) => {
    $('#workspace').dataset.view = v;
    document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    localStorage.setItem('fs.view', v);
  };
  document.querySelectorAll('#viewSeg button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.v)));
  setView(localStorage.getItem('fs.view') || 'split');
  // mobile
  const ws = $('#workspace');
  ws.classList.add('m-3d');
  document.querySelectorAll('#mobileBar button').forEach((b) => b.addEventListener('click', () => {
    const mv = b.dataset.mv;
    if (mv === 'panel') { $('#sidebar').classList.toggle('open'); b.classList.toggle('on', $('#sidebar').classList.contains('open')); return; }
    ws.classList.toggle('m-pattern', mv === 'pattern'); ws.classList.toggle('m-3d', mv === '3d');
    document.querySelectorAll('#mobileBar button').forEach((x) => { if (x.dataset.mv !== 'panel') x.classList.toggle('on', x === b); });
  }));
  $('#sheetHandle').addEventListener('click', () => { $('#sidebar').classList.remove('open'); document.querySelector('#mobileBar [data-mv=panel]').classList.remove('on'); });
  // theme / lang / help
  document.querySelectorAll('#themeSeg button').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.theme)));
  $('#langSel').addEventListener('change', () => { setLang($('#langSel').value); applyI18n(); buildExportMenu(); store.emit({ lang: true }); app.editor.needs = true; });
  $('#btnHelp').addEventListener('click', () => {
    const m = modal(t('help'));
    m.body.append(h('p', {}, t('helpText')), h('p.muted', {}, t('planUltra')));
  });
  // history / projects / save
  $('#btnUndo').addEventListener('click', () => store.undo());
  $('#btnRedo').addEventListener('click', () => store.redo());
  $('#btnProjects').addEventListener('click', openProjects);
  $('#btnSave').addEventListener('click', () => saveProject());
  $('#btnSnapshot').addEventListener('click', async () => {
    const url = app.viewer.snapshot(2);
    const blob = await (await fetch(url)).blob();
    await saveBlob(blob, `${(store.project.name || 'flocage').replace(/[^\w-]+/g, '-')}-3d.png`);
    toast(t('fileSaved'));
  });
  // export
  buildExportMenu();
  const toggleMenu = (e) => { e.stopPropagation(); $('#exportMenu').classList.toggle('open'); };
  $('#btnExport').addEventListener('click', toggleMenu);
  $('#btnExportMenu').addEventListener('click', toggleMenu);
  document.addEventListener('click', (e) => { if (!e.target.closest('.split-btn')) $('#exportMenu').classList.remove('open'); });
  // pattern pane
  document.querySelectorAll('#sideSeg button').forEach((b) => b.addEventListener('click', () => app.setSide(b.dataset.side)));
  document.querySelectorAll('.toolbar-v [data-tool]').forEach((b) => b.addEventListener('click', () => {
    app.editor.tool = b.dataset.tool;
    document.querySelectorAll('.toolbar-v [data-tool]').forEach((x) => x.classList.toggle('on', x === b));
  }));
  document.querySelectorAll('.toolbar-v [data-act]').forEach((b) => b.addEventListener('click', () => ({ image: app.pickImage, text: app.pickText, shape: app.pickShape })[b.dataset.act](b)));
  document.querySelectorAll('#unitSeg button').forEach((b) => b.addEventListener('click', () => {
    store.project.units = b.dataset.unit;
    document.querySelectorAll('#unitSeg button').forEach((x) => x.classList.toggle('on', x === b));
    store.emit({ units: true });
  }));
  document.querySelectorAll('.zoom-bar [data-z]').forEach((b) => b.addEventListener('click', () => {
    const z = b.dataset.z, E = app.editor;
    if (z === '+') E.zoomAt(1.25, E.W / 2, E.H / 2);
    else if (z === '-') E.zoomAt(0.8, E.W / 2, E.H / 2);
    else if (z === 'fit') E.fit();
    else if (z === 'grid') { E.grid = !E.grid; b.classList.toggle('on', E.grid); E.needs = true; }
  }));
  app.editor.onZoom = (z) => { $('#zoomVal').textContent = Math.round(z * 100) + '%'; };
  app.editor.onEdit = (l) => { store.select([l.id]); document.querySelector('.tabs [data-tab=design]').click(); if (l.type === 'text' && !l.locked) app.editText(l); };
  // 3D pane
  document.querySelectorAll('#camSeg button').forEach((b) => b.addEventListener('click', () => app.viewer.setView(b.dataset.cam)));
  $('#btnResetView').addEventListener('click', () => app.viewer.setView(app.viewer.startView));
  $('#btnTurntable').addEventListener('click', () => { app.viewer.turntable = !app.viewer.turntable; $('#btnTurntable').classList.toggle('on', app.viewer.turntable); if (!app.viewer.turntable) app.viewer.group.rotation.y = 0; app.viewer.requestRender(); });
  $('#btnHanger').addEventListener('click', () => store.set('scene.hanger', !store.project.scene.hanger));
  $('#modelPicker').addEventListener('click', openModels);
  // files
  $('#fileInput').addEventListener('change', async (e) => { await app.addImages(e.target.files); e.target.value = ''; });
  $('#projectInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { const data = JSON.parse(await f.text()); await loadProjectData(data); document.querySelectorAll('.modal-back').forEach((x) => x.remove()); toast(t('done')); } catch (err) { toast(t('error') + ': ' + err.message); }
  });
  // drag & drop images onto the pattern or the 3D view
  const hint = $('#dropHint');
  for (const zone of [$('#patternWrap'), $('#view3d')]) {
    zone.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); hint.classList.add('show'); } });
    zone.addEventListener('dragleave', () => hint.classList.remove('show'));
    zone.addEventListener('drop', async (e) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      hint.classList.remove('show');
      let at = null;
      if (zone.id === 'patternWrap') { const r = app.editor.canvas.getBoundingClientRect(); at = app.editor.screenToPlacement(e.clientX - r.left, e.clientY - r.top); }
      await app.addImages(e.dataTransfer.files, at);
    });
  }
  // paste images
  window.addEventListener('paste', async (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); await app.addImages(files); }
  });
  // keyboard
  window.addEventListener('keydown', (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.querySelector('.modal-back')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? store.redo() : store.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo(); return; }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); app.duplicate(store.selection); return; }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); store.select(store.project.layers.filter((l) => (l.side || 'outside') === app.editor.side).map((l) => l.id)); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { if (store.selection.length) { e.preventDefault(); app.deleteLayers(store.selection); } return; }
    if (e.key === 'Escape') { store.select([]); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key] && store.selection.length) {
      e.preventDefault();
      const step = e.shiftKey ? 1 : 0.1;
      store.checkpoint();
      for (const l of store.selected) { if (l.locked) continue; l.x += arrows[e.key][0] * step; l.y += arrows[e.key][1] * step; }
      store.emit({ layers: true });
    }
  });
  window.addEventListener('beforeunload', () => { autosave(); });
}

// ----------------------------------------------------------------------------------------------------- boot
async function boot() {
  setTheme(localStorage.getItem('fs.theme') || 'dark');
  applyI18n();
  initTips();
  app.viewer = new Viewer3D($('#view3d'));
  app.editor = new PatternEditor($('#patternCanvas'), $('#patternWrap'));
  app.tools = new Tools(app);
  bindUI();
  app.catalog = await fetch(`${base}garments/catalog.json`).then((r) => r.json());
  store.on(onStore);
  // restore the last session
  let restored = false;
  try {
    const rec = await getProject('__autosave');
    if (rec?.data?.project) {
      store.load(rec.data);
      store.projectId = rec.projectId || null;
      await migrateProject();
      for (const id of store.assets.keys()) { const im = await loadAssetImage(id); if (im) imageReady.set(id, im); }
      restored = true;
    }
  } catch (e) { console.warn(e); }
  const params = new URLSearchParams(location.search);
  if (params.get('garment')) {
    store.project.garmentId = params.get('garment');
    const c = app.catalog.find((x) => x.id === store.project.garmentId);
    if (c?.material) store.project.appearance.material = c.material;
  }
  await setGarment(store.project.garmentId || 'tee');
  app.panels = new Panels(app);
  document.querySelectorAll('#unitSeg button').forEach((b) => b.classList.toggle('on', b.dataset.unit === store.project.units));
  $('#btnUndo').disabled = true; $('#btnRedo').disabled = true;
  document.body.classList.add('ready');
  void restored;
}

boot();
