// The page inside a "3D file" (src/export3d.js): one product, already printed, that anybody can turn and zoom in a
// browser, without the app and without internet. Same 3D view as the app; the product turns, the light stays.
import { Viewer3D } from '../viewer3d.js';
import { parseGarment, atlasLayout, GarmentGeometry } from '../garment.js';

const $ = (s) => document.querySelector(s);
const D = JSON.parse($('#data').textContent);

const bytes = (b64) => { const s = atob(b64), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a.buffer; };
// textures as canvases, halved on phones and on small graphics cards
async function canvasOf(url, max) {
  const im = new Image();
  await new Promise((res, rej) => { im.onload = res; im.onerror = () => rej(new Error('image')); im.src = url; });
  const k = Math.min(1, max / im.naturalWidth), c = document.createElement('canvas');
  c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return c;
}

async function start() {
  const box = $('#view'), v = new Viewer3D(box);
  const small = matchMedia('(max-width: 900px)').matches || /Android|iPhone|iPad/i.test(navigator.userAgent);
  const max = Math.min(small ? 2048 : 4096, v.renderer.capabilities.maxTextureSize);
  v.margin = 1.14;
  const g = parseGarment(D.meta.id, D.meta, bytes(D.bin)), layout = atlasLayout(g.meta, 4096), geom = new GarmentGeometry(g, layout);
  v.setGarment(geom, g.meta);
  const [out, ins, rough] = await Promise.all([canvasOf(D.outside, max), canvasOf(D.inside, max / 2), canvasOf(D.rough, max / 2)]);
  v.setAtlas(out, ins, rough);
  v.setAppearance(D.appearance, D.fabric, layout.cm);
  geom.update({ wrinkles: D.appearance.wrinkles, enabled: D.appearance.wrinklesOn });
  v.setScene(D.scene);
  v.setHanger(D.scene.hanger, D.scene.hangerColor);
  v.setView(v.startView, false);

  // a drag turns the product (left, right) and tips the camera (up, down); wheel or two fingers: zoom
  const C = v.controls, home = v.camera.position.distanceTo(C.target);
  C.enablePan = false;
  C.minAzimuthAngle = C.maxAzimuthAngle = 0;
  C.minPolarAngle = g.meta.rigid ? 0.35 : 0.9; C.maxPolarAngle = g.meta.rigid ? 1.52 : 1.9;
  C.minDistance = home * 0.35; C.maxDistance = home * 1.7;
  let spin = 0, last = null;
  const touching = new Set();
  const auto = (on) => { v.turntable = on; $('#auto').setAttribute('aria-pressed', on); };
  const el = v.renderer.domElement;
  el.addEventListener('pointerdown', (e) => { touching.add(e.pointerId); last = e.clientX; spin = 0; auto(false); box.classList.add('used'); });
  addEventListener('pointermove', (e) => {
    if (!touching.has(e.pointerId) || touching.size > 1 || last === null) return;
    spin = ((e.clientX - last) / Math.max(320, box.clientWidth)) * Math.PI * 1.6;
    last = e.clientX;
    v.group.rotation.y += spin; v.requestRender();
  });
  const up = (e) => { touching.delete(e.pointerId); last = null; };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
  // it runs on a little after the drag, the same on slow and fast screens
  let before = performance.now();
  const glide = (now) => {
    const k = Math.min(6, (now - before) / 16.7); before = now;
    if (!touching.size && Math.abs(spin) > 1e-4) { v.group.rotation.y += spin * Math.min(1, k); spin *= Math.pow(0.9, k); v.requestRender(); }
    requestAnimationFrame(glide);
  };
  requestAnimationFrame(glide);
  addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -0.12, ArrowRight: 0.12 }[e.key];
    if (d) { auto(false); v.group.rotation.y += d; v.requestRender(); }
  });
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { auto(false); spin = 0; v.setView(b.dataset.view); }));
  $('#auto').addEventListener('click', () => auto(!v.turntable));
  $('#full').addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()));
  if (!document.documentElement.requestFullscreen) $('#full').remove();
  // the picture stays the right size when the phone is turned
  let wide = box.clientWidth / box.clientHeight;
  new ResizeObserver(() => { const w = box.clientWidth / box.clientHeight; if (Math.abs(w - wide) > 0.15) { wide = w; const r = v.group.rotation.y; v.setView(v.view, false); v.group.rotation.y = r; } }).observe(box);
  auto(!matchMedia('(prefers-reduced-motion: reduce)').matches);
  document.body.classList.add('ready');
  window.flocage3d = v;
}

$('#msg').textContent = D.text.loading;
start().catch((e) => { console.error(e); $('#msg').textContent = D.text.error; });
