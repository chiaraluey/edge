import { h, sliders, button, stats, scaffold, group, loop } from '../ui.js';
import { makeCanvas, Frame, C, extent, histogram } from '../plot.js';
import { asPath, asQuotes } from '../models.js';
import { RNG, mean, std } from '../math.js';

export default {
  id: 'mm', short: 'Maker', title: 'Market Making', hook: 'Avellaneda–Stoikov: earn the spread without being run over by your own inventory.',
  mount(root, num) {
    const { ctl, stage } = scaffold(root, {
      num, title: 'Market Making',
      thesis: 'A market maker quotes both sides and earns the spread, but every fill leaves it holding risk. The Avellaneda–Stoikov maker shifts its quotes away from its inventory, trading a little edge for a lot less risk. Here it races a naive maker that quotes the same spread around the mid, on identical price paths and identical order flow.',
      notes: [
        'The amber line is the <b>reservation price</b>: what the maker thinks the asset is worth to <i>it</i>, given what it holds. Long inventory pushes it down, so the ask gets hit more and inventory drains.',
        'The naive maker often earns a bit more on average, but its P&L spread is about <b>2× wider</b> and its inventory wanders far. Risk-adjusted, the inventory-aware maker wins easily.',
        'Push risk aversion γ up and the frontier bends: past a point, extra safety costs more spread income than it saves. Push k up (impatient flow) and optimal spreads tighten.',
        'Quotes widen early and tighten toward the end. Holding inventory is riskiest when there is lots of time left for the price to move.',
      ],
      math: `Mid follows dS = σ dW. A quote at distance δ from the mid fills with intensity
<code>λ(δ) = A · e^(−kδ)</code>Maximising exponential utility of terminal wealth with risk aversion γ gives
<code>reservation  r = S − q·γσ²(T−t)
total spread δᵃ+δᵇ = γσ²(T−t) + (2/γ)·ln(1 + γ/k)</code>Defaults match the original paper (S₀=100, σ=2, A=140, k=1.5, dt=0.005); this simulator reproduces its table (γ=0.1: P&L 65 ± 6 vs 68 ± 13).`,
    });
    const g = group(ctl, 'Model');
    const P = sliders(g, [
      { key: 'gamma', label: 'Risk aversion γ', min: 0.005, max: 2, value: 0.1, log: true, fmt: (v) => v.toPrecision(2) },
      { key: 'sigma', label: 'Volatility σ', min: 0.5, max: 5, value: 2, step: 0.1 },
      { key: 'k', label: 'Order-flow decay k', min: 0.3, max: 5, value: 1.5, step: 0.05 },
      { key: 'A', label: 'Flow intensity A', min: 20, max: 300, value: 140, step: 5 },
    ], () => reset());
    const g2 = group(ctl, 'Playback');
    const S2 = sliders(g2, [{ key: 'speed', label: 'Steps / sec', min: 10, max: 400, value: 70, step: 5 }]);
    button(g2, 'New path', () => newPath());
    g2.append(h('div', { class: 'hint' }, 'Histograms keep filling with Monte Carlo paths in the background (1,000 per setting).'));

    const st = stats(stage, [['inv', 'A–S P&L'], ['invsd', 'A–S st.dev'], ['sym', 'Naive P&L'], ['symsd', 'Naive st.dev'], ['ratio', 'Risk-adj edge'], ['qsd', 'Inventory st.dev'], ['spr', 'Spread @ t=0'], ['n', 'Paths']]);
    const live = makeCanvas(stage, 'span8 h340'), invc = makeCanvas(stage, 'span4 h340');
    const hp = makeCanvas(stage, 'span4 h260'), hq = makeCanvas(stage, 'span4 h260'), fr = makeCanvas(stage, 'span4 h260');
    const fL = new Frame(live, { title: 'Live quotes · one path' }), fI = new Frame(invc, { title: 'Inventory' });
    const fP = new Frame(hp, { title: 'Terminal P&L distribution' }), fQ = new Frame(hq, { title: 'Terminal inventory' }), fF = new Frame(fr, { title: 'Risk / return frontier over γ' });

    const params = () => ({ s0: 100, T: 1, dt: 0.005, gamma: P.gamma, sigma: P.sigma, k: P.k, A: P.A });
    let path, head = 0, mc, frontier, seed = 1;
    const newPath = () => { path = asPath(params(), new RNG(seed++ * 7919), true).rec; head = 0; };
    function reset() {
      newPath();
      mc = { rng: new RNG(42), inv: [], sym: [], qi: [], qs: [] };
      frontier = { pts: [], gi: 0, grid: Array.from({ length: 14 }, (_, i) => 0.005 * Math.pow(400, i / 13)) };
    }
    reset();

    const stop = loop((dt) => {
      const p = params();
      for (let i = 0; i < 25 && mc.inv.length < 1000; i++) { const o = asPath(p, mc.rng); mc.inv.push(o.inv.pnl); mc.sym.push(o.sym.pnl); mc.qi.push(o.inv.q); mc.qs.push(o.sym.q); }
      if (frontier.gi < frontier.grid.length && mc.inv.length >= 300) {
        const gm = frontier.grid[frontier.gi++], r = new RNG(99), a = [];
        for (let i = 0; i < 160; i++) a.push(asPath({ ...p, gamma: gm }, r).inv.pnl);
        frontier.pts.push([std(a), mean(a), gm]);
      }
      head = Math.min(path.t.length, head + S2.speed * dt);
      if (head >= path.t.length) { if ((head += 0) && (path.hold = (path.hold || 0) + dt) > 1.2) newPath(); }
      const n = Math.max(2, Math.floor(head));
      // live chart
      const sl = (a) => a.slice(0, n);
      const [y0, y1] = extent([path.bid, path.ask], 0.04);
      fL.clear().set(0, 1, y0, y1).axes({ fx: (v) => v.toFixed(1), fy: (v) => v.toFixed(1), xlabel: 't' });
      fL.area(path.t.slice(0, n), sl(path.ask), y0, C.red, 0.04);
      fL.line(path.t, sl(path.bid), C.blue, 1.2, 0.9);
      fL.line(path.t, sl(path.ask), C.red, 1.2, 0.9);
      fL.line(path.t, sl(path.s), C.white, 1.6);
      fL.line(path.t, sl(path.r), C.amber, 1.6, 1, [5, 3]);
      const fills = path.fills.filter((f) => f[0] <= path.t[n - 1]);
      fL.dots(fills.filter((f) => f[2] > 0).map((f) => f[0]), fills.filter((f) => f[2] > 0).map((f) => f[1]), C.blue, 3);
      fL.dots(fills.filter((f) => f[2] < 0).map((f) => f[0]), fills.filter((f) => f[2] < 0).map((f) => f[1]), C.red, 3);
      fL.legend([['mid', C.white], ['reservation', C.amber], ['bid', C.blue], ['ask', C.red]]);
      const pnl = path.pnl[n - 1], pnls = path.pnls[n - 1];
      fL.label(`A–S P&L ${pnl.toFixed(1)}   naive ${pnls.toFixed(1)}   q=${path.q[n - 1]}`, 0.01, y1, C.text, 'left', 6, 12);
      // inventory
      const qm = Math.max(5, ...path.q.map(Math.abs), ...path.qs.map(Math.abs));
      fI.clear().set(0, 1, -qm, qm).axes({ fx: (v) => v.toFixed(1), fy: (v) => v.toFixed(0) });
      fI.hline(0, C.dim, []);
      fI.line(path.t, sl(path.qs), C.violet, 1.4, 0.9);
      fI.line(path.t, sl(path.q), C.amber, 2);
      fI.legend([['A–S', C.amber], ['naive', C.violet]]);
      // histograms
      if (mc.inv.length > 20) {
        const [lo, hi] = extent([mc.inv, mc.sym], 0);
        const a = histogram(mc.inv, lo, hi, 40), b = histogram(mc.sym, lo, hi, 40);
        fP.clear().set(lo, hi, 0, Math.max(...a.counts, ...b.counts) * 1.1).axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(0) });
        fP.hist(b.edges, b.counts, C.violet, 0.45); fP.hist(a.edges, a.counts, C.amber, 0.6);
        fP.legend([['A–S', C.amber], ['naive', C.violet]]);
        const qmx = Math.max(...mc.qs.map(Math.abs), 5) + 0.5;
        const c = histogram(mc.qi, -qmx, qmx, Math.round(2 * qmx)), d = histogram(mc.qs, -qmx, qmx, Math.round(2 * qmx));
        fQ.clear().set(-qmx, qmx, 0, Math.max(...c.counts, ...d.counts) * 1.1).axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(0) });
        fQ.hist(d.edges, d.counts, C.violet, 0.45); fQ.hist(c.edges, c.counts, C.amber, 0.6);
        const mi = mean(mc.inv), si = std(mc.inv), ms = mean(mc.sym), ss = std(mc.sym);
        st('inv', mi.toFixed(1)); st('invsd', si.toFixed(1), 'good'); st('sym', ms.toFixed(1)); st('symsd', ss.toFixed(1), 'bad');
        st('ratio', ((mi / si) / (ms / ss)).toFixed(2) + '×', 'blue'); st('qsd', std(mc.qi).toFixed(1) + ' vs ' + std(mc.qs).toFixed(1));
        st('n', String(mc.inv.length));
      }
      st('spr', asQuotes(100, 0, 0, params()).spread.toFixed(2));
      // frontier
      fF.clear();
      if (frontier.pts.length > 1) {
        const xs = frontier.pts.map((q) => q[0]), ys = frontier.pts.map((q) => q[1]);
        const [x0, x1] = extent([xs, [std(mc.sym)]], 0.1), [yy0, yy1] = extent([ys, [mean(mc.sym)]], 0.1);
        fF.set(x0, x1, yy0, yy1).axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(0), xlabel: 'st.dev', ylabel: 'mean P&L' });
        fF.line(xs, ys, C.amber, 1.6); fF.dots(xs, ys, C.amber, 2.5);
        frontier.pts.forEach((q, i) => { if (i % 3 === 0) fF.label('γ=' + q[2].toPrecision(1), q[0], q[1], C.dim, 'left', 5, -7); });
        fF.dots([std(mc.sym)], [mean(mc.sym)], C.violet, 4); fF.label('naive', std(mc.sym), mean(mc.sym), C.violet, 'right', -6, 0);
        fF.dots([std(mc.inv)], [mean(mc.inv)], C.white, 4);
      } else fF.set(0, 1, 0, 1).axes({ fx: () => '', fy: () => '' });
    });
    return () => { stop(); [live, invc, hp, hq, fr].forEach((o) => o.dispose()); };
  },
};
