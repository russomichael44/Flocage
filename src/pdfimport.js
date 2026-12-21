// Logos sent as PDF (or Illustrator "save as PDF"): the first page is drawn with pdf.js on a transparent
// background, cropped to the artwork and turned into a sharp PNG, which the app shows and paints on the
// garment. The original PDF is kept with it: the PDF mockup puts that page back as it is (vectors, CMYK
// colours, fonts), cut to the same frame.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

// pdf.js resources (colour profiles for CMYK files, image decoders, the standard fonts) are copied to
// pdfjs/ by vite.config.js
const RES = (import.meta.env?.BASE_URL ?? './') + 'pdfjs/';
let lib = null;
async function pdfjs() {
  if (!lib) {
    lib = await import('pdfjs-dist/legacy/build/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = workerUrl;
  }
  return lib;
}

export const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');

const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
// pdf.js opens its own canvas context without alpha (the page would come out black): hand it one with alpha
const draw = (page, c, viewport) => page.render({
  canvas: null, canvasContext: c.getContext('2d', { alpha: true, willReadFrequently: true }), viewport, background: 'rgba(0,0,0,0)',
}).promise;

// box around the artwork: pixels that are not transparent (and not the page white when the PDF paints
// an opaque white page)
function artworkBox(c) {
  const W = c.width, H = c.height, d = c.getContext('2d', { alpha: true, willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const white = (i) => d[i + 3] > 245 && d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245;
  const corners = [0, (W - 1) * 4, (H - 1) * W * 4, (H * W - 1) * 4];
  const paperWhite = corners.every(white);
  const isBg = paperWhite ? (i) => d[i + 3] < 8 || white(i) : (i) => d[i + 3] < 8;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (isBg((y * W + x) * 4)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const pad = 2;
  return { x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: Math.min(W, x1 + 1 + pad), y1: Math.min(H, y1 + 1 + pad) };
}

// → { file: PNG File, pages, map }: map takes a point of the PDF page (its own coordinates, in points)
// to the PNG, as fractions of its width and height (y down): [a, b, c, d, e, f] with
// u = a·x + c·y + e, v = b·x + d·y + f
export async function pdfToPng(file, maxSide = 3000) {
  const { getDocument } = await pdfjs();
  const res = new URL(RES, location.href).href;
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    wasmUrl: res + 'wasm/', iccUrl: res + 'iccs/', standardFontDataUrl: res + 'standard_fonts/',
    isEvalSupported: false,
  });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    // 1: small render of the whole page to find the artwork
    const unit = page.getViewport({ scale: 1 });
    const s1 = 1000 / Math.max(unit.width, unit.height);
    const v1 = page.getViewport({ scale: s1 });
    const c1 = makeCanvas(Math.ceil(v1.width), Math.ceil(v1.height));
    await draw(page, c1, v1);
    const b = artworkBox(c1) || { x0: 0, y0: 0, x1: c1.width, y1: c1.height };
    // 2: that area only, sharp (longest side ≈ maxSide px, at most 16 Mpx)
    const bw = (b.x1 - b.x0) / s1, bh = (b.y1 - b.y0) / s1;
    let s2 = Math.min(maxSide / Math.max(bw, bh), 40);
    s2 = Math.min(s2, Math.sqrt(16e6 / (bw * bh)));
    const v2 = page.getViewport({ scale: s2, offsetX: -(b.x0 / s1) * s2, offsetY: -(b.y0 / s1) * s2 });
    const c2 = makeCanvas(Math.max(1, Math.round(bw * s2)), Math.max(1, Math.round(bh * s2)));
    await draw(page, c2, v2);
    const blob = await new Promise((r) => c2.toBlob(r, 'image/png'));
    if (!blob) throw new Error('PDF render failed');
    const name = (file.name || 'logo.pdf').replace(/\.pdf$/i, '') + '.png';
    const [a, b2, c, d, e, f] = v2.transform, W = c2.width, H = c2.height;
    const map = [a / W, b2 / H, c / W, d / H, e / W, f / H];
    return { file: new File([blob], name, { type: 'image/png' }), pages: doc.numPages, map };
  } finally {
    task.destroy();
  }
}
