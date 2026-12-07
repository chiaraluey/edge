import { sliders, stats, scaffold, group, select, table } from '../ui.js';
import { makeCanvas, Frame, C } from '../plot.js';
import { prices, yearOf } from '../feeds.js';
import { kalman, rollingOLS, halfLife } from '../models.js';
import { mean, std } from '../math.js';

const PAIRS = ['KO/PEP', 'XOM/CVX', 'V/MA', 'HD/LOW', 'GS/MS', 'JPM/BAC', 'WMT/TGT', 'GLD/GDX', 'EWA/EWC', 'XLE/USO', 'MRK/PFE', 'GLD/SLV'];

// Log-price spread trade: long 1 unit of y, short β of x. Hedge ratio locked at entry.
function backtest(x, y, z, beta, p, warm) {
  const n = x.length, ret = new Array(n).fill(0), trades = [];
  let pos = 0, hb = 0;
  for (let t = 0; t < n - 1; t++) {
    let np = pos;
    if (t >= warm && isFinite(z[t]) && isFinite(beta[t])) {
      if (pos === 0 && z[t] > p.entry) np = -1;
      else if (pos === 0 && z[t] < -p.entry) np = 1;
      else if (pos === 1 && z[t] > -p.exit) np = 0;
      else if (pos === -1 && z[t] < p.exit) np = 0;
    }
    let cost = 0;
    if (np !== pos) { const nb = np ? beta[t] : 0; cost = (Math.abs(np - pos) + Math.abs(np * nb - pos * hb)) * p.cost / 1e4; trades.push([t, np]); pos = np; hb = nb; }
    ret[t + 1] = pos * ((y[t + 1] - y[t]) - hb * (x[t + 1] - x[t])) - cost;
  }
  const eq = []; let c = 0; for (const r of ret) eq.push((c += r));
  const s = std(ret);
  return { ret, eq, trades, sharpe: s > 0 ? (mean(ret) / s) * Math.sqrt(252) : 0 };
}
function olsZ(x, y, w) {
  const ro = rollingOLS(x, y, w);
  const res = y.map((v, t) => (t > 0 && isFinite(ro.b[t - 1]) ? v - ro.a[t - 1] - ro.b[t - 1] * x[t] : NaN));
  const z = res.map((v, t) => { const a = res.slice(Math.max(0, t - w), t).filter(isFinite); return a.length > 10 ? (v - mean(a)) / std(a) : NaN; });
  return { z, b: ro.b.map((v, t) => (t > 0 ? ro.b[t - 1] : NaN)) };
}

export default {
  id: 'pairs', code: 'PAIR', short: 'Pairs',
  mount(root) {
    const { ctl, stage, status } = scaffold(root, {
      code: 'PAIR', title: 'Kalman-filter pairs trading on US equities', src: 'Yahoo Finance daily adjusted close',
      math: `Log prices.  Observation <code>yₜ = αₜ + βₜ xₜ + εₜ,  εₜ ~ N(0, Vₑ)</code>,  state random walk <code>θₜ = θₜ₋₁ + wₜ,  wₜ ~ N(0, δ/(1−δ)·I)</code>.
Signal <code>z = eₜ/√Qₜ</code> (forecast error over its predicted sd).  Short spread above +entry, long below −entry, flat inside ±exit.  β locked at entry.
Cost charged on |Δ position| in both legs.  Rolling OLS benchmark: β, α from the last w days, z from the residual's trailing mean/sd.  Half-life from AR(1) on the Kalman residual.`,
    });
    const g = group(ctl, 'Pair');
    let pair = 'KO/PEP';
    select(g, 'Y / X', PAIRS, pair, (v) => { pair = v; run(); });
    const P = sliders(g, [{ key: 'from', label: 'Start year', min: 2013, max: 2024, value: 2015, step: 1 }], () => run());
    const F = sliders(group(ctl, 'Filter'), [
      { key: 'delta', label: 'State noise δ', min: 1e-9, max: 1e-3, value: 1e-5, log: true, fmt: (v) => v.toExponential(0) },
      { key: 've', label: 'Obs noise Vₑ', min: 1e-6, max: 1e-2, value: 1e-4, log: true, fmt: (v) => v.toExponential(0) },
      { key: 'w', label: 'OLS window (d)', min: 20, max: 500, value: 120, step: 5 },
    ], () => run());
    const T = sliders(group(ctl, 'Rule'), [
      { key: 'entry', label: 'Entry |z|', min: 0.5, max: 3, value: 1.5, step: 0.05 },
      { key: 'exit', label: 'Exit |z|', min: 0, max: 1.5, value: 0.25, step: 0.05 },
      { key: 'cost', label: 'Cost bp/leg', min: 0, max: 20, value: 2, step: 0.5 },
    ], () => run());
    const S = stats(stage, [['kb', 'β Kalman now'], ['ob', 'β OLS now'], ['hl', 'Half-life d'], ['ks', 'Sharpe Kalman'], ['os', 'Sharpe OLS'], ['kr', 'Ann. ret Kalman'], ['nt', 'Trades K/O'], ['z', 'z now']]);
    const cp = makeCanvas(stage, 'span8 h220'), cb = makeCanvas(stage, 'span4 h220'), cz = makeCanvas(stage, 'span8 h220'), ce = makeCanvas(stage, 'span4 h220'), cs = makeCanvas(stage, 'span6 h220');
    const ty = table(stage, 'span6');
    const fP = new Frame(cp, { title: 'Price, rebased to 100' }), fB = new Frame(cb, { title: 'Hedge ratio β' }), fZ = new Frame(cz, { title: 'Kalman z-score · trades' });
    const fE = new Frame(ce, { title: 'Cumulative log P&L' }), fS = new Frame(cs, { title: 'Sharpe vs δ (same pair, same rule)' });
    let D = null;

    function run() {
      if (!D) return;
      const [ys, xs] = pair.split('/'), i0 = D.dates.findIndex((d) => +d.slice(0, 4) >= P.from);
      const idx = D.dates.map((_, i) => i).slice(i0).filter((i) => D.px[ys][i] && D.px[xs][i]);
      const t = idx.map((i) => yearOf(D.dates[i])), y = idx.map((i) => Math.log(D.px[ys][i])), x = idx.map((i) => Math.log(D.px[xs][i]));
      const k = kalman(x, y, F.delta, F.ve), kz = k.e.map((e, i) => e / Math.sqrt(k.Q[i]));
      const o = olsZ(x, y, Math.round(F.w)), warm = Math.max(60, Math.round(F.w));
      const bk = backtest(x, y, kz, k.beta, T, warm), bo = backtest(x, y, o.z, o.b, T, warm);
      status(`${ys} vs ${xs} · ${D.dates[idx[0]]} → ${D.dates[idx.at(-1)]} · ${idx.length} d`, 'live');
      const reb = (a) => a.map((v) => 100 * Math.exp(v - a[0]));
      const ry = reb(y), rx = reb(x);
      fP.clear().set(t[0], t.at(-1), Math.min(...ry, ...rx) * 0.95, Math.max(...ry, ...rx) * 1.05);
      fP.clip(() => { fP.line(t, ry, C.amber, 1.3); fP.line(t, rx, C.blue, 1.3); });
      fP.axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(0) }); fP.legend([[ys, C.amber], [xs, C.blue]]);
      const sd = k.Pb.map(Math.sqrt), up = k.beta.map((b, i) => b + 2 * sd[i]), dn = k.beta.map((b, i) => b - 2 * sd[i]);
      const bv = [...k.beta.slice(warm), ...o.b.slice(warm)].filter(isFinite);
      fB.clear().set(t[warm], t.at(-1), Math.min(...bv) - 0.1, Math.max(...bv) + 0.1);
      fB.clip(() => { fB.line(t, up, C.amber, 0.8, 0.4); fB.line(t, dn, C.amber, 0.8, 0.4); fB.line(t, o.b, C.dim, 1.2); fB.line(t, k.beta, C.amber, 1.5); });
      fB.axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(2), nx: 4 }); fB.legend([['Kalman ±2σ', C.amber], ['OLS', C.dim]]);
      fZ.clear().set(t[0], t.at(-1), -4, 4);
      fZ.clip((c) => {
        fZ.hline(T.entry, C.red); fZ.hline(-T.entry, C.green); fZ.hline(0, C.dim, []);
        fZ.line(t, kz.map((v) => Math.max(-4, Math.min(4, v))), C.blue, 0.8, 0.8);
        for (const [i, np] of bk.trades) { c.fillStyle = np === 1 ? C.green : np === -1 ? C.red : C.white; c.fillRect(fZ.X(t[i]) - 1.5, fZ.Y(Math.max(-4, Math.min(4, kz[i]))) - 1.5, 3, 3); }
      });
      fZ.axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(0), ny: 4 });
      const ev = [...bk.eq, ...bo.eq];
      fE.clear().set(t[0], t.at(-1), Math.min(0, ...ev) - 0.02, Math.max(0, ...ev) + 0.02);
      fE.clip(() => { fE.hline(0, C.dim); fE.line(t, bo.eq, C.dim, 1.3); fE.line(t, bk.eq, C.amber, 1.6); });
      fE.axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(2), nx: 4 }); fE.legend([['Kalman', C.amber], ['OLS', C.dim]]);
      const ds = Array.from({ length: 25 }, (_, i) => -9 + i * 0.25), sr = ds.map((ld) => { const kk = kalman(x, y, 10 ** ld, F.ve); return backtest(x, y, kk.e.map((e, i) => e / Math.sqrt(kk.Q[i])), kk.beta, T, warm).sharpe; });
      fS.clear().set(-9, -3, Math.min(0, ...sr) - 0.1, Math.max(0, ...sr) + 0.1);
      fS.clip(() => { fS.hline(0, C.dim); fS.hline(bo.sharpe, C.dim, [2, 4]); fS.line(ds, sr, C.amber, 1.6); fS.vline(Math.log10(F.delta), C.white); });
      fS.axes({ fx: (v) => '1e' + v.toFixed(0), fy: (v) => v.toFixed(1), xlabel: 'δ', ylabel: 'Sharpe' });
      const years = [...new Set(idx.slice(warm).map((i) => D.dates[i].slice(0, 4)))], rows = years.map((yr) => {
        const ii = idx.map((i, j) => (D.dates[i].startsWith(yr) ? j : -1)).filter((j) => j >= warm);
        const f = (r) => { const a = ii.map((j) => r[j]), s = std(a); return [(a.reduce((p, q) => p + q, 0) * 100).toFixed(1), s > 0 ? (mean(a) / s * Math.sqrt(252)).toFixed(2) : '—']; };
        return [yr, ...f(bk.ret), ...f(bo.ret)];
      });
      ty(['Year', 'Kalman %', 'SR', 'OLS %', 'SR'], rows.reverse());
      const res = k.e.slice(warm);
      S('kb', k.beta.at(-1).toFixed(3)); S('ob', o.b.at(-1).toFixed(3)); S('hl', halfLife(res).toFixed(1));
      S('ks', bk.sharpe.toFixed(2), bk.sharpe > 0 ? 'up' : 'dn'); S('os', bo.sharpe.toFixed(2), bo.sharpe > 0 ? 'up' : 'dn');
      S('kr', ((bk.eq.at(-1) / (t.at(-1) - t[warm])) * 100).toFixed(1) + '%'); S('nt', `${bk.trades.length}/${bo.trades.length}`); S('z', kz.at(-1).toFixed(2), 'am');
    }
    const onR = () => run();
    addEventListener('resize', onR);
    prices().then((d) => { D = d; requestAnimationFrame(() => requestAnimationFrame(run)); }).catch((e) => { console.error(e); status('ERROR ' + e.message, 'err'); });
    return () => { removeEventListener('resize', onR); [cp, cb, cz, ce, cs].forEach((o) => o.dispose()); };
  },
};
