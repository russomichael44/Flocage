// Photoreal pictures: GPU path tracing (three-gpu-pathtracer) of the garment in the studio, on this device.
// Builds a dedicated scene that shares geometry and textures with the live view.
import * as THREE from 'three';
import { WebGLPathTracer } from 'three-gpu-pathtracer';

function shareGeometry(src, withTangents = true) {
  const g = new THREE.BufferGeometry();
  for (const n of ['position', 'normal', 'uv']) if (src.attributes[n]) g.setAttribute(n, src.attributes[n].clone());
  g.setIndex(src.index.clone());
  for (const gr of src.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  if (withTangents) {
    g.computeTangents();
    const t = g.attributes.tangent.array;
    for (let i = 0; i < t.length; i += 4) {
      if (!Number.isFinite(t[i]) || !Number.isFinite(t[i + 1]) || !Number.isFinite(t[i + 2]) || Math.hypot(t[i], t[i + 1], t[i + 2]) < 1e-6) { t[i] = 1; t[i + 1] = 0; t[i + 2] = 0; t[i + 3] = 1; }
    }
  }
  return g;
}

function ptMaterial(m) {
  const p = new THREE.MeshPhysicalMaterial();
  for (const k of ['color', 'roughness', 'metalness', 'map', 'roughnessMap', 'normalMap', 'normalScale', 'sheen', 'sheenRoughness', 'sheenColor', 'specularIntensity', 'alphaMap', 'alphaTest', 'side', 'clearcoat', 'clearcoatRoughness']) {
    const v = m[k];
    if (v === undefined) continue;
    if (v && v.isColor) p[k].copy(v); else if (v && v.isVector2) p[k].copy(v); else p[k] = v;
  }
  if (p.alphaMap) p.transparent = false;
  // the path tracer has no screen-space cavity term: the knit relief comes from the normals, a touch stronger
  if (p.normalMap) p.normalScale.multiplyScalar(1.15);
  return p;
}

export function buildRenderScene(viewer) {
  const scene = new THREE.Scene();
  scene.environment = viewer.envEquirect;
  scene.environmentIntensity = viewer.scene.environmentIntensity;
  scene.background = viewer.scene.background.clone();
  // garment
  const geos = [];
  const mats = { outside: viewer.materials.outside.map(ptMaterial), inside: viewer.materials.inside.map(ptMaterial) };
  const [out, ins, rim] = viewer.garmentMeshes;
  // the path tracer expects one material per mesh: split multi-material geometry by group
  const add = (mesh, mats) => {
    const src = mesh.geometry;
    const groups = src.groups.length ? src.groups : [{ start: 0, count: src.index.count, materialIndex: 0 }];
    for (const gr of groups) {
      if (!gr.count) continue;
      const g = new THREE.BufferGeometry();
      for (const n of ['position', 'normal', 'uv']) g.setAttribute(n, src.attributes[n]);
      g.setIndex(new THREE.BufferAttribute(src.index.array.slice(gr.start, gr.start + gr.count), 1));
      const sg = shareGeometry(g);
      geos.push(sg);
      const x = new THREE.Mesh(sg, Array.isArray(mats) ? mats[gr.materialIndex] : mats);
      x.matrix.copy(mesh.matrixWorld); x.matrixAutoUpdate = false;
      scene.add(x);
    }
  };
  viewer.group.updateMatrixWorld(true);
  add(out, mats.outside); add(ins, mats.inside); add(rim, mats.outside);
  if (viewer.hanger && viewer.hanger.visible) {
    viewer.hanger.traverse((o) => {
      if (!o.isMesh) return;
      add(o, o.material.clone());
    });
  }
  // hardware: buttons, zipper, cap button, buckle
  if (viewer.extras) for (const o of viewer.extras.meshes) add(o, o.material.clone());
  // backdrop: diffuse (receives the garment shadow) + emissive (the light pattern painted on it)
  const bt = viewer.backdropTex;
  const bmat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: bt, roughness: 1, metalness: 0, emissive: 0xffffff, emissiveMap: bt, emissiveIntensity: 0.55 });
  const bgeo = shareGeometry(viewer.backdrop.geometry);
  geos.push(bgeo);
  const back = new THREE.Mesh(bgeo, bmat);
  back.position.copy(viewer.backdrop.position);
  scene.add(back);
  // key light (a soft disc light approximated by a directional light: the path tracer softens with the env)
  const key = new THREE.DirectionalLight(0xffffff, viewer.key.intensity * 1.05);
  key.position.copy(viewer.key.position);
  key.target.position.copy(viewer.key.target.position);
  scene.add(key); scene.add(key.target);
  // a large soft area light from the key direction for the soft studio look
  const area = new THREE.RectAreaLight(0xffffff, 1.6 * viewer.key.intensity / 2, 140, 110);
  const dir = viewer.key.position.clone().sub(viewer.key.target.position).normalize();
  area.position.copy(viewer.key.target.position).addScaledVector(dir, 260);
  area.lookAt(viewer.key.target.position);
  scene.add(area);
  scene.updateMatrixWorld(true);
  const dispose = () => { for (const g of geos) g.dispose(); for (const m of [...mats.outside, ...mats.inside, bmat]) m.dispose(); };
  return { scene, dispose };
}

// camera for an output aspect, keeping the user's framing (direction and relative zoom)
export function renderCamera(viewer, aspect) {
  const cam = viewer.camera.clone();
  cam.aspect = aspect;
  const target = viewer.controls.target.clone();
  const dirv = cam.position.clone().sub(target);
  const dist = dirv.length();
  const fov = THREE.MathUtils.degToRad(cam.fov / 2);
  const b = viewer.meta.bounds;
  const h = (b.max[1] - b.min[1]) + (viewer.hanger && viewer.hanger.visible ? 12 : 0), w = b.max[0] - b.min[0];
  const fitFor = (asp) => Math.max((h * 0.56) / Math.tan(fov), (w * 0.56) / (Math.tan(fov) * asp));
  const ratio = dist / fitFor(viewer.camera.aspect);
  cam.position.copy(target).addScaledVector(dirv.normalize(), fitFor(aspect) * ratio);
  cam.lookAt(target);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

// What the path tracer may use on this device. Phones and tablets have little GPU memory and a GPU watchdog that
// kills the app when one draw call runs too long: smaller pictures and textures, fewer bounces and small tiles
// (each renderSample() call traces one tile) keep them alive. Desktops get more, still in tiles short enough for
// the Windows GPU timeout.
export function pathTraceBudget() {
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
  return mobile
    ? { mobile, maxSide: 960, textureSize: 1024, samples: 64, bounces: 3, tile: 192 }
    : { mobile, maxSide: 1800, textureSize: 2048, samples: 160, bounces: 5, tile: 384 };
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export class CatalogueRenderer {
  constructor() { this.cancelled = false; }
  cancel() { this.cancelled = true; }

  // Several pictures with ONE WebGL context (a context per picture piles up GPU memory on phones). Before
  // picture i, prepare(i) poses the garment; the scene is rebuilt from the live view each time.
  // Returns the canvases, null when cancelled; throws when the GPU context is lost.
  // onProgress(i, samples, total, canvas)
  async renderSeries(viewer, count, { width, height, samples = 160, textureSize = 2048, bounces = 5, tile = 384, prepare, onProgress, filter }) {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    let lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = viewer.renderer.toneMapping;
    renderer.toneMappingExposure = viewer.renderer.toneMappingExposure;
    const pt = new WebGLPathTracer(renderer);
    pt.textureSize.set(textureSize, textureSize);
    pt.bounces = bounces;
    pt.filterGlossyFactor = 0.5;
    pt.renderDelay = 0; pt.minSamples = 1; pt.fadeDuration = 0;
    pt.rasterizeScene = false;
    pt.dynamicLowRes = false;
    pt.renderScale = 1;
    const tiles = Math.max(1, Math.ceil(Math.max(width, height) / tile));
    pt.tiles.set(tiles, tiles);
    const out = [];
    let built = null;
    const check = () => { if (lost || renderer.getContext().isContextLost()) throw new Error('GPU context lost'); };
    try {
      for (let i = 0; i < count; i++) {
        if (this.cancelled) return null;
        prepare?.(i);
        built?.dispose();
        built = buildRenderScene(viewer);
        if (filter) built.scene.traverse((o) => { if (o.isMesh) o.visible = filter(o); });
        await nextFrame();
        check();
        pt.setScene(built.scene, renderCamera(viewer, width / height));
        let last = 0;
        while (pt.samples < samples && !this.cancelled) {
          check();
          pt.renderSample();
          const now = performance.now();
          // hand the GPU and the page back often: long uninterrupted GPU work is what crashes phones
          if (now - last > 60) { last = now; onProgress?.(i, pt.samples, samples, canvas); await nextFrame(); }
        }
        if (this.cancelled) return null;
        check();
        onProgress?.(i, Math.min(samples, pt.samples), samples, canvas);
        // copy out before the next picture (and before the context goes away)
        const c = document.createElement('canvas');
        c.width = width; c.height = height;
        c.getContext('2d').drawImage(canvas, 0, 0);
        out.push(c);
      }
      return out;
    } finally {
      pt.dispose();
      built?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    }
  }

  // one picture with the current view; onProgress(samples, total, canvas)
  async render(viewer, { onProgress, ...o }) {
    const r = await this.renderSeries(viewer, 1, { ...o, onProgress: onProgress && ((i, s, tot, c) => onProgress(s, tot, c)) });
    return r ? r[0] : null;
  }
}
