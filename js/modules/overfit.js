import { h, sliders, button, stats, scaffold, group, loop } from '../ui.js';
import { makeCanvas, Frame, C, extent, histogram, fmt } from '../plot.js';
import { noiseMarket, strategyFamily, strategyReturns, overfitStudy, pbo } from '../models.js';
import { expectedMaxSR, std, ols, RNG } from '../math.js';

const A = Math.sqrt(252);
const pct = (v) => (v * 100).toFixed(0) + '%';

export default {
  id: 'overfit', short: 'Overfit', title: 'Backtest Overfitting', hook: 'Search 1,000 strategies on pure noise and the best one looks brilliant. Deflated Sharpe and PBO catch the lie.',
  mount(root, num) {
    const { ctl, stage } = scaffold(root, {
      num, title: 'Backtest Overfitting',
      thesis: 'The market here is pure noise by default: there is nothing to find. Yet if you backtest enough moving-average rules, one of them will show a Sharpe ratio that would get you hired. This module runs the search live, then applies the two antidotes from Bailey and López de Prado: the Deflated Sharpe Ratio and the Probability of Backtest Overfitting.',
      notes: [
        'Watch the amber "best so far" line climb as the search tries more rules, tracking the <b>white theory curve</b> E[max SR] ≈ σ̂·[(1−γ)Φ⁻¹(1−1/N) + γΦ⁻¹(1−1/(Ne))]. That curve is what luck alone buys you.',
        'Past the dashed split line, the winner usually goes flat or down. The scatter cloud tilts at random: rules are so correlated that one noise path acts like a handful of coin flips. Hit <b>New universe</b> a few times and the tilt flips sign. In-sample rank tells you nothing.',
        '"Naive PSR" says the winner is real with high confidence. The deflated version, which benchmarks against E[max SR] instead of zero, usually says otherwise.',
        'Now add true edge with the hidden-trend slider. Trend rules start to genuinely work, the OOS cloud lifts, the logit histogram shifts right and PBO drops.',
      ],
      math: `Probabilistic Sharpe ratio (Bailey &amp; López de Prado 2012), on T observations with skew γ₃ and kurtosis γ₄:
<code>PSR(SR*) = Φ( (SR̂ − SR*)·√(T−1) / √(1 − γ₃SR̂ + (γ₄−1)/4·SR̂²) )</code>Deflated Sharpe = PSR with SR* = E[max of N Sharpe ratios under the null], from extreme-value theory:
<code>E[max SR] ≈ √V[SR]·((1−γ)·Φ⁻¹(1 − 1/N) + γ·Φ⁻¹(1 − 1/(N·e))),   γ ≈ 0.5772</code>PBO via combinatorially symmetric cross-validation: split the history into S = 10 blocks, take every half as in-sample and its complement as out-of-sample, pick the IS winner, find its OOS rank ω ∈ (0,1). λ = ln(ω/(1−ω)). PBO = P(λ ≤ 0): how often the IS winner lands in the bottom half OOS.
Market: rₜ = mₜ + σεₜ, with a hidden trend mₜ = 0.995·mₜ₋₁ + ηₜ whose stdev is edge·σ (edge = 0 is pure noise).\nStrategies: sign(MA_fast − MA_slow) on the log-price, fast ∈ [2,42], slow ∈ [fast+3, fast+203], long or contrarian.`,
    });
    const g = group(ctl, 'Search');
    const P = sliders(g, [
      { key: 'N', label: 'Strategies tried', min: 5, max: 1500, value: 600, log: true, fmt: (v) => fmt(v, 0) },
      { key: 'years', label: 'Years of data', min: 1, max: 20, value: 6, step: 1 },
      { key: 'split', label: 'In-sample fraction', min: 0.3, max: 0.85, value: 0.6, step: 0.05, fmt: pct },
      { key: 'cost', label: 'Cost (bps per switch)', min: 0, max: 10, value: 0, step: 0.5 },
    ], () => recompute());
    const g2 = group(ctl, 'Market');
    const M2 = sliders(g2, [
      { key: 'phi', label: 'True edge (hidden trend)', min: 0, max: 0.3, value: 0, step: 0.01, fmt: (v) => v.toFixed(2) },
    ], () => recompute());
    button(g2, 'New universe', () => { seed++; recompute(); });
    button(g2, 'Re-run search', () => { play = 0; });
    g2.append(h('div', { class: 'hint' }, 'At 0 the market is i.i.d. noise. Every Sharpe you see is luck.'));

    const st = stats(stage, [['best', 'Best IS Sharpe'], ['oos', 'Its OOS Sharpe'], ['sr0', 'E[max SR] if no skill'], ['naive', 'Naive PSR'], ['dsr', 'Deflated SR'], ['pbo', 'PBO'], ['rho', 'IS↔OOS corr'], ['tried', 'Trials']]);
    const ce = makeCanvas(stage, 'span8 h340'), cs = makeCanvas(stage, 'span4 h340');
    const cm = makeCanvas(stage, 'span6 h300'), cl = makeCanvas(stage, 'span6 h300');
    const fE = new Frame(ce, { title: 'Equity curves · the winner is chosen in-sample' }), fS = new Frame(cs, { title: 'In-sample vs out-of-sample Sharpe' });
    const fM = new Frame(cm, { title: 'Best Sharpe found vs number of trials' }), fL = new Frame(cl, { title: 'CSCV logits λ (PBO = mass left of 0)' });

    let seed = 12, S = null, play = 0;
    function recompute() {
      const n = Math.round(P.years * 252), Nn = Math.round(P.N);
      const ret = noiseMarket(n, M2.phi, seed);
      const fam = strategyFamily(Nn, seed * 31 + 1);
      const R = strategyReturns(ret, fam, P.cost / 1e4);
      const split = Math.round(n * P.split);
      const study = overfitStudy(R, split);
      const cs = pbo(R, 10);
      const order = Array.from({ length: Nn }, (_, i) => i);
      const rng = new RNG(seed + 99);
      for (let i = Nn - 1; i > 0; i--) { const j = rng.int(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
      const srStd = std(study.is);
      const theory = Array.from({ length: Nn }, (_, i) => expectedMaxSR(i + 1, srStd ** 2) * A);
      const curves = R.map((r) => { const c = new Float64Array(n + 1); for (let t = 0; t < n; t++) c[t + 1] = c[t] + r[t]; return c; });
      const step = Math.max(1, Math.floor(n / 400));
      const tIdx = []; for (let t = 0; t <= n; t += step) tIdx.push(t);
      const cv = curves.map((c) => tIdx.map((t) => c[t] * 100));
      const fitR = ols(study.is, study.oos);
      S = { fam, n, Nn, split, study, cs, order, theory, cv, tIdx, rho: Math.sign(fitR.b) * Math.sqrt(fitR.r2), fitR };
      play = 0;
      st('pbo', pct(cs.pbo), cs.pbo > 0.5 ? 'bad' : cs.pbo < 0.2 ? 'good' : 'warn');
      st('rho', S.rho.toFixed(2), S.rho > 0.3 ? 'good' : 'bad');
    }
    recompute();

    const stop = loop((dt) => {
      if (!S) return;
      play = Math.min(1, play + dt / 6);
      const { n, Nn, split, study, cs, order, theory, cv, tIdx } = S;
      const k = Math.max(1, Math.round(Math.min(1, play * 1.25) * Nn));
      const reveal = Math.max(0, (play - 0.8) / 0.2);
      let best = order[0], runMax = [];
      for (let i = 0; i < k; i++) { const s = order[i]; if (study.is[s] > study.is[best]) best = s; runMax.push(study.is[best] * A); }
      st('best', (study.is[best] * A).toFixed(2), 'warn'); st('oos', (study.oos[best] * A).toFixed(2), study.oos[best] > 0 ? 'good' : 'bad');
      st('sr0', (expectedMaxSR(k, std(study.is) ** 2) * A).toFixed(2));
      st('tried', fmt(k, 0) + ' / ' + fmt(Nn, 0));
      if (k === Nn) { st('naive', pct(study.naive), study.naive > 0.95 ? 'warn' : ''); st('dsr', pct(study.dsr), study.dsr > 0.95 ? 'good' : 'bad'); }
      else { st('naive', '…'); st('dsr', '…'); }
      // equity curves
      const xs = tIdx.map((t) => t / 252), shown = order.slice(0, k);
      const sub = shown.length > 250 ? shown.filter((_, i) => i % Math.ceil(shown.length / 250) === 0) : shown;
      const splitIdx = tIdx.findIndex((t) => t >= split);
      const lastI = reveal > 0 ? splitIdx + Math.round(reveal * (tIdx.length - 1 - splitIdx)) : splitIdx;
      const [y0, y1] = extent([...sub.map((s) => cv[s]), cv[best]], 0.05);
      fE.clear().set(0, n / 252, y0, y1).axes({ fx: (v) => v.toFixed(0) + 'y', fy: (v) => v.toFixed(0) + '%' });
      fE.clip((c) => { c.fillStyle = 'rgba(169,139,255,0.05)'; c.fillRect(fE.X(split / 252), fE.Y(y1), fE.X(n / 252) - fE.X(split / 252), fE.Y(y0) - fE.Y(y1)); });
      for (const s of sub) fE.line(xs.slice(0, splitIdx + 1), cv[s].slice(0, splitIdx + 1), study.oos[s] > 0 ? 'rgba(63,200,255,1)' : 'rgba(160,190,220,1)', 0.7, 0.13);
      fE.hline(0, C.dim);
      fE.vline(split / 252, C.violet, [5, 4]);
      fE.label('in-sample', split / 252, y1, C.dim, 'right', -8, 12); fE.label('out-of-sample', split / 252, y1, C.violet, 'left', 8, 12);
      fE.line(xs.slice(0, splitIdx + 1), cv[best].slice(0, splitIdx + 1), C.amber, 2.4);
      if (reveal > 0) fE.line(xs.slice(splitIdx, lastI + 1), cv[best].slice(splitIdx, lastI + 1), study.oos[best] > 0 ? C.green : C.red, 2.4);
      const fb = S.fam[best];
      fE.label(`winner: MA ${fb.fast}/${fb.slow}${fb.dir < 0 ? ' (contrarian)' : ''}`, xs[Math.min(lastI, xs.length - 1)], cv[best][Math.min(lastI, xs.length - 1)], C.amber, 'left', 6, -8);
      // scatter
      const isA = study.is.map((v) => v * A), ooA = study.oos.map((v) => v * A);
      const [a0, a1] = extent([isA], 0.08), [o0, o1] = extent([ooA], 0.08);
      fS.clear().set(a0, a1, o0, o1).axes({ fx: (v) => v.toFixed(1), fy: (v) => v.toFixed(1), xlabel: 'IS Sharpe', ylabel: 'OOS Sharpe' });
      fS.hline(0, C.dim); fS.vline(0, C.dim);
      fS.dots(shown.map((s) => isA[s]), shown.map((s) => ooA[s]), C.blue, 1.8, 0.45);
      if (k === Nn) fS.line([a0, a1], [S.fitR.a * A + S.fitR.b * a0, S.fitR.a * A + S.fitR.b * a1], C.white, 1.2, 0.7, [4, 3]);
      fS.dots([isA[best]], [ooA[best]], C.amber, 6);
      fS.label('winner', isA[best], ooA[best], C.amber, 'right', -9, 0);
      // max vs trials
      const tx = Array.from({ length: Nn }, (_, i) => i + 1);
      const [m0, m1] = extent([theory, runMax, [0]], 0.08);
      fM.clear().set(1, Nn, m0, m1).axes({ fx: (v) => fmt(v, 0), fy: (v) => v.toFixed(1), xlabel: 'strategies tried', ylabel: 'best IS Sharpe' });
      fM.line(tx, theory, C.white, 1.4, 0.8, [5, 4]);
      fM.line(tx.slice(0, k), runMax, C.amber, 2.2);
      fM.dots([k], [runMax[k - 1]], C.amber, 4);
      fM.legend([['best found', C.amber], ['E[max] from luck', C.white]]);
      // logits
      const L = cs.logits, lim = Math.max(3, ...L.map(Math.abs)) * 1.05;
      const hg = histogram(L, -lim, lim, 30);
      fL.clear().set(-lim, lim, 0, Math.max(...hg.counts) * 1.15).axes({ fx: (v) => v.toFixed(1), fy: (v) => v.toFixed(0), });
      fL.clip((c) => { c.fillStyle = 'rgba(255,68,102,0.07)'; c.fillRect(fL.X(-lim), fL.Y(fL.y1), fL.X(0) - fL.X(-lim), fL.Y(0) - fL.Y(fL.y1)); });
      const cut = Math.round(hg.counts.length * Math.min(1, play * 1.25));
      fL.hist(hg.edges.slice(0, cut + 1), hg.counts.slice(0, cut), C.violet, 0.7);
      fL.vline(0, C.red, [4, 3]);
      fL.label('← overfit', 0, fL.y1, C.red, 'right', -6, 12); fL.label('genuine →', 0, fL.y1, C.green, 'left', 6, 12);
    });
    return () => { stop(); [ce, cs, cm, cl].forEach((o) => o.dispose()); };
  },
};
