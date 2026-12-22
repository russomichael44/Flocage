// Keeps the artwork when the product changes. A logo made for a T-shirt (28 cm) is brought to the size of a mug
// or a cup, on the same face, and gets its place and size back on the garment.

// artwork that belongs together, moved and scaled down as one block into the print area P { piece, x, y, w, h }
function placeBlock(items, P) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { from: f } of items) {
    const a = ((f.rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const hw = (f.w * c + f.h * s) / 2, hh = (f.w * s + f.h * c) / 2;
    x0 = Math.min(x0, f.x - hw); x1 = Math.max(x1, f.x + hw); y0 = Math.min(y0, f.y - hh); y1 = Math.max(y1, f.y + hh);
  }
  const k = Math.min(1, (P.w ?? Infinity) / (x1 - x0), (P.h ?? Infinity) / (y1 - y0));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const t = ((P.rot || 0) * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t); // print area turned on an unrolled cone
  for (const { l, from: f } of items) {
    const dx = (f.x - cx) * k, dy = (f.y - cy) * k;
    Object.assign(l, { piece: P.piece, x: (P.x || 0) + dx * c - dy * s, y: P.y + dx * s + dy * c, w: f.w * k, h: f.h * k, rot: (f.rot || 0) + (P.rot || 0), wrap: !!P.wrap });
  }
}

// `home` = place and size on the garment, kept while the artwork is on another kind of product.
// layers on pieces the new product does not have; meta / prev = new and previous product, place = where new
// artwork goes on the new product (PatternEditor.defaultPlacement)
const rank = ({ from, back }) => (from.side === 'inside' ? 4 : from.piece === 'front' ? 0 : back ? 1 : 2);
export function adaptLayers(layers, meta, prev, place) {
  const has = (id) => meta.pieces.some((p) => p.id === id);
  const groups = new Map();
  // artwork made on a mug or a cup: which face it is on
  const onBack = (f, on = prev) => {
    const m = on?.mainPlace, b = on?.backPlace;
    return !!(b && f.piece === b.piece && (m.piece !== b.piece || Math.abs(f.x - b.x) < Math.abs(f.x - m.x)));
  };
  // on a cup a straight logo is turned with its place on the unrolled cone (degrees)
  const lean = (f) => {
    const pc = prev?.pieces.find((p) => p.id === f.piece);
    return pc?.apex ? (Math.atan2((pc.bbox[0] + pc.bbox[2]) / 2 + f.x - pc.apex[0], pc.bbox[3] - f.y - pc.apex[1]) * 180) / Math.PI : 0;
  };
  const add = (l, f) => {
    const back = f.piece === 'back' || onBack(f);
    const from = { ...f, side: f.side || l.side || 'outside', rot: (f.rot || 0) - lean(f) };
    const k = f.piece + '|' + from.side + '|' + back;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ l, from, back });
  };
  const taken = new Set();
  for (const l of layers) {
    const spare = !!l.spare;
    if (spare) { l.visible = true; delete l.spare; } // was hidden for want of room
    if (has(l.piece)) {
      // project opened again: hidden artwork looks for a free face, it does not come back on top of the other one
      if (spare && meta.rigid) add(l, l.home || { ...l });
      else if (l.visible !== false) taken.add(l.side === 'inside' ? 'inside' : onBack(l, meta) ? 'back' : 'main');
      continue;
    }
    if (meta.rigid) {
      if (!prev?.rigid && !l.home) l.home = { piece: l.piece, x: l.x, y: l.y, w: l.w, h: l.h, rot: l.rot, wrap: !!l.wrap, side: l.side || 'outside' };
      add(l, l.home || { ...l });
    } else if (l.home && has(l.home.piece)) {
      Object.assign(l, l.home); delete l.home;
    } else if (l.home || prev?.rigid) add(l, l.home || { ...l });
    else { l.piece = meta.mainPlace?.piece || (has('front') ? 'front' : meta.pieces[0].id); l.x = 0; }
  }
  // an object has few print faces: the front (or the first artwork) takes the main one, the back the other one;
  // anything left over is hidden, not stacked on top, and comes back with the garment
  const order = [...groups.values()].sort((p, q) => rank(p[0]) - rank(q[0]));
  for (const items of order) {
    if (meta.rigid) {
      const side = meta.faces ? 'outside' : items[0].from.side, inside = side === 'inside';
      const slot = inside ? 'inside' : items[0].back && meta.backPlace ? 'back' : 'main', full = taken.has(slot);
      for (const { l } of items) {
        l.side = side;
        if (l.visible === false) continue;
        taken.add(slot);
        // no inside to print on: that artwork waits for a product that has one
        if (full || (items[0].from.side === 'inside' && !inside)) { l.visible = false; l.spare = true; }
      }
    }
    const back = items[0].back && (meta.rigid ? meta.backPlace : !items[0].l.home && has('back') && { ...place, piece: 'back', x: 0 });
    placeBlock(items, back || (meta.rigid ? meta.mainPlace : { ...place, ...(meta.kind === 'cap' ? { w: 8.5, h: 5.5 } : {}) }));
  }
}
