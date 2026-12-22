// Choosing before adding: the shape (small window next to the button) and the text with its font (every font is
// shown on the typed text). The same two choices change a selected item.
import { h, modal, popover } from './ui.js';
import { t } from './i18n.js';
import { FONTS } from './fonts.js';
import { SHAPES } from './layers.js';
import { shapeD } from './svgexport.js';

// the entry of SHAPES a shape layer was made from
export const shapeOf = (l) => SHAPES.find((s) => s.shape === l.shape && !!s.radius === !!l.radius) || SHAPES.find((s) => s.shape === l.shape);

export function shapeGrid(current, onPick) {
  return h('div.shape-grid', {}, SHAPES.map((s) => {
    const W = s.h > 1 ? 26 / s.h : 26, H = W * s.h;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `${(W - 26) / 2} ${(H - 26) / 2} 26 26`);
    svg.innerHTML = `<path d="${shapeD(s.shape, W, H, (s.radius || 0) * Math.min(W, H))}"/>`;
    const b = h('button', { type: 'button', class: s === current ? 'on' : '', 'aria-pressed': String(s === current), 'data-shape': s.id }, svg, h('span', {}, t(s.id)));
    b.addEventListener('click', () => onPick(s));
    return b;
  }));
}

export function pickShape(anchor, onPick) {
  const p = popover(anchor, h('div', {}, h('h4', {}, t('chooseShape')), shapeGrid(null, (s) => { p.close(); onPick(s); })));
}

// onOk(text, family)
export function pickText({ text = '', font = 'Anton', title = t('addText'), ok = t('addToTemplate') }, onOk) {
  const m = modal(title, { wide: true });
  m.el.classList.add('text-pick');
  const ta = h('textarea.input', { rows: 2, value: text, placeholder: t('typeText'), 'aria-label': t('textContent') });
  const add = h('button.btn.primary', { type: 'button' }, ok);
  const cards = FONTS.map((f) => {
    const sample = h('b', { style: { fontFamily: `"${f.family}"` } });
    const b = h('button.font-card', { type: 'button', 'data-font': f.family }, sample, h('small', {}, f.family));
    b.addEventListener('click', () => { font = f.family; refresh(); });
    b.addEventListener('dblclick', () => add.click());
    return { f, b, sample };
  });
  // wide fonts and long texts: smaller letters rather than a cut text
  const fit = () => {
    for (const { sample: s } of cards) s.style.fontSize = '';
    const sizes = cards.map(({ sample: s }) => (s.scrollWidth > s.clientWidth ? Math.max(12, Math.floor((parseFloat(getComputedStyle(s).fontSize) * s.clientWidth) / s.scrollWidth - 0.5)) : 0));
    cards.forEach(({ sample: s }, i) => { if (sizes[i]) s.style.fontSize = sizes[i] + 'px'; });
  };
  const refresh = () => {
    const line = ta.value.split('\n').find((s) => s.trim()) || '';
    for (const c of cards) {
      c.sample.textContent = line || t('yourText');
      c.b.classList.toggle('on', c.f.family === font); c.b.setAttribute('aria-pressed', String(c.f.family === font));
    }
    ta.style.fontFamily = `"${font}"`;
    add.disabled = !line;
    fit();
  };
  ta.addEventListener('input', refresh);
  add.addEventListener('click', () => { m.close(); onOk(ta.value.replace(/\s+$/, ''), font); });
  m.body.append(ta, h('div.sec-h', {}, h('h4', {}, t('chooseFont'))), h('div.font-grid', {}, cards.map((c) => c.b)));
  m.foot.append(add);
  refresh();
  document.fonts.ready.then(fit);
  // on a phone the keyboard would hide the fonts: it opens when the text is touched
  if (matchMedia('(pointer: fine)').matches) { ta.focus(); ta.select(); }
  cards.find((c) => c.f.family === font)?.b.scrollIntoView({ block: 'nearest' });
}
