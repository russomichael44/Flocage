// Colour helpers shared by the texture painter and the 3D parts (no other module needed: also used by the 3D file).

function ease(u, sharp) {
  // sharp 0 → linear, 1 → step
  const k = 1 + sharp * 9;
  const a = Math.pow(u, k), b = Math.pow(1 - u, k);
  return a / (a + b);
}

export function hexToRgb(h) {
  h = h.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
export function mix(a, b, t) { const A = hexToRgb(a), B = hexToRgb(b); return rgbToHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t); }
export function shade(h, f) { const [r, g, b] = hexToRgb(h); return rgbToHex(r * f, g * f, b * f); }
export function luminance(h) { const [r, g, b] = hexToRgb(h); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }

// colour of the garment-wide gradient at t (0 = top, 1 = bottom)
export function gradientAt(list, t) {
  const stops = list.slice().sort((p, q) => p.pos - q.pos);
  if (t <= stops[0].pos) return stops[0].color;
  for (let i = 0; i < stops.length - 1; i++) {
    const A = stops[i], B = stops[i + 1];
    if (t <= B.pos) return mix(A.color, B.color, ease((t - A.pos) / (B.pos - A.pos || 1), A.sharp ?? 0.5));
  }
  return stops[stops.length - 1].color;
}

// the same gradient as canvas colour stops [position, colour]: a few intermediate stops with eased mixing (the
// diamond handle = blend sharpness)
export function gradientStops(list) {
  const stops = list.slice().sort((p, q) => p.pos - q.pos), at = (v) => Math.min(1, Math.max(0, v)), out = [];
  stops.forEach((A, i) => {
    out.push([at(A.pos), A.color]);
    const B = stops[i + 1];
    if (B) for (let k = 1; k < 6; k++) out.push([at(A.pos + ((B.pos - A.pos) * k) / 6), mix(A.color, B.color, ease(k / 6, A.sharp ?? 0.5))]);
  });
  return out;
}

// Aluminium sheet, brushed along its length: one picture of 8 x 4 cm shared by the print face and the rest of the
// object, so the lines run on from one to the other
export const ALU = '#cdd0d3', SHEET = [8, 4];
let sheet = null;
export function brushedSheet() {
  if (sheet) return sheet;
  sheet = document.createElement('canvas'); sheet.width = 2048; sheet.height = 1024;
  const x = sheet.getContext('2d');
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  x.fillStyle = ALU; x.fillRect(0, 0, 2048, 1024);
  for (let j = 0; j < 1024; j += 2) for (let i = -rnd() * 900; i < 2048;) {
    const len = 250 + 1500 * rnd(), v = rnd();
    x.fillStyle = v > 0.5 ? `rgba(255,255,255,${(0.42 * (v - 0.5)).toFixed(3)})` : `rgba(0,0,0,${(0.2 * (0.5 - v)).toFixed(3)})`;
    x.fillRect(i, j, len, 2);
    i += len;
  }
  return sheet;
}
