import { h, sliders, button, stats, scaffold, group, loop } from '../ui.js';
import { makeCanvas, Frame, C, extent, fmt } from '../plot.js';
import { pairsData, kalman, rollingOLS, pairsBacktest, halfLife } from '../models.js';
import { mean, std, ols } from '../math.js';

const N = 750;
function olsSignal(d, w) {
  const ro = rollingOLS(d.x, d.y, w);
  const res = d.y.map((y, t) => (t > 0 && isFinite(ro.b[t - 1]) ? y - ro.a[t - 1] - ro.b[t - 1] * d.x[t] : NaN));
  const z = res.map((v, t) => {
    const a = res.slice(Math.max(0, t - w), t).filter(isFinite);
    return a.length > 10 ? (v - mean(a)) / std(a) : NaN;
  });
  return { z, b: ro.b.map((v, t) => (t > 0 ? ro.b[t - 1] : NaN)) };
}
const kz = (k) => k.e.map((v, i) => v / Math.sqrt(k.Q[i]));

export default {
  id: 'pairs', short: 'Stat arb', title: 'Kalman Pairs Trading', hook: 'Two stocks, one hidden hedge ratio that keeps drifting. A Kalman filter tracks it live; rolling OLS lags behind.',
  mount(root, num) {
    const { ctl, stage } = scaffold(root, {
      num, title: 'Kalman Pairs Trading',
      thesis: 'Stat arb bets that the spread between two related stocks snaps back. The catch: the hedge ratio β between them is not constant. Estimate it with a fixed window and you are always fighting last quarter\'s β. A Kalman filter treats β as a hidden state that drifts, and updates it every day with the optimal blend of old belief and new evidence.',
      notes: [
        'The filter\'s z-score is <b>self-normalising</b>: it divides the forecast error by its own predicted variance Q, so it widens its bands automatically when it is unsure.',
        'δ is the one dial that matters. Too small and β is frozen (it becomes OLS on all history). Too large and β chases every wiggle, <b>absorbing the very spread you wanted to trade</b>: trades vanish. The sweep panel shows the sweet spot.',
        'Crank β drift up: the rolling-OLS β lags the white truth line and its equity curve bleeds, because every trade carries a stale hedge and an unintended directional bet.',
        'The "static" curve uses the full-sample β, which a real trader could never know. It still loses when β drifts: hindsight is not enough if the relationship moves.',
      ],
      math: `Observation: <code>yₜ = αₜ + βₜ·xₜ + εₜ,   εₜ ~ N(0, Vₑ)</code>State (random walk): <code>θₜ = θₜ₋₁ + wₜ,   wₜ ~ N(0, Vw·I),   Vw = δ/(1−δ)</code>Each day: predict R = P + Vw·I, forecast ŷ = Fθ with F = [1, xₜ], error e = y − ŷ, variance Q = F R Fᵀ + Vₑ.
Update: <code>K = R Fᵀ / Q,   θ ← θ + K e,   P ← R − K F R</code>Signal z = e/√Q. Short the spread when z &gt; entry, long when z &lt; −entry, flat when |z| &lt; exit. Hedge ratio is locked at entry.
Simulation: x is a random walk, dy = βₜ dx + ds, with s an Ornstein–Uhlenbeck spread and βₜ a slow sinusoid plus noise. Half-life of the spread = ln 2 / κ.`,
    });
    const g = group(ctl, 'Filter');
    const P = sliders(g, [
      { key: 'delta', label: 'State noise δ', min: 1e-9, max: 1e-2, value: 1e-6, log: true, fmt: (v) => v.toExponential(0) },
      { key: 'w', label: 'Rolling OLS window', min: 30, max: 250, value: 120, step: 5 },
    ], () => recompute(false));
    const g2 = group(ctl, 'Trading rule');
    const T = sliders(g2, [
      { key: 'entry', label: 'Entry |z|', min: 0.5, max: 3, value: 1.5, step: 0.05 },
      { key: 'exit', label: 'Exit |z|', min: 0, max: 1.5, value: 0.3, step: 0.05 },
      { key: 'costBps', label: 'Cost (bps per side)', min: 0, max: 15, value: 2, step: 0.5 },
    ], () => recompute(false));
    const g3 = group(ctl, 'Market');
    const D = sliders(g3, [
      { key: 'betaDrift', label: 'β drift', min: 0, max: 1.5, value: 0.6, step: 0.05 },
      { key: 'ouSpeed', label: 'Mean-reversion speed κ', min: 0.01, max: 0.3, value: 0.08, step: 0.005 },
      { key: 'ouVol', label: 'Spread volatility', min: 0.1, max: 1.5, value: 0.5, step: 0.05 },
    ], () => recompute(true));
    button(g3, 'New pair', () => { seed++; recompute(true); });
    button(g3, 'Replay', () => { play = 0; });

    const st = stats(stage, [['sk', 'Sharpe · Kalman'], ['so', 'Sharpe · rolling OLS'], ['ss', 'Sharpe · static β'], ['tr', 'Trades · Kalman'], ['hl', 'Spread half-life'], ['ek', 'β error · Kalman'], ['eo', 'β error · OLS'], ['pnl', 'P&L · Kalman']]);
    const cp = makeCanvas(stage, 'span6 h260'), cb = makeCanvas(stage, 'span6 h260');
    const cz = makeCanvas(stage, 'span12 h220');
    const ce = makeCanvas(stage, 'span7 h260'), cs = makeCanvas(stage, 'span5 h260');
    const fP = new Frame(cp, { title: 'Prices (rebased to 100)' }), fB = new Frame(cb, { title: 'Hedge ratio β: truth vs estimates' });
    const fZ = new Frame(cz, { title: 'Kalman z-score and trades' }), fE = new Frame(ce, { title: 'Cumulative P&L (1 unit of spread)' }), fS = new Frame(cs, { title: 'Sharpe vs δ' });

    let seed = 7, M = null, play = 0;
    const ts = Array.from({ length: N }, (_, i) => i);
    function recompute(newData) {
      const d = newData || !M ? pairsData({ n: N, ...D }, seed) : M.d;
      const Ve = (D.ouVol ** 2) / (2 * D.ouSpeed);
      const k = kalman(d.x, d.y, P.delta, Ve), z = kz(k);
      const btK = pairsBacktest(d.x, d.y, z, k.beta, T);
      const o = olsSignal(d, Math.round(P.w)), btO = pairsBacktest(d.x, d.y, o.z, o.b, T, Math.round(P.w) + 10);
      const fit = ols(d.x, d.y), res = d.y.map((y, i) => y - fit.a - fit.b * d.x[i]), sr = std(res);
      const btS = pairsBacktest(d.x, d.y, res.map((r) => r / sr), d.x.map(() => fit.b), T);
      const sweep = [];
      for (let e = -9; e <= -2.001; e += 0.25) {
        const kk = kalman(d.x, d.y, Math.pow(10, e), Ve);
        const bt = pairsBacktest(d.x, d.y, kz(kk), kk.beta, T);
        sweep.push([e, bt.sharpe, bt.trades.length]);
      }
      const rmse = (b) => { let s = 0, c = 0; for (let i = 150; i < N; i++) if (isFinite(b[i])) { s += (b[i] - d.beta[i]) ** 2; c++; } return Math.sqrt(s / c); };
      M = { d, k, z, btK, o, btO, btS, sweep, Ve };
      if (newData) play = 0;
      const cls = (v) => (v > 0.5 ? 'good' : v < 0 ? 'bad' : '');
      st('sk', btK.sharpe.toFixed(2), cls(btK.sharpe)); st('so', btO.sharpe.toFixed(2), cls(btO.sharpe)); st('ss', btS.sharpe.toFixed(2), cls(btS.sharpe));
      st('tr', String(btK.trades.filter((t) => t[1] !== 0).length)); st('hl', halfLife(d.spread).toFixed(1) + ' d');
      st('ek', rmse(k.beta).toFixed(3), 'good'); st('eo', rmse(o.b).toFixed(3), 'warn'); st('pnl', fmt(btK.total, 1), cls(btK.total));
    }
    recompute(true);

    const stop = loop((dt) => {
      if (!M) return;
      play = Math.min(1, play + dt / 9);
      const n = Math.max(2, Math.round(play * N)), { d, k, z, btK, o, btO, btS, sweep } = M;
      const sl = (a) => a.slice(0, n), tt = ts.slice(0, n);
      // prices
      const rx = d.x.map((v) => (100 * v) / d.x[0]), ry = d.y.map((v) => (100 * v) / d.y[0]);
      const [p0, p1] = extent([rx, ry], 0.05);
      fP.clear().set(0, N, p0, p1).axes({ fx: (v) => v.toFixed(0) + 'd', fy: (v) => v.toFixed(0) });
      fP.line(tt, sl(rx), C.blue, 1.4); fP.line(tt, sl(ry), C.amber, 1.4);
      fP.legend([['X', C.blue], ['Y', C.amber]]);
      // beta
      const bk = k.beta, band = k.Pb.map((v) => 2 * Math.sqrt(v));
      const [b0, b1] = extent([d.beta, bk.slice(60), o.b.filter(isFinite)], 0.08);
      fB.clear().set(0, N, b0, b1).axes({ fx: (v) => v.toFixed(0) + 'd', fy: (v) => v.toFixed(2) });
      fB.clip((c) => {
        c.beginPath();
        for (let i = 20; i < n; i++) { const X = fB.X(i), Y = fB.Y(Math.min(b1, bk[i] + band[i])); i === 20 ? c.moveTo(X, Y) : c.lineTo(X, Y); }
        for (let i = n - 1; i >= 20; i--) c.lineTo(fB.X(i), fB.Y(Math.max(b0, bk[i] - band[i])));
        c.fillStyle = 'rgba(34,227,155,0.13)'; c.fill();
      });
      fB.line(tt, sl(d.beta), C.white, 1.6, 0.9);
      fB.line(tt, sl(o.b), C.violet, 1.4, 0.9);
      fB.line(tt.slice(20), bk.slice(20, n), C.green, 1.8);
      fB.legend([['true β', C.white], ['Kalman ±2σ', C.green], ['rolling OLS', C.violet]]);
      // z-score
      const zc = z.map((v) => Math.max(-5, Math.min(5, v)));
      fZ.clear().set(0, N, -4.5, 4.5).axes({ fx: (v) => v.toFixed(0) + 'd', fy: (v) => v.toFixed(0), ny: 6 });
      fZ.clip((c) => {
        c.fillStyle = 'rgba(255,68,102,0.06)'; c.fillRect(fZ.X(0), fZ.Y(4.5), fZ.X(N) - fZ.X(0), fZ.Y(T.entry) - fZ.Y(4.5));
        c.fillStyle = 'rgba(34,227,155,0.06)'; c.fillRect(fZ.X(0), fZ.Y(-T.entry), fZ.X(N) - fZ.X(0), fZ.Y(-4.5) - fZ.Y(-T.entry));
        // shade position periods
        let pos = 0, start = 0;
        const tr = btK.trades.filter((t) => t[0] < n);
        for (const [t, np] of tr) {
          if (pos !== 0) { c.fillStyle = pos > 0 ? 'rgba(34,227,155,0.10)' : 'rgba(255,68,102,0.10)'; c.fillRect(fZ.X(start), fZ.Y(4.5), fZ.X(t) - fZ.X(start), fZ.Y(-4.5) - fZ.Y(4.5)); }
          pos = np; start = t;
        }
        if (pos !== 0) { c.fillStyle = pos > 0 ? 'rgba(34,227,155,0.10)' : 'rgba(255,68,102,0.10)'; c.fillRect(fZ.X(start), fZ.Y(4.5), fZ.X(n) - fZ.X(start), fZ.Y(-4.5) - fZ.Y(4.5)); }
      });
      for (const v of [T.entry, -T.entry]) fZ.hline(v, C.dim, [4, 3]);
      for (const v of [T.exit, -T.exit]) fZ.hline(v, 'rgba(160,190,220,0.18)', [2, 3]);
      fZ.line(tt.slice(20), zc.slice(20, n), C.text, 1, 0.85);
      const ent = btK.trades.filter((t) => t[0] < n && t[1] !== 0), ex = btK.trades.filter((t) => t[0] < n && t[1] === 0);
      fZ.dots(ent.filter((t) => t[1] > 0).map((t) => t[0]), ent.filter((t) => t[1] > 0).map((t) => zc[t[0]]), C.green, 3.5);
      fZ.dots(ent.filter((t) => t[1] < 0).map((t) => t[0]), ent.filter((t) => t[1] < 0).map((t) => zc[t[0]]), C.red, 3.5);
      fZ.dots(ex.map((t) => t[0]), ex.map((t) => zc[t[0]]), C.white, 2, 0.7);
      fZ.legend([['long spread', C.green], ['short spread', C.red], ['exit', C.white]]);
      // equity
      const [e0, e1] = extent([btK.eq, btO.eq, btS.eq], 0.08);
      fE.clear().set(0, N, e0, e1).axes({ fx: (v) => v.toFixed(0) + 'd', fy: (v) => fmt(v, 0) });
      fE.hline(0, C.dim);
      fE.line(tt, sl(btS.eq), C.dim, 1.3, 0.9, [4, 3]); fE.line(tt, sl(btO.eq), C.violet, 1.6); fE.line(tt, sl(btK.eq), C.green, 2.2);
      fE.dots([n - 1], [btK.eq[n - 1]], C.green, 4);
      fE.legend([['Kalman', C.green], ['rolling OLS', C.violet], ['static (hindsight)', C.dim]]);
      // sweep
      const sx = sweep.map((s) => s[0]), sy = sweep.map((s) => s[1]);
      const [s0, s1] = extent([sy, [0]], 0.12);
      fS.clear().set(-9, -2, s0, s1).axes({ fx: (v) => '1e' + v.toFixed(0), fy: (v) => v.toFixed(1), xlabel: 'δ', ylabel: 'Sharpe' });
      fS.hline(0, C.dim);
      fS.area(sx, sy, 0, C.green, 0.12); fS.line(sx, sy, C.green, 2);
      const lx = Math.log10(P.delta);
      fS.vline(lx, C.amber, [3, 3]); fS.dots([lx], [btK.sharpe], C.amber, 5);
      fS.label(sweep.find((s) => s[2] === 0) ? 'no trades →' : '', -2.2, s0, C.dim, 'right', 0, -10);
    });
    return () => { stop(); [cp, cb, cz, ce, cs].forEach((o) => o.dispose()); };
  },
};
