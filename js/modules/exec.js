import { sliders, stats, scaffold, group, table } from '../ui.js';
import { makeCanvas, Frame, C } from '../plot.js';
import { coinbase } from '../feeds.js';
import { acTrajectory } from '../models.js';
import { ols } from '../math.js';

// Average $ shortfall per BTC from walking one side of the live book for n BTC (null if the book is too thin).
function walk(levels, mid, n) {
  let left = n, cost = 0;
  for (const [p, q] of levels) { const f = Math.min(left, q); cost += f * Math.abs(p - mid); left -= f; if (left <= 1e-12) return cost / n; }
  return null;
}

export default {
  id: 'exec', code: 'EXEC', short: 'Execution',
  mount(root) {
    const { ctl, stage, status } = scaffold(root, {
      code: 'EXEC', title: 'Almgren–Chriss liquidation calibrated to the live BTC book', src: 'COINBASE · impact from current depth, σ and OFI β from the last 6 min',
      math: `Sell X over T split into N slices of τ = T/N.  Per-slice book cost fitted on the live bid side:
<code>c(n)·n ≈ ε·n + η′·n²   ⇒  η̃ = η′·τ,  ε ≈ half-spread</code>
Permanent impact γ = OFI regression β ($ per BTC of net flow).  σ in $/√min from 1s mid changes.
<code>xⱼ = X·sinh(κ(T − tⱼ)) / sinh(κT),   κ² ≈ λσ²/η̃,  η̃ = η − γτ/2 = η′τ</code>
<code>E = ½γX² + εΣ|nₖ| + (η̃/τ)Σnₖ²      V = σ²τ Σ xₖ²</code>
Costs shown exclude ½γX², which is the same for every schedule that completes.
Power law fit c(n) = a·nᵝ is shown for reference (square-root law ⇒ β ≈ 0.5).`,
    });
    const P = sliders(group(ctl, 'Order'), [
      { key: 'X', label: 'Sell size (BTC)', min: 0.5, max: 200, value: 25, log: true, fmt: (v) => v.toFixed(1) },
      { key: 'T', label: 'Horizon (min)', min: 1, max: 240, value: 30, log: true, fmt: (v) => v.toFixed(0) },
      { key: 'N', label: 'Slices', min: 5, max: 120, value: 30, step: 1 },
      { key: 'lam', label: 'Risk aversion λ', min: 1e-9, max: 1e-3, value: 1e-6, log: true, fmt: (v) => v.toExponential(0) },
    ], () => draw());
    const S = stats(stage, [['sig', 'σ $/√min'], ['eps', 'ε $'], ['eta', 'η′ $/BTC²'], ['gam', 'γ $/BTC'], ['pw', 'Impact exp β'], ['dep', 'Bid depth BTC'], ['now', 'Dump now bp'], ['ac', 'AC E[cost] bp'], ['sd', 'AC sd bp']]);
    const ci = makeCanvas(stage, 'span6 h300'), cs = makeCanvas(stage, 'span6 h300'), cf = makeCanvas(stage, 'span6 h300');
    const tb = table(stage, 'span6');
    const fI = new Frame(ci, { title: 'Book walk cost vs size', pad: { l: 50 } }), fS = new Frame(cs, { title: 'Holdings schedule' }), fF = new Frame(cf, { title: 'Efficient frontier', pad: { l: 50 } });
    const feed = coinbase();
    let cal = null, n = 0;

    function calibrate() {
      const sn = feed.snaps, s = sn.at(-1);
      if (!s || sn.length < 40) return null;
      const d = [], xo = [], yo = [];
      for (let i = 4; i < sn.length; i += 4) {
        d.push(sn[i].mid - sn[i - 4].mid); yo.push(sn[i].mid - sn[i - 4].mid);
        let o = 0; for (let j = i - 3; j <= i; j++) o += sn[j].ofi; xo.push(o);
      }
      const sig = Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length) * Math.sqrt(60);
      const depth = s.bids.reduce((a, l) => a + l[1], 0), sizes = [], bidC = [], askC = [];
      for (let i = 0; i <= 40; i++) {
        const q = depth * 0.9 * Math.pow(10, -3 + (3 * i) / 40);
        const cb = walk(s.bids, s.mid, q), ca = walk(s.asks, s.mid, q);
        if (cb != null) { sizes.push(q); bidC.push(cb); askC.push(ca); }
      }
      const lin = ols(sizes, bidC); // c(n) = ε + η′n
      const pw = ols(sizes.map(Math.log), bidC.map((c) => Math.log(Math.max(c, 1e-6))));
      const g = Math.max(0, ols(xo, yo).b);
      return { s, sig, depth, sizes, bidC, askC, eps: Math.max(0, lin.a), etaP: Math.max(1e-6, lin.b), gamma: g, pw: pw.b, pa: Math.exp(pw.a) };
    }

    function draw() {
      if (!cal) return;
      const { s, sig, eps, etaP, gamma } = cal, X = P.X, N = Math.round(P.N), T = P.T, tau = T / N, mid = s.mid;
      const eta = etaP * tau + 0.5 * gamma * tau, perm = 0.5 * gamma * X * X;
      const p = { X, T, N, sigma: sig, eta, gamma, eps };
      const bp = (usd) => (usd / (X * mid)) * 1e4;
      const runs = [['TWAP (λ→0)', 1e-12, C.dim], ['AC λ', P.lam, C.amber], ['AC 100λ', P.lam * 100, C.red]].map(([lab, l, col]) => {
        const { x, E, V } = acTrajectory(p, l), c = { E, V }; return { lab, x, col, E: c.E - perm, sd: Math.sqrt(c.V) };
      });
      const dump = walk(s.bids, mid, X);
      // Impact curve
      fI.clear().set(Math.log10(cal.sizes[0]), Math.log10(cal.sizes.at(-1)), 0, Math.max(...cal.bidC, ...cal.askC.filter(isFinite)) / mid * 1e4 * 1.1);
      fI.clip(() => {
        const lx = cal.sizes.map(Math.log10);
        fI.line(lx, cal.bidC.map((c) => c / mid * 1e4), C.green, 1.6); fI.line(lx, cal.askC.map((c) => (c ?? NaN) / mid * 1e4), C.red, 1.6);
        fI.line(lx, cal.sizes.map((q) => (cal.pa * Math.pow(q, cal.pw)) / mid * 1e4), C.amber, 1, 1, [4, 3]);
        fI.vline(Math.log10(X), C.white);
      });
      fI.axes({ fx: (v) => (10 ** v).toPrecision(2), fy: (v) => v.toFixed(1), xlabel: 'BTC', ylabel: 'bp vs mid' });
      fI.legend([['sell (bids)', C.green], ['buy (asks)', C.red], [`a·n^${cal.pw.toFixed(2)}`, C.amber]]);
      // Schedules
      const tg = Array.from({ length: N + 1 }, (_, j) => j * tau);
      fS.clear().set(0, T, 0, X * 1.05);
      fS.clip(() => runs.forEach((r) => fS.line(tg, r.x, r.col, r.col === C.amber ? 2 : 1.3)));
      fS.axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(1), xlabel: 'minutes', ylabel: 'BTC held' });
      fS.legend(runs.map((r) => [r.lab, r.col]));
      // Frontier
      const fr = [];
      for (let i = 0; i <= 60; i++) { const l = Math.pow(10, -9 + i * 0.12), c = acTrajectory(p, l); fr.push([bp(Math.sqrt(c.V)), bp(c.E - perm)]); }
      const xs = fr.map((f) => f[0]), ys = fr.map((f) => f[1]);
      fF.clear().set(0, Math.max(...xs) * 1.05, 0, Math.max(...ys, dump ? bp(dump * X) : 0) * 1.1);
      fF.clip(() => { fF.line(xs, ys, C.blue, 1.6); runs.forEach((r) => fF.dots([bp(r.sd)], [bp(r.E)], r.col, 5)); if (dump) fF.dots([0], [bp(dump * X)], C.white, 5); });
      fF.axes({ fy: (v) => v.toFixed(1), fx: (v) => v.toFixed(1), xlabel: 'sd of cost, bp', ylabel: 'E[cost] bp' });
      fF.legend([['market order now', C.white], ['frontier', C.blue]]);
      const usd = (v) => '$' + Math.round(v).toLocaleString();
      tb(['Strategy', 'E[cost] $', 'bp', 'sd $', 'Max slice BTC'], [
        ['Market order now', dump ? usd(dump * X) : 'book too thin', dump ? bp(dump * X).toFixed(2) : '—', '0', X.toFixed(2)],
        ...runs.map((r) => [r.lab, usd(r.E), bp(r.E).toFixed(2), usd(r.sd), Math.max(...r.x.slice(1).map((v, i) => r.x[i] - v)).toFixed(2)]),
      ]);
      S('sig', sig.toFixed(1)); S('eps', eps.toFixed(2)); S('eta', etaP.toExponential(2)); S('gam', gamma.toFixed(2)); S('pw', cal.pw.toFixed(2), 'am');
      S('dep', cal.depth.toFixed(1)); S('now', dump ? bp(dump * X).toFixed(2) : 'thin', 'dn'); S('ac', bp(runs[1].E).toFixed(2), 'am'); S('sd', bp(runs[1].sd).toFixed(2));
    }
    const unsub = feed.on(() => {
      if (n++ % 4) return;
      cal = calibrate();
      if (!cal) { status('WARMING UP · need ~10s of book', ''); return; }
      status(`LIVE  mid ${cal.s.mid.toFixed(2)}`, 'live');
      draw();
    });
    return () => { unsub(); [ci, cs, cf].forEach((o) => o.dispose()); };
  },
};
