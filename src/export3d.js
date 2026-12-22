// "3D file" export: a single HTML file holding the product as shown in the app (shape, colours, artwork, light) and
// the small 3D viewer of src/share/viewer.js. It opens in a browser with a double click, works without internet, and
// the product is turned with the mouse or the finger.
import { store } from './state.js';
import { t, tr, getLang } from './i18n.js';
import { h, modal, toast } from './ui.js';
import { saveBlob } from './platform.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const base = import.meta.env?.BASE_URL ?? './';
const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
const fileUrl = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u); return r.blob(); }).then(toDataUrl);

const CSS = `
*{box-sizing:border-box}html,body{height:100%;margin:0;background:#f4f3f0;color:#1d2023;font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;overflow:hidden}
#view{position:fixed;inset:0;cursor:grab;touch-action:none}#view:active{cursor:grabbing}#view canvas{display:block;touch-action:none}
#poster{position:fixed;inset:0;width:100%;height:100%;object-fit:contain;transition:opacity .4s}.ready #poster{opacity:0;pointer-events:none}
header{position:fixed;left:16px;top:16px;display:flex;gap:12px;align-items:center;pointer-events:none;max-width:calc(100% - 32px)}
header img{width:52px;height:52px}header b{display:block;font-size:16px;overflow-wrap:anywhere}header span{color:#5b6167;font-size:13px}
#msg,#hint{position:fixed;left:50%;bottom:92px;transform:translateX(-50%);background:rgba(29,32,35,.82);color:#fff;border-radius:18px;padding:9px 16px;font-size:14px;text-align:center;width:max-content;max-width:calc(100% - 32px);pointer-events:none;transition:opacity .4s}
#hint,.ready #msg{opacity:0}.ready #hint{opacity:1}.ready #view.used~#hint{opacity:0}
nav{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);display:flex;gap:4px;padding:5px;border-radius:14px;background:rgba(255,255,255,.92);box-shadow:0 4px 22px rgba(0,0,0,.16);opacity:0;transition:opacity .4s;max-width:calc(100% - 16px)}
.ready nav{opacity:1}nav button{border:0;background:none;font:inherit;font-size:14px;color:inherit;height:44px;min-width:44px;padding:0 13px;border-radius:10px;cursor:pointer;white-space:nowrap}
nav button:hover{background:#ecebe7}nav button[aria-pressed=true]{background:#1d2023;color:#fff}nav button:focus-visible{outline:2px solid #2f8f62}
nav svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;vertical-align:middle}
@media (max-width:480px){nav button{padding:0 10px}}`;

// everything the page needs, as one HTML text
export async function modelHtml(app) {
  const { default: code } = await import('virtual:share-viewer');
  const p = store.project, meta = app.g.meta, P = app.painter, id = app.g.id;
  const bin = await fileUrl(`${base}garments/${id}.bin`);
  const logo = await fileUrl(`${base}brand/pano-logo.png`).catch(() => null);
  const poster = app.viewer.renderViews([app.viewer.startView], 900, 900)[0].toDataURL('image/jpeg', 0.85);
  const clean = await fetch(`${base}garments/${id}.json`).then((r) => r.json());
  const data = {
    meta: clean, bin: bin.slice(bin.indexOf(',') + 1),
    outside: P.outside.toDataURL('image/jpeg', 0.93), inside: P.inside.toDataURL('image/jpeg', 0.88), rough: P.rough.toDataURL('image/png'),
    appearance: p.appearance, fabric: p.fabric, scene: p.scene,
    text: { loading: t('file3dLoading'), error: t('file3dError') },
  };
  const name = p.name || tr(app.entry.name), sub = p.name ? tr(app.entry.name) : tr(app.entry.cut);
  const views = meta.views?.buttons || ['front', 'back', 'side'];
  const label = (v) => (meta.views?.labels?.[v] ? tr(meta.views.labels[v]) : t(v));
  return `<!doctype html>
<html lang="${getLang()}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(name)} · 3D</title>
<style>${CSS}</style>
</head>
<body>
<img id="poster" src="${poster}" alt="${esc(name)}">
<div id="view"></div>
<header>${logo ? `<img src="${logo}" alt="PANO">` : ''}<div><b>${esc(name)}</b><span>${esc(sub)}</span></div></header>
<div id="msg" role="status">${esc(t('file3dOpen'))}</div>
<div id="hint">${esc(t('file3dHint'))}</div>
<nav>${views.map((v) => `<button data-view="${v}">${esc(label(v))}</button>`).join('')}<button id="auto" aria-pressed="false" title="${esc(t('file3dAuto'))}" aria-label="${esc(t('file3dAuto'))}"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></button><button id="full" title="${esc(t('file3dFull'))}" aria-label="${esc(t('file3dFull'))}"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button></nav>
<script id="data" type="application/json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
<script>${code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')}</script>
</body>
</html>
`;
}

export function exportModel(app, slug) {
  const m = modal(t('exportModel'), { wide: true });
  const shot = app.viewer.renderViews([app.viewer.startView], 640, 560)[0];
  const info = h('div.muted', { style: { marginTop: '12px' } });
  const save = h('button.btn.primary', {}, t('file3dSave'));
  m.body.append(h('div.render-cols', {},
    h('div.render-preview', {}, h('img', { src: shot.toDataURL('image/jpeg', 0.9), alt: '' })),
    h('div', {}, h('p', { style: { marginTop: 0, lineHeight: '1.5' } }, t('file3dHelp')), h('p.muted', { style: { lineHeight: '1.5' } }, t('file3dHelp2')), info)));
  save.onclick = async () => {
    save.disabled = true; info.textContent = t('working');
    try {
      await new Promise((r) => setTimeout(r, 30));
      const blob = new Blob([await modelHtml(app)], { type: 'text/html' });
      await saveBlob(blob, `${slug}-3d.html`);
      info.textContent = `${t('done')} · ${(blob.size / 1048576).toFixed(1).replace('.', getLang() === 'fr' ? ',' : '.')} ${getLang() === 'fr' ? 'Mo' : 'MB'}`;
      toast(t('fileSaved'));
    } catch (e) { console.error(e); toast(t('error') + ': ' + e.message); info.textContent = String(e.message || e); }
    save.disabled = false;
  };
  m.foot.append(save);
}
