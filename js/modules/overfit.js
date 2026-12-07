import { sliders, stats, scaffold, group, select } from '../ui.js';
import { makeCanvas, Frame, C, histogram } from '../plot.js';
import { prices, logRet, yearOf } from '../feeds.js';
import { strategyFamily, strategyReturns, overfitStudy, pbo } from '../models.js';
import { expectedMaxSR, std } from '../math.js';

const ASSETS = ['SPY', 'QQQ', 'IWM', 'TLT', 'GLD', 'USO', 'XLE', 'XLF', 'AAPL', 'NVDA'];
const A = Math.sqrt(252);

export default {
  id: 'overfit', code: 'BT', short: 'Overfitting',
  mount(root) {
    const { ctl, stage, status } = scaffold(root, {
      code: 'BT', title: 'Moving-average crossover search · deflated Sharpe · PBO', src: 'Yahoo Finance daily adjusted close',
      math: `Family: long/short sign(MA_fast − MA_slow)·dir on log price, fast ∈ [2,41], slow ∈ fast + [3,202], dir ∈ {+1, −1}.  Position applied next day, cost on |Δposition|.
Deflated Sharpe (Bailey & López de Prado 2014): <code>DSR = Φ( (SR̂ − SR₀)·√(T−1) / √(1 − γ₃SR̂ + (γ₄−1)/4·SR̂²) )</code>
<code>SR₀ = √V[SR]·((1−γ)Φ⁻¹(1 − 1/N) + γΦ⁻¹(1 − 1/(N·e)))</code>, γ = Euler–Mascheroni.
PBO by CSCV with 10 blocks: share of the 252 IS/OOS splits where the IS-best strategy ranks below the OOS median.`,
    });
    const g = group(ctl, 'Search');
    let asset = 'SPY';
    select(g, 'Asset', ASSETS, asset, (v) => { asset = v; run(); });
    const P = sliders(g, [
      { key: 'N', label: 'Strategies tried', min: 10, max: 1000, value: 400, step: 10 },
      { key: 'split', label: 'In-sample share', min: 0.3, max: 0.8, value: 0.5, step: 0.05, fmt: (v) => Math.round(v * 100) + '%' },
      { key: 'cost', label: 'Cost bp/turn', min: 0, max: 20, value: 1, step: 0.5 },
    ], () => run());
    const S = stats(stage, [['best', 'IS winner'], ['is', 'IS Sharpe'], ['oos', 'OOS Sharpe'], ['bh', 'Buy&hold IS/OOS'], ['sr0', 'E[max SR] null'], ['psr', 'PSR vs 0'], ['dsr', 'Deflated SR'], ['pbo', 'PBO']]);
    const ce = makeCanvas(stage, 'span8 h300'), cs = makeCanvas(stage, 'span4 h300'), cm = makeCanvas(stage, 'span6 h240'), cl = makeCanvas(stage, 'span6 h240');
    const fE = new Frame(ce, { title: 'Equity · top-10 in-sample strategies vs buy & hold' }), fS = new Frame(cs, { title: 'In-sample vs out-of-sample Sharpe' });
    const fM = new Frame(cm, { title: 'Best IS Sharpe vs trials' }), fL = new Frame(cl, { title: 'CSCV: logit rank of IS winner, OOS' });
    let D = null;
    const fam = strategyFamily(1000, 7);

    function run() {
      if (!D) return;
      const px = D.px[asset], ret = Float64Array.from(logRet(px)), n = ret.length, t = D.dates.slice(1).map(yearOf);
      const N = Math.round(P.N), R = strategyReturns(ret, fam.slice(0, N), P.cost / 1e4), split = Math.round(n * P.split);
      const st = overfitStudy(R, split), pb = pbo(R, 10), b = st.best, f = fam[b];
      status(`${asset} · ${D.dates[1]} → ${D.dates.at(-1)} · split ${D.dates[split]}`, 'live');
      const cum = (a) => { let c = 0; return Array.from(a, (v) => (c += v)); };
      const top = st.is.map((v, i) => [v, i]).sort((x, y) => y[0] - x[0]).slice(0, 10).map((x) => x[1]);
      const curves = top.map((i) => cum(R[i])), bh = cum(ret), all = [...curves.flat(), ...bh];
      fE.clear().set(t[0], t.at(-1), Math.min(...all) - 0.05, Math.max(...all) + 0.05);
      fE.clip(() => { fE.vline(t[split], C.dim); fE.line(t, bh, C.white, 1.2); curves.slice(1).forEach((c) => fE.line(t, c, C.amber, 0.8, 0.3)); fE.line(t, curves[0], C.amber, 1.8); });
      fE.axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(1), ylabel: 'cum log return' });
      fE.legend([['buy & hold', C.white], [`IS best ${f.fast}/${f.slow}${f.dir < 0 ? ' inv' : ''}`, C.amber], ['split', C.dim]]);
      const is = st.is.map((v) => v * A), oos = st.oos.map((v) => v * A), lim = Math.max(...is.map(Math.abs), ...oos.map(Math.abs)) * 1.05;
      fS.clear().set(-lim, lim, -lim, lim);
      fS.clip(() => { fS.hline(0, C.dim); fS.vline(0, C.dim); fS.line([-lim, lim], [-lim, lim], C.dim, 1, 1, [2, 4]); fS.dots(is, oos, C.blue, 1.8, 0.5); fS.dots([is[b]], [oos[b]], C.amber, 5); });
      fS.axes({ fx: (v) => v.toFixed(1), fy: (v) => v.toFixed(1), xlabel: 'IS', ylabel: 'OOS' });
      const ns = [], mx = [], ex = [], v = std(st.is) ** 2;
      let m = -Infinity; for (let i = 0; i < N; i++) { m = Math.max(m, st.is[i]); ns.push(i + 1); mx.push(m * A); ex.push(expectedMaxSR(i + 1, v) * A); }
      fM.clear().set(0, Math.log10(N), Math.min(0, ...mx), Math.max(...mx, ...ex) * 1.1);
      fM.clip(() => { fM.line(ns.map(Math.log10), mx, C.amber, 1.6); fM.line(ns.map(Math.log10), ex, C.dim, 1.3, 1, [4, 3]); });
      fM.axes({ fx: (x) => Math.round(10 ** x), fy: (y) => y.toFixed(1), xlabel: 'trials' }); fM.legend([['observed max', C.amber], ['null E[max]', C.dim]]);
      const H = histogram(pb.logits, -4, 4, 32);
      fL.clear().set(-4, 4, 0, Math.max(...H.counts) * 1.1);
      fL.clip(() => { fL.hist(H.edges, H.counts, C.blue); fL.vline(0, C.red); });
      fL.axes({ fx: (x) => x.toFixed(0), fy: (y) => y.toFixed(0), xlabel: 'logit ω  (< 0 = below OOS median)' });
      const bhs = (s, e) => { const a = ret.subarray(s, e), sd = std(Array.from(a)); return (a.reduce((p, q) => p + q, 0) / a.length / sd * A).toFixed(2); };
      S('best', `${f.fast}/${f.slow}${f.dir < 0 ? ' inv' : ''}`); S('is', (st.is[b] * A).toFixed(2), 'up'); S('oos', (st.oos[b] * A).toFixed(2), st.oos[b] > 0 ? 'up' : 'dn');
      S('bh', `${bhs(0, split)} / ${bhs(split, n)}`); S('sr0', (st.sr0 * A).toFixed(2), 'am');
      S('psr', (st.naive * 100).toFixed(1) + '%'); S('dsr', (st.dsr * 100).toFixed(1) + '%', st.dsr > 0.95 ? 'up' : 'dn'); S('pbo', (pb.pbo * 100).toFixed(0) + '%', pb.pbo > 0.5 ? 'dn' : 'up');
    }
    const onR = () => run();
    addEventListener('resize', onR);
    prices().then((d) => { D = d; requestAnimationFrame(() => requestAnimationFrame(run)); }).catch((e) => { console.error(e); status('ERROR ' + e.message, 'err'); });
    return () => { removeEventListener('resize', onR); [ce, cs, cm, cl].forEach((o) => o.dispose()); };
  },
};
