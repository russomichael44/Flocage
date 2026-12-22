// Small DOM helpers: element builder, form rows, modals, toast, tooltips.
import { t } from './i18n.js';

export function h(tag, attrs = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value' && name === 'textarea') el.value = v; // not an attribute there
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

export const icon = (paths, size = 18) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size);
  s.innerHTML = paths;
  return s;
};
export const I = {
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3 3.8M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 4.4-1"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  flip: '<path d="M12 3v18M8 7 3 12l5 5M16 7l5 5-5 5"/>',
  center: '<path d="M12 3v18M7 8h10v8H7z"/>',
  crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/>',
  dots: '<circle cx="6" cy="6" r="1.6"/><circle cx="14" cy="6" r="2.4"/><circle cx="6" cy="14" r="2.4"/><circle cx="14" cy="14" r="3.2"/><circle cx="20" cy="20" r="1.5"/>',
  vector: '<path d="M4 20 20 4M4 20h5M4 20v-5"/><circle cx="20" cy="4" r="2"/><circle cx="4" cy="20" r="2"/>',
  zoom: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4M11 8v6M8 11h6"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  shape: '<rect x="4" y="4" width="16" height="16" rx="1.5"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.6-.9 1.2-1.8-.5-1-.1-2.2 1.2-2.2H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  trim: '<path d="M4 4h4M4 4v4M20 4h-4M20 4v4M4 20h4M4 20v-4M20 20h-4M20 20v-4"/><rect x="8" y="8" width="8" height="8"/>',
  eraser: '<path d="m7 21-4-4a1.5 1.5 0 0 1 0-2.1L13.4 4.5a1.5 1.5 0 0 1 2.1 0l4.9 4.9a1.5 1.5 0 0 1 0 2.1L11 21H7z"/><path d="M21 21H11M8.5 9.5l6 6"/>',
};

export function slider(label, value, { min = 0, max = 1, step = 0.01, fmt = (v) => (+v).toFixed(2), onInput, onChange } = {}) {
  const val = h('span.val', {}, fmt(value));
  const inp = h('input', { type: 'range', min, max, step, value });
  inp.addEventListener('pointerdown', () => onChange?.('start'));
  inp.addEventListener('input', () => { val.textContent = fmt(inp.value); onInput?.(+inp.value); });
  inp.addEventListener('change', () => onChange?.('end', +inp.value));
  const row = h('div.row.slider', {}, h('label', {}, label), inp, val);
  row.set = (v) => { inp.value = v; val.textContent = fmt(v); };
  return row;
}

export function toggle(label, checked, onChange) {
  const inp = h('input', { type: 'checkbox', checked });
  inp.addEventListener('change', () => onChange(inp.checked));
  return h('div.row', {}, h('label', {}, label), h('label.toggle', {}, inp, h('i')));
}

export function numField(prefix, value, { step = 0.1, onChange, suffix } = {}) {
  const inp = h('input', { type: 'number', step, value: (+value).toFixed(step < 1 ? 1 : 0) });
  inp.addEventListener('change', () => onChange?.(parseFloat(inp.value)));
  inp.addEventListener('keydown', (e) => e.stopPropagation());
  const f = h('label.field', {}, prefix ? h('span', {}, prefix) : null, inp, suffix ? h('span', {}, suffix) : null);
  f.input = inp;
  return f;
}

export function section(title, ...kids) {
  return h('div.sec', {}, h('div.sec-h', {}, h('h4', {}, title)), ...kids);
}

export function seg(options, value, onChange, cls = 'small') {
  const el = h('div.seg.' + cls);
  for (const [v, label] of options) {
    const b = h('button', { class: v === value ? 'on' : '' }, label);
    b.addEventListener('click', () => { for (const x of el.children) x.classList.remove('on'); b.classList.add('on'); onChange(v); });
    el.append(b);
  }
  return el;
}

// modal: returns { el, body, foot, close }
export function modal(title, { wide = false, onClose } = {}) {
  const root = document.getElementById('modalRoot');
  const body = h('div.modal-b');
  const foot = h('div.modal-f');
  const closeBtn = h('button.ib', { title: t('close') }, icon(I.close));
  const box = h('div.modal' + (wide ? '.wide' : ''), {}, h('div.modal-h', {}, h('h3', {}, title), closeBtn), body, foot);
  const back = h('div.modal-back', {}, box);
  const close = () => { back.remove(); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  closeBtn.addEventListener('click', close);
  back.addEventListener('pointerdown', (e) => { if (e.target === back) back.dataset.down = '1'; });
  back.addEventListener('click', (e) => { if (e.target === back && back.dataset.down) close(); delete back.dataset.down; });
  root.append(back);
  return { el: box, body, foot, close };
}

// small window next to a button; closed by a choice, a click elsewhere, Escape or the same button
let popped = null;
export function popover(anchor, content) {
  if (popped) { const same = popped.anchor === anchor; popped.close(); if (same) return { close() {} }; }
  const box = h('div.popover', { role: 'dialog' }, content);
  document.body.append(box);
  // beside the button when there is room, else under it, else over it
  const a = anchor.getBoundingClientRect(), w = box.offsetWidth, hh = box.offsetHeight, gap = 10, m = 8;
  let x = a.right + gap, y = a.top;
  if (x + w > innerWidth - m) { x = a.left + a.width / 2 - w / 2; y = a.bottom + gap + hh <= innerHeight - m ? a.bottom + gap : a.top - gap - hh; }
  box.style.left = Math.max(m, Math.min(x, innerWidth - m - w)) + 'px';
  box.style.top = Math.max(m, Math.min(y, innerHeight - m - hh)) + 'px';
  const out = (e) => { if (!box.contains(e.target) && !anchor.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); anchor.focus(); } };
  function close() { box.remove(); popped = null; document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', esc, true); removeEventListener('resize', close); }
  document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', esc, true); addEventListener('resize', close);
  popped = { anchor, close };
  return popped;
}

export function confirmBox(text) {
  return new Promise((res) => {
    const m = modal(t('appName'), { onClose: () => res(false) });
    m.body.append(h('p', {}, text));
    const ok = h('button.btn.primary', {}, 'OK');
    const no = h('button.btn', {}, t('cancel'));
    ok.onclick = () => { res(true); m.close(); };
    no.onclick = () => { res(false); m.close(); };
    m.foot.append(no, ok);
  });
}

let toastTimer;
export function toast(msg, ms = 2600) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

export function initTips() {
  const tip = document.getElementById('tip');
  let cur = null;
  document.addEventListener('pointerover', (e) => {
    const el = e.target.closest?.('[data-tip]');
    if (!el || e.pointerType === 'touch') { tip.classList.remove('show'); cur = null; return; }
    if (el === cur) return;
    cur = el;
    tip.textContent = t(el.dataset.tip);
    const r = el.getBoundingClientRect();
    tip.classList.add('show');
    const tw = tip.offsetWidth;
    let x = r.left + r.width / 2 - tw / 2;
    x = Math.max(6, Math.min(window.innerWidth - tw - 6, x));
    const y = r.bottom + 6 + 24 > window.innerHeight ? r.top - 28 : r.bottom + 6;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });
  document.addEventListener('pointerdown', () => tip.classList.remove('show'));
}

export function progressBar() {
  const i = h('i');
  const el = h('div.progress', {}, i);
  el.set = (f) => { i.style.width = Math.round(Math.max(0, Math.min(1, f)) * 100) + '%'; };
  return el;
}
