// Sewing pattern editor: real-size pieces with rulers, artwork placement (move / scale / rotate / snap).
import { store } from './state.js';
import { renderLayer } from './layers.js';
import { layerInstances, isTrim } from './atlas.js';
import { shade, luminance, mix, gradientAt } from './colour.js';
import { t, tr, getLang } from './i18n.js';

const UNIT = { mm: 0.1, cm: 1, in: 2.54 };
export const fmt = (cm, unit, d = 1) => {
  if (unit === 'mm') return (cm * 10).toFixed(0);
  if (unit === 'in') return (cm / 2.54).toFixed(2);
  return cm.toFixed(d);
};

export class PatternEditor {
  constructor(canvas, wrap) {
    this.canvas = canvas;
    this.wrap = wrap;
    this.ctx = canvas.getContext('2d');
    this.side = 'outside';
    this.tool = 'select';
    this.zoom = 1; // relative to fit
    this.fitScale = 4; // px per cm at zoom 1 (CSS px)
    this.pan = { x: 0, y: 0 }; // sheet cm at the screen origin
    this.grid = false;
    this.pieces = [];
    this.pointers = new Map();
    this.guides = [];
    this.needs = true;
    this.spaceDown = false;
    this.ruler = 22;
    this.garmentRev = 0;
    this.fontsRev = 0;
    document.fonts?.addEventListener?.('loadingdone', () => { this.fontsRev++; this.needs = true; });
    new ResizeObserver(() => this.resize()).observe(wrap);
    this.bind();
    const loop = () => { if (this.needs) { this.needs = false; this.draw(); } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  setGarment(meta) {
    this.meta = meta;
    this.garmentRev++;
    // layout: strips (ribs) on top, sleeves, then the body pieces
    const P = meta.pieces.map((p, i) => ({ ...p, i, w: p.bbox[2] - p.bbox[0], h: p.bbox[3] - p.bbox[1] }));
    const rows = meta.layout ? meta.layout.map((r) => r.map((id) => P.find((p) => p.id === id)).filter(Boolean)) : [
      P.filter((p) => p.material === 'rib'),
      P.filter((p) => p.id.startsWith('sleeve')).sort((a, b) => (a.id === 'sleeveN' ? -1 : 1)),
      P.filter((p) => ['front', 'sideN', 'sideP', 'back'].includes(p.id)).sort((a, b) => ['front', 'sideN', 'sideP', 'back'].indexOf(a.id) - ['front', 'sideN', 'sideP', 'back'].indexOf(b.id)),
      P.filter((p) => !p.id.startsWith('sleeve') && p.material !== 'rib' && !['front', 'sideN', 'sideP', 'back'].includes(p.id)),
    ].filter((r) => r.length);
    const gap = meta.gap ? meta.gap[0] : meta.rigid ? 3 : 8, labelGap = meta.gap ? meta.gap[1] : meta.rigid ? 2.5 : meta.layout ? 10 : 7;
    const rowW = rows.map((r) => r.reduce((s, p) => s + p.w, 0) + gap * (r.length - 1));
    const W = Math.max(...rowW);
    let y = 0;
    this.pieces = [];
    for (const [ri, r] of rows.entries()) {
      let x = (W - rowW[ri]) / 2;
      const h = Math.max(...r.map((p) => p.h));
      if (ri === 0 && r.length > 2 && !meta.layout) {
        // strips: wrap into several lines if too long
        let lx = 0, ly = y;
        for (const p of r) {
          if (lx + p.w > W && lx > 0) { lx = 0; ly += p.h + labelGap + 2; }
          this.pieces.push({ ...p, ox: lx, oy: ly });
          lx += p.w + gap;
        }
        y = ly + Math.max(...r.map((p) => p.h)) + labelGap + gap;
        continue;
      }
      for (const p of r) { this.pieces.push({ ...p, ox: x, oy: y + (h - p.h) }); x += p.w + gap; }
      y += h + labelGap + gap;
    }
    this.sheet = { w: W, h: y };
    this.fit();
  }

  pieceById(id) { return this.pieces.find((p) => p.id === id); }
  // piece local (pattern) → sheet
  toSheet(pc, x, y) { return [pc.ox + (x - pc.bbox[0]), pc.oy + (pc.bbox[3] - y)]; }
  layerCenter(l) { const pc = this.pieceById(l.piece); if (!pc) return null; return [pc.ox + pc.w / 2 + l.x, pc.oy + l.y]; }
  get scale() { return this.fitScale * this.zoom; }
  toScreen(X, Y) { return [(X - this.pan.x) * this.scale + this.ruler, (Y - this.pan.y) * this.scale + this.ruler]; }
  toWorld(sx, sy) { return [(sx - this.ruler) / this.scale + this.pan.x, (sy - this.ruler) / this.scale + this.pan.y]; }

  resize() {
    const r = this.wrap.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.W = r.width; this.H = r.height;
    this.canvas.width = Math.max(1, r.width * dpr); this.canvas.height = Math.max(1, r.height * dpr);
    if (this.sheet && !this.fitted) this.fit();
    this.needs = true;
  }

  fit() {
    if (!this.sheet || !this.W) return;
    const padL = 80, pad = 40;
    const sx = (this.W - this.ruler - padL - pad) / this.sheet.w, sy = (this.H - this.ruler - pad * 2 - 30) / this.sheet.h;
    this.fitScale = Math.max(0.5, Math.min(sx, sy));
    this.zoom = 1;
    const visW = (this.W - this.ruler) / this.scale, visH = (this.H - this.ruler) / this.scale;
    this.pan.x = -(visW - this.sheet.w) / 2 - (padL - pad) / 2 / this.scale;
    this.pan.y = -(visH - this.sheet.h) / 2 + 4 / this.scale;
    this.fitted = true;
    this.needs = true;
    this.onZoom?.(this.zoom);
  }

  zoomAt(f, sx, sy) {
    const [wx, wy] = this.toWorld(sx, sy);
    this.zoom = Math.max(0.25, Math.min(12, this.zoom * f));
    this.pan.x = wx - (sx - this.ruler) / this.scale;
    this.pan.y = wy - (sy - this.ruler) / this.scale;
    this.needs = true;
    this.onZoom?.(this.zoom);
  }

  // ------------------------------------------------------------------------------------------------------------
  fabricFill(ctx, pc) {
    const f = store.project.fabric;
    const inside = this.side === 'inside';
    const meta = this.meta;
    const dim = inside && !meta.rigid ? 0.86 : 1;
    if (pc.metal) {
      const at = (y) => this.toScreen(...this.toSheet(pc, 0, y))[1] * this.dpr, m = ctx.createLinearGradient(0, at(pc.bbox[3]), 0, at(pc.bbox[1]));
      [[0, '#d9dcdf'], [0.35, '#c6c9cd'], [0.6, '#d0d3d7'], [1, '#b7bbc0']].forEach(([p, c]) => m.addColorStop(p, c));
      return m;
    }
    if (pc.color) return pc.color;
    if (f.trims && isTrim(meta, pc, inside)) return shade(f.trimColor, dim);
    if (f.mode !== 'gradient') return shade(f.color, dim);
    const ymin = meta.bounds.min[1], ymax = meta.bounds.max[1];
    const [a, b, c] = pc.height;
    const tAt = (x, y) => (ymax - (a * x + b * y + c)) / (ymax - ymin);
    const cx = (pc.bbox[0] + pc.bbox[2]) / 2, cy = (pc.bbox[1] + pc.bbox[3]) / 2;
    const t0 = tAt(cx, cy), tx = tAt(cx + 1, cy) - t0, ty = tAt(cx, cy + 1) - t0;
    const g2 = tx * tx + ty * ty || 1e-9;
    if (!tx && !ty) return shade(gradientAt(f.stops, t0), dim);
    const p0 = [cx - (t0 * tx) / g2, cy - (t0 * ty) / g2], p1 = [p0[0] + tx / g2, p0[1] + ty / g2];
    const s0 = this.toScreen(...this.toSheet(pc, ...p0)), s1 = this.toScreen(...this.toSheet(pc, ...p1));
    const d = this.dpr;
    const g = ctx.createLinearGradient(s0[0] * d, s0[1] * d, s1[0] * d, s1[1] * d);
    for (const s of f.stops.slice().sort((p, q) => p.pos - q.pos)) g.addColorStop(Math.max(0, Math.min(1, s.pos)), shade(s.color, dim));
    return g;
  }

  piecePath(ctx, pc) {
    const d = this.dpr;
    ctx.beginPath();
    // holes turn the other way round, so they stay empty when the piece is filled
    for (const loop of [pc.outline, ...(pc.holes || [])]) {
      loop.forEach(([x, y], k) => {
        const [sx, sy] = this.toScreen(...this.toSheet(pc, x, y));
        k ? ctx.lineTo(sx * d, sy * d) : ctx.moveTo(sx * d, sy * d);
      });
      ctx.closePath();
    }
  }

  draw() {
    const ctx = this.ctx;
    const W = this.canvas.width, H = this.canvas.height;
    const light = document.documentElement.classList.contains('light');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!this.meta) { ctx.fillStyle = light ? '#e9e9e6' : '#1a1d1f'; ctx.fillRect(0, 0, W, H); return; }
    // the pieces (fill and shadow, centre lines, outlines, names) only change with the view, the fabric or the
    // units: they are drawn once into two cached images, under and over the artwork, so moving artwork only
    // redraws the artwork
    const key = JSON.stringify([W, H, this.dpr, this.pan.x, this.pan.y, this.scale, this.side, light, this.grid,
      store.project.units, store.project.fabric, getLang(), this.garmentRev, this.fontsRev]);
    if (key !== this.staticKey) { this.staticKey = key; this.drawStatic(light); }
    ctx.drawImage(this.under, 0, 0);
    const layers = store.project.layers.filter((l) => (l.side || 'outside') === this.side && l.visible !== false);
    // each layer plus its copies carried over the seams onto the neighbouring pieces
    const insts = layerInstances(this.meta, layers);
    for (const pc of this.pieces) {
      ctx.save();
      this.piecePath(ctx, pc);
      ctx.clip();
      for (const it of insts) if (it.piece === pc.id) this.drawLayer(ctx, it.l, it.wrapped ? it : null);
      ctx.restore();
    }
    ctx.drawImage(this.over, 0, 0);
    this.drawSelection(ctx);
    this.drawGuides(ctx);
    this.drawRulers(ctx, light);
  }

  drawStatic(light) {
    const d = this.dpr, W = this.canvas.width, H = this.canvas.height;
    const sized = (c) => { c = c || document.createElement('canvas'); if (c.width !== W) c.width = W; if (c.height !== H) c.height = H; return c; };
    this.under = sized(this.under); this.over = sized(this.over);
    const ctx = this.under.getContext('2d'), top = this.over.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    top.setTransform(1, 0, 0, 1, 0, 0);
    top.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement);
    ctx.fillStyle = light ? '#e9e9e6' : '#1a1d1f';
    ctx.fillRect(0, 0, W, H);
    const unit = store.project.units;
    // grid
    if (this.grid) {
      const step = this.scale > 6 ? 1 : this.scale > 2.5 ? 5 : 10;
      ctx.fillStyle = light ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.08)';
      const [x0, y0] = this.toWorld(this.ruler, this.ruler), [x1, y1] = this.toWorld(this.W, this.H);
      for (let x = Math.floor(x0 / step) * step; x < x1; x += step) for (let y = Math.floor(y0 / step) * step; y < y1; y += step) {
        const [sx, sy] = this.toScreen(x, y); ctx.fillRect(sx * d - 1, sy * d - 1, 2, 2);
      }
    }
    for (const pc of this.pieces) {
      // under the artwork: the piece in the fabric colour, with its shadow
      ctx.save();
      this.piecePath(ctx, pc);
      ctx.fillStyle = this.fabricFill(ctx, pc);
      ctx.shadowColor = 'rgba(0,0,0,0.25)'; ctx.shadowBlur = 10 * d; ctx.shadowOffsetY = 2 * d;
      ctx.fill();
      ctx.restore();
      // over the artwork: centre line, outline, name and size
      top.save();
      this.piecePath(top, pc);
      top.clip();
      const base = store.project.fabric.color;
      const lum = luminance(store.project.fabric.mode === 'gradient' ? store.project.fabric.stops[0].color : base);
      top.strokeStyle = lum > 0.55 ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.3)';
      top.setLineDash([4 * d, 4 * d]); top.lineWidth = d;
      const cx = (pc.bbox[0] + pc.bbox[2]) / 2;
      const [ax, ay] = this.toScreen(...this.toSheet(pc, cx, pc.bbox[3])), [bx, by] = this.toScreen(...this.toSheet(pc, cx, pc.bbox[1]));
      if (pc.guides) this.drawPieceGuides(top, pc);
      else if (pc.material !== 'rib' && !this.meta.rigid) { top.beginPath(); top.moveTo(ax * d, ay * d); top.lineTo(bx * d, by * d); top.stroke(); }
      top.setLineDash([]);
      top.restore();
      top.save();
      this.piecePath(top, pc);
      top.lineWidth = 1 * d; top.strokeStyle = light ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.18)';
      top.stroke();
      top.restore();
      const [lx, ly] = this.toScreen(pc.ox + pc.w / 2, pc.oy + pc.h);
      const fs = Math.max(9, Math.min(14, this.scale * 2.4));
      top.textAlign = 'center';
      top.fillStyle = light ? '#2a2d30' : '#d9dde0';
      top.font = `500 ${fs * d}px Inter, sans-serif`;
      const name = this.pieceLabel(pc);
      // narrow pieces (cap panels): the name goes on two lines instead of running into the neighbours
      const room = (pc.w + 6) * this.scale * d;
      let lines = [name];
      if (top.measureText(name).width > room && name.includes(' ')) {
        const words = name.split(' ');
        let best = null;
        for (let k = 1; k < words.length; k++) {
          const a = words.slice(0, k).join(' '), b = words.slice(k).join(' ');
          const wmax = Math.max(top.measureText(a).width, top.measureText(b).width);
          if (!best || wmax < best.w) best = { w: wmax, l: [a, b] };
        }
        lines = best.l;
      }
      lines.forEach((ln, k) => top.fillText(ln, lx * d, (ly + fs + 6 + k * fs * 1.15) * d));
      const extra = (lines.length - 1) * fs * 1.15;
      top.fillStyle = css.getPropertyValue('--muted') || '#8d969d';
      top.font = `400 ${fs * 0.86 * d}px Inter, sans-serif`;
      const dec = this.meta.small && unit === 'cm' ? 1 : 0; // small faces: to the millimetre
      const dims = `${fmt(pc.w, unit, dec)} × ${fmt(pc.h, unit, dec)} ${unit}`;
      const dimsFull = this.meta.rigid ? dims : `${dims} · ${tr({ fr: 'coupe 1', en: 'cut 1' })}`;
      top.fillText(top.measureText(dimsFull).width > room ? dims : dimsFull, lx * d, (ly + fs * 2.1 + 8 + extra) * d);
    }
  }

  // faces of a mug or a cup on its unrolled surface (dashed line and name)
  drawPieceGuides(ctx, pc) {
    const d = this.dpr;
    const at = (x, y) => this.toScreen(...this.toSheet(pc, x, y)).map((v) => v * d);
    const line = (pts) => { ctx.beginPath(); pts.forEach((p, k) => { const [X, Y] = at(...p); k ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }); ctx.stroke(); };
    const fs = Math.max(10, Math.min(13, this.scale * 0.6)) * d;
    for (const g of pc.guides) {
      line([[g.x, pc.bbox[3]], [g.x, pc.bbox[1]]]);
      ctx.save();
      ctx.fillStyle = String(ctx.strokeStyle).startsWith('rgba(0') ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.7)'; ctx.textAlign = 'left'; ctx.font = `500 ${fs}px Inter, sans-serif`;
      const [X, Y] = at(g.x, pc.bbox[1]);
      ctx.fillText(tr(g.label), X + 5 * d, Y - (pc.apex ? 1.3 * this.scale * d : 0) - 6 * d);
      ctx.restore();
    }
  }

  // on an unrolled cone, "straight" turns with the position: angle (degrees) of a piece's vertical at a layer
  leanAt(l, x = l.x, y = l.y) {
    const pc = this.pieceById(l.piece);
    if (!pc?.apex) return 0;
    return (Math.atan2((pc.bbox[0] + pc.bbox[2]) / 2 + x - pc.apex[0], pc.bbox[3] - y - pc.apex[1]) * 180) / Math.PI;
  }
  // centres a layer on the nearest face (mug: front or back) or on its piece
  centre(l) {
    const pc = this.pieceById(l.piece), lean = this.leanAt(l);
    const mid = pc ? (pc.bbox[0] + pc.bbox[2]) / 2 : 0;
    l.x = (pc?.guides || []).reduce((b, g) => (Math.abs(g.x - mid - l.x) < Math.abs(b - l.x) ? g.x - mid : b), pc?.guides ? Infinity : 0);
    l.rot -= lean - this.leanAt(l);
  }

  pieceLabel(pc) {
    const names = {
      front: { fr: 'Devant', en: 'Front' }, back: { fr: 'Dos', en: 'Back' },
      sleeveP: { fr: 'Manche gauche', en: 'Left sleeve' }, sleeveN: { fr: 'Manche droite', en: 'Right sleeve' },
      neckRib: { fr: 'Bord-côte encolure', en: 'Neck rib' }, cuffP: { fr: 'Poignet gauche', en: 'Left cuff' }, cuffN: { fr: 'Poignet droit', en: 'Right cuff' },
      waistband: { fr: 'Bord-côte bas', en: 'Waistband' }, sideP: { fr: 'Côté gauche (filet)', en: 'Left side (mesh)' }, sideN: { fr: 'Côté droit (filet)', en: 'Right side (mesh)' },
      hoodP: { fr: 'Capuche gauche', en: 'Left hood' }, hoodN: { fr: 'Capuche droite', en: 'Right hood' }, pocket: { fr: 'Poche', en: 'Pocket' },
    };
    if (pc.label && typeof pc.label === 'object') return tr(pc.label);
    return tr(names[pc.id]) || pc.label || pc.id;
  }

  drawLayer(ctx, l, inst = null) {
    let c, rot = l.rot;
    if (inst) {
      // copy on a sewn neighbour: centre and angle in that piece's pattern frame (y up), the sheet is y down
      const pc = this.pieceById(inst.piece);
      if (!pc) return;
      c = this.toSheet(pc, inst.cx, inst.cy);
      rot = inst.rot;
    } else c = this.layerCenter(l);
    if (!c) return;
    const d = this.dpr;
    const [sx, sy] = this.toScreen(c[0], c[1]);
    const ppc = this.scale * d;
    const can = renderLayer(l, Math.min(140, ppc));
    ctx.save();
    ctx.translate(sx * d, sy * d);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.globalAlpha = l.opacity ?? 1;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(can, (-l.w / 2) * ppc, (-l.h / 2) * ppc, l.w * ppc, l.h * ppc);
    ctx.restore();
  }

  corners(l) {
    const c = this.layerCenter(l);
    const a = (l.rot * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
      const x = (u * l.w) / 2, y = (v * l.h) / 2;
      return [c[0] + x * ca - y * sa, c[1] + x * sa + y * ca];
    });
  }

  aabb(l) {
    const cs = this.corners(l);
    const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }

  drawSelection(ctx) {
    const sel = store.selected.filter((l) => (l.side || 'outside') === this.side);
    const d = this.dpr;
    const unit = store.project.units;
    for (const l of sel) {
      const cs = this.corners(l).map((p) => this.toScreen(...p));
      ctx.save();
      ctx.strokeStyle = '#57b085'; ctx.lineWidth = 1.5 * d;
      ctx.beginPath(); cs.forEach(([x, y], k) => (k ? ctx.lineTo(x * d, y * d) : ctx.moveTo(x * d, y * d))); ctx.closePath(); ctx.stroke();
      if (sel.length === 1 && !l.locked) {
        for (const [x, y] of cs) { ctx.fillStyle = '#fff'; ctx.fillRect(x * d - 4.5 * d, y * d - 4.5 * d, 9 * d, 9 * d); ctx.strokeRect(x * d - 4.5 * d, y * d - 4.5 * d, 9 * d, 9 * d); }
        const r = this.rotHandle(l);
        ctx.beginPath(); ctx.moveTo(((cs[0][0] + cs[1][0]) / 2) * d, ((cs[0][1] + cs[1][1]) / 2) * d); ctx.lineTo(r[0] * d, r[1] * d); ctx.stroke();
        ctx.beginPath(); ctx.arc(r[0] * d, r[1] * d, 5.5 * d, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
        // size + distances
        const bb = this.aabb(l);
        const pc = this.pieceById(l.piece);
        const label = `${fmt(l.w, unit)} × ${fmt(l.h, unit)} ${unit}`;
        const [bx, by] = this.toScreen((bb.x0 + bb.x1) / 2, bb.y1);
        ctx.font = `600 ${11.5 * d}px Inter, sans-serif`;
        const tw = ctx.measureText(label).width + 12 * d;
        ctx.fillStyle = '#57b085';
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx * d - tw / 2, by * d + 8 * d, tw, 20 * d, 5 * d) : ctx.rect(bx * d - tw / 2, by * d + 8 * d, tw, 20 * d); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, bx * d, by * d + 18 * d);
        if (pc) {
          // from the top of the piece
          const topY = pc.oy;
          const [tx0, ty0] = this.toScreen((bb.x0 + bb.x1) / 2, topY), [, ty1] = this.toScreen(0, bb.y0);
          ctx.setLineDash([3 * d, 3 * d]); ctx.strokeStyle = 'rgba(87,176,133,0.9)'; ctx.lineWidth = d;
          ctx.beginPath(); ctx.moveTo(tx0 * d, ty0 * d); ctx.lineTo(tx0 * d, ty1 * d); ctx.stroke(); ctx.setLineDash([]);
          const dt = bb.y0 - topY;
          if (Math.abs(ty1 - ty0) > 24) {
            ctx.font = `500 ${10.5 * d}px Inter, sans-serif`;
            ctx.fillStyle = '#57b085'; ctx.textAlign = 'left';
            ctx.fillText(`${fmt(dt, unit)} ${unit}`, tx0 * d + 5 * d, ((ty0 + ty1) / 2) * d);
          }
        }
      }
      ctx.restore();
    }
  }

  drawGuides(ctx) {
    const d = this.dpr;
    ctx.save();
    ctx.strokeStyle = '#ff4fa3'; ctx.lineWidth = d;
    for (const g of this.guides) {
      ctx.beginPath();
      if (g.x !== undefined) { const [sx] = this.toScreen(g.x, 0); ctx.moveTo(sx * d, 0); ctx.lineTo(sx * d, this.canvas.height); }
      else { const [, sy] = this.toScreen(0, g.y); ctx.moveTo(0, sy * d); ctx.lineTo(this.canvas.width, sy * d); }
      ctx.stroke();
    }
    ctx.restore();
  }

  drawRulers(ctx, light) {
    const d = this.dpr, R = this.ruler;
    const unit = store.project.units;
    const u = UNIT[unit];
    ctx.save();
    ctx.fillStyle = light ? '#f5f5f3' : '#202326';
    ctx.fillRect(0, 0, this.canvas.width, R * d); ctx.fillRect(0, 0, R * d, this.canvas.height);
    ctx.strokeStyle = light ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.35)';
    ctx.fillStyle = light ? '#5a6066' : '#9aa2a8';
    ctx.font = `${9.5 * d}px Inter, sans-serif`;
    ctx.lineWidth = d;
    // tick spacing in units
    const pxPerUnit = this.scale * u;
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500];
    const major = steps.find((s) => s * pxPerUnit >= 48) || 500;
    const minor = major / (major % 5 === 0 ? 5 : 2);
    const [wx0, wy0] = this.toWorld(R, R), [wx1, wy1] = this.toWorld(this.W, this.H);
    const origin = this.sheet ? [0, 0] : [0, 0];
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    for (let v = Math.floor((wx0 - origin[0]) / u / minor) * minor; v * u + origin[0] < wx1; v += minor) {
      const [sx] = this.toScreen(v * u + origin[0], 0);
      if (sx < R) continue;
      const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      ctx.beginPath(); ctx.moveTo(sx * d, R * d); ctx.lineTo(sx * d, (isMajor ? R * 0.35 : R * 0.7) * d); ctx.stroke();
      if (isMajor) ctx.fillText(String(Math.round(v * 100) / 100), sx * d + 3 * d, 3 * d);
    }
    for (let v = Math.floor((wy0 - origin[1]) / u / minor) * minor; v * u + origin[1] < wy1; v += minor) {
      const [, sy] = this.toScreen(0, v * u + origin[1]);
      if (sy < R) continue;
      const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      ctx.beginPath(); ctx.moveTo(R * d, sy * d); ctx.lineTo((isMajor ? R * 0.35 : R * 0.7) * d, sy * d); ctx.stroke();
      if (isMajor) { ctx.save(); ctx.translate(3 * d, sy * d + 3 * d); ctx.rotate(Math.PI / 2); ctx.fillText(String(Math.round(v * 100) / 100), 0, -R * 0.6 * d); ctx.restore(); }
    }
    ctx.fillStyle = light ? '#e8e8e4' : '#2a2e31';
    ctx.fillRect(0, 0, R * d, R * d);
    ctx.fillStyle = light ? '#5a6066' : '#9aa2a8';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(unit, (R / 2) * d, (R / 2) * d);
    ctx.restore();
  }

  // ------------------------------------------------------------------------------------------------------------
  rotHandle(l) {
    const cs = this.corners(l).map((p) => this.toScreen(...p));
    const mx = (cs[0][0] + cs[1][0]) / 2, my = (cs[0][1] + cs[1][1]) / 2;
    const a = (l.rot * Math.PI) / 180;
    return [mx + Math.sin(a) * 26, my - Math.cos(a) * 26];
  }

  hitLayer(wx, wy) {
    const layers = store.project.layers.filter((l) => (l.side || 'outside') === this.side && l.visible !== false);
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      const c = this.layerCenter(l); if (!c) continue;
      const a = (-l.rot * Math.PI) / 180;
      const dx = wx - c[0], dy = wy - c[1];
      const x = dx * Math.cos(a) - dy * Math.sin(a), y = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(x) <= l.w / 2 && Math.abs(y) <= l.h / 2) return l;
    }
    return null;
  }

  pieceAt(wx, wy) {
    for (const pc of this.pieces) {
      if (wx < pc.ox || wx > pc.ox + pc.w || wy < pc.oy || wy > pc.oy + pc.h) continue;
      const x = pc.bbox[0] + (wx - pc.ox), y = pc.bbox[3] - (wy - pc.oy);
      let inside = false;
      const P = pc.outline;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) inside = !inside;
      }
      if (inside) return pc;
    }
    return null;
  }

  nearestPiece(wx, wy) {
    let best = null, bd = Infinity;
    for (const pc of this.pieces) {
      const cx = pc.ox + pc.w / 2, cy = pc.oy + pc.h / 2;
      const dd = Math.max(0, Math.abs(wx - cx) - pc.w / 2) + Math.max(0, Math.abs(wy - cy) - pc.h / 2);
      if (dd < bd) { bd = dd; best = pc; }
    }
    return best;
  }

  bind() {
    const el = this.canvas;
    const pos = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [sx, sy] = pos(e);
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0 && !e.shiftKey && Math.abs(e.deltaX) < 1) this.zoomAt(Math.exp(-e.deltaY * 0.0018), sx, sy);
      else { this.pan.x += e.deltaX / this.scale; this.pan.y += e.deltaY / this.scale; this.needs = true; }
    }, { passive: false });
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      const p = pos(e);
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 2) { this.startPinch(); return; }
      const [wx, wy] = this.toWorld(...p);
      const panning = this.tool === 'pan' || e.button === 1 || this.spaceDown;
      if (panning) { this.drag = { mode: 'pan', start: p, pan: { ...this.pan } }; return; }
      // handles of the single selection
      const sel = store.selected.filter((l) => (l.side || 'outside') === this.side);
      if (sel.length === 1 && !sel[0].locked) {
        const l = sel[0];
        const rh = this.rotHandle(l);
        if (Math.hypot(p[0] - rh[0], p[1] - rh[1]) < 12) { store.checkpoint(); this.drag = { mode: 'rotate', l, c: this.layerCenter(l), start: p }; return; }
        const cs = this.corners(l).map((q) => this.toScreen(...q));
        const k = cs.findIndex((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 11);
        if (k >= 0) { store.checkpoint(); this.drag = { mode: 'scale', l, k, c: this.layerCenter(l), w: l.w, h: l.h, start: [wx, wy] }; return; }
      }
      const hit = this.hitLayer(wx, wy);
      if (hit) {
        if (e.shiftKey) {
          const ids = store.selection.includes(hit.id) ? store.selection.filter((i) => i !== hit.id) : [...store.selection, hit.id];
          store.select(ids);
        } else if (!store.selection.includes(hit.id)) store.select([hit.id]);
        if (!hit.locked) {
          store.checkpoint();
          this.drag = { mode: 'move', start: [wx, wy], items: store.selected.map((l) => ({ l, x: l.x, y: l.y, rot: l.rot })) };
        }
      } else {
        store.select([]);
        this.drag = { mode: 'pan', start: p, pan: { ...this.pan } };
      }
      this.needs = true;
    });
    el.addEventListener('pointermove', (e) => {
      const p = pos(e);
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
      if (this.pinch && this.pointers.size === 2) { this.updatePinch(); return; }
      if (!this.drag) {
        const [wx, wy] = this.toWorld(...p);
        el.style.cursor = this.tool === 'pan' || this.spaceDown ? 'grab' : this.hitLayer(wx, wy) ? 'move' : 'default';
        return;
      }
      const [wx, wy] = this.toWorld(...p);
      const D = this.drag;
      if (D.mode === 'pan') {
        this.pan.x = D.pan.x - (p[0] - D.start[0]) / this.scale;
        this.pan.y = D.pan.y - (p[1] - D.start[1]) / this.scale;
      } else if (D.mode === 'move') {
        let dx = wx - D.start[0], dy = wy - D.start[1];
        // magnet
        this.guides = [];
        if (!e.altKey && D.items.length) {
          const thr = 7 / this.scale;
          const lead = D.items[0];
          const pc = this.pieceById(lead.l.piece);
          const cx = pc.ox + pc.w / 2 + lead.x + dx, cy = pc.oy + lead.y + dy;
          const targetsX = pc.guides ? pc.guides.map((g) => pc.ox + g.x - pc.bbox[0]) : [pc.ox + pc.w / 2], targetsY = [];
          if (this.meta.rigid) targetsY.push(pc.oy + pc.h / 2);
          for (const o of store.project.layers) {
            if (D.items.some((it) => it.l === o) || (o.side || 'outside') !== this.side) continue;
            const oc = this.layerCenter(o); if (!oc) continue;
            targetsX.push(oc[0]); targetsY.push(oc[1], oc[1] - o.h / 2, oc[1] + o.h / 2);
          }
          const bx = targetsX.reduce((b, tx) => (Math.abs(tx - cx) < Math.abs(b - cx) ? tx : b), Infinity);
          if (Math.abs(bx - cx) < thr) { dx += bx - cx; this.guides.push({ x: bx }); }
          const h2 = lead.l.h / 2;
          let by = null, bd = thr;
          for (const ty of targetsY) for (const off of [0, -h2, h2]) { const dd = Math.abs(ty - (cy + off)); if (dd < bd) { bd = dd; by = ty - off; } }
          if (by !== null) { dy += by - cy; this.guides.push({ y: by + 0 }); }
        }
        for (const it of D.items) {
          it.l.x = it.x + dx; it.l.y = it.y + dy;
          const turn = this.leanAt(it.l) - this.leanAt(it.l, it.x, it.y);
          if (turn) it.l.rot = it.rot + turn;
        }
        store.emit({ layers: true, live: true });
      } else if (D.mode === 'scale') {
        const l = D.l;
        const a = (-l.rot * Math.PI) / 180;
        const dx = wx - D.c[0], dy = wy - D.c[1];
        const lx = Math.abs(dx * Math.cos(a) - dy * Math.sin(a)), ly = Math.abs(dx * Math.sin(a) + dy * Math.cos(a));
        if (l.lockRatio === false || e.shiftKey) { l.w = Math.max(0.3, lx * 2); l.h = Math.max(0.3, ly * 2); }
        else {
          const f = Math.max(lx / (D.w / 2), ly / (D.h / 2));
          l.w = Math.max(0.3, D.w * f); l.h = Math.max(0.3, D.h * f);
        }
        store.emit({ layers: true, live: true });
      } else if (D.mode === 'rotate') {
        const [cx, cy] = this.toScreen(...D.c);
        let ang = (Math.atan2(p[1] - cy, p[0] - cx) * 180) / Math.PI + 90;
        if (!e.altKey) { const sn = Math.round(ang / 45) * 45; if (Math.abs(sn - ang) < 4) ang = sn; }
        D.l.rot = ((ang % 360) + 360) % 360;
        if (D.l.rot > 180) D.l.rot -= 360;
        store.emit({ layers: true, live: true });
      }
      this.needs = true;
    });
    const end = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pinch && this.pointers.size < 2) { this.pinch = null; this.drag = null; return; }
      const D = this.drag;
      this.drag = null;
      this.guides = [];
      if (D && D.mode === 'move') {
        // reassign to the piece under the centre
        let moved = false;
        for (const it of D.items) {
          const c = this.layerCenter(it.l);
          const pc = this.pieceAt(c[0], c[1]);
          if (pc && pc.id !== it.l.piece) {
            it.l.piece = pc.id;
            it.l.x = c[0] - (pc.ox + pc.w / 2); it.l.y = c[1] - pc.oy;
          }
          if (it.x !== it.l.x || it.y !== it.l.y) moved = true;
        }
        if (!moved) store.undoStack.pop();
        store.emit({ layers: true });
      } else if (D && (D.mode === 'scale' || D.mode === 'rotate')) store.emit({ layers: true });
      this.needs = true;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('dblclick', (e) => {
      const [wx, wy] = this.toWorld(...pos(e));
      const hit = this.hitLayer(wx, wy);
      if (hit) this.onEdit?.(hit);
    });
    window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { this.spaceDown = true; } });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') this.spaceDown = false; });
  }

  startPinch() {
    const [a, b] = [...this.pointers.values()];
    this.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: this.zoom, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], pan: { ...this.pan } };
    if (this.drag && this.drag.mode === 'move') { for (const it of this.drag.items) { it.l.x = it.x; it.l.y = it.y; it.l.rot = it.rot; } }
    this.drag = null;
  }
  updatePinch() {
    const [a, b] = [...this.pointers.values()];
    const P = this.pinch;
    const dd = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    this.pan = { ...P.pan };
    this.zoom = P.zoom;
    const [wx, wy] = this.toWorld(...P.mid);
    this.zoom = Math.max(0.25, Math.min(12, P.zoom * (dd / P.d)));
    this.pan.x = wx - (mid[0] - this.ruler) / this.scale;
    this.pan.y = wy - (mid[1] - this.ruler) / this.scale;
    this.needs = true;
    this.onZoom?.(this.zoom);
  }

  // default position for new artwork: centre of the piece in view or the front
  defaultPlacement() {
    const mp = this.meta?.mainPlace;
    if (mp && this.side !== 'inside') {
      const pc = this.pieceById(mp.piece);
      if (pc) {
        // mp.y: from the top of the piece; seamX: centred on the seam along the piece's left edge (cap front)
        const yPat = pc.bbox[3] - mp.y;
        let x = mp.x || 0;
        if (mp.seamX) x = edgeXAt(pc.outline, yPat, -1) - (pc.bbox[0] + pc.bbox[2]) / 2;
        return { piece: pc.id, x, y: mp.y, wrap: !!mp.wrap, fixedY: true, w: mp.w, h: mp.h };
      }
    }
    const pc = this.pieceById(this.side === 'inside' ? 'back' : 'front') || this.pieces[0];
    return { piece: pc.id, x: 0, y: pc.id === 'back' && this.side === 'inside' ? 5 : Math.min(18, pc.h * 0.3) };
  }

  screenToPlacement(sx, sy) {
    const [wx, wy] = this.toWorld(sx, sy);
    const pc = this.pieceAt(wx, wy) || this.nearestPiece(wx, wy);
    return { piece: pc.id, x: wx - (pc.ox + pc.w / 2), y: wy - pc.oy };
  }
}

// x of a piece outline at height y, on its left (side −1) or right (side +1) edge
function edgeXAt(outline, y, side) {
  let best = null;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) continue;
    const x = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    if (best === null || (side < 0 ? x < best : x > best)) best = x;
  }
  return best ?? 0;
}
