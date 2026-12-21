// Font outlines (opentype.js). The app measures the printed letters with them and the Illustrator mockup draws
// them, so a text has exactly the same size in both (the browser's own text bounds are rounded outwards).
import { parse } from 'opentype.js';
import { FONTS, fontFile } from './fonts.js';

const base = import.meta.env?.BASE_URL ?? './';
const cache = new Map(); // font file → { promise, font }
const pick = (family, weight) => {
  const f = FONTS.find((x) => x.family === family) || FONTS[0];
  const w = f.weights.includes(weight) ? weight : f.weights[0];
  return { f, w, key: f.pkg + w };
};

export function loadOutlines(family, weight = 400) {
  const { f, w, key } = pick(family, weight);
  let e = cache.get(key);
  if (!e) {
    e = { font: null };
    e.promise = fetch(base + fontFile(f, w, 'woff')).then((r) => r.arrayBuffer()).then((b) => (e.font = parse(b))).catch(() => null);
    cache.set(key, e);
  }
  return e.promise;
}

// the parsed font when it is already loaded, else null
export function outlines(family, weight = 400) {
  return cache.get(pick(family, weight).key)?.font || null;
}
