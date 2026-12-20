// Triangulates pattern pieces into a fairly uniform mesh (spacing h), keeping the boundary samples
// shared with the seams.
import Delaunator from 'delaunator';
import Constrainautor from '@kninnug/constrainautor';
import { resample, pointInPoly, distToPoly, pathLength } from './geom2d.mjs';

// segment refs: 'piece.segment' or '-piece.segment'
export function parseRef(r) {
  const rev = r.startsWith('-');
  const [piece, seg] = (rev ? r.slice(1) : r).split('.');
  return { piece, seg, rev };
}

// decide how many intervals each segment gets so that both sides of every seam match
export function segmentCounts(g, h) {
  const counts = {};
  const segLen = (ref) => {
    const pc = g.pieces.find((p) => p.id === ref.piece);
    if (!pc) throw new Error('unknown piece ' + ref.piece);
    const s = pc.segments.find((s) => s.name === ref.seg);
    if (!s) throw new Error('unknown segment ' + ref.piece + '.' + ref.seg);
    return pathLength(s.path);
  };
  for (const seam of g.seams) {
    const A = seam.a.map(parseRef), B = seam.b.map(parseRef);
    const la = A.map(segLen), lb = B.map(segLen);
    const ta = la.reduce((s, v) => s + v, 0), tb = lb.reduce((s, v) => s + v, 0);
    const n = Math.max(A.length, B.length, Math.round(Math.max(ta, tb) / h));
    const distribute = (refs, ls, total) => {
      let acc = 0, prev = 0;
      refs.forEach((r, i) => {
        acc += ls[i];
        const end = i === refs.length - 1 ? n : Math.max(prev + 1, Math.round((acc / total) * n));
        counts[r.piece + '.' + r.seg] = end - prev;
        prev = end;
      });
    };
    distribute(A, la, ta);
    distribute(B, lb, tb);
    seam.n = n;
  }
  for (const pc of g.pieces) for (const s of pc.segments) {
    const key = pc.id + '.' + s.name;
    if (!counts[key]) counts[key] = Math.max(1, Math.round(pathLength(s.path) / h));
  }
  return counts;
}

export function meshPiece(piece, counts, h, jitter = 0.12, seed = 1) {
  let rnd = seed * 9301 + 49297;
  const rand = () => { rnd = (rnd * 9301 + 49297) % 233280; return rnd / 233280; };
  const pts = [];
  const segVerts = {};
  for (const s of piece.segments) {
    const n = counts[piece.id + '.' + s.name];
    const sp = resample(s.path, n);
    const idx = [];
    for (let k = 0; k < n; k++) { idx.push(pts.length); pts.push(sp[k]); }
    segVerts[s.name] = idx; // the end vertex is the start of the next segment (filled below)
  }
  // close: append the start of the next segment to each list
  const names = piece.segments.map((s) => s.name);
  names.forEach((nm, i) => segVerts[nm].push(segVerts[names[(i + 1) % names.length]][0]));
  const nBoundary = pts.length;
  const poly = pts.slice();
  // interior: hexagonal grid
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const dy = h * Math.sqrt(3) / 2;
  let row = 0;
  for (let y = y0 + dy * 0.5; y < y1; y += dy, row++) {
    for (let x = x0 + (row % 2 ? h / 2 : 0); x < x1; x += h) {
      const p = [x + (rand() - 0.5) * jitter * h, y + (rand() - 0.5) * jitter * h];
      if (!pointInPoly(p, poly)) continue;
      if (distToPoly(p, poly) < 0.6 * h) continue;
      pts.push(p);
    }
  }
  const del = Delaunator.from(pts);
  const con = new Constrainautor(del);
  for (let i = 0; i < nBoundary; i++) {
    try { con.constrainOne(i, (i + 1) % nBoundary); } catch (e) { /* ignore rare failures */ }
  }
  const tris = [];
  const T = del.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t], b = T[t + 1], c = T[t + 2];
    const cx = (pts[a][0] + pts[b][0] + pts[c][0]) / 3, cy = (pts[a][1] + pts[b][1] + pts[c][1]) / 3;
    if (!pointInPoly([cx, cy], poly)) continue;
    // CCW in pattern space (outward normal toward the viewer)
    const area = (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[c][0] - pts[a][0]) * (pts[b][1] - pts[a][1]);
    if (Math.abs(area) < 1e-6) continue;
    if (area > 0) tris.push(a, b, c); else tris.push(a, c, b);
  }
  return { pts, tris, segVerts, nBoundary };
}
