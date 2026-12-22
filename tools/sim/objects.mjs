// Printable objects built from solid parts: tape measure, key-ring tape measure, sunglasses, USB stick, bottle. Only the
// faces that are printed are "pieces" (flat template in real cm, same format as the garments); everything else is
// written as ready-made parts, each with its material (see src/parts.js). Like the mug, the 3D is enlarged (`zoom`)
// to fill the studio, the template and the print sizes stay in real cm.
import { Solid, outline, circle, rrect, grow, moved, ribbed, perimeter, clipX, bakeLight } from './solids.mjs';
import { vertexNormals, writeGarment } from './export.mjs';
import { roundedPath } from './drinkware.mjs';
import * as THREE from 'three';

export const OBJECTS = [
  { id: 'bottle', kind: 'bottle', name: { fr: 'Gourde isotherme', en: 'Insulated bottle' }, cut: { fr: 'Inox 500 ml, impression tout autour', en: 'Stainless steel 500 ml, printed all round' }, material: 'metallic', build: buildBottle },
  { id: 'tape', kind: 'tape', name: { fr: 'Mètre ruban', en: 'Tape measure' }, cut: { fr: 'Coque antichoc, une face imprimée', en: 'Shockproof shell, one printed face' }, material: 'plastic', build: buildTape },
  { id: 'keytape', kind: 'keytape', name: { fr: 'Mètre porte-clés', en: 'Key-ring tape measure' }, cut: { fr: 'Carré 5 cm, deux faces imprimées', en: '5 cm square, two printed faces' }, material: 'plastic', build: buildKeyTape },
  { id: 'glasses', kind: 'glasses', name: { fr: 'Lunettes de soleil', en: 'Sunglasses' }, cut: { fr: 'Verres miroir, deux branches imprimées', en: 'Mirror lenses, two printed temples' }, material: 'plasticGloss', build: buildGlasses },
  { id: 'usb', kind: 'usb', name: { fr: 'Clé USB pivotante', en: 'Swivel USB stick' }, cut: { fr: 'Capot aluminium, deux faces imprimées', en: 'Aluminium cover, two printed faces' }, material: 'aluBrushed', build: buildUsb },
].map((d) => ({ family: 'object', ...d }));

const FRONT = { fr: 'Devant', en: 'Front' }, BACK = { fr: 'Dos', en: 'Back' };

// ------------------------------------------------------------------------------------------------- tape measure
// 7.3 × 7 × 3.3 cm: coloured housing, black ribbed shell with a smooth recess (the print face), lock button, hook,
// belt clip on the back, wrist strap
function buildTape() {
  const S = new Solid();
  const body = outline([[-3.2, 0.03], [3.45, 0.03], [3.5, 2.2], [2.55, 6.25], [-1.2, 6.75], [-3.5, 4.7]], [1.1, 0.35, 1.0, 1.25, 2.0, 2.0]);
  S.prism('body', body, { z0: -1.42, z1: 1.42, b0: 0.3 });
  // shell: open towards the front of the housing
  const raw = outline([[-3.45, 0], [2.45, 0], [2.1, 1.7], [1.25, 6.62], [-1.25, 6.95], [-3.72, 4.75]], [1.2, 0.3, 1.2, 0.55, 2.0, 2.1], 0.2);
  const L = perimeter(raw);
  const shell = ribbed(raw, L * 0.545, L * 0.86, 0.4, 0.085);
  const win = outline([[-2.95, 0.72], [1.4, 0.72], [0.72, 5.75], [-1.1, 6.1], [-2.98, 4.42]], [1.15, 0.6, 0.8, 1.5, 1.7], 0.15);
  const z = 1.64;
  S.prism('rubber', shell, { z0: -z, z1: z, b0: 0.26, front: false });
  S.window('rubber', grow(shell, -0.26).pts, win, { z, depth: 0.16, lip: 0.1 });
  S.face({ id: 'tapeFace', label: { fr: 'Face du mètre', en: 'Front face' }, color: '#232427' }, win.pts, { z: z - 0.16, rings: [0.05, 0.12, 0.22, 0.36].map((d) => grow(win, -d).pts) });
  // coloured plug beside the recess
  S.prism('body', circle(1.83, 0.62, 0.33), { z0: z - 0.1, z1: z + 0.05, b0: 0.04, back: false });
  // lock button on the sloping front
  const dir = [-0.95, 4.05], dl = Math.hypot(...dir), u = [dir[0] / dl, dir[1] / dl], o = [3.03, 4.2];
  const tilt = ([a, b]) => [o[0] + u[0] * a + u[1] * b, o[1] + u[1] * a - u[0] * b];
  const side = (pts, r) => { const q = outline(pts, r, 0.2); return moved({ pts: q.pts.slice().reverse(), nor: q.nor.slice().reverse() }, tilt); };
  S.prism('black', side([[-1.5, -0.25], [1.45, -0.25], [1.4, 0.13], [-1.45, 0.13]], [0.02, 0.02, 0.1, 0.1]), { z0: -0.98, z1: 0.98, b0: 0.08 });
  S.prism('black', side([[-0.95, 0], [1.05, 0], [1.0, 0.36], [0.35, 0.42], [-0.35, 0.78], [-0.85, 0.72]], [0.02, 0.02, 0.12, 0.5, 0.2, 0.14]), { z0: -0.74, z1: 0.74, b0: 0.09 });
  // mouth and hook
  S.prism('dark', rrect(3.3, 0.3, 3.53, 0.74, 0.05), { z0: -1.1, z1: 1.1, b0: 0.03 });
  S.prism('steel', outline([[3.4, 0.5], [3.72, 0.5], [3.72, 0.06], [3.79, 0.06], [3.79, 0.57], [3.4, 0.57]], [0.01, 0.02, 0.02, 0.02, 0.09, 0.01], 0.1), { z0: -0.95, z1: 0.95, b0: 0.025, h: 0.15 });
  // belt clip
  S.prism('steel', outline([[-1.9, 1.5], [0.2, 1.5], [0.2, 5.1], [-1.9, 5.1]], [0.6, 0.6, 0.2, 0.2]), { z0: -z - 0.32, z1: -z - 0.2, b0: 0.04 });
  S.prism('steel', rrect(-1.75, 4.5, 0.05, 5.05, 0.15), { z0: -z - 0.25, z1: -z + 0.1, b0: 0.04 });
  S.prism('black', circle(-0.85, 4.3, 0.36), { z0: -z - 0.4, z1: -z - 0.28, b0: 0.05 });
  // strap lying behind on the table
  S.prism('rubber', rrect(-3.75, 0.95, -3.2, 1.75, 0.18), { z0: -1.0, z1: -0.35, b0: 0.1 });
  S.tube('strap', [[-3.55, 1.35, -0.68], [-4.0, 1.05, -0.9], [-4.25, 0.3, -1.5], [-4.35, 0.12, -2.4], [-3.9, 0.12, -3.4], [-3.0, 0.12, -3.75], [-2.3, 0.12, -3.2], [-2.6, 0.12, -2.4], [-3.4, 0.14, -1.95], [-3.95, 0.45, -1.35], [-3.6, 1.2, -0.72]], 0.115, { n: 150 });
  return {
    S, zoom: 7.6, shift: [0.1, 0, 0.1],
    layout: [['tapeFace']], gap: [1, 1.6],
    places: { tapeFace: { x: -0.05, y: 2.75, w: 3.3, h: 2.9 } },
    views: { mock: ['front', 'threequarter'], buttons: ['front', 'side', 'back'] },
  };
}

// --------------------------------------------------------------------------------------- key-ring tape measure
// 5 × 5 × 1.2 cm, two plates with a raised panel (the print faces) around a thinner core; hook at the bottom right,
// swivel and ring at the top left
function buildKeyTape() {
  const S = new Solid();
  const plate = rrect(-2.5, 0, 2.5, 5, 0.5), panel = rrect(-2.08, 0.42, 2.08, 4.58, 0.38, 0.2);
  const z = 0.58, up = 0.05;
  S.prism('body', rrect(-2.34, 0.16, 2.34, 4.84, 0.4), { z0: -0.42, z1: 0.42, b0: 0.02 });
  for (const s of [1, -1]) {
    const flip = (x, y, w) => [x * s, y, w * s]; // half a turn: the back is the same plate
    S.prism('body', plate, { z0: 0.36, z1: z, b0: 0.03, b1: 0.075, map: flip });
    S.prism('body', panel, { z0: z - 0.02, z1: z + up, b0: 0.001, b1: 0.04, back: false, front: false, map: flip });
    S.face(s > 0 ? { id: 'keyFront', label: FRONT } : { id: 'keyBack', label: BACK }, grow(panel, -0.04).pts, { z: s * (z + up), flipX: s < 0 });
  }
  // blade end
  S.prism('steel', outline([[2.2, 0.86], [2.62, 0.86], [2.62, 0.3], [2.69, 0.3], [2.69, 0.93], [2.2, 0.93]], [0.01, 0.05, 0.02, 0.02, 0.13, 0.01], 0.1), { z0: -0.33, z1: 0.33, b0: 0.025, h: 0.12 });
  // lug, links, swivel and ring standing beside it
  S.prism('body', circle(-2.5, 4.92, 0.34), { z0: -0.15, z1: 0.15, b0: 0.05, holes: [circle(-2.56, 4.98, 0.15, 32)] });
  const ring = [-4.28, 1.4, 0.1], R = 1.27;
  const A = [-2.86, 4.72, 0.02], B = [-3.74, 2.66, 0.06];
  const at = (t) => A.map((v, i) => v + (B[i] - v) * t), dir = B.map((v, i) => v - A[i]), across = [dir[1], -dir[0], 0];
  S.ring('chrome', at(-0.02), across.map((v, i) => v * 0.25 + (i === 2 ? 1 : 0)), 0.27, 0.05, 40);
  S.turned('chrome', at(0.09), at(0.8), [[0, 0.001], [0, 0.07], [0.05, 0.1], [0.09, 0.1], [0.11, 0.07], [0.15, 0.07], [0.17, 0.16], [0.22, 0.185], [0.5, 0.2], [0.72, 0.185], [0.77, 0.16], [0.79, 0.1], [0.84, 0.1], [0.86, 0.13], [0.95, 0.13], [1, 0.09], [1, 0.001]]);
  S.ring('chrome', at(0.93), [0.55, 0.25, 0.8], 0.24, 0.055, 40);
  S.ring('chrome', ring, [0.12, 0, 1], R, 0.085, 96);
  S.ring('chrome', [ring[0], ring[1], ring[2] - 0.15], [0.12, 0, 1], R, 0.085, 96);
  S.turned('chrome', [-5.42, 0.78, 0.08], [-5.05, 0.36, 0.05], [[0, 0.001], [0, 0.15], [0.08, 0.18], [0.92, 0.18], [1, 0.15], [1, 0.001]]);
  return {
    S, zoom: 7.2, shift: [1.3, 0, 0],
    layout: [['keyFront', 'keyBack']], gap: [1.2, 1.6],
    places: { keyFront: { x: 0, y: 2.04, w: 3.4, h: 3.4 }, keyBack: { x: 0, y: 2.04, w: 3.4, h: 3.4 } },
    views: { mock: ['front', 'back'], buttons: ['front', 'side', 'back'] },
  };
}

// --------------------------------------------------------------------------------------------------- sunglasses
// 14.6 cm wide, mirror lenses, temples 14 cm long: their outside is printed
function buildGlasses() {
  const S = new Solid();
  const half = [[0.78, 2.95], [1.22, 1.5], [1.85, 0.03], [5.95, 0.0], [6.88, 2.75], [7.3, 3.7], [7.32, 4.74], [4.2, 4.95]];
  const rad = [0.55, 1.8, 1.55, 2.1, 2.6, 0.3, 0.32, 9];
  const front = outline([[0, 3.32], ...half, [0, 4.55], ...half.slice().reverse().map(([x, y]) => [-x, y])], [0.75, ...rad, 5, ...rad.slice().reverse()], 0.2, 0.08);
  const lens = outline([[1.98, 0.6], [5.62, 0.57], [6.44, 3.1], [6.5, 4.28], [1.28, 4.2]], [1.35, 1.65, 1.2, 0.62, 0.9], 0.2, 0.08);
  const mirror = (o) => ({ pts: o.pts.map(([x, y]) => [-x, y]).reverse(), nor: o.nor.map(([x, y]) => [-x, y]).reverse() });
  const wrap = (x, y, z) => [x, y, z - 0.0125 * x * x]; // slight curve around the face
  const lenses = [lens, mirror(lens)];
  S.prism('body', front, { z0: -0.2, z1: 0.24, b0: 0.08, b1: 0.13, holes: lenses, map: wrap, h: 0.22 });
  for (const l of lenses) S.prism('lens', grow(l, 0.04), { z0: -0.05, z1: 0.03, b0: 0.01, map: wrap, h: 0.3 });
  // temple: drawn from the side (s = towards the ear, h = up), then set at the end of the front, sloping down
  const temple = outline([[0, -0.6], [4.5, -0.47], [9.4, -0.47], [11.3, -1.25], [13.45, -2.75], [14.25, -2.35], [11.9, -0.1], [9.9, 0.42], [0, 0.6]], [0.06, 6, 3.5, 5, 0.42, 0.5, 3.2, 4, 0.06], 0.2, 0.1);
  const slope = 0.083, c = Math.cos(slope), n = Math.sin(slope);
  for (const s of [1, -1]) {
    const map = (a, h, w) => [s * (7.09 + w - 0.0042 * a * a), 4.14 + h * c - a * n, -0.62 - a * c - h * n];
    const b = 0.1, t = 0.2;
    S.prism('body', temple, { z0: -t, z1: t, b0: b, map, h: 0.25, front: false });
    S.face(s > 0 ? { id: 'templeL', label: { fr: 'Branche gauche', en: 'Left temple' } } : { id: 'templeR', label: { fr: 'Branche droite', en: 'Right temple' } },
      grow(temple, -b).pts, { z: t, map, flipX: s < 0 });
    // hinge rivets, on the front and on the temple
    const oval = (x, y) => { const o = circle(0, 0, 0.13, 28); return { pts: o.pts.map(([p, q]) => [x + p * 1.35, y + q * 0.8]), nor: o.nor.map(([p, q]) => { const l = Math.hypot(p / 1.35, q / 0.8); return [p / 1.35 / l, q / 0.8 / l]; }) }; };
    S.prism('steel', oval(0.62, 0.02), { z0: t - 0.02, z1: t + 0.03, b0: 0.001, b1: 0.025, map, back: false, h: 0.1 });
    S.prism('steel', oval(s * 6.72, 4.12), { z0: 0.22, z1: 0.275, b0: 0.001, b1: 0.025, map: wrap, back: false, h: 0.1 });
    // hinge block behind the front
    S.prism('steel', rrect(-0.05, -0.25, 0.75, 0.25, 0.05, 0.2), { z0: -t - 0.16, z1: -t + 0.05, b0: 0.03, map, h: 0.2 });
  }
  const place = { y: 0.52, w: 6, h: 0.6 };
  return {
    S, zoom: 4.5, shift: [0, 0, 7],
    layout: [['templeL'], ['templeR']], gap: [1.5, 2.2],
    // centred on the straight part of the temple
    places: { templeL: { ...place, at: 5.1 }, templeR: { ...place, at: -5.1 } },
    views: { start: 'threequarter', mock: ['side', 'sideR'], buttons: ['front', 'side', 'sideR'], angles: { threequarter: 1.0, threequarterR: -1.0 }, labels: { side: { fr: 'Gauche', en: 'Left' }, sideR: { fr: 'Droite', en: 'Right' } } },
  };
}

// ---------------------------------------------------------------------------------------------------- USB stick
// 5.9 × 1.9 × 1.1 cm: coloured body turning inside a bent aluminium cover, printed on its front and on its back
function buildUsb() {
  const S = new Solid();
  const yc = 0.95;
  S.prism('body', outline([[-3.05, 0.1], [1.0, 0.1], [1.0, 1.8], [-3.05, 1.8]], [0.26, 0.06, 0.06, 0.26]), { z0: -0.42, z1: 0.42, b0: 0.13 });
  // connector
  S.prism('steel', rrect(0.95, 0.35, 2.12, 1.55, 0.03, 0.2), { z0: -0.225, z1: 0.225, b0: 0.03, h: 0.2 });
  for (const s of [1, -1]) for (const y of [0.62, 1.05]) S.prism('dark', rrect(1.45, y, 1.68, y + 0.23, 0.02, 0.2), { z0: s > 0 ? 0.2 : -0.23, z1: s > 0 ? 0.23 : -0.2, b0: 0.004 });
  S.prism('dark', rrect(2.05, 0.42, 2.125, 1.48, 0.01, 0.2), { z0: -0.17, z1: 0.17, b0: 0.004 });
  // cover: a flat strip (u along, v across) bent in a U; r = middle of the sheet
  const r = 0.5, t = 0.04, xb = 2.3, q = (Math.PI * r) / 2, pivot = -1.35, end = q + xb + 2.32;
  const strip = outline([[-end, -0.95], [-0.98, -0.95], [-0.42, -0.62], [0.42, -0.62], [0.98, -0.95], [end, -0.95], [end, 0.95], [0.98, 0.95], [0.42, 0.62], [-0.42, 0.62], [-0.98, 0.95], [-end, 0.95]],
    [0.949, 0.5, 0.3, 0.3, 0.5, 0.949, 0.949, 0.5, 0.3, 0.3, 0.5, 0.949], 0.1);
  const bendU = (u, v, w) => {
    if (u < -q) return [xb + u + q, yc + v, r + w];
    if (u > q) return [xb - (u - q), yc + v, -r - w];
    const a = u / r; return [xb + (r + w) * Math.cos(a), yc + v, -(r + w) * Math.sin(a)];
  };
  const up = q + xb - pivot, b = 0.016;
  const holes = [circle(-up, 0, 0.62, 72), circle(up, 0, 0.62, 72), rrect(-0.27, -0.3, 0.27, 0.3, 0.16, 0.08)];
  S.prism('alu', strip, { z0: -t, z1: t, b0: b, holes, map: bendU, h: 0.11, front: false, seg: 3 });
  // outside of the sheet: the two plates are the print faces, the bend between them carries on in the same metal.
  // x of a plate = its place in the drawing; the back one is seen from behind (`sheet`: mirrored brushed lines)
  const flat = grow(strip, -b).pts, open = holes.map((h) => grow(h, b).pts);
  const alu = { color: '#cdd0d3', metal: true };
  const front = (L) => L.map(([u, v]) => [xb + q + u, v]), back = (L) => L.map(([u, v]) => [xb + q - u, v]).reverse();
  S.face({ id: 'usbFace', label: FRONT, ...alu, sheet: [0.12, yc] }, front(clipX(flat, -q, -1)), { z: t, holes: [front(open[0])], h: 0.12, map: (x, v, w) => bendU(x - q - xb, v, w) });
  S.face({ id: 'usbBack', label: BACK, ...alu, sheet: [0.12, yc, -1] }, back(clipX(flat, q, 1)), { z: t, holes: [back(open[1])], h: 0.12, map: (x, v, w) => bendU(xb + q - x, v, w), flipX: true });
  S.sheet('alu', clipX(clipX(flat, -q, 1), q, -1), open.slice(2), t, bendU, 0.11);
  // turning button, flush with the cover
  for (const s of [1, -1]) S.prism('body', circle(pivot * s, yc, 0.56, 72), { z0: 0.36, z1: 0.53, b0: 0.01, b1: 0.05, back: false, map: (x, y, z) => [x * s, y, z * s] });
  return {
    S, zoom: 11.2, shift: [0.12, 0, 0],
    layout: [['usbFace'], ['usbBack']], gap: [0.8, 1.6],
    places: { usbFace: { at: 0.76, y: 0.934, w: 2.45, h: 1.2 }, usbBack: { at: -0.76, y: 0.934, w: 2.45, h: 1.2 } },
    views: { mock: ['front', 'back'], buttons: ['front', 'side', 'back'] },
  };
}

// ------------------------------------------------------------------------------------------------------- bottle
// 500 ml insulated bottle, 7 cm wide, 26 cm high: straight wall (printed all round), long shoulder, screw cap; the
// foot and the cap have scalloped edges
function buildBottle() {
  const S = new Solid();
  const R = 3.48, y0 = 2.05, y1 = 12.2;
  const W = S.wall({ id: 'bottleWall', label: { fr: 'Corps de la gourde', en: 'Bottle body' } }, R, y0, y1, { cols: 120, rows: 24 });
  const scallop = (from, to, depth, n) => (y, a, r) => { const t = Math.min(1, Math.max(0, (y - from) / (to - from))), k = t * t * (3 - 2 * t) * Math.min(1, Math.max(0, (r - 1.7) / 0.45)); return -depth * k * (0.5 - 0.5 * Math.cos(a * n)) ** 2; };
  // foot, up to the fine groove under the printed wall
  S.spin('body', roundedPath([[0, 0.12], [2.6, 0.12], [2.75, 0], [3.38, 0], [R, 1.0], [R, y0 - 0.1], [R - 0.05, y0 - 0.05], [R - 0.05, y0]], [0, 0.1, 0.06, 0.42, 1.5, 0.04, 0.02], 0.12, 0.1), { n: 120, mod: scallop(1.05, 0.25, 0.17, 12) });
  // shoulder and neck: a soft S from the wall to the cap
  const C = new THREE.CubicBezierCurve(new THREE.Vector2(R, y1), new THREE.Vector2(R, 16.6), new THREE.Vector2(2.36, 17.6), new THREE.Vector2(2.36, 22.1));
  const curve = C.getSpacedPoints(44).map((p) => [p.x, p.y]);
  S.spin('body', [...curve, ...roundedPath([[2.36, 22.1], [2.36, 22.32], [2.1, 22.32]], [0, 0.07], 0.1).slice(1)], { n: 120 });
  S.spin('dark', [[2.13, 22.25], [2.13, 22.4], [2.13, 22.6]], { n: 60 });
  // cap
  S.spin('body', roundedPath([[2.1, 22.48], [2.42, 22.48], [2.42, 25.95], [0, 26.05]], [0, 0.07, 0.5, 0], 0.12, 0.1), { n: 120, mod: scallop(24.7, 25.5, 0.13, 12) });
  return {
    S, zoom: 2.4, shift: [0, 0, 0], small: false,
    layout: [['bottleWall']], gap: [3, 2.5],
    places: { bottleWall: { x: W / 4, y: (y1 - y0) / 2, w: 5.6, h: 7.5 } }, back: { x: -W / 4 },
    seams: [{ a: ['bottleWall.left'], b: ['bottleWall.right'], fold: true }],
    views: { mock: ['front', 'back'], buttons: ['front', 'back', 'side'] },
  };
}

// ------------------------------------------------------------------------------------------------------- export
const round = (q) => q.map((c) => +c.toFixed(3));
const bboxOf = (pts) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };

export function buildObject(def, outDir, { rays = 160 } = {}) {
  const t0 = Date.now();
  const { S, zoom, shift, layout, gap, places, views, seams = [], back = null, small = true } = def.build();
  const to3d = (a) => { for (let i = 0; i < a.length; i += 3) for (let c = 0; c < 3; c++) a[i + c] = (a[i + c] + shift[c]) * zoom; return a; };
  // print faces
  const pos = [], uv = [], piece = [], tris = [], joined = [];
  S.pieces.forEach((f, pi) => { const o = piece.length; f.pos.forEach((p, i) => { pos.push(...p); uv.push(...f.uv[i]); piece.push(pi); }); tris.push(...f.tris.map((i) => i + o)); for (const [a, b] of f.pairs || []) joined.push([a + o, b + o]); });
  to3d(pos);
  const N = piece.length, weld = Int32Array.from({ length: N }, (_, i) => i);
  for (const [a, b] of joined) weld[b] = a;
  const nor = Array.from(vertexNormals(pos, tris, weld));
  const parts = [...S.parts].map(([mat, p]) => ({ mat, ...p, pos: to3d(p.pos) }));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const a of [pos, ...parts.map((p) => p.pos)]) for (let i = 0; i < a.length; i++) { min[i % 3] = Math.min(min[i % 3], a[i]); max[i % 3] = Math.max(max[i % 3], a[i]); }
  if (min[1] < -0.02 * zoom) console.log(`  ${def.id}: goes ${(-min[1] / zoom).toFixed(3)} cm under the table`);
  const m = 1.6 * Math.sqrt(zoom / 6) * 6, n = 110;
  const floor = { x0: min[0] - m, z0: min[2] - m, x1: max[0] + m, z1: max[2] + m, nx: n, nz: n, reach: 9 };
  const { ao, shade } = bakeLight([{ pos, nor, idx: tris }, ...parts], { rays, floor });
  min[1] = 0;
  const pieces = S.pieces.map(({ def: p }, pi) => {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (let i = 0; i < N; i++) if (piece[i] === pi) { const q = [uv[i * 2], uv[i * 2 + 1], 1]; for (let r = 0; r < 3; r++) { b[r] += q[r] * pos[i * 3 + 1]; for (let c = 0; c < 3; c++) A[r][c] += q[r] * q[c]; } }
    const height = new THREE.Vector3(...b).applyMatrix3(new THREE.Matrix3().set(...A.flat()).invert()).toArray().map((v) => +v.toFixed(5));
    return { ...p, outline: p.outline.map(round), ...(p.holes ? { holes: p.holes.map((h) => h.map(round)) } : {}), segments: (p.segments || []).map((g) => ({ ...g, pts: g.pts.map(round) })), bbox: round(bboxOf(p.outline)), height };
  });
  // print areas: x from the centre of the piece, y from its top; `at` = x in the drawing of the part
  const place = Object.fromEntries(Object.entries(places).map(([id, { at, ...q }]) => { const bb = pieces.find((p) => p.id === id).bbox; return [id, { piece: id, x: 0, ...q, ...(at !== undefined ? { x: +(at - (bb[0] + bb[2]) / 2).toFixed(3) } : {}) }]; }));
  for (const q of Object.values(place)) for (const k of ['x', 'y']) q[k] = +q[k].toFixed(3);
  const [first, second = back && { ...Object.values(place)[0], x: +back.x.toFixed(3) }] = Object.values(place);
  const merged = { pos: [], nor: [], ao: [], idx: [] }, groups = [];
  parts.forEach((p, k) => { const o = merged.pos.length / 3; for (const v of p.pos) merged.pos.push(v); for (const v of p.nor) merged.nor.push(Math.round(v * 32767)); for (const v of ao[k + 1]) merged.ao.push(v); groups.push({ mat: p.mat, start: merged.idx.length, count: p.idx.length }); for (const i of p.idx) merged.idx.push(i + o); });
  const fix = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +v.toFixed(3)]));
  const meta = {
    id: def.id, name: def.name, cut: def.cut, family: def.family, kind: def.kind, pose: 'object', body: null, material: def.material,
    rigid: true, faces: true, small, zoom, vertexCount: N, triangleCount: tris.length / 3, bounds: { min: round(min), max: round(max) }, hanger: null,
    pieces, thickness: 0, seams, layout, gap, places: place, mainPlace: first, ...(second ? { backPlace: second } : {}), views, parts: groups, floor: fix(floor),
  };
  const bytes = writeGarment(outDir, def.id, meta, {
    position: Float32Array.from(pos), smooth: new Float32Array(0), pattern: Float32Array.from(uv), piece: Uint8Array.from(piece), aoOut: ao[0], aoIn: new Uint8Array(0),
    index: Uint32Array.from(tris), weld, free: new Uint32Array(0),
    partPos: Float32Array.from(merged.pos), partNor: Int16Array.from(merged.nor), partAo: Uint8Array.from(merged.ao), partIdx: Uint32Array.from(merged.idx), floorShade: shade,
  });
  console.log(`[${def.id}] faces ${N} + parts ${merged.pos.length / 3} vertices, ${((Date.now() - t0) / 1000).toFixed(1)}s, ${(bytes / 1024).toFixed(0)} KB`);
  return meta;
}
