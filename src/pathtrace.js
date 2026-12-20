// Catalogue render: GPU path tracing (three-gpu-pathtracer) of the garment in the studio, on this computer,
// up to 3840 px. Builds a dedicated scene that shares geometry and textures with the live view.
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

export class CatalogueRenderer {
  constructor() { this.cancelled = false; }
  cancel() { this.cancelled = true; }

  // returns a canvas of width × height; onProgress(samples, total, canvas)
  async render(viewer, { width, height, samples = 256, textureSize = 2048, onProgress, filter }) {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = viewer.renderer.toneMapping;
    renderer.toneMappingExposure = viewer.renderer.toneMappingExposure;
    const { scene, dispose } = buildRenderScene(viewer);
    if (filter) scene.traverse((o) => { if (o.isMesh) o.visible = filter(o); });
    const camera = renderCamera(viewer, width / height);
    const pt = new WebGLPathTracer(renderer);
    pt.textureSize.set(textureSize, textureSize);
    pt.bounces = 6;
    pt.filterGlossyFactor = 0.5;
    pt.renderDelay = 0; pt.minSamples = 1; pt.fadeDuration = 0;
    pt.rasterizeScene = false;
    pt.dynamicLowRes = false;
    pt.renderScale = 1;
    // tiles keep each GPU call short (avoids driver timeouts on big renders)
    const tiles = Math.max(1, Math.ceil(Math.max(width, height) / 1024));
    pt.tiles.set(tiles, tiles);
    await new Promise((r) => setTimeout(r, 30));
    pt.setScene(scene, camera);
    let last = 0;
    try {
      while (pt.samples < samples && !this.cancelled) {
        pt.renderSample();
        const now = performance.now();
        if (now - last > 120) {
          last = now;
          onProgress?.(pt.samples, samples, canvas);
          await new Promise((r) => requestAnimationFrame(r));
        }
      }
      onProgress?.(Math.min(samples, pt.samples), samples, canvas);
      // copy out before disposing the context
      const outCanvas = document.createElement('canvas');
      outCanvas.width = width; outCanvas.height = height;
      outCanvas.getContext('2d').drawImage(canvas, 0, 0);
      return this.cancelled ? null : outCanvas;
    } finally {
      pt.dispose();
      dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    }
  }
}
