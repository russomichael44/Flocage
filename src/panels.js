// Sidebar: Design tab (artwork, layers, selected item, fabric, appearance) and Scene tab (backdrop, light, hanger).
import { store } from './state.js';
import { t, tr } from './i18n.js';
import { h, icon, I, slider, toggle, numField, section, seg } from './ui.js';
import { MATERIALS, CLOTHS, FINISHES, swatch } from './fabric.js';
import { hasTrims } from './atlas.js';
import { GOBOS, drawGobo } from './gobos.js';
import { FONTS } from './fonts.js';
import { renderLayer, measureText, invalidateLayer } from './layers.js';
import { fmt } from './pattern2d.js';

export const GARMENT_COLOURS = ['#f6f5f1', '#1c1c1e', '#3a3d42', '#b8b9b6', '#1f2a44', '#2a4fa0', '#9cc3e0', '#2f6b4f', '#6b6a3e', '#d8c8a8', '#8a5a3b', '#5e1f2b', '#b3262d', '#e2672b', '#f2c14e', '#f2b8c6', '#5b3f86'];
const BACKDROP_COLOURS = ['#f4f3f0', '#ffffff', '#ebe6dc', '#d9d3c7', '#cfd8d3', '#d5dce5', '#ead7d0', '#f1e3c6', '#8f9793', '#2b2d30', '#121314'];
const HANGER_COLOURS = ['#f1f1ef', '#1d1d1f', '#c9a27a', '#8a6a4f', '#c0c3c6'];
const UNIT = { mm: 0.1, cm: 1, in: 2.54 };

// ---------------------------------------------------------------------------------------------------------------
// colour swatches with a free picker
function swatches(colours, value, onPick, { onStart } = {}) {
  const el = h('div.swatches');
  const refresh = (v) => { for (const s of el.querySelectorAll('.sw[data-c]')) s.classList.toggle('on', s.dataset.c.toLowerCase() === String(v).toLowerCase()); };
  for (const c of colours) {
    const s = h('button.sw', { 'data-c': c, style: { background: c }, title: c });
    s.addEventListener('click', () => { onStart?.(); onPick(c, true); refresh(c); });
    el.append(s);
  }
  const inp = h('input', { type: 'color', value });
  inp.addEventListener('pointerdown', () => onStart?.());
  inp.addEventListener('click', () => onStart?.());
  inp.addEventListener('input', () => { onPick(inp.value, false); refresh(inp.value); });
  inp.addEventListener('change', () => onPick(inp.value, true));
  el.append(h('label.sw.rainbow', { title: t('colour') }, inp));
  refresh(value);
  return el;
}

function colourInput(value, onInput, onStart) {
  const inp = h('input', { type: 'color', value, style: { width: '38px', height: '30px', border: '0', background: 'none', padding: '0', cursor: 'pointer' } });
  inp.addEventListener('click', () => onStart?.());
  inp.addEventListener('input', () => onInput(inp.value));
  return inp;
}

// gradient editor: stops [{pos, color, sharp}], up to max stops, diamonds set the blend sharpness
export function gradEditor(stops, onChange, { max = 5, sharp = true, onStart } = {}) {
  const wrap = h('div');
  const bar = h('div.grad');
  const picker = h('input', { type: 'color', style: { position: 'absolute', opacity: 0, width: 0, height: 0, pointerEvents: 'none' } });
  let active = 0;
  const sorted = () => stops.slice().sort((a, b) => a.pos - b.pos);
  const paint = () => {
    const s = sorted();
    bar.style.background = `linear-gradient(90deg, ${s.map((x) => `${x.color} ${(x.pos * 100).toFixed(1)}%`).join(', ')})`;
    bar.querySelectorAll('.stop, .dia').forEach((e) => e.remove());
    stops.forEach((st, i) => {
      const m = h('div.stop' + (i === active ? '.on' : ''), { style: { left: st.pos * 100 + '%', background: st.color } });
      m.addEventListener('pointerdown', (e) => {
        e.stopPropagation(); e.preventDefault();
        active = i; onStart?.();
        const r = bar.getBoundingClientRect();
        let moved = false;
        const mv = (ev) => { moved = true; st.pos = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); paint(); onChange(false); };
        const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (!moved) { picker.value = st.color; picker.click(); } onChange(true); paint(); };
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
      });
      m.addEventListener('dblclick', (e) => { e.stopPropagation(); if (stops.length > 2) { onStart?.(); stops.splice(i, 1); active = 0; paint(); onChange(true); } });
      bar.append(m);
    });
    if (sharp) {
      const s2 = sorted();
      for (let i = 0; i < s2.length - 1; i++) {
        const A = s2[i], B = s2[i + 1];
        const d = h('div.dia', { title: 'sharpness', style: { left: ((A.pos + B.pos) / 2) * 100 + '%', opacity: 0.55 + 0.45 * (A.sharp ?? 0.5) } });
        d.addEventListener('pointerdown', (e) => {
          e.stopPropagation(); e.preventDefault(); onStart?.();
          const y0 = e.clientY, s0 = A.sharp ?? 0.5;
          const mv = (ev) => { A.sharp = Math.max(0, Math.min(1, s0 + (y0 - ev.clientY) / 80 + (ev.clientX - e.clientX) / 160)); d.style.opacity = 0.55 + 0.45 * A.sharp; onChange(false); };
          const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); onChange(true); };
          window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
        });
        bar.append(d);
      }
    }
  };
  picker.addEventListener('input', () => { stops[active].color = picker.value; paint(); onChange(false); });
  picker.addEventListener('change', () => onChange(true));
  bar.addEventListener('pointerdown', (e) => {
    if (stops.length >= max) return;
    const r = bar.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const s = sorted();
    let color = s[0].color;
    for (let i = 0; i < s.length - 1; i++) if (pos >= s[i].pos && pos <= s[i + 1].pos) color = s[pos - s[i].pos < s[i + 1].pos - pos ? i : i + 1].color;
    onStart?.();
    stops.push({ pos, color, sharp: 0.5 });
    active = stops.length - 1;
    paint(); onChange(true);
  });
  paint();
  wrap.append(bar, picker);
  return wrap;
}

// ---------------------------------------------------------------------------------------------------------------
export class Panels {
  constructor(app) {
    this.app = app;
    this.design = document.getElementById('tabDesign');
    this.sceneEl = document.getElementById('tabScene');
    this.secs = {};
    for (const k of ['artwork', 'selected', 'fabric', 'appearance']) { this.secs[k] = h('div'); this.design.append(this.secs[k]); }
    for (const k of ['backdrop', 'light', 'hanger']) { this.secs[k] = h('div'); this.sceneEl.append(this.secs[k]); }
    document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
      this.design.classList.toggle('hidden', b.dataset.tab !== 'design');
      this.sceneEl.classList.toggle('hidden', b.dataset.tab !== 'scene');
    }));
    store.on((w) => this.onStore(w));
    this.renderAll();
  }

  renderAll() {
    this.renderArtwork(); this.renderSelected(); this.renderFabric(); this.renderAppearance();
    this.renderBackdrop(); this.renderLight(); this.renderHanger();
  }

  onStore(w) {
    if (w.src === 'panel') { if (w.layers && !w.live) this.renderArtwork(); return; }
    if (w.all || w.garment || w.lang) { this.renderAll(); return; }
    if (w.layers || w.selection) {
      // during a drag only the position and size fields follow; the layer list is rebuilt on release
      if (w.live && this.selFields) { this.selFields(); return; }
      this.renderArtwork();
      this.renderSelected();
    }
    if (w.units) { this.renderSelected(); }
    if (w.fabric) this.renderFabric();
    if (w.appearance) this.renderAppearance();
    if (w.scene) { this.renderBackdrop(); this.renderLight(); this.renderHanger(); }
  }

  // slider bound to a project path, with one undo step per drag
  pslider(label, path, opts = {}) {
    const keys = path.split('.');
    const get = () => keys.reduce((o, k) => o[k], store.project);
    return slider(label, get(), {
      ...opts,
      onChange: (phase) => { if (phase === 'start') store.checkpoint(); },
      onInput: (v) => store.set(path, v, { undo: false, what: { src: 'panel' } }),
    });
  }
  ptoggle(label, path) {
    const keys = path.split('.');
    return toggle(label, keys.reduce((o, k) => o[k], store.project), (v) => store.set(path, v, { what: { src: 'panel' } }));
  }

  // ------------------------------------------------------------------------------------------------- artwork
  renderArtwork() {
    const el = this.secs.artwork;
    const app = this.app;
    const L = store.project.layers;
    const list = h('div.layers');
    if (!L.length) list.append(h('div.empty', {}, t('noLayers')));
    // top of the list = front-most layer
    [...L].reverse().forEach((l) => {
      const thumb = h('div.thumb');
      try {
        const c = renderLayer(l, Math.max(2, 40 / Math.max(l.w, l.h)));
        const tc = document.createElement('canvas');
        const k = 40 / Math.max(c.width, c.height);
        tc.width = Math.max(1, c.width * k); tc.height = Math.max(1, c.height * k);
        tc.getContext('2d').drawImage(c, 0, 0, tc.width, tc.height);
        thumb.append(tc);
        thumb.style.background = luminanceOfLayer(l) > 0.7 ? '#3a3f44' : '#fff';
      } catch { /* not ready */ }
      const pc = app.g?.meta.pieces.find((p) => p.id === l.piece);
      const sub = `${pc ? app.editor.pieceLabel(pc) : ''}${app.g?.meta.faces ? '' : ' · ' + t(l.side === 'inside' ? 'inside' : 'outside')} · ${fmt(l.w, store.project.units)}×${fmt(l.h, store.project.units)} ${store.project.units}`;
      const eye = h('button.ib', { title: t('preview') }, icon(l.visible === false ? I.eyeOff : I.eye, 16));
      eye.addEventListener('click', (e) => { e.stopPropagation(); store.checkpoint(); l.visible = l.visible === false; store.emit({ layers: true }); });
      const lock = h('button.ib', {}, icon(l.locked ? I.lock : I.unlock, 16));
      lock.addEventListener('click', (e) => { e.stopPropagation(); store.checkpoint(); l.locked = !l.locked; store.emit({ layers: true }); });
      const del = h('button.ib', { title: t('delete') }, icon(I.trash, 16));
      del.addEventListener('click', (e) => { e.stopPropagation(); app.deleteLayers([l.id]); });
      const row = h('div.layer' + (store.selection.includes(l.id) ? '.on' : '') + (l.visible === false ? '.hidden-layer' : ''), { draggable: true }, thumb, h('div.info', {}, h('b', {}, l.name || l.type), h('small', {}, sub)), eye, lock, del);
      row.addEventListener('click', (e) => {
        if (e.shiftKey || e.metaKey || e.ctrlKey) store.select(store.selection.includes(l.id) ? store.selection.filter((i) => i !== l.id) : [...store.selection, l.id]);
        else store.select([l.id]);
        if ((l.side || 'outside') !== app.editor.side) app.setSide(l.side || 'outside');
      });
      row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-layer', l.id); row.classList.add('dragging'); });
      row.addEventListener('dragend', () => row.classList.remove('dragging'));
      row.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('text/x-layer')) e.preventDefault(); });
      row.addEventListener('drop', (e) => {
        const id = e.dataTransfer.getData('text/x-layer');
        if (!id || id === l.id) return;
        e.preventDefault();
        store.checkpoint();
        const arr = store.project.layers;
        const from = arr.findIndex((x) => x.id === id);
        const [m] = arr.splice(from, 1);
        const to = arr.findIndex((x) => x.id === l.id);
        arr.splice(to + 1, 0, m); // dropped on a row = just above it in the stack
        store.emit({ layers: true });
      });
      list.append(row);
    });
    const big = (ic, label, fn) => { const b = h('button.big-btn', {}, icon(ic), label); b.addEventListener('click', fn); return b; };
    el.replaceChildren(section(t('artwork'),
      h('div.sub', {}, t('artworkSub')),
      h('div.grid3', {}, big(I.image, t('image'), () => app.pickImage()), big(I.text, t('text'), () => app.addText()), big(I.shape, t('shape'), () => app.addShape())),
      h('div.sec-h', { style: { marginTop: '16px' } }, h('h4', {}, `${t('layers')} (${L.length})`)),
      list));
  }

  // --------------------------------------------------------------------------------------------- selected item
  renderSelected() {
    const el = this.secs.selected;
    this.selFields = null;
    const sel = store.selected;
    if (sel.length !== 1) { el.replaceChildren(); return; }
    const l = sel[0];
    const app = this.app;
    const unit = store.project.units, u = UNIT[unit];
    const edit = (fn, { invalidate = false, live = false } = {}) => { if (!live) store.checkpoint(); fn(); if (invalidate) invalidateLayer(l.id); store.emit({ layers: true, src: 'panel', live }); };
    const startEdit = () => store.checkpoint();
    const liveEdit = (fn) => { fn(); store.emit({ layers: true, src: 'panel', live: true }); };
    const endEdit = () => store.emit({ layers: true, src: 'panel' });
    const fx = numField('X', l.x / u, { step: unit === 'mm' ? 1 : 0.1, onChange: (v) => edit(() => { l.x = v * u; }) });
    const fy = numField('Y', l.y / u, { step: unit === 'mm' ? 1 : 0.1, onChange: (v) => edit(() => { l.y = v * u; }) });
    const fw = numField('W', l.w / u, { step: unit === 'mm' ? 1 : 0.1, onChange: (v) => edit(() => { const r = l.h / l.w; l.w = Math.max(0.3, v * u); if (l.lockRatio !== false) l.h = l.w * r; }) });
    const fh = numField('H', l.h / u, { step: unit === 'mm' ? 1 : 0.1, onChange: (v) => edit(() => { const r = l.w / l.h; l.h = Math.max(0.3, v * u); if (l.lockRatio !== false) l.w = l.h * r; }) });
    const fr = numField('°', l.rot, { step: 1, onChange: (v) => edit(() => { l.rot = v; }) });
    this.selFields = () => {
      fx.input.value = (l.x / u).toFixed(unit === 'mm' ? 0 : 1); fy.input.value = (l.y / u).toFixed(unit === 'mm' ? 0 : 1);
      fw.input.value = (l.w / u).toFixed(unit === 'mm' ? 0 : 1); fh.input.value = (l.h / u).toFixed(unit === 'mm' ? 0 : 1);
      fr.input.value = Math.round(l.rot);
    };
    const pieces = app.g.meta.pieces;
    const pieceSel = h('select.select', {}, pieces.map((p) => h('option', { value: p.id, selected: p.id === l.piece }, app.editor.pieceLabel(p))));
    pieceSel.addEventListener('change', () => edit(() => {
      l.piece = pieceSel.value;
      const area = app.g.meta.places?.[l.piece];
      if (area) { l.x = area.x; l.y = area.y; return; } // print area of that face
      l.x = 0; const pc = pieces.find((p) => p.id === l.piece); l.y = Math.min(l.y, (pc.bbox[3] - pc.bbox[1]) * 0.5);
    }));
    const sideSeg = seg([['outside', t('outside')], ['inside', t('inside')]], l.side || 'outside', (v) => { edit(() => { l.side = v; }); app.setSide(v); });
    const act = (ic, label, fn) => { const b = h('button.chip', {}, icon(ic, 15), label); b.addEventListener('click', fn); return b; };
    const actions = h('div.chips', { style: { marginTop: '10px' } },
      act(I.center, t('centerH'), () => edit(() => app.editor.centre(l))),
      act(I.flip, t('flipH'), () => edit(() => { l.flip = !l.flip; }, { invalidate: true })),
      act(I.copy, t('duplicate'), () => app.duplicate([l.id])),
      act(I.up, t('bringFront'), () => edit(() => { const a = store.project.layers; a.splice(a.indexOf(l), 1); a.push(l); })),
      act(I.down, t('sendBack'), () => edit(() => { const a = store.project.layers; a.splice(a.indexOf(l), 1); a.unshift(l); })),
      act(I.trash, t('delete'), () => app.deleteLayers([l.id])),
    );
    const parts = [
      h('div.row', {}, h('label', {}, t('position') + ` (${unit})`)),
      h('div.grid2', {}, fx, fy),
      h('div.muted', { style: { fontSize: '11px', margin: '4px 0 8px' } }, `X ${t('fromCenter')} · Y ${t('fromTop')}`),
      h('div.row', {}, h('label', {}, t('size') + ` (${unit})`)),
      h('div.grid2', {}, fw, fh),
      toggle(t('lockRatio'), l.lockRatio !== false, (v) => { l.lockRatio = v; }),
      h('div.grid2', {}, fr, h('div')),
      slider(t('opacity'), l.opacity ?? 1, { onChange: (p) => { if (p === 'start') startEdit(); else endEdit(); }, onInput: (v) => liveEdit(() => { l.opacity = v; }), fmt: (v) => Math.round(v * 100) + '%' }),
      ...(app.g.meta.faces ? [] : [h('div.row', {}, h('label', {}, t('outside') + ' / ' + t('inside')), sideSeg)]),
      ...(pieces.length > 1 ? [h('div.row', {}, pieceSel)] : []),
      ...(app.g.meta.rigid && !app.g.meta.seams.length ? [] : [toggle(t(app.g.meta.rigid ? 'wrapAround' : 'wrap'), !!l.wrap, (v) => edit(() => { l.wrap = v; }))]),
      actions,
    ];
    if (l.type === 'image') parts.push(this.imageTools(l, edit, startEdit, liveEdit, endEdit));
    if (l.type === 'text') parts.push(this.textTools(l, edit, startEdit, liveEdit, endEdit));
    if (l.type === 'shape') parts.push(this.shapeTools(l, edit, startEdit, liveEdit, endEdit));
    el.replaceChildren(section(t('selected') + ' · ' + (l.name || l.type), ...parts));
  }

  imageTools(l, edit, startEdit, liveEdit, endEdit) {
    const app = this.app;
    const tool = (ic, label, fn) => { const b = h('button.chip', {}, icon(ic, 15), label); b.addEventListener('click', fn); return b; };
    const rc = l.recolor || (l.recolor = { hue: 0, sat: 1, fill: null });
    const fillRow = h('div.row', {}, h('label', {}, t('fill')),
      toggleInline(!!rc.fill, (v) => edit(() => { rc.fill = v ? (rc.fill || '#ffffff') : null; }, { invalidate: true })),
      colourInput(rc.fill || '#ffffff', (c) => { rc.fill = c; invalidateLayer(l.id); liveEdit(() => {}); }, startEdit));
    return h('div', { style: { marginTop: '14px' } },
      h('div.chips', {},
        tool(I.crop, t('crop'), () => app.tools.crop(l)),
        tool(I.trim, t('trim'), () => app.tools.trim(l)),
        !l.vector && tool(I.eraser, t('removeBg'), () => app.tools.removeBg(l)),
        tool(I.dots, t('halftone'), () => app.tools.halftone(l)),
        tool(I.vector, t('vectorize'), () => app.tools.vectorize(l)),
        tool(I.zoom, t('upscale'), () => app.tools.upscale(l)),
      ),
      h('div.sec-h', { style: { marginTop: '14px' } }, h('h4', {}, t('recolour'))),
      slider(t('hue'), rc.hue || 0, { min: -180, max: 180, step: 1, fmt: (v) => Math.round(v) + '°', onChange: (p) => { if (p === 'start') startEdit(); else endEdit(); }, onInput: (v) => { rc.hue = v; invalidateLayer(l.id); liveEdit(() => {}); } }),
      slider(t('saturation'), rc.sat ?? 1, { min: 0, max: 2, step: 0.01, fmt: (v) => Math.round(v * 100) + '%', onChange: (p) => { if (p === 'start') startEdit(); else endEdit(); }, onInput: (v) => { rc.sat = v; invalidateLayer(l.id); liveEdit(() => {}); } }),
      fillRow,
      this.dpiInfo(l),
    );
  }

  dpiInfo(l) {
    if (l.type !== 'image' || l.vector) return h('div');
    const dpi = Math.round((l.natW * ((l.crop?.x1 ?? 1) - (l.crop?.x0 ?? 0))) / (l.w / 2.54));
    const ok = dpi >= 150;
    return h('div.dpi-item', { style: { marginTop: '10px' } }, h('span', {}, `${dpi} DPI`), h('span', { class: ok ? 'ok' : 'bad' }, ok ? t('okDpi') : t('lowDpi')));
  }

  fillTools(l, edit, startEdit, liveEdit, endEdit, allowNone) {
    const modes = [['solid', t('solid')], ['gradient', t('gradient')]];
    if (allowNone) modes.push(['none', t('none')]);
    const body = h('div');
    const draw = () => {
      body.replaceChildren();
      if (l.fillMode === 'gradient') {
        body.append(gradEditor(l.stops, (final) => { invalidateLayer(l.id); if (final) endEdit(); else liveEdit(() => {}); }, { max: 5, sharp: false, onStart: startEdit }));
        body.append(slider(t('angle'), l.gradAngle ?? 90, { min: 0, max: 360, step: 1, fmt: (v) => Math.round(v) + '°', onChange: (p) => { if (p === 'start') startEdit(); else endEdit(); }, onInput: (v) => { l.gradAngle = v; invalidateLayer(l.id); liveEdit(() => {}); } }));
        body.append(h('div.row', {}, h('label', {}, t('style')), seg([['linear', 'Linear'], ['radial', 'Radial']], l.gradType || 'linear', (v) => edit(() => { l.gradType = v; }, { invalidate: true }))));
      } else if (l.fillMode !== 'none') {
        body.append(swatches(['#ffffff', '#111111', '#f2c14e', '#e4572e', '#2a4fa0', '#2f6b4f', '#b3262d', '#f2b8c6', '#9cc3e0', '#d8c8a8'], l.color, (c, final) => { l.color = c; invalidateLayer(l.id); if (final) endEdit(); else liveEdit(() => {}); }, { onStart: startEdit }));
      }
    };
    draw();
    return h('div', {},
      h('div.row', {}, h('label', {}, t('colourFill')), seg(modes, l.fillMode || 'solid', (v) => { edit(() => { l.fillMode = v; }, { invalidate: true }); draw(); })),
      body);
  }

  strokeTools(l, edit, startEdit, liveEdit, endEdit, maxW) {
    return h('div', {},
      h('div.row', {}, h('label', {}, t('stroke')), colourInput(l.strokeColor || '#000000', (c) => { l.strokeColor = c; invalidateLayer(l.id); liveEdit(() => {}); }, startEdit)),
      slider(t('strokeWidth'), l.strokeWidth || 0, { min: 0, max: maxW, step: maxW / 100, fmt: (v) => (+v).toFixed(maxW > 5 ? 0 : 2), onChange: (p) => { if (p === 'start') startEdit(); else endEdit(); }, onInput: (v) => { l.strokeWidth = v; invalidateLayer(l.id); this.refit(l); liveEdit(() => {}); } }),
    );
  }

  // keep the text box proportions when its content changes (width stays)
  refit(l) {
    if (l.type !== 'text') return;
    const m = measureText(l);
    const pad = (l.strokeWidth || 0) * 2;
    l.h = (l.w * (m.h + pad)) / (m.w + pad);
  }

  textTools(l, edit, startEdit, liveEdit, endEdit) {
    const app = this.app;
    const ta = h('textarea.input', { rows: 2, value: l.text });
    ta.addEventListener('focus', startEdit);
    ta.addEventListener('keydown', (e) => e.stopPropagation());
    ta.addEventListener('input', () => { l.text = ta.value; l.name = ta.value.split('\n')[0].slice(0, 30) || 'text'; invalidateLayer(l.id); this.refit(l); liveEdit(() => {}); });
    ta.addEventListener('change', endEdit);
    const fontSel = h('select.select', { style: { flex: 1 } }, FONTS.map((f) => h('option', { value: f.family, selected: f.family === l.font, style: { fontFamily: `"${f.family}"` } }, f.family)));
    const weights = () => (FONTS.find((f) => f.family === l.font)?.weights || [400]);
    const wSel = h('select.select', { style: { minWidth: '80px' } }, weights().map((w) => h('option', { value: w, selected: w === l.weight }, w)));
    fontSel.addEventListener('change', async () => {
      store.checkpoint();
      l.font = fontSel.value;
      if (!weights().includes(l.weight)) l.weight = weights()[0];
      await app.loadFont(l.font, l.weight);
      invalidateLayer(l.id); this.refit(l);
      store.emit({ layers: true, src: 'panel' });
      this.renderSelected();
    });
    wSel.addEventListener('change', async () => { store.checkpoint(); l.weight = +wSel.value; await app.loadFont(l.font, l.weight); invalidateLayer(l.id); this.refit(l); store.emit({ layers: true, src: 'panel' }); });
    return h('div', { style: { marginTop: '14px' } },
      h('div.sec-h', {}, h('h4', {}, t('textContent'))),
      ta,
      h('div.row', {}, fontSel, wSel),
      this.fillTools(l, edit, startEdit, liveEdit, endEdit, false),
      slider(t('letterSpacing'), l.spacing || 0, { min: -0.1, max: 0.6, step: 0.005, onChange: (p) => { if (p === 'start') startEdit(); else endEdit(); }, onInput: (v) => { l.spacing = v; invalidateLayer(l.id); this.refit(l); liveEdit(() => {}); } }),
      slider(t('lineHeight'), l.lineHeight || 1.1, { min: 0.7, max: 2, step: 0.01, onChange: (p) => { if (p === 'start') startEdit(); else endEdit(); }, onInput: (v) => { l.lineHeight = v; invalidateLayer(l.id); this.refit(l); liveEdit(() => {}); } }),
      h('div.row', {}, h('label', {}, t('align')), seg([['left', '⟸'], ['center', '≡'], ['right', '⟹']], l.align || 'center', (v) => edit(() => { l.align = v; }, { invalidate: true }))),
      this.strokeTools(l, edit, startEdit, liveEdit, endEdit, 12),
    );
  }

  shapeTools(l, edit, startEdit, liveEdit, endEdit) {
    const shapes = ['rect', 'ellipse', 'triangle', 'star', 'heart', 'line'];
    const chips = h('div.chips', {}, shapes.map((s) => {
      const b = h('button.chip' + (l.shape === s ? '.on' : ''), {}, t(s));
      b.addEventListener('click', () => { edit(() => { l.shape = s; l.name = s; if (s === 'line') l.h = Math.min(l.h, 2); }, { invalidate: true }); this.renderSelected(); });
      return b;
    }));
    const parts = [h('div.sec-h', { style: { marginTop: '14px' } }, h('h4', {}, t('shape'))), chips, this.fillTools(l, edit, startEdit, liveEdit, endEdit, true), this.strokeTools(l, edit, startEdit, liveEdit, endEdit, 3)];
    if (l.shape === 'rect') parts.push(slider(t('cornerRadius'), l.radius || 0, { min: 0, max: 10, step: 0.1, fmt: (v) => (+v).toFixed(1), onChange: (p) => { if (p === 'start') startEdit(); else endEdit(); }, onInput: (v) => { l.radius = v; invalidateLayer(l.id); liveEdit(() => {}); } }));
    return h('div', {}, ...parts);
  }

  // ---------------------------------------------------------------------------------------------------- fabric
  renderFabric() {
    const el = this.secs.fabric;
    const f = store.project.fabric;
    const set = (fn, final) => { fn(); store.emit({ fabric: true, src: 'panel', live: !final }); };
    const body = h('div');
    if (f.mode === 'gradient') {
      body.append(gradEditor(f.stops, (final) => set(() => {}, final), { max: 5, sharp: true, onStart: () => store.checkpoint() }), h('div.muted', { style: { fontSize: '11px' } }, t('gradientHelp')));
    } else {
      body.append(swatches(GARMENT_COLOURS, f.color, (c, final) => set(() => { f.color = c; }, final), { onStart: () => store.checkpoint() }));
    }
    const meta = this.app.g?.meta;
    const trims = meta && hasTrims(meta) ? h('div', {},
      toggle(t(meta.rigid ? 'innerColour' : 'trims'), f.trims, (v) => { store.checkpoint(); set(() => { f.trims = v; }, true); this.renderFabric(); }),
      f.trims ? swatches(GARMENT_COLOURS, f.trimColor, (c, final) => set(() => { f.trimColor = c; }, final), { onStart: () => store.checkpoint() }) : null) : null;
    el.replaceChildren(section(t(meta?.rigid ? 'objectColour' : 'fabric'),
      h('div.row', {}, h('label', {}, t('colour')), seg([['solid', t('solid')], ['gradient', t('gradient')]], f.mode, (v) => {
        store.checkpoint();
        if (v === 'gradient' && f.mode !== 'gradient') { f.stops = [{ pos: 0, color: f.color, sharp: 0.5 }, { pos: 1, color: f.stops?.[1]?.color && f.stops[1].color !== f.color ? f.stops[1].color : '#e9efe9', sharp: 0.5 }]; }
        f.mode = v;
        store.emit({ fabric: true });
      })),
      body, trims));
  }

  renderAppearance() {
    const el = this.secs.appearance;
    const a = store.project.appearance;
    const grid = h('div.mat-grid');
    const meta = this.app.g?.meta, rigid = !!meta?.rigid;
    for (const k of (rigid && FINISHES[meta.kind]) || CLOTHS) {
      const b = h('button.mat' + (a.material === k ? '.on' : ''), {}, swatch(k, '#cfd3d6', 120), h('span', {}, t('mats.' + k)));
      b.addEventListener('click', () => store.set('appearance.material', k));
      grid.append(b);
    }
    el.replaceChildren(section(t('appearance'),
      h('div.row', {}, h('label', {}, t('material'))), grid,
      this.ptoggle(t(rigid ? 'softShadows' : 'foldShadows'), 'appearance.ao'),
      // a mug has no folds and no knit
      ...(rigid ? [] : [
        this.ptoggle(t('fabricWrinkles'), 'appearance.wrinklesOn'),
        this.pslider(t('wrinkles'), 'appearance.wrinkles', { fmt: (v) => Math.round(v * 200) + '%' }),
        this.pslider(t('texture'), 'appearance.texture', { fmt: (v) => Math.round(v * 200) + '%' }),
        this.pslider(t('knitSize'), 'appearance.knit', { min: 1, max: 6, step: 0.1, fmt: (v) => '×' + (+v).toFixed(1) }),
      ]),
      this.pslider(t('brightness'), 'appearance.brightness', { min: 0.5, max: 1.5, fmt: (v) => Math.round(v * 100) + '%' }),
      this.pslider(t('contrast'), 'appearance.contrast', { min: 0.5, max: 1.5, fmt: (v) => Math.round(v * 100) + '%' }),
    ));
  }

  // ----------------------------------------------------------------------------------------------------- scene
  renderBackdrop() {
    const el = this.secs.backdrop;
    const sc = store.project.scene;
    const grid = h('div.gobo-grid');
    for (const g of GOBOS) {
      const c = document.createElement('canvas');
      c.width = 120; c.height = 90;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#e9e7e2'; ctx.fillRect(0, 0, 120, 90);
      if (g !== 'none') {
        const gc = drawGobo(g, 256);
        ctx.globalCompositeOperation = 'multiply';
        ctx.drawImage(gc, 0, 0, 256, 256, -10, -25, 140, 140);
      }
      const b = h('button.gobo' + (sc.gobo === g ? '.on' : ''), {}, c, h('span', {}, t('gobos.' + g)));
      b.addEventListener('click', () => store.set('scene.gobo', g));
      grid.append(b);
    }
    el.replaceChildren(
      section(t('backdropColour'), swatches(BACKDROP_COLOURS, sc.bg, (c, final) => store.set('scene.bg', c, { undo: false, what: { src: final ? undefined : 'panel' } }), { onStart: () => store.checkpoint() })),
      section(t('backdropLight'), grid,
        this.ptoggle(t('invertLight'), 'scene.invert'),
        this.pslider(t('backdropBrightness'), 'scene.bgBright', { min: 0.5, max: 1.5, fmt: (v) => Math.round(v * 100) + '%' }),
        this.pslider(t('backdropContrast'), 'scene.bgContrast', { min: 0, max: 2, fmt: (v) => Math.round(v * 100) + '%' })),
    );
  }

  renderLight() {
    this.secs.light.replaceChildren(section(t('keyLight'),
      this.pslider(t('lightAngle'), 'scene.lightAngle', { min: -90, max: 90, step: 1, fmt: (v) => Math.round(v) + '°' }),
      this.pslider(t('lightHeight'), 'scene.lightHeight', { min: 5, max: 85, step: 1, fmt: (v) => Math.round(v) + '°' }),
      this.pslider(t('lightIntensity'), 'scene.lightIntensity', { min: 0, max: 2, fmt: (v) => Math.round(v * 100) + '%' }),
      this.pslider(t('ambient'), 'scene.ambient', { min: 0.2, max: 2, fmt: (v) => Math.round(v * 100) + '%' }),
      this.pslider(t('shadowBackdrop'), 'scene.shadow', { min: 0, max: 1, fmt: (v) => Math.round(v * 100) + '%' }),
      this.pslider(t('cameraFov'), 'scene.fov', { min: 15, max: 50, step: 1, fmt: (v) => Math.round(18 / Math.tan((v * Math.PI) / 360)) + ' mm' }),
    ));
  }

  renderHanger() {
    const sc = store.project.scene;
    const has = !!this.app.g?.meta.hanger;
    if (!has) { this.secs.hanger.replaceChildren(); return; }
    this.secs.hanger.replaceChildren(section(t('hanger'),
      this.ptoggle(t('showHanger'), 'scene.hanger'),
      h('div.row', {}, h('label', {}, t('hangerColour'))),
      swatches(HANGER_COLOURS, sc.hangerColor, (c) => store.set('scene.hangerColor', c, { undo: false }), { onStart: () => store.checkpoint() }),
    ));
  }
}

function toggleInline(checked, onChange) {
  const inp = h('input', { type: 'checkbox', checked });
  inp.addEventListener('change', () => onChange(inp.checked));
  return h('label.toggle', {}, inp, h('i'));
}

function luminanceOfLayer(l) {
  const c = l.type === 'image' ? (l.recolor?.fill || null) : l.fillMode === 'none' ? l.strokeColor : l.color;
  if (!c) return 0.3;
  const n = parseInt(c.slice(1), 16);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}
