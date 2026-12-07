// Minimal canvas plotting layer.
export const C = {
  bg: '#05070a', panel: '#0a0e13', grid: 'rgba(160,190,220,0.07)', axis: 'rgba(160,190,220,0.22)',
  text: '#c7d2dd', dim: '#5f6b78', green: '#22e39b', red: '#ff4466', blue: '#3fc8ff', amber: '#ffb020',
  violet: '#a98bff', white: '#eef3f8', pink: '#ff6bd6',
};
export const FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

export function makeCanvas(parent, cls = '') {
  const wrap = document.createElement('div');
  wrap.className = 'cv ' + cls;
  const cv = document.createElement('canvas');
  wrap.appendChild(cv);
  parent.appendChild(wrap);
  const o = { wrap, cv, ctx: cv.getContext('2d'), w: 1, h: 1, dirty: true };
  const fit = () => {
    const r = wrap.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    if (r.width < 2 || r.height < 2) return;
    o.w = r.width; o.h = r.height;
    cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
    cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px';
    o.ctx.setTransform(d, 0, 0, d, 0, 0);
    o.dirty = true;
  };
  const ro = new ResizeObserver(fit);
  ro.observe(wrap);
  fit();
  o.dispose = () => ro.disconnect();
  return o;
}

export function niceTicks(min, max, n = 5) {
  const span = max - min;
  if (!(span > 0)) return [min];
  const step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const f = step0 / mag, step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

export function fmt(v, d = 2) {
  if (!isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'k';
  return v.toFixed(d);
}

export function extent(arrs, padFrac = 0.05) {
  let lo = Infinity, hi = -Infinity;
  for (const a of arrs) for (const v of a) if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!isFinite(lo)) return [0, 1];
  if (hi - lo < 1e-12) { lo -= 0.5; hi += 0.5; }
  const p = (hi - lo) * padFrac;
  return [lo - p, hi + p];
}

export class Frame {
  constructor(o, opt = {}) {
    this.o = o;
    this.pad = Object.assign({ l: 46, r: 10, t: 24, b: 22 }, opt.pad || {});
    this.title = opt.title || '';
    this.set(0, 1, 0, 1);
  }
  get ctx() { return this.o.ctx; }
  get iw() { return this.o.w - this.pad.l - this.pad.r; }
  get ih() { return this.o.h - this.pad.t - this.pad.b; }
  set(x0, x1, y0, y1) {
    if (x1 === x0) x1 = x0 + 1;
    if (y1 === y0) { y0 -= 0.5; y1 += 0.5; }
    Object.assign(this, { x0, x1, y0, y1 });
    return this;
  }
  X(v) { return this.pad.l + ((v - this.x0) / (this.x1 - this.x0)) * this.iw; }
  Y(v) { return this.pad.t + (1 - (v - this.y0) / (this.y1 - this.y0)) * this.ih; }
  clear() { this.ctx.clearRect(0, 0, this.o.w, this.o.h); return this; }
  clip(fn) {
    const c = this.ctx;
    c.save(); c.beginPath(); c.rect(this.pad.l, this.pad.t, this.iw, this.ih); c.clip(); fn(c); c.restore();
  }
  axes({ fx = (v) => fmt(v), fy = (v) => fmt(v), nx = 5, ny = 4, xlabel = '', ylabel = '', noX = false } = {}) {
    const c = this.ctx;
    c.font = `10px ${FONT}`;
    c.lineWidth = 1;
    c.textBaseline = 'middle';
    c.textAlign = 'right';
    for (const v of niceTicks(this.y0, this.y1, ny)) {
      const y = Math.round(this.Y(v)) + 0.5;
      c.strokeStyle = C.grid; c.beginPath(); c.moveTo(this.pad.l, y); c.lineTo(this.o.w - this.pad.r, y); c.stroke();
      c.fillStyle = C.dim; c.fillText(fy(v), this.pad.l - 6, y);
    }
    if (!noX) {
      c.textAlign = 'center'; c.textBaseline = 'top';
      for (const v of niceTicks(this.x0, this.x1, nx)) {
        const x = Math.round(this.X(v)) + 0.5;
        c.strokeStyle = C.grid; c.beginPath(); c.moveTo(x, this.pad.t); c.lineTo(x, this.o.h - this.pad.b); c.stroke();
        c.fillStyle = C.dim; c.fillText(fx(v), x, this.o.h - this.pad.b + 5);
      }
    }
    c.strokeStyle = C.axis;
    c.strokeRect(this.pad.l + 0.5, this.pad.t + 0.5, this.iw, this.ih);
    if (this.title) {
      c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillStyle = C.text;
      c.font = `600 10.5px ${FONT}`;
      c.fillText(this.title.toUpperCase(), this.pad.l, this.pad.t - 9);
    }
    if (xlabel) { c.textAlign = 'right'; c.textBaseline = 'bottom'; c.fillStyle = C.dim; c.font = `10px ${FONT}`; c.fillText(xlabel, this.o.w - this.pad.r - 4, this.o.h - this.pad.b - 3); }
    if (ylabel) { c.textAlign = 'left'; c.textBaseline = 'top'; c.fillStyle = C.dim; c.font = `10px ${FONT}`; c.fillText(ylabel, this.pad.l + 5, this.pad.t + 4); }
    return this;
  }
  legend(items) { // [[label,color],...] top-right
    const c = this.ctx;
    c.font = `10px ${FONT}`; c.textAlign = 'right'; c.textBaseline = 'alphabetic';
    let x = this.o.w - this.pad.r;
    for (let i = items.length - 1; i >= 0; i--) {
      const [lab, col] = items[i];
      c.fillStyle = C.dim; c.fillText(lab, x, this.pad.t - 9);
      x -= c.measureText(lab).width + 6;
      c.fillStyle = col; c.fillRect(x - 8, this.pad.t - 13, 8, 3);
      x -= 20;
    }
  }
  line(xs, ys, color, lw = 1.5, alpha = 1, dash = null) {
    this.clip((c) => {
      c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = lw; c.lineJoin = 'round';
      if (dash) c.setLineDash(dash);
      c.beginPath();
      let started = false;
      const n = ys.length;
      for (let i = 0; i < n; i++) {
        const xv = typeof xs === 'function' ? xs(i) : xs[i], yv = ys[i];
        if (!isFinite(yv)) { started = false; continue; }
        const px = this.X(xv), py = this.Y(yv);
        if (!started) { c.moveTo(px, py); started = true; } else c.lineTo(px, py);
      }
      c.stroke();
    });
    this.ctx.globalAlpha = 1;
  }
  area(xs, ys, base, color, alpha = 0.15) {
    this.clip((c) => {
      c.globalAlpha = alpha; c.fillStyle = color; c.beginPath();
      const n = ys.length, gx = (i) => (typeof xs === 'function' ? xs(i) : xs[i]);
      c.moveTo(this.X(gx(0)), this.Y(base));
      for (let i = 0; i < n; i++) c.lineTo(this.X(gx(i)), this.Y(ys[i]));
      c.lineTo(this.X(gx(n - 1)), this.Y(base));
      c.closePath(); c.fill();
    });
    this.ctx.globalAlpha = 1;
  }
  dots(xs, ys, color, r = 2, alpha = 1) {
    this.clip((c) => {
      c.globalAlpha = alpha; c.fillStyle = color;
      for (let i = 0; i < ys.length; i++) { c.beginPath(); c.arc(this.X(xs[i]), this.Y(ys[i]), r, 0, 6.2832); c.fill(); }
    });
    this.ctx.globalAlpha = 1;
  }
  hline(v, color, dash = [3, 3], lw = 1) {
    const c = this.ctx, y = this.Y(v);
    if (y < this.pad.t || y > this.o.h - this.pad.b) return;
    c.save(); c.strokeStyle = color; c.lineWidth = lw; c.setLineDash(dash);
    c.beginPath(); c.moveTo(this.pad.l, y); c.lineTo(this.o.w - this.pad.r, y); c.stroke(); c.restore();
  }
  vline(v, color, dash = [3, 3], lw = 1) {
    const c = this.ctx, x = this.X(v);
    c.save(); c.strokeStyle = color; c.lineWidth = lw; c.setLineDash(dash);
    c.beginPath(); c.moveTo(x, this.pad.t); c.lineTo(x, this.o.h - this.pad.b); c.stroke(); c.restore();
  }
  hist(edges, counts, color, alpha = 0.55) {
    this.clip((c) => {
      c.fillStyle = color; c.globalAlpha = alpha;
      for (let i = 0; i < counts.length; i++) {
        const x0 = this.X(edges[i]) + 0.5, x1 = this.X(edges[i + 1]) - 0.5, y = this.Y(counts[i]);
        c.fillRect(x0, y, Math.max(0.5, x1 - x0), this.Y(0) - y);
      }
    });
    this.ctx.globalAlpha = 1;
  }
  label(text, xv, yv, color = C.text, align = 'left', dx = 0, dy = 0) {
    const c = this.ctx;
    c.font = `10px ${FONT}`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'middle';
    c.fillText(text, this.X(xv) + dx, this.Y(yv) + dy);
  }
}

export function histogram(vals, lo, hi, nb) {
  const edges = Array.from({ length: nb + 1 }, (_, i) => lo + ((hi - lo) * i) / nb), counts = new Array(nb).fill(0);
  for (const v of vals) { const k = Math.floor(((v - lo) / (hi - lo)) * nb); if (k >= 0 && k < nb) counts[k]++; }
  return { edges, counts };
}

// Perceptual-ish colormaps as 256-entry LUTs.
function lut(stops) {
  const out = [];
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, a] = stops[k], [t1, b] = stops[k + 1], u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    out.push([0, 1, 2].map((j) => Math.round(a[j] + (b[j] - a[j]) * u)));
  }
  return out;
}
export const MAGMA = lut([[0, [5, 7, 10]], [0.18, [40, 14, 90]], [0.42, [160, 30, 120]], [0.65, [245, 90, 70]], [0.85, [255, 190, 70]], [1, [255, 250, 220]]]);
export const ICE = lut([[0, [5, 7, 10]], [0.25, [8, 40, 90]], [0.55, [20, 140, 190]], [0.8, [90, 230, 220]], [1, [235, 255, 250]]]);
export const DIVERGE = lut([[0, [63, 200, 255]], [0.5, [12, 16, 22]], [1, [255, 68, 102]]]);
export const SPECTRAL = lut([[0, [60, 40, 170]], [0.25, [40, 140, 230]], [0.5, [40, 220, 160]], [0.75, [255, 200, 40]], [1, [255, 70, 90]]]);
export const rgb = (lutArr, t) => { const c = lutArr[Math.max(0, Math.min(255, Math.round(t * 255)))]; return `rgb(${c[0]},${c[1]},${c[2]})`; };
