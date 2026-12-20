// Procedural backdrop light patterns (gobos): white = light, black = shadow. Drawn soft, as seen out of focus.
export const GOBOS = ['none', 'window', 'beam', 'blinds', 'softBlinds', 'windowBlinds', 'arched', 'windowLeaves', 'stripes', 'leaves', 'palms', 'webs', 'pumpkins', 'spruce', 'lights', 'frost'];

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

function leafShape(ctx, x, y, len, wid, ang) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(len * 0.3, -wid, len * 0.75, -wid * 0.8, len, 0);
  ctx.bezierCurveTo(len * 0.75, wid * 0.8, len * 0.3, wid, 0, 0);
  ctx.fill();
  ctx.lineWidth = wid * 0.12; ctx.beginPath(); ctx.moveTo(-len * 0.25, 0); ctx.lineTo(0, 0); ctx.stroke();
  ctx.restore();
}

function branch(ctx, r, x, y, ang, len, depth, leafLen) {
  const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
  ctx.lineWidth = Math.max(1, depth * 2.2);
  ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo((x + ex) / 2 + (r() - 0.5) * len * 0.3, (y + ey) / 2 + (r() - 0.5) * len * 0.3, ex, ey); ctx.stroke();
  const n = 4 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const t = (i + 1) / (n + 1);
    const px = x + (ex - x) * t, py = y + (ey - y) * t;
    leafShape(ctx, px, py, leafLen * (0.7 + r() * 0.6), leafLen * (0.22 + r() * 0.12), ang + (i % 2 ? 1 : -1) * (0.6 + r() * 0.6));
  }
  if (depth > 0) {
    branch(ctx, r, ex, ey, ang + (r() - 0.5) * 1.2, len * 0.7, depth - 1, leafLen * 0.9);
    if (r() > 0.4) branch(ctx, r, (x + ex) / 2, (y + ey) / 2, ang + (r() > 0.5 ? 0.9 : -0.9), len * 0.6, depth - 1, leafLen * 0.85);
  }
}

function frond(ctx, r, x, y, ang, len) {
  ctx.lineWidth = 5;
  const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
  const bend = (r() - 0.5) * 0.6;
  ctx.beginPath(); ctx.moveTo(x, y);
  const mx = (x + ex) / 2 + Math.cos(ang + Math.PI / 2) * len * bend * 0.3, my = (y + ey) / 2 + Math.sin(ang + Math.PI / 2) * len * bend * 0.3;
  ctx.quadraticCurveTo(mx, my, ex, ey); ctx.stroke();
  const n = 26;
  for (let i = 2; i < n; i++) {
    const t = i / n;
    const px = (1 - t) * (1 - t) * x + 2 * (1 - t) * t * mx + t * t * ex;
    const py = (1 - t) * (1 - t) * y + 2 * (1 - t) * t * my + t * t * ey;
    const l = len * 0.42 * Math.sin(t * Math.PI) * (0.8 + r() * 0.3);
    for (const sgn of [-1, 1]) leafShape(ctx, px, py, l, l * 0.09, ang + sgn * (0.9 - t * 0.3));
  }
}

export function drawGobo(name, size = 1024, seed = 7) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const r = rng(seed);
  const S = size;
  const light = '#fff', dark = '#000';
  const soft = (px) => { ctx.filter = `blur(${px}px)`; };
  const blurAll = (px) => {
    const t = document.createElement('canvas'); t.width = t.height = S;
    const tc = t.getContext('2d'); tc.filter = `blur(${px}px)`; tc.drawImage(c, 0, 0);
    ctx.filter = 'none'; ctx.clearRect(0, 0, S, S); ctx.drawImage(t, 0, 0);
  };
  const skew = (fn, a = -0.35, sx = 1) => { ctx.save(); ctx.translate(S / 2, S / 2); ctx.transform(sx, 0, a, 1, 0, 0); ctx.translate(-S / 2, -S / 2); fn(); ctx.restore(); };
  ctx.fillStyle = dark; ctx.fillRect(0, 0, S, S);
  switch (name) {
    case 'none': ctx.fillStyle = light; ctx.fillRect(0, 0, S, S); return c;
    case 'window': {
      ctx.fillStyle = light;
      skew(() => { const w = S * 0.18, h = S * 0.28, g = S * 0.025, x0 = S * 0.36, y0 = S * 0.12; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) ctx.fillRect(x0 + i * (w + g), y0 + j * (h + g), w, h); }, -0.45);
      blurAll(S * 0.03); break;
    }
    case 'beam': {
      ctx.fillStyle = light;
      ctx.save(); ctx.translate(S * 0.55, S * 0.5); ctx.rotate(-0.6); ctx.fillRect(-S * 0.9, -S * 0.12, S * 1.8, S * 0.24); ctx.restore();
      blurAll(S * 0.05); break;
    }
    case 'blinds': case 'softBlinds': {
      ctx.fillStyle = light;
      ctx.save(); ctx.translate(S / 2, S / 2); ctx.rotate(-0.42);
      for (let i = -14; i < 14; i++) ctx.fillRect(-S, i * S * 0.07, S * 2, S * 0.042);
      ctx.restore();
      blurAll(name === 'softBlinds' ? S * 0.03 : S * 0.009); break;
    }
    case 'windowBlinds': {
      ctx.fillStyle = light;
      skew(() => { ctx.fillRect(S * 0.3, S * 0.08, S * 0.42, S * 0.7); }, -0.4);
      ctx.fillStyle = dark;
      ctx.save(); ctx.translate(S / 2, S / 2); ctx.rotate(-0.2);
      for (let i = -12; i < 12; i++) ctx.fillRect(-S, i * S * 0.06, S * 2, S * 0.022);
      ctx.restore();
      ctx.fillRect(S * 0.5, 0, S * 0.02, S);
      blurAll(S * 0.012); break;
    }
    case 'arched': {
      ctx.fillStyle = light;
      skew(() => {
        const x = S * 0.36, w = S * 0.3, y = S * 0.18, h = S * 0.62;
        ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x, y + w / 2); ctx.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0); ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fill();
        ctx.fillStyle = dark; ctx.fillRect(x + w / 2 - S * 0.008, y, S * 0.016, h); ctx.fillRect(x, y + h * 0.45, w, S * 0.016);
      }, -0.35);
      blurAll(S * 0.02); break;
    }
    case 'windowLeaves': {
      ctx.fillStyle = light;
      skew(() => { const w = S * 0.2, h = S * 0.3, g = S * 0.03; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) ctx.fillRect(S * 0.3 + i * (w + g), S * 0.1 + j * (h + g), w, h); }, -0.45);
      ctx.fillStyle = dark; ctx.strokeStyle = dark;
      for (let k = 0; k < 3; k++) branch(ctx, r, S * (0.1 + r() * 0.8), S * (0.0 + r() * 0.3), 0.6 + r() * 1.8, S * 0.25, 2, S * 0.07);
      blurAll(S * 0.02); break;
    }
    case 'stripes': {
      ctx.fillStyle = light;
      ctx.save(); ctx.translate(S / 2, S / 2); ctx.rotate(-0.7);
      ctx.fillRect(-S, -S * 0.17, S * 2, S * 0.12); ctx.fillRect(-S, S * 0.05, S * 2, S * 0.08);
      ctx.restore();
      blurAll(S * 0.035); break;
    }
    case 'leaves': {
      ctx.fillStyle = light; ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = dark; ctx.strokeStyle = dark;
      for (let k = 0; k < 7; k++) branch(ctx, r, S * r(), S * r() * 0.6 - S * 0.1, r() * Math.PI * 2, S * (0.15 + r() * 0.15), 2, S * (0.05 + r() * 0.04));
      blurAll(S * 0.025); break;
    }
    case 'palms': {
      ctx.fillStyle = light; ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = dark; ctx.strokeStyle = dark;
      for (let k = 0; k < 4; k++) frond(ctx, r, S * (r() * 0.4 - 0.1 + (k % 2) * 0.7), S * (r() * 0.3 - 0.15), 0.5 + r() * 1.6, S * (0.6 + r() * 0.3));
      blurAll(S * 0.018); break;
    }
    case 'webs': {
      ctx.fillStyle = light; ctx.fillRect(0, 0, S, S);
      ctx.strokeStyle = dark; ctx.lineWidth = 3;
      for (const [cx, cy, R] of [[S * 0.08, S * 0.05, S * 0.55], [S * 0.95, S * 0.9, S * 0.4]]) {
        const spokes = 14;
        for (let i = 0; i < spokes; i++) { const a = (i / spokes) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke(); }
        for (let k = 1; k < 10; k++) {
          ctx.beginPath();
          for (let i = 0; i <= spokes; i++) { const a = (i / spokes) * Math.PI * 2; const rr = (R * k) / 10 * (0.94 + 0.06 * Math.cos(i * 3)); const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; i ? ctx.quadraticCurveTo(cx + Math.cos(a - Math.PI / spokes) * rr * 0.9, cy + Math.sin(a - Math.PI / spokes) * rr * 0.9, x, y) : ctx.moveTo(x, y); }
          ctx.stroke();
        }
      }
      blurAll(S * 0.006); break;
    }
    case 'pumpkins': {
      ctx.fillStyle = light; ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = dark;
      for (let k = 0; k < 5; k++) {
        const x = S * (0.1 + r() * 0.8), y = S * (0.6 + r() * 0.35), R = S * (0.06 + r() * 0.06);
        for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.ellipse(x + i * R * 0.45, y, R * 0.55, R * 0.85, 0, 0, Math.PI * 2); ctx.fill(); }
        ctx.fillRect(x - R * 0.08, y - R * 1.15, R * 0.16, R * 0.4);
      }
      blurAll(S * 0.02); break;
    }
    case 'spruce': {
      ctx.fillStyle = light; ctx.fillRect(0, 0, S, S);
      ctx.strokeStyle = dark; ctx.fillStyle = dark;
      for (let k = 0; k < 4; k++) {
        const x0 = S * (k % 2 ? 1.05 : -0.05), y0 = S * (0.05 + r() * 0.5), a = (k % 2 ? Math.PI : 0) + (r() - 0.5) * 0.6, L = S * 0.7;
        ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + Math.cos(a) * L, y0 + Math.sin(a) * L); ctx.stroke();
        ctx.lineWidth = 2;
        for (let i = 0; i < 160; i++) {
          const t = i / 160, px = x0 + Math.cos(a) * L * t, py = y0 + Math.sin(a) * L * t;
          const l = S * 0.05 * (1 - t * 0.5);
          for (const sg of [-1, 1]) { const b = a + sg * 0.9; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(b) * l, py + Math.sin(b) * l); ctx.stroke(); }
        }
      }
      blurAll(S * 0.012); break;
    }
    case 'lights': {
      ctx.fillStyle = '#3a3a3a'; ctx.fillRect(0, 0, S, S);
      ctx.fillStyle = light;
      for (let k = 0; k < 3; k++) {
        const y0 = S * (0.15 + k * 0.3);
        for (let i = 0; i < 14; i++) { const x = (i + 0.5) * S / 14, y = y0 + Math.sin((i / 14) * Math.PI * 2 + k) * S * 0.05; ctx.beginPath(); ctx.arc(x, y, S * (0.018 + r() * 0.012), 0, Math.PI * 2); ctx.fill(); }
      }
      blurAll(S * 0.02); break;
    }
    case 'frost': {
      const img = ctx.createImageData(S, S);
      for (let i = 0; i < S * S; i++) { const v = 150 + r() * 105; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
      ctx.putImageData(img, 0, 0);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      skew(() => ctx.fillRect(S * 0.25, S * 0.05, S * 0.5, S * 0.8), -0.3);
      blurAll(S * 0.01); break;
    }
  }
  return c;
}

// backdrop texture: colour × light pattern, with brightness / contrast / invert
export function backdropCanvas({ bg, gobo, invert, bgBright = 1, bgContrast = 1 }, size = 1024) {
  const pat = drawGobo(gobo, size);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, size, size);
  // light/shadow: map pattern to a multiplier around the backdrop colour
  const t = document.createElement('canvas'); t.width = t.height = size;
  const tc = t.getContext('2d');
  const k = gobo === 'none' ? 0 : 0.42 * bgContrast;
  tc.filter = `${invert ? 'invert(1) ' : ''}contrast(${0.4 + 0.6 * bgContrast})`;
  tc.drawImage(pat, 0, 0);
  tc.filter = 'none';
  // shadow part: multiply
  ctx.globalAlpha = Math.min(1, k * 1.4);
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(t, 0, 0);
  // light part: screen
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = Math.min(1, k * 0.55);
  ctx.drawImage(t, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  // brightness
  if (bgBright !== 1) {
    const b = document.createElement('canvas'); b.width = b.height = size;
    const bc = b.getContext('2d'); bc.filter = `brightness(${bgBright})`; bc.drawImage(c, 0, 0);
    ctx.clearRect(0, 0, size, size); ctx.drawImage(b, 0, 0);
  }
  // soft vignette like a studio sweep
  const g = ctx.createRadialGradient(size / 2, size * 0.45, size * 0.2, size / 2, size / 2, size * 0.75);
  g.addColorStop(0, 'rgba(255,255,255,0.06)'); g.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  return c;
}
