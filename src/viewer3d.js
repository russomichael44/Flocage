// Real-time 3D view: physically based fabric, studio lighting, backdrop with light patterns, hanger.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getFabricTextures, MATERIALS } from './fabric.js';
import { backdropCanvas } from './gobos.js';
import { makeStudioEquirect } from './env.js';

// turn of the garment for each named view (side = the wearer's left side toward the camera)
export const VIEW_ANGLES = { front: 0, threequarter: 0.55, side: Math.PI / 2, back: Math.PI, sideR: -Math.PI / 2, threequarterR: -0.55 };
import { Extras } from './extras.js';
import { Parts } from './parts.js';

export class Viewer3D {
  constructor(container) {
    this.container = container;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.transmissionResolutionScale = 0.5; // picture seen through a see-through wall: blurred, so half size will do
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();
    const scene = new THREE.Scene();
    this.scene = scene;
    this.envs = {};
    this.setStudio(false);
    scene.background = new THREE.Color(0xf4f3f0);
    this.camera = new THREE.PerspectiveCamera(30, 1, 5, 3000);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 40; this.controls.maxDistance = 600;
    this.controls.addEventListener('change', () => this.requestRender());
    // key light
    this.key = new THREE.DirectionalLight(0xffffff, 2.0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 14; this.key.shadow.blurSamples = 20;
    this.key.shadow.bias = -0.0004; this.key.shadow.normalBias = 0.02;
    const sc = this.key.shadow.camera; sc.left = -90; sc.right = 90; sc.top = 110; sc.bottom = -90; sc.near = 10; sc.far = 600;
    scene.add(this.key); scene.add(this.key.target);
    // backdrop
    this.backdropTex = new THREE.CanvasTexture(document.createElement('canvas'));
    this.backdropTex.colorSpace = THREE.SRGBColorSpace;
    this.backdropMat = new THREE.MeshBasicMaterial({ map: this.backdropTex, toneMapped: false });
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), this.backdropMat);
    this.backdrop.position.set(0, 40, -70);
    scene.add(this.backdrop);
    // around a table the camera also looks down: the backdrop then stays square to it, further back (scaled to look
    // the same) so that the shadow lies on the table and its edges never show
    this.backdrop.frustumCulled = false;
    const fwd = new THREE.Vector3(), up = new THREE.Vector3();
    this.backdrop.onBeforeRender = (_r, _s, cam) => {
      if (!this.meta?.rigid) return;
      const dist = cam.position.distanceTo(this.center), D = dist + 300, s = D / (dist + 70);
      cam.getWorldDirection(fwd); up.set(0, 1, 0).applyQuaternion(cam.quaternion);
      this.backdrop.position.copy(cam.position).addScaledVector(fwd, D).addScaledVector(up, 12 * s);
      this.backdrop.quaternion.copy(cam.quaternion);
      this.backdrop.scale.setScalar(s);
      this.backdrop.updateMatrixWorld();
    };
    this.shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(520, 520), new THREE.ShadowMaterial({ opacity: 0.35 }));
    this.shadowCatcher.position.set(0, 40, -69.8);
    this.shadowCatcher.receiveShadow = true;
    scene.add(this.shadowCatcher);
    // the table under rigid objects (mug, cup): only the cast shadow and the contact shadow are drawn, so the
    // backdrop runs on without a horizon line
    this.table = new THREE.Group();
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(590, 590).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.35 }));
    floor.receiveShadow = true;
    this.contact = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: contactTexture(), transparent: true, depthWrite: false, toneMapped: false }));
    this.contact.position.y = 0.02;
    this.table.add(floor, this.contact);
    this.tableShadow = floor.material;
    this.table.visible = false;
    scene.add(this.table);
    this.group = new THREE.Group();
    scene.add(this.group);
    this.uniforms = { aoStrength: { value: 1 }, fabricRough: { value: 0.9 }, metalGain: { value: 1 }, cavityStrength: { value: 0.5 }, uCavity: { value: null }, frostBlur: { value: 1.4 } };
    this.materials = this.makeMaterials();
    this.needs = true;
    this.turntable = false;
    this.margin = 1; // more room around garments (3D file)
    this.clock = new THREE.Timer();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
    this.loop = this.loop.bind(this);
    renderer.setAnimationLoop(this.loop);
  }

  // reflections of the room; objects with metal parts get light cards around the table
  setStudio(table) {
    const E = this.envs[table] ||= (() => {
      const map = makeStudioEquirect(table), pm = new THREE.PMREMGenerator(this.renderer), tex = pm.fromEquirectangular(map).texture;
      pm.dispose();
      return { map, tex };
    })();
    this.envEquirect = E.map;
    this.scene.environment = E.tex;
  }

  makeMaterials() {
    const self = this;
    const custom = (mat, kind) => {
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.aoStrength = self.uniforms.aoStrength;
        sh.uniforms.fabricRough = self.uniforms.fabricRough;
        sh.uniforms.cavityStrength = self.uniforms.cavityStrength;
        sh.uniforms.metalGain = self.uniforms.metalGain;
        sh.uniforms.uCavity = { get value() { return self.cavityTex[kind]; } };
        sh.uniforms.uPrint = { get value() { return self.atlasOut; } };
        sh.uniforms.frostBlur = self.uniforms.frostBlur;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float ao;\nvarying float vAo;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAo = ao;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vAo;\nuniform float aoStrength;\nuniform float fabricRough;\nuniform float cavityStrength;\nuniform float metalGain;\nuniform sampler2D uCavity;\nuniform sampler2D uPrint;\nuniform float frostBlur;\nfloat printMask = 0.0;')
          // light crosses more of the wall towards the edges of the object: denser there, pale in the middle
          .replace('#include <normal_pars_fragment>', '#include <normal_pars_fragment>\nfloat wallPath() { return 1.0 / max(0.25, abs(dot(normalize(vNormal), normalize(vViewPosition)))); }')
          .replace('#include <transmission_fragment>', THREE.ShaderChunk.transmission_fragment
            .replace('vec3 pos = vWorldPosition;', `vec3 pos = vWorldPosition;
              float path = wallPath();
              material.transmission *= pow(transmission, path - 1.0);
              // a clear shade of the colour picked: its hue is kept, dark colours become smoked plastic
              vec3 dye = material.diffuseContribution;
              float top = max(dye.r, max(dye.g, dye.b));
              vec3 tint = pow(0.95 * mix(vec3(1.0), (dye + 0.02) / (top + 0.02), 0.7) * mix(1.0, top, 0.5), vec3(path));`)
            .replace('material.roughness, material.diffuseContribution,', 'material.roughness, tint,'))
          // see-through wall: the blur is a width on the object, the same on screen, in a photo and in the video
          .replace('#include <transmission_pars_fragment>', THREE.ShaderChunk.transmission_pars_fragment.replace(/float lod = log2[^;]*;/,
            'float lod = log2(max(1.0, frostBlur * projectionMatrix[1][1] * 0.5 * transmissionSamplerSize.y / max(1.0, vViewPosition.z)));'))
          .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
            printMask = clamp((fabricRough - roughnessFactor) / max(0.05, fabricRough - 0.58), 0.0, 1.0);
            #ifdef USE_NORMALMAP
              float cav = texture2D(uCavity, vNormalMapUv).r;
              diffuseColor.rgb *= mix(1.0, cav, cavityStrength * (1.0 - 0.75 * printMask));
            #endif
            // inside of a see-through wall: the back of the print shows, and hides what is behind it
            #if defined(USE_ROUGHNESSMAP) && defined(USE_MAP)
              if (opacity < 1.0) {
                float path = wallPath();
                diffuseColor.rgb = mix(texture2D(uPrint, vMapUv).rgb, diffuseColor.rgb * 0.88 * pow(0.9, path), 0.12 + 0.88 * texelRoughness.r);
                diffuseColor.a = mix(0.94, 1.0 - pow(1.0 - opacity, path), texelRoughness.r);
              }
            #endif`)
          // the room reflected at grazing angles is darker than the backdrop: at full strength it outlines the glaze
          .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
            // coloured metal mirrors a dark room: lifted so that it shows the colour picked
            material.specularColorBlended = mix(material.specularColorBlended, material.specularColorBlended * metalGain + 0.05 * (metalGain - 1.0), metalnessFactor);
            #ifdef USE_CLEARCOAT
              material.clearcoatF90 = 0.35;
            #endif`)
          .replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * (1.0 - 0.55 * printMask);')
          .replace('#include <aomap_fragment>', `#include <aomap_fragment>
            float aoF = mix(1.0, vAo, aoStrength);
            reflectedLight.indirectDiffuse *= aoF;
            reflectedLight.indirectSpecular *= aoF;
            reflectedLight.directDiffuse *= mix(1.0, aoF, 0.55);
            reflectedLight.directSpecular *= mix(1.0, aoF, 0.55);
            #ifdef USE_CLEARCOAT
              clearcoatSpecularIndirect *= aoF;
            #endif`);
      };
      mat.customProgramCacheKey = () => 'fabric-' + kind;
      return mat;
    };
    this.custom = custom;
    const mk = (kind) => custom(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 1, metalness: 0, sheen: 0.5, sheenRoughness: 0.7, sheenColor: new THREE.Color(0.6, 0.6, 0.6), specularIntensity: 0.35 }), kind);
    this.cavityTex = { main: null, rib: null, mesh: null };
    return {
      outside: [mk('main'), mk('rib'), mk('mesh')],
      inside: [mk('main'), mk('rib'), mk('mesh')],
    };
  }

  // during a drag: sends only the changed area [x, y, w, h] of an atlas to the graphics card (the whole 4096 px
  // texture is too much to send at every move); false when the texture has to be sent whole
  updateAtlasRegion(side, canvas, [x, y, w, h]) {
    const tex = { inside: this.atlasIn, outside: this.atlasOut, rough: this.roughTex }[side];
    const r = this.renderer, gl = r.getContext(), st = r.state;
    if (!tex || typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return false;
    const p = r.properties.get(tex);
    if (!p.__webglTexture || p.__version !== tex.version || canvas.width > r.capabilities.maxTextureSize) return false;
    const sub = this.subCanvas || (this.subCanvas = document.createElement('canvas'));
    if (sub.width !== w || sub.height !== h) { sub.width = w; sub.height = h; }
    sub.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
    st.activeTexture(gl.TEXTURE0);
    st.bindTexture(gl.TEXTURE_2D, p.__webglTexture);
    st.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, tex.flipY);
    st.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, tex.premultiplyAlpha);
    st.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    st.pixelStorei(gl.UNPACK_ALIGNMENT, tex.unpackAlignment);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, sub);
    if (tex.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
    this.requestRender();
    return true;
  }

  // sides / rough: which textures changed (during a drag only the edited side is sent again)
  setAtlas(outsideCanvas, insideCanvas, roughCanvas, { sides = ['outside', 'inside'], rough = true } = {}) {
    const mk = (c, srgb) => {
      const t = new THREE.CanvasTexture(c);
      t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = this.maxAniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
      return t;
    };
    if (!this.atlasOut) {
      this.atlasOut = mk(outsideCanvas, true); this.atlasIn = mk(insideCanvas, true); this.roughTex = mk(roughCanvas, false);
      for (const m of this.materials.outside) { m.map = this.atlasOut; m.roughnessMap = this.roughTex; if (m.metalness) m.metalnessMap = this.roughTex; if (m.transmission) m.transmissionMap = this.roughTex; m.needsUpdate = true; }
      for (const m of this.materials.inside) { m.map = this.atlasIn; m.roughnessMap = this.roughTex; m.needsUpdate = true; }
    } else {
      if (sides.includes('outside')) this.atlasOut.needsUpdate = true;
      if (sides.includes('inside')) this.atlasIn.needsUpdate = true;
      if (rough) this.roughTex.needsUpdate = true;
    }
    this.requestRender();
  }

  // appearance: material, texture strength, knit size; atlasCm = physical size of the atlas
  setAppearance(app, fabric, atlasCm) {
    const kinds = { main: app.material, rib: 'rib', mesh: 'mesh' };
    for (const [slot, kind] of Object.entries(kinds)) {
      const tex = getFabricTextures(kind);
      const M = MATERIALS[kind];
      const rep = atlasCm / (M.tile * app.knit);
      for (const t of [tex.normal, tex.cavity, tex.alpha]) if (t) { t.repeat.set(rep, rep); t.anisotropy = this.maxAniso; t.needsUpdate = true; }
      this.cavityTex[slot] = tex.cavity;
      const i = { main: 0, rib: 1, mesh: 2 }[slot];
      for (const side of ['outside', 'inside']) {
        const m = this.materials[side][i];
        m.normalMap = tex.normal;
        const s = app.texture * 2 * M.normal * (side === 'inside' ? 0.8 : 1);
        m.normalScale.set(s, s);
        m.sheen = M.sheen; m.sheenRoughness = M.sheenRough;
        const fc = new THREE.Color(fabric.color);
        m.sheenColor.copy(fc).lerp(new THREE.Color(1, 1, 1), 0.55).multiplyScalar(0.8);
        m.specularIntensity = M.specular ?? 0.35;
        // bare metal shows wherever nothing is printed (blue channel of the roughness atlas)
        m.metalness = M.metal && side === 'outside' ? 1 : 0; m.metalnessMap = m.metalness ? this.roughTex || null : null;
        m.clearcoat = M.coat || 0; m.clearcoatRoughness = M.coatRough || 0;
        // see-through plastic: the outside lets the picture behind it through (red channel of the roughness atlas),
        // the inside is a veil over it, drawn with the solid objects so that it is part of that picture
        m.transmission = side === 'outside' ? M.frost || 0 : 0; m.transmissionMap = m.transmission ? this.roughTex || null : null;
        m.opacity = side === 'inside' && M.frost ? M.veil : 1;
        blended(m, m.opacity < 1);
        if (M.alpha) { m.alphaMap = tex.alpha; m.alphaTest = 0.5; m.side = THREE.FrontSide; } else { m.alphaMap = null; m.alphaTest = 0; }
        m.needsUpdate = true;
      }
    }
    this.fabricColour = fabric.color;
    this.extras?.setColor(fabric.color);
    this.parts?.setAppearance(app, fabric);
    // the mesh slot uses mesh texture even if the garment material is something else
    const M = MATERIALS[app.material] || MATERIALS.cotton;
    this.uniforms.fabricRough.value = M.rough;
    this.uniforms.metalGain.value = M.tinted ? 1.9 : 1;
    this.uniforms.cavityStrength.value = M.cavity * Math.min(1.2, app.texture * 2);
    this.uniforms.aoStrength.value = app.ao ? (M.frost ? 0.45 : 1) : 0;
    this.frost = M.frost || 0;
    this.setSeeThrough();
    this.requestRender();
  }

  // light goes through a see-through object: no hard shadow inside it, a paler one on the table, which is also seen
  // through the wall
  setSeeThrough() {
    const on = !!this.frost;
    for (const m of this.garmentMeshes || []) m.receiveShadow = !on;
    if (this.garmentMeshes) this.garmentMeshes[1].renderOrder = on ? 3 : 0;
    this.table.children.forEach((m, i) => {
      if (m.material.transparent !== on) return;
      m.renderOrder = on ? i + 1 : 0; m.material.transparent = !on; blended(m.material, on); m.material.needsUpdate = true;
    });
    const s = this.shadow ?? 0.55;
    this.tableShadow.opacity = s * 0.48 * (on ? 0.6 : 1);
    this.contact.material.opacity = s * 1.1 * (on ? 0.7 : 1);
  }

  setGarment(geom, meta) {
    for (const c of [...this.group.children]) { this.group.remove(c); }
    this.geom = geom;
    this.meta = meta;
    const out = new THREE.Mesh(geom.outside, this.materials.outside);
    const ins = new THREE.Mesh(geom.inside, this.materials.inside);
    const rim = new THREE.Mesh(geom.rim, this.materials.outside);
    for (const m of [out, ins, rim]) { m.castShadow = true; m.receiveShadow = true; this.group.add(m); }
    this.garmentMeshes = [out, ins, rim];
    this.setSeeThrough();
    // hardware (buttons, zipper, cap button, buckle) follows the surface when the wrinkles change
    this.extras?.dispose();
    this.extras = new Extras(geom, meta);
    if (this.fabricColour) this.extras.setColor(this.fabricColour);
    this.group.add(this.extras.group);
    // everything of an object that is not printed (housing, metal, lenses)
    this.parts?.dispose();
    this.parts = meta.parts ? new Parts(geom.g, this.custom) : null;
    if (this.parts) this.group.add(this.parts.group);
    geom.onUpdate = () => { this.extras?.update(); this.requestRender(); };
    // hanger
    this.hanger = null;
    if (meta.hanger) {
      this.hanger = makeHanger(meta.hanger);
      this.group.add(this.hanger);
    }
    const b = meta.bounds;
    this.center = new THREE.Vector3(0, (b.min[1] + b.max[1]) / 2 + (meta.hanger ? 4 : 0), 0);
    this.size = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1] + (meta.hanger ? 14 : 0));
    // a mug turns around its own axis: its handle needs room on both sides
    if (meta.rigid) this.size = Math.max(b.max[1] - b.min[1], this.turnWidth(b) * 0.92);
    // a cap is deeper than it is wide (the visor comes forward): frame it on its depth too
    if (meta.kind === 'cap') this.size = Math.max(this.size, (b.max[2] - b.min[2]) * 0.95);
    this.key.target.position.copy(this.center);
    // framing: a cap is seen slightly from above and from further away (its brim comes toward the camera)
    this.framing = meta.kind === 'cap' ? { k: 1.5, el: 0.36 } : meta.kind === 'tote' ? { k: 1.04, el: 0.05 }
      : meta.rigid ? { k: 1.1, el: 0.24 } : { k: 1, el: 0.04 };
    this.setStudio(!!meta.parts);
    this.table.visible = !!meta.rigid;
    if (meta.rigid) {
      this.table.position.y = b.min[1];
      this.contact.visible = !meta.floor; // the other objects bring their own contact shadow
      if (meta.foot) this.contact.scale.setScalar(meta.foot * 1.5);
    }
    // thin hard walls shadow themselves along their edges without a larger offset
    this.key.shadow.normalBias = meta.rigid ? 0.6 : 0.02;
    this.backdrop.position.set(0, 40, -70);
    this.backdrop.quaternion.identity();
    this.backdrop.scale.setScalar(1);
    this.fitPoints = meta.parts ? [geom.g.partPos, geom.g.position].flatMap((P) => { const q = []; for (let i = 0; i < P.length; i += 21) q.push([P[i], P[i + 1] - this.center.y, P[i + 2]]); return q; }) : null;
    this.setView(this.startView, false);
    this.requestRender();
  }

  // the view that shows the product best, and the turn of each named view (sunglasses are turned further)
  get startView() { return this.meta?.views?.start || 'front'; }
  angleOf(v) { return this.meta?.views?.angles?.[v] ?? VIEW_ANGLES[v] ?? 0; }

  // distance from which an object stays in the picture all the way round (camera at `el` above the horizon)
  fitDistance(fov, aspect, fill = 0.86, tall = fill) {
    const el = this.framing.el, s = Math.hypot(1, el), t = Math.tan(THREE.MathUtils.degToRad(fov / 2)), tv = t * tall, th = t * fill * aspect;
    let d = 0;
    for (let k = 0; k < 24; k++) {
      const c = Math.cos((k * Math.PI) / 12), n = Math.sin((k * Math.PI) / 12);
      for (const [x, y, z] of this.fitPoints) {
        const px = x * c + z * n, pz = z * c - x * n, depth = (y * el + pz) / s, up = (y - pz * el) / s;
        d = Math.max(d, depth + Math.abs(px) / th, depth + Math.abs(up) / tv);
      }
    }
    return d / s;
  }

  // width swept by an object turning on the table
  turnWidth(b) { return 2 * Math.max(...[0, 2].flatMap((c) => [Math.abs(b.min[c]), Math.abs(b.max[c])])); }

  setHanger(visible, colour) {
    if (!this.hanger) return;
    this.hanger.visible = visible;
    this.hanger.traverse((o) => { if (o.material && o.material.name === 'hangerBody') o.material.color.set(colour); });
    this.requestRender();
  }

  setScene(sc) {
    const key = JSON.stringify([sc.bg, sc.gobo, sc.invert, sc.bgBright, sc.bgContrast]);
    if (key !== this.bgKey) {
      this.bgKey = key;
      const c = backdropCanvas(sc, 1024);
      const resized = !this.backdropTex.image || this.backdropTex.image.width !== c.width || this.backdropTex.image.height !== c.height;
      this.backdropTex.image = c;
      if (resized) this.backdropTex.dispose();
      this.backdropTex.needsUpdate = true;
      this.scene.background = new THREE.Color(sc.bg);
    }
    const az = THREE.MathUtils.degToRad(sc.lightAngle), el = THREE.MathUtils.degToRad(sc.lightHeight);
    const c = this.center || new THREE.Vector3(0, 40, 0);
    this.key.position.set(c.x + Math.sin(az) * Math.cos(el) * 300, c.y + Math.sin(el) * 300, c.z + Math.cos(az) * Math.cos(el) * 300);
    this.key.intensity = 2.0 * sc.lightIntensity;
    this.scene.environmentIntensity = 0.75 * sc.ambient;
    this.shadowCatcher.material.opacity = sc.shadow * 0.7;
    this.shadowCatcher.visible = sc.shadow > 0.01 && !this.meta?.rigid;
    this.shadow = sc.shadow;
    this.setSeeThrough();
    if (this.parts) this.parts.shadow = Math.min(1, sc.shadow * 1.4);
    if (sc.fov && this.camera.fov !== sc.fov) { this.camera.fov = sc.fov; this.camera.updateProjectionMatrix(); this.setView(this.view || 'front', false); }
    this.requestRender();
  }

  // views turn the garment (not the camera) so the backdrop and the studio light stay in place
  setView(v, animate = true) {
    this.view = v;
    const a = this.angleOf(v);
    const fit = this.size ? this.size * 0.62 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) : 200;
    const d = fit * Math.max(1, 0.9 / Math.max(0.5, this.camera.aspect));
    const c = this.center || new THREE.Vector3(0, 40, 0);
    const f = this.framing || { k: 1, el: 0.04 };
    const dz = this.fitPoints ? this.fitDistance(this.camera.fov, this.camera.aspect, 0.86, 0.7) : d * f.k * this.margin; // clear of the buttons over the view
    const to = new THREE.Vector3(c.x, c.y + dz * f.el, c.z + dz);
    const rotTo = -a;
    if (!animate) { this.group.rotation.y = rotTo; this.camera.position.copy(to); this.controls.target.copy(c); this.controls.update(); this.requestRender(); return; }
    const from = this.camera.position.clone(), t0 = performance.now();
    const fromT = this.controls.target.clone();
    let rotFrom = this.group.rotation.y % (Math.PI * 2);
    let dr = rotTo - rotFrom; while (dr > Math.PI) dr -= Math.PI * 2; while (dr < -Math.PI) dr += Math.PI * 2;
    const step = () => {
      const t = Math.min(1, (performance.now() - t0) / 500), e = t * t * (3 - 2 * t);
      // camera back to the front on a circle around the target (never through the garment)
      const fa = Math.atan2(from.x - c.x, from.z - c.z);
      let da = -fa; if (da > Math.PI) da -= Math.PI * 2; if (da < -Math.PI) da += Math.PI * 2;
      const ang = fa + da * e;
      const fd = Math.hypot(from.x - c.x, from.z - c.z), dd = fd + ((this.fitPoints ? dz : d * this.margin) - fd) * e;
      this.camera.position.set(c.x + Math.sin(ang) * dd, from.y + (to.y - from.y) * e, c.z + Math.cos(ang) * dd);
      this.group.rotation.y = rotFrom + dr * e;
      this.controls.target.lerpVectors(fromT, c, e);
      this.controls.update();
      this.requestRender();
      if (t < 1) requestAnimationFrame(step);
    };
    step();
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  requestRender() { this.needs = true; }

  loop() {
    this.clock.update();
    const dt = this.clock.getDelta();
    if (this.turntable) {
      this.tt = (this.tt || 0) + dt;
      this.group.rotation.y = this.meta?.pose === 'flat' ? Math.sin(this.tt * 0.55) * 0.62 : this.group.rotation.y + dt * 0.6;
      this.needs = true;
    }
    const changed = this.controls.update();
    if (!this.needs && !changed) return;
    this.needs = false;
    if (this.onBeforeRender) this.onBeforeRender();
    this.renderer.render(this.scene, this.camera);
  }

  // offscreen renders from fixed views (spec sheet, thumbnails)
  renderViews(views, w, h) {
    const r = this.renderer;
    const oldPR = r.getPixelRatio();
    const cam = (this.shotCamera ||= this.camera.clone()).copy(this.camera); // one camera: each one keeps a see-through picture
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const c = this.center || new THREE.Vector3(0, 40, 0);
    const fov = THREE.MathUtils.degToRad(cam.fov / 2);
    const b = this.meta.bounds;
    const gh = (b.max[1] - b.min[1]) + (this.hanger?.visible ? 12 : 0);
    const gw = Math.max(b.max[0] - b.min[0], this.meta.kind === 'cap' ? (b.max[2] - b.min[2]) * 0.95 : 0, this.meta.rigid ? this.turnWidth(b) * 0.96 : 0);
    const d = Math.max((gh * 0.58) / Math.tan(fov), (gw * 0.58) / (Math.tan(fov) * cam.aspect));
    const dFit = this.fitPoints ? this.fitDistance(cam.fov, w / h, 0.9) : 0;
    const rot = this.group.rotation.y;
    this.group.rotation.y = 0;
    r.setPixelRatio(1);
    r.setSize(w, h, false);
    const out = [];
    for (const v of views) {
      const a = this.angleOf(v);
      this.group.rotation.y = -a;
      const f = this.framing || { k: 1, el: 0.04 };
      if (this.fitPoints) cam.position.set(c.x, c.y + dFit * f.el, c.z + dFit);
      else cam.position.set(c.x, c.y + d * f.k * f.el, c.z + d * (f.k > 1 ? 1 + (f.k - 1) * 0.5 : 1));
      cam.lookAt(c);
      cam.updateMatrixWorld();
      r.render(this.scene, cam);
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(r.domElement, 0, 0, w, h);
      out.push(cv);
    }
    this.group.rotation.y = rot;
    r.setPixelRatio(oldPR);
    this.resize();
    this.needs = true;
    return out;
  }

  snapshot(scale = 2) {
    const r = this.renderer;
    const old = r.getPixelRatio();
    r.setPixelRatio(scale);
    r.setSize(this.container.clientWidth, this.container.clientHeight, false);
    r.render(this.scene, this.camera);
    const url = r.domElement.toDataURL('image/png');
    r.setPixelRatio(old);
    this.resize();
    return url;
  }
}

// drawn over what is behind it, yet with the solid objects (see-through pictures only hold those); the canvas stays opaque
function blended(m, on) {
  m.blending = on ? THREE.CustomBlending : THREE.NormalBlending;
  m.blendSrcAlpha = on ? THREE.OneFactor : null; m.blendDstAlpha = on ? THREE.OneMinusSrcAlphaFactor : null;
}

// soft dark spot where an object touches the table (1 = radius of the foot × 1.5)
function contactTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [p, a] of [[0, 0.6], [0.6, 0.6], [0.67, 0.5], [0.74, 0.24], [0.84, 0.08], [1, 0]]) gr.addColorStop(p, `rgba(0,0,0,${a})`);
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

function makeHanger(curvePts) {
  const g = new THREE.Group();
  const pts = curvePts.map((p) => new THREE.Vector3(p[0], p[1] + 0.2, p[2]));
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = new THREE.TubeGeometry(curve, 120, 0.75, 16, false);
  // flatten the tube in z near the ends (hanger shoulders are wider)
  const pos = tube.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const k = 1 + 1.3 * Math.min(1, Math.abs(x) / 20);
    pos.setZ(i, pos.getZ(i) * k);
  }
  tube.computeVertexNormals();
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xf1f1ef, roughness: 0.38, clearcoat: 0.4, clearcoatRoughness: 0.3, name: 'hangerBody' });
  g.add(new THREE.Mesh(tube, mat));
  const top = curvePts.reduce((a, b) => (b[1] > a[1] ? b : a));
  // neck and hook (metal)
  const metal = new THREE.MeshPhysicalMaterial({ color: 0xbfc2c4, metalness: 1, roughness: 0.25, name: 'hangerHook' });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 4.2, 12), metal);
  stem.position.set(0, top[1] + 2.4, 0);
  g.add(stem);
  const hook = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.22, 10, 48, Math.PI * 1.35), metal);
  hook.position.set(-2.4, top[1] + 4.4, 0);
  hook.rotation.z = -0.2;
  g.add(hook);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 8), metal);
  cap.position.set(-2.4 + Math.cos(Math.PI * 1.35 - 0.2) * 2.4, top[1] + 4.4 + Math.sin(Math.PI * 1.35 - 0.2) * 2.4, 0);
  g.add(cap);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}
