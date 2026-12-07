import { sliders, stats, scaffold, group, button } from '../ui.js';
import { makeCanvas, Frame, C } from '../plot.js';
import { coinbase } from '../feeds.js';
import { ols } from '../math.js';

const hhmmss = (t) => new Date(t).toISOString().slice(11, 19);

// Empirical trade-through curve: P(a taker prints ≥ δ away from the mid seen at the start of a 1s window).
function fillCurve(feed) {
  const snaps = feed.snaps, tr = feed.trades, ex = [];
  let j = 0;
  for (let i = 0; i + 4 < snaps.length; i += 4) {
    const t0 = snaps[i].t, t1 = snaps[i + 4].t, m = snaps[i].mid;
    while (j < tr.length && tr[j].t < t0) j++;
    let dn = -1, up = -1;
    for (let k = j; k < tr.length && tr[k].t < t1; k++) tr[k].buy ? (up = Math.max(up, tr[k].px - m)) : (dn = Math.max(dn, m - tr[k].px));
    ex.push(dn, up);
  }
  if (ex.length < 40) return null;
  const hit = ex.filter((d) => d >= 0).sort((a, b) => a - b), dmax = hit[Math.floor(hit.length * 0.97)] || 1;
  const pts = [];
  for (let i = 0; i <= 30; i++) { const d = (dmax * i) / 30; pts.push([d, ex.filter((x) => x >= d).length / ex.length]); }
  const use = pts.filter(([, p]) => p > 0.005 && p < 0.95);
  if (use.length < 4) return { pts, A: NaN, k: NaN };
  const f = ols(use.map((p) => p[0]), use.map((p) => Math.log(p[1])));
  return { pts, A: Math.exp(f.a), k: -f.b, n: ex.length };
}

export default {
  id: 'mm', code: 'MM', short: 'Market making',
  mount(root) {
    const { ctl, stage, status } = scaffold(root, {
      code: 'MM', title: 'Avellaneda–Stoikov maker on live BTC-USD prints', src: 'COINBASE · paper fills on trade-through',
      math: `Reservation price and total spread (Avellaneda & Stoikov 2008):
<code>r = s − q·γ·σ²·τ        δᵃ + δᵇ = γ·σ²·τ + (2/γ)·ln(1 + γ/k)</code>
σ: $ per √s from 1s mid changes.  k, A from the live fill curve  <code>λ(δ) = A·e^(−kδ)</code>, fitted on P(trade prints ≥ δ through the 1s-old mid).
Fill rule: our bid fills one lot when a taker sell prints at or below it; ask symmetric. No queue priority, no fees. Benchmark quotes the same spread around s with no inventory skew.`,
    });
    const P = sliders(group(ctl, 'Quoting'), [
      { key: 'gamma', label: 'Risk aversion γ', min: 1e-4, max: 0.5, value: 0.002, log: true, fmt: (v) => v.toExponential(1) },
      { key: 'tau', label: 'Horizon τ (s)', min: 5, max: 600, value: 30, step: 5 },
      { key: 'lot', label: 'Lot (BTC)', min: 0.001, max: 0.1, value: 0.01, log: true, fmt: (v) => v.toFixed(3) },
      { key: 'qmax', label: 'Max inventory (lots)', min: 1, max: 50, value: 10, step: 1 },
    ]);
    button(group(ctl, 'Session'), 'Reset P&L', () => reset());
    const S = stats(stage, [['sig', 'σ $/√s'], ['k', 'k 1/$'], ['A', 'A /s'], ['hs', 'Half-spread $'], ['sk', 'Skew $'], ['qa', 'Inv AS'], ['qs', 'Inv sym'], ['pa', 'P&L AS $'], ['ps', 'P&L sym $'], ['fl', 'Fills AS/sym']]);
    const cq = makeCanvas(stage, 'span8 h340'), cf = makeCanvas(stage, 'span4 h340'), ci = makeCanvas(stage, 'span6 h220'), cp = makeCanvas(stage, 'span6 h220');
    const fQ = new Frame(cq, { title: 'Mid · AS quotes · fills', pad: { l: 64 } }), fF = new Frame(cf, { title: 'Fill curve λ(δ) · live', pad: { l: 44 } });
    const fI = new Frame(ci, { title: 'Inventory (lots)' }), fP = new Frame(cp, { title: 'Mark-to-mid P&L $', pad: { l: 50 } });
    const feed = coinbase();
    let M, hist, start, lastT, curve = null, tick = 0;
    function reset() {
      M = { as: { q: 0, cash: 0, n: 0 }, sym: { q: 0, cash: 0, n: 0 } };
      hist = []; start = Date.now(); lastT = Date.now();
    }
    reset();

    function sigma() {
      const s = feed.snaps, d = [];
      for (let i = s.length - 1; i >= 4 && d.length < 240; i -= 4) d.push(s[i].mid - s[i - 4].mid);
      return d.length > 10 ? Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length) : NaN;
    }

    function step() {
      const s = feed.snaps.at(-1);
      if (!s) return;
      if (tick++ % 4 === 0) curve = fillCurve(feed);
      const sg = sigma(), k = curve && curve.k > 0 ? curve.k : NaN;
      if (!isFinite(sg) || !isFinite(k)) { status('WARMING UP', ''); return; }
      status(`LIVE  since ${hhmmss(start)}`, 'live');
      const g = P.gamma, half = 0.5 * (g * sg * sg * P.tau + (2 / g) * Math.log(1 + g / k));
      const quotes = {
        as: { r: s.mid - M.as.q * g * sg * sg * P.tau },
        sym: { r: s.mid },
      };
      for (const [id, qt] of Object.entries(quotes)) {
        const m = M[id];
        qt.bid = m.q < P.qmax ? Math.min(qt.r - half, s.ba - 0.01) : NaN;
        qt.ask = m.q > -P.qmax ? Math.max(qt.r + half, s.bb + 0.01) : NaN;
      }
      const fills = [];
      const fresh = feed.trades.filter((t) => t.t > lastT);
      if (fresh.length) lastT = fresh.at(-1).t;
      for (const [id, qt] of Object.entries(quotes)) {
        const m = M[id];
        if (fresh.some((t) => !t.buy && t.px <= qt.bid)) { m.q++; m.cash -= qt.bid * P.lot; m.n++; if (id === 'as') fills.push([s.t, qt.bid, 1]); }
        if (fresh.some((t) => t.buy && t.px >= qt.ask)) { m.q--; m.cash += qt.ask * P.lot; m.n++; if (id === 'as') fills.push([s.t, qt.ask, -1]); }
      }
      hist.push({ t: s.t, mid: s.mid, bid: quotes.as.bid, ask: quotes.as.ask, qa: M.as.q, qs: M.sym.q, pa: M.as.cash + M.as.q * P.lot * s.mid, ps: M.sym.cash + M.sym.q * P.lot * s.mid, fills });
      if (hist.length > 2400) hist.shift();
      const L = hist.at(-1);
      S('sig', sg.toFixed(2)); S('k', k.toFixed(3)); S('A', (curve.A).toFixed(2)); S('hs', half.toFixed(2), 'am');
      S('sk', (quotes.as.r - s.mid).toFixed(2), quotes.as.r < s.mid ? 'dn' : 'up');
      S('qa', String(M.as.q)); S('qs', String(M.sym.q));
      S('pa', L.pa.toFixed(2), L.pa >= 0 ? 'up' : 'dn'); S('ps', L.ps.toFixed(2), L.ps >= 0 ? 'up' : 'dn'); S('fl', `${M.as.n}/${M.sym.n}`);
      draw(half);
    }

    function draw(half) {
      const v = hist.slice(-720), t = v.map((x) => x.t), t0 = t[0], t1 = Math.max(t.at(-1), t0 + 1000);
      const ys = v.flatMap((x) => [x.mid, x.bid, x.ask]).filter(isFinite), lo = Math.min(...ys), hi = Math.max(...ys), p = (hi - lo) * 0.08 + 0.5;
      fQ.clear().set(t0, t1, lo - p, hi + p);
      fQ.clip(() => {
        fQ.dots(feed.trades.filter((x) => x.t >= t0).map((x) => x.t), feed.trades.filter((x) => x.t >= t0).map((x) => x.px), C.dim, 1, 0.5);
        fQ.line(t, v.map((x) => x.bid), C.green, 1, 0.8); fQ.line(t, v.map((x) => x.ask), C.red, 1, 0.8); fQ.line(t, v.map((x) => x.mid), C.white, 1.3);
        const fl = v.flatMap((x) => x.fills);
        fQ.dots(fl.filter((f) => f[2] > 0).map((f) => f[0]), fl.filter((f) => f[2] > 0).map((f) => f[1]), C.green, 4);
        fQ.dots(fl.filter((f) => f[2] < 0).map((f) => f[0]), fl.filter((f) => f[2] < 0).map((f) => f[1]), C.red, 4);
      });
      fQ.axes({ fx: hhmmss, fy: (y) => y.toFixed(0), nx: 5 });
      fQ.legend([['mid', C.white], ['bid', C.green], ['ask', C.red], ['prints', C.dim]]);

      if (curve) {
        const xs = curve.pts.map((q) => q[0]), dm = Math.max(xs.at(-1), half * 1.2);
        fF.clear().set(0, dm, -5, 0);
        fF.clip(() => {
          fF.dots(xs, curve.pts.map((q) => Math.log10(Math.max(1e-5, q[1]))), C.blue, 2.5);
          const gx = Array.from({ length: 50 }, (_, i) => (dm * i) / 49);
          fF.line(gx, gx.map((d) => Math.log10(curve.A * Math.exp(-curve.k * d))), C.amber, 1.5);
          fF.vline(half, C.white);
        });
        fF.axes({ fx: (x) => x.toFixed(0), fy: (y) => '1e' + y.toFixed(0), xlabel: 'δ $ from mid', ylabel: 'P(fill)/s' });
      }
      fI.clear().set(t0, t1, -P.qmax - 1, P.qmax + 1);
      fI.clip(() => { fI.hline(0, C.dim); fI.line(t, v.map((x) => x.qs), C.dim, 1.2); fI.line(t, v.map((x) => x.qa), C.amber, 1.5); });
      fI.axes({ fx: hhmmss, fy: (y) => y.toFixed(0), nx: 4 }); fI.legend([['AS', C.amber], ['symmetric', C.dim]]);
      const pr = v.flatMap((x) => [x.pa, x.ps]), plo = Math.min(0, ...pr), phi = Math.max(0, ...pr), pp = (phi - plo) * 0.1 + 0.01;
      fP.clear().set(t0, t1, plo - pp, phi + pp);
      fP.clip(() => { fP.hline(0, C.dim); fP.line(t, v.map((x) => x.ps), C.dim, 1.2); fP.line(t, v.map((x) => x.pa), C.amber, 1.5); });
      fP.axes({ fx: hhmmss, fy: (y) => y.toFixed(2), nx: 4 });
    }
    const unsub = feed.on(step);
    return () => { unsub(); [cq, cf, ci, cp].forEach((o) => o.dispose()); };
  },
};
