import { h, sliders, button, stats, scaffold, group, loop } from '../ui.js';
import { makeCanvas, Frame, C, extent, histogram, fmt } from '../plot.js';
import { acTrajectory, acSimulate } from '../models.js';
import { RNG, mean, std } from '../math.js';

const money = (v) => '$' + fmt(v, 0);

export default {
  id: 'exec', short: 'Exec', title: 'Optimal Execution', hook: 'Almgren–Chriss: selling 1M shares fast costs impact, selling slow costs risk. Find the frontier.',
  mount(root, num) {
    const { ctl, stage } = scaffold(root, {
      num, title: 'Optimal Execution',
      thesis: 'You must sell a million shares within a week. Sell fast and you crush the price (impact). Sell slow and the market may drift away from you (risk). Almgren–Chriss solve this exactly: every risk aversion λ gives one optimal schedule, and together they trace an efficient frontier, just like Markowitz but for trading.',
      notes: [
        'At λ = 0 the optimal plan is <b>TWAP</b> (sell evenly). The frontier is flat there, so the <b>first bit of risk reduction is almost free</b>: a small λ cuts variance a lot for a tiny extra cost.',
        'Higher λ front-loads the sale. The curve is a hyperbolic sine with "half-life" 1/κ: the time scale on which the trader wants to be done.',
        'Dumping everything at once has zero risk but enormous temporary impact. Look at how far right the "dump" histogram sits.',
        'Same random shocks drive every strategy in the live panel, so the gap between them is pure strategy, not luck.',
      ],
      math: `Price: Sₖ = Sₖ₋₁ + σ√τ·ξₖ − τ·γ·vₖ (permanent impact). Fill price: S̃ₖ = Sₖ₋₁ − ε − η·vₖ (temporary impact), vₖ = nₖ/τ.
<code>E[cost] = ½γX² + εΣ|nₖ| + (η̃/τ)Σnₖ²,   Var = σ²τ Σ xₖ²,   η̃ = η − ½γτ</code>Minimising E + λ·Var gives
<code>xⱼ = X · sinh(κ(T − tⱼ)) / sinh(κT),   (2/τ²)(cosh κτ − 1) = λσ²/η̃</code>Defaults are the paper's example: X = 10⁶ shares at $50, σ = 0.95 $/√day, η = 2.5·10⁻⁶, γ = 2.5·10⁻⁷, ε = 0.0625.`,
    });
    const g = group(ctl, 'Order');
    const P = sliders(g, [
      { key: 'lambda', label: 'Risk aversion λ', min: 1e-8, max: 1e-4, value: 2e-7, log: true, fmt: (v) => v.toExponential(1) },
      { key: 'X', label: 'Shares to sell', min: 1e5, max: 5e6, value: 1e6, log: true, fmt: (v) => fmt(v, 0) },
      { key: 'T', label: 'Horizon (days)', min: 1, max: 20, value: 5, step: 1 },
      { key: 'sigma', label: 'Volatility σ ($/√day)', min: 0.2, max: 3, value: 0.95, step: 0.05 },
      { key: 'eta', label: 'Temporary impact η', min: 5e-7, max: 2e-5, value: 2.5e-6, log: true, fmt: (v) => v.toExponential(1) },
      { key: 'gamma', label: 'Permanent impact γ', min: 0, max: 2e-6, value: 2.5e-7, step: 1e-8, fmt: (v) => v.toExponential(1) },
    ], () => recompute());
    const g2 = group(ctl, 'Simulation');
    button(g2, 'New shocks', () => { seed++; recompute(); });
    g2.append(h('div', { class: 'hint' }, '2,000 Monte Carlo executions per setting.'));

    const st = stats(stage, [['E', 'E[cost] optimal'], ['sd', 'σ[cost] optimal'], ['Et', 'E[cost] TWAP'], ['sdt', 'σ[cost] TWAP'], ['dv', 'Variance cut'], ['de', 'Extra cost'], ['hl', 'Half-life 1/κ'], ['dump', 'E[cost] dump']]);
    const tr = makeCanvas(stage, 'span6 h340'), bars = makeCanvas(stage, 'span6 h340');
    const fr = makeCanvas(stage, 'span4 h300'), lv = makeCanvas(stage, 'span4 h300'), hs = makeCanvas(stage, 'span4 h300');
    const fT = new Frame(tr, { title: 'Holdings over time' }), fB = new Frame(bars, { title: 'Shares sold per interval' });
    const fF = new Frame(fr, { title: 'Efficient frontier' }), fV = new Frame(lv, { title: 'Live execution · same shocks' }), fH = new Frame(hs, { title: 'Implementation shortfall' });

    let seed = 3, M = null, anim = 0;
    const prm = () => ({ X: P.X, T: P.T, N: 50, sigma: P.sigma, eta: P.eta, gamma: P.gamma, eps: 0.0625, S0: 50 });
    function recompute() {
      const p = prm();
      const opt = acTrajectory(p, P.lambda), twap = acTrajectory(p, 0);
      const dump = [p.X, ...new Array(p.N).fill(0)];
      const family = Array.from({ length: 9 }, (_, i) => acTrajectory(p, 1e-8 * Math.pow(1e4, i / 8)));
      const front = Array.from({ length: 60 }, (_, i) => acTrajectory(p, 1e-9 * Math.pow(1e6, i / 59)));
      const rng = new RNG(seed), sims = { opt: [], twap: [], dump: [] };
      let liveZ = null;
      for (let s = 0; s < 2000; s++) {
        const z = Array.from({ length: p.N }, () => rng.n());
        if (!liveZ) liveZ = z;
        sims.opt.push(acSimulate(p, opt.x, z).shortfall); sims.twap.push(acSimulate(p, twap.x, z).shortfall); sims.dump.push(acSimulate(p, dump, z).shortfall);
      }
      const live = { opt: acSimulate(p, opt.x, liveZ), twap: acSimulate(p, twap.x, liveZ), dump: acSimulate(p, dump, liveZ) };
      M = { p, opt, twap, dump, family, front, sims, live };
      anim = 0;
      st('E', money(opt.E)); st('sd', money(Math.sqrt(opt.V)), 'good'); st('Et', money(twap.E)); st('sdt', money(Math.sqrt(twap.V)), 'bad');
      st('dv', ((1 - opt.V / twap.V) * 100).toFixed(0) + '%', 'good'); st('de', '+' + ((opt.E / twap.E - 1) * 100).toFixed(1) + '%', 'warn');
      st('hl', opt.kappa > 0 ? (1 / opt.kappa).toFixed(2) + ' d' : '∞'); st('dump', money(mean(sims.dump)), 'bad');
    }
    recompute();

    const stop = loop((dt) => {
      if (!M) return;
      anim = Math.min(1, anim + dt * 0.35);
      const { p, opt, twap, family, front, sims, live } = M, N = p.N, tau = p.T / N, ts = Array.from({ length: N + 1 }, (_, j) => j * tau);
      const k = Math.max(1, Math.round(anim * N));
      fT.clear().set(0, p.T, 0, p.X * 1.05).axes({ fx: (v) => v.toFixed(0) + 'd', fy: (v) => fmt(v, 0) });
      family.forEach((f, i) => fT.line(ts, f.x, `hsl(${200 - i * 18},90%,62%)`, 1, 0.35));
      fT.line(ts, twap.x, C.white, 1.3, 0.8, [5, 4]);
      fT.line(ts, opt.x.slice(0, k + 1), C.amber, 2.6);
      fT.dots([ts[k]], [opt.x[k]], C.amber, 4);
      fT.legend([['optimal', C.amber], ['TWAP', C.white], ['λ family', C.blue]]);
      const nOpt = opt.x.slice(1).map((v, i) => opt.x[i] - v), nTw = twap.x.slice(1).map((v, i) => twap.x[i] - v);
      fB.clear().set(0, p.T, 0, Math.max(...nOpt) * 1.1).axes({ fx: (v) => v.toFixed(0) + 'd', fy: (v) => fmt(v, 0) });
      fB.clip((c) => {
        const bw = fB.X(tau) - fB.X(0);
        nOpt.forEach((n, i) => { c.fillStyle = i < k ? C.amber : 'rgba(255,176,32,0.25)'; c.fillRect(fB.X(i * tau) + 1, fB.Y(n), bw - 2, fB.Y(0) - fB.Y(n)); });
      });
      fB.line(ts.slice(0, N).map((t) => t + tau / 2), nTw, C.white, 1.3, 0.8, [5, 4]);
      // frontier
      const xs = front.map((f) => Math.sqrt(f.V)), ys = front.map((f) => f.E);
      const [x0, x1] = extent([xs], 0.08), [y0, y1] = extent([ys], 0.08);
      fF.clear().set(x0, x1, y0, y1).axes({ fx: money, fy: money, xlabel: 'σ[cost]', ylabel: 'E[cost]' });
      fF.line(xs, ys, C.blue, 2);
      fF.dots([Math.sqrt(twap.V)], [twap.E], C.white, 4); fF.label('TWAP', Math.sqrt(twap.V), twap.E, C.white, 'right', -7, 0);
      fF.dots([Math.sqrt(opt.V)], [opt.E], C.amber, 5); fF.label('you', Math.sqrt(opt.V), opt.E, C.amber, 'left', 8, 0);
      // live
      const [ly0, ly1] = extent([live.opt.path, live.twap.path, live.dump.exec, live.opt.exec], 0.05);
      fV.clear().set(0, p.T, ly0, ly1).axes({ fx: (v) => v.toFixed(0) + 'd', fy: (v) => '$' + v.toFixed(1) });
      fV.line(ts, live.twap.path.slice(0, k + 1), C.white, 1.2, 0.6, [4, 3]);
      fV.line(ts, live.opt.path.slice(0, k + 1), C.amber, 1.8);
      fV.dots(ts.slice(1, k + 1).map((t) => t - tau / 2), live.opt.exec.slice(0, k), C.amber, 1.6, 0.8);
      fV.dots([tau / 2], [live.dump.exec[0]], C.red, 5); fV.label('dump fill', tau / 2, live.dump.exec[0], C.red, 'left', 8, 0);
      fV.hline(p.S0, C.dim);
      // histogram
      const [hlo, hhi] = extent([sims.opt, sims.twap], 0.02);
      const ho = histogram(sims.opt, hlo, hhi, 46), ht = histogram(sims.twap, hlo, hhi, 46);
      fH.clear().set(hlo, hhi, 0, Math.max(...ho.counts, ...ht.counts) * 1.1).axes({ fx: money, fy: (v) => v.toFixed(0), nx: 4 });
      fH.hist(ht.edges, ht.counts, C.white, 0.25); fH.hist(ho.edges, ho.counts, C.amber, 0.65);
      fH.vline(mean(sims.opt), C.amber); fH.vline(mean(sims.twap), C.white);
      fH.legend([['optimal', C.amber], ['TWAP', C.white]]);
      fH.label(`dump ≈ ${money(mean(sims.dump))} →`, hhi, 0, C.red, 'right', -6, -12);
    });
    return () => { stop(); [tr, bars, fr, lv, hs].forEach((o) => o.dispose()); };
  },
};
