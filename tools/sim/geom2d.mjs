// 2D geometry helpers for sewing patterns (units: cm).
// A "path" is a list of cubic bezier / line parts: [{a,b,c,d}] (c,b = controls) or [{a,d}] lines.

export const v2 = (x, y) => [x, y];
export const add = (p, q) => [p[0] + q[0], p[1] + q[1]];
export const sub = (p, q) => [p[0] - q[0], p[1] - q[1]];
export const mul = (p, s) => [p[0] * s, p[1] * s];
export const len = (p) => Math.hypot(p[0], p[1]);
export const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

export function bez(a, b, c, d, t) {
  const u = 1 - t;
  return [
    u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0],
    u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1],
  ];
}

// line part
export const L = (a, d) => ({ a, d });
// cubic part
export const C = (a, b, c, d) => ({ a, b, c, d });
// curve through a, d with tangent directions handled by fractions (handy for smooth necklines)
export function partPoint(part, t) {
  if (!part.b) return lerp(part.a, part.d, t);
  return bez(part.a, part.b, part.c, part.d, t);
}

// dense polyline of a path
export function densify(path, perPart = 200) {
  const out = [];
  path.forEach((part, i) => {
    const n = part.b ? perPart : 2;
    for (let k = i === 0 ? 0 : 1; k <= n; k++) out.push(partPoint(part, k / n));
  });
  return out;
}

export function polyLength(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += len(sub(pts[i], pts[i - 1]));
  return s;
}

export function pathLength(path) {
  return polyLength(densify(path));
}

// n+1 points evenly spaced by arc length along the path (includes both ends)
export function resample(path, n) {
  const d = densify(path, 400);
  const cum = [0];
  for (let i = 1; i < d.length; i++) cum.push(cum[i - 1] + len(sub(d[i], d[i - 1])));
  const total = cum[cum.length - 1];
  const out = [];
  let j = 0;
  for (let k = 0; k <= n; k++) {
    const s = (total * k) / n;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const seg = cum[j + 1] - cum[j] || 1;
    out.push(lerp(d[j], d[j + 1], (s - cum[j]) / seg));
  }
  out[0] = d[0].slice();
  out[n] = d[d.length - 1].slice();
  return out;
}

export function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distToSeg(p, a, b) {
  const ab = sub(b, a), ap = sub(p, a);
  const t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1]) / (ab[0] * ab[0] + ab[1] * ab[1] || 1)));
  return len(sub(p, add(a, mul(ab, t))));
}

export function distToPoly(p, poly) {
  let m = Infinity;
  for (let i = 0; i < poly.length; i++) m = Math.min(m, distToSeg(p, poly[i], poly[(i + 1) % poly.length]));
  return m;
}

export function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  return a / 2;
}

export function bbox(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

// mirror a path across x = 0 and reverse it (to build the other half of a symmetric piece)
export function mirrorPath(path) {
  const m = (p) => [-p[0], p[1]];
  return path.slice().reverse().map((part) => (part.b ? C(m(part.d), m(part.c), m(part.b), m(part.a)) : L(m(part.d), m(part.a))));
}

// smooth curve from a to d leaving a along direction ta and arriving at d along direction td (unit-ish), with handle lengths
export function smooth(a, ta, d, td, ka = 0.4, kd = 0.4) {
  const l = len(sub(d, a));
  return C(a, add(a, mul(ta, l * ka)), sub(d, mul(td, l * kd)), d);
}

export function norm(p) {
  const l = len(p) || 1;
  return [p[0] / l, p[1] / l];
}
