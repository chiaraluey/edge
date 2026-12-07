// Zero-intelligence limit order book (Cont, Stoikov & Talreja 2010) with optional informed flow,
// plus a Bookmap-style scrolling heatmap renderer.
import { RNG } from './math.js';
import { C, ICE, MAGMA, FONT } from './plot.js';

const P = 40000, START = 10000, HALF = 90;

export class LOB {
  constructor(seed = 1, params = {}) {
    this.p = Object.assign({ k: 6, alpha: 0.52, mu: 8, theta: 0.5, L: 20, informed: 0, valueVol: 0.6, speed: 20 }, params);
    this.rng = new RNG(seed);
    this.bid = new Int32Array(P);
    this.ask = new Int32Array(P);
    this.t = 0; this.events = 0;
    this.bb = START; this.ba = START + 1;
    this.lam = [];
    this.recalc();
    for (let i = 1; i <= this.p.L; i++) {
      const q = Math.max(1, Math.round(this.lam[i] / this.p.theta));
      this.bid[this.ba - i] = q; this.ask[this.bb + i] = q;
    }
    this.value = this.mid;
    this.ofiAcc = 0;
    this.buyVol = 0; this.sellVol = 0;
    this.tape = [];
    this.hist = [];
    this.histMax = 900;
    this.snapDt = 0.25; this.nextSnap = 0;
    this.ofiDt = 2; this.nextOfi = this.ofiDt; this.lastMid = this.mid; this.ofiPts = [];
    this.depthAcc = 0; this.depthN = 0;
    this.lastTrade = null;
  }
  recalc() { this.lam = [0]; for (let i = 1; i <= this.p.L; i++) this.lam.push(this.p.k / Math.pow(i, this.p.alpha)); this.Lam = this.lam.reduce((a, b) => a + b, 0); }
  get mid() { return (this.bb + this.ba) / 2; }
  get spread() { return this.ba - this.bb; }

  fixBid() { let p = this.bb; while (p > 0 && this.bid[p] === 0 && this.bb - p < 4000) p--; if (this.bid[p] === 0) { p = this.ba - 1; this.bid[p] = 1; } this.bb = p; }
  fixAsk() { let p = this.ba; while (p < P - 1 && this.ask[p] === 0 && p - this.ba < 4000) p++; if (this.ask[p] === 0) { p = this.bb + 1; this.ask[p] = 1; } this.ba = p; }

  marketOrder(side, qty, tag = '') { // side +1 buy, -1 sell
    let filled = 0, vwap = 0;
    const ob = this.bb, oa = this.ba, qb = this.bid[ob], qa = this.ask[oa];
    while (filled < qty) {
      if (side > 0) { this.ask[this.ba]--; vwap += this.ba; if (this.ask[this.ba] === 0) this.fixAsk(); }
      else { this.bid[this.bb]--; vwap += this.bb; if (this.bid[this.bb] === 0) this.fixBid(); }
      filled++;
    }
    this.ofi(ob, oa, qb, qa);
    if (side > 0) this.buyVol += qty; else this.sellVol += qty;
    const tr = { t: this.t, side, px: vwap / qty, qty, tag };
    this.tape.push(tr); if (this.tape.length > 40) this.tape.shift();
    this.lastTrade = tr;
    return tr;
  }

  ofi(ob, oa, qb, qa) {
    const nb = this.bb, na = this.ba, qnb = this.bid[nb], qna = this.ask[na];
    this.ofiAcc += (nb >= ob ? qnb : 0) - (nb <= ob ? qb : 0) - (na <= oa ? qna : 0) + (na >= oa ? qa : 0);
  }

  step() {
    const p = this.p, r = this.rng, L = p.L;
    let CB = 0, CA = 0;
    for (let i = 1; i <= L; i++) { CB += this.bid[this.ba - i]; CA += this.ask[this.bb + i]; }
    const gap = this.value - this.mid;
    const inf = p.informed * Math.min(1, Math.abs(gap) / 4) * (Math.abs(gap) > 0.75 ? 1 : 0);
    const mb = p.mu + (gap > 0 ? inf : 0), ms = p.mu + (gap < 0 ? inf : 0);
    const R = 2 * this.Lam + mb + ms + p.theta * (CB + CA);
    const dt = r.exp(R);
    this.t += dt; this.events++;
    this.value += p.valueVol * Math.sqrt(dt) * r.n();
    this.depthAcc += (this.bid[this.bb] + this.ask[this.ba]) / 2 * dt; this.depthN += dt;
    let u = r.u() * R;
    const ob = this.bb, oa = this.ba, qb = this.bid[ob], qa = this.ask[oa];
    if (u < this.Lam) { // limit buy
      let i = 1; while (i < L && u > this.lam[i]) { u -= this.lam[i]; i++; }
      const px = this.ba - i; this.bid[px]++; if (px > this.bb) this.bb = px;
    } else if ((u -= this.Lam) < this.Lam) { // limit sell
      let i = 1; while (i < L && u > this.lam[i]) { u -= this.lam[i]; i++; }
      const px = this.bb + i; this.ask[px]++; if (px < this.ba) this.ba = px;
    } else if ((u -= this.Lam) < mb) { this.marketOrder(1, 1, gap > 0 && u > p.mu ? 'inf' : ''); return; }
    else if ((u -= mb) < ms) { this.marketOrder(-1, 1, gap < 0 && u > p.mu ? 'inf' : ''); return; }
    else {
      u -= ms;
      if (u < p.theta * CB) { // cancel a bid
        let k = Math.floor(u / p.theta);
        for (let i = 1; i <= L; i++) { const px = this.ba - i; if (k < this.bid[px]) { this.bid[px]--; if (px === this.bb && this.bid[px] === 0) this.fixBid(); break; } k -= this.bid[px]; }
      } else {
        let k = Math.floor((u - p.theta * CB) / p.theta);
        for (let i = 1; i <= L; i++) { const px = this.bb + i; if (k < this.ask[px]) { this.ask[px]--; if (px === this.ba && this.ask[px] === 0) this.fixAsk(); break; } k -= this.ask[px]; }
      }
    }
    this.ofi(ob, oa, qb, qa);
  }

  advance(simSeconds) {
    const end = this.t + simSeconds;
    let guard = 0;
    while (this.t < end && guard++ < 200000) {
      this.step();
      if (this.t >= this.nextSnap) this.snapshot();
      if (this.t >= this.nextOfi) {
        this.ofiPts.push([this.ofiAcc, this.mid - this.lastMid]);
        if (this.ofiPts.length > 500) this.ofiPts.shift();
        this.ofiAcc = 0; this.lastMid = this.mid; this.nextOfi += this.ofiDt;
      }
    }
  }

  snapshot() {
    const base = Math.round(this.mid) - HALF, d = new Int16Array(2 * HALF + 1);
    for (let j = 0; j < d.length; j++) { const px = base + j; d[j] = this.bid[px] ? this.bid[px] : -this.ask[px]; }
    this.hist.push({ t: this.t, base, d, bb: this.bb, ba: this.ba, value: this.value, buy: this.buyVol, sell: this.sellVol });
    this.buyVol = 0; this.sellVol = 0;
    if (this.hist.length > this.histMax) this.hist.shift();
    this.nextSnap = this.t + this.snapDt;
  }

  avgDepth() { return this.depthN ? this.depthAcc / this.depthN : NaN; }
}

export const tickToPx = (p) => (p / 100).toFixed(2);

export class Heatmap {
  constructor() { this.off = document.createElement('canvas'); this.center = null; this.qmax = 25; }
  draw(ctx, lob, x, y, w, h, { rows = 120, showValue = true, showTrades = true, labels = true } = {}) {
    const H = lob.hist;
    if (!H.length) return;
    const cols = Math.min(H.length, Math.max(60, Math.floor(w / 2)));
    const target = lob.mid;
    if (this.center === null) this.center = target;
    this.center += (target - this.center) * 0.08;
    if (Math.abs(target - this.center) > rows * 0.35) this.center = target;
    const top = Math.round(this.center + rows / 2);
    const off = this.off;
    if (off.width !== cols || off.height !== rows) { off.width = cols; off.height = rows; }
    const octx = off.getContext('2d'), img = octx.createImageData(cols, rows), px = img.data;
    const start = H.length - cols;
    for (let c = 0; c < cols; c++) {
      const s = H[start + c];
      for (let r = 0; r < rows; r++) {
        const price = top - r, j = price - s.base, k = (r * cols + c) * 4;
        let q = j >= 0 && j < s.d.length ? s.d[j] : 0;
        const lutArr = q >= 0 ? ICE : MAGMA;
        q = Math.abs(q);
        const t = Math.min(1, Math.sqrt(q / this.qmax));
        const col = lutArr[Math.round(t * 255)];
        px[k] = col[0]; px[k + 1] = col[1]; px[k + 2] = col[2]; px[k + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, x, y, w, h);
    const cw = w / cols, rh = h / rows;
    const Yp = (p) => y + (top - p + 0.5) * rh;
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    // best quotes and mid
    ctx.lineWidth = 1.2;
    for (const [key, col] of [['bb', 'rgba(120,240,255,0.85)'], ['ba', 'rgba(255,120,160,0.85)']]) {
      ctx.strokeStyle = col; ctx.beginPath();
      for (let c = 0; c < cols; c++) { const s = H[start + c], X = x + (c + 0.5) * cw; c ? ctx.lineTo(X, Yp(s[key])) : ctx.moveTo(X, Yp(s[key])); }
      ctx.stroke();
    }
    if (showValue && lob.p.informed > 0) {
      ctx.strokeStyle = C.amber; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5; ctx.beginPath();
      for (let c = 0; c < cols; c++) { const s = H[start + c], X = x + (c + 0.5) * cw; c ? ctx.lineTo(X, Yp(s.value)) : ctx.moveTo(X, Yp(s.value)); }
      ctx.stroke(); ctx.setLineDash([]);
    }
    if (showTrades) {
      for (let c = 0; c < cols; c++) {
        const s = H[start + c], X = x + (c + 0.5) * cw;
        if (s.buy) { ctx.fillStyle = 'rgba(34,227,155,0.75)'; ctx.beginPath(); ctx.arc(X, Yp(s.ba) - 1, 1.2 + Math.sqrt(s.buy) * 1.6, 0, 6.283); ctx.fill(); }
        if (s.sell) { ctx.fillStyle = 'rgba(255,68,102,0.8)'; ctx.beginPath(); ctx.arc(X, Yp(s.bb) + 1, 1.2 + Math.sqrt(s.sell) * 1.6, 0, 6.283); ctx.fill(); }
      }
    }
    if (labels) {
      ctx.font = `10px ${FONT}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(220,230,240,0.55)';
      for (let r = 0; r < rows; r += 10) ctx.fillText(tickToPx(top - r), x + w - 4, y + (r + 0.5) * rh);
    }
    ctx.restore();
  }
}
