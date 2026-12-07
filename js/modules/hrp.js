import { h, sliders, button, toggle, stats, scaffold, group, loop } from '../ui.js';
import { makeCanvas, Frame, C, FONT, extent, histogram, fmt, DIVERGE, SPECTRAL, rgb } from '../plot.js';
import { blockCov, cholesky, sampleReturns, covToCorr, linkage, hrpWeights, minVarWeights, ivpWeights, eqWeights, portVol, sampleCov, ledoitWolf } from '../models.js';
import { RNG, mean } from '../math.js';

const METHODS = [['hrp', 'HRP', C.green], ['mv', 'Min-variance', C.red], ['ivp', 'Inverse-vol', C.blue], ['ew', 'Equal weight', C.dim]];
const pct = (v) => (v * 100).toFixed(1) + '%';
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export default {
  id: 'hrp', short: 'HRP', title: 'Hierarchical Risk Parity', hook: 'Markowitz inverts a noisy matrix and blows up. HRP clusters assets into a tree and allocates down it.',
  mount(root, num) {
    const { ctl, stage } = scaffold(root, {
      num, title: 'Hierarchical Risk Parity',
      thesis: 'Minimum-variance portfolios are optimal only if you know the covariance matrix. You never do: you estimate it from a few hundred noisy days, then invert it, and inversion amplifies exactly the noise you cannot see. López de Prado\'s HRP skips the inversion. It builds a tree of which assets move together, reorders the matrix so the clusters line up, and splits capital top-down by cluster risk.',
      notes: [
        'The left matrix is the raw sample correlation in arbitrary ticker order: looks like static. The middle panel <b>sorts the same matrix by the tree</b> and the hidden block structure appears.',
        'Each trial draws a fresh history, re-estimates, and scores every portfolio on the <b>true</b> covariance. With a short window (N/T near 1) min-variance looks best in-sample and is the <b>worst</b> out of it.',
        'Slide the lookback up. Past roughly 2–3× the number of assets, min-variance overtakes HRP. HRP\'s edge is robustness to estimation noise, not optimality.',
        'Watch min-variance gross leverage: at short windows it runs big long/short bets on noise. HRP is long-only by construction and its weights barely move between trials.',
        'Turn on Ledoit–Wolf: min-variance recovers and often beats HRP even at short windows. Shrinkage and HRP are two answers to the same problem: <b>never trust Σ̂⁻¹ raw</b>.',
      ],
      math: `Distance between assets i, j from correlation ρ: <code>dᵢⱼ = √(½(1 − ρᵢⱼ))</code>then the distance of distances <code>d̃ᵢⱼ = ‖d·ᵢ − d·ⱼ‖₂</code>(two assets are close if they relate to everything else the same way). Single-linkage clustering on d̃ gives the tree; its leaf order is the quasi-diagonalisation.
Recursive bisection: split the ordered list in two halves L, R. Each half's risk is the variance of its own inverse-variance portfolio, Vₗ, Vᵣ. Then <code>α = 1 − Vₗ/(Vₗ + Vᵣ),   w_L ← α·w_L,   w_R ← (1−α)·w_R</code>and recurse. Compare min-variance <code>w = Σ̂⁻¹1 / 1ᵀΣ̂⁻¹1</code>which needs Σ̂⁻¹: its error grows like 1/(1 − N/T).
Ledoit–Wolf shrinks Σ̂ toward μI with the analytically optimal intensity.`,
    });
    const g = group(ctl, 'Universe');
    const P = sliders(g, [
      { key: 'N', label: 'Assets', min: 8, max: 40, value: 24, step: 1 },
      { key: 'K', label: 'True clusters', min: 2, max: 8, value: 4, step: 1 },
      { key: 'within', label: 'Corr within cluster', min: 0.1, max: 0.9, value: 0.6, step: 0.05 },
      { key: 'between', label: 'Corr between clusters', min: 0, max: 0.5, value: 0.1, step: 0.02 },
    ], () => rebuild());
    const g2 = group(ctl, 'Estimation');
    const E = sliders(g2, [
      { key: 'T', label: 'Lookback (days)', min: 30, max: 1000, value: 36, log: true, fmt: (v) => fmt(v, 0) },
    ], () => resetTrials());
    let shrink = false;
    toggle(g2, 'Ledoit–Wolf shrinkage', false, (v) => { shrink = v; resetTrials(); });
    button(g2, 'New universe', () => { seed++; rebuild(); });
    g2.append(h('div', { class: 'hint' }, 'Trials run continuously: each one is a fresh history scored on the true covariance.'));

    const st = stats(stage, [['hrp', 'OOS vol · HRP'], ['mv', 'OOS vol · min-var'], ['ivp', 'OOS vol · inv-vol'], ['ew', 'OOS vol · equal'], ['ins', 'IS vol · min-var'], ['gross', 'Leverage · min-var'], ['nt', 'N / T'], ['tr', 'Trials']]);
    const cr = makeCanvas(stage, 'span4 h340'), cq = makeCanvas(stage, 'span4 h340'), cw = makeCanvas(stage, 'span4 h340');
    const cd = makeCanvas(stage, 'span6 h300'), chs = makeCanvas(stage, 'span6 h300');
    const fR = new Frame(cr, { title: 'Sample correlation · ticker order' }), fQ = new Frame(cq, { title: 'Same matrix · sorted by the tree' });
    const fW = new Frame(cw, { title: 'Weights' }), fD = new Frame(cd, { title: 'Dendrogram · leaves coloured by true cluster' }), fH = new Frame(chs, { title: 'OOS vol per trial' });

    let seed = 2, U = null, cur = null, trials = null, sortT = 0, timer = 0;
    function rebuild() {
      const N = Math.round(P.N), K = Math.round(P.K);
      const bc = blockCov(N, K, seed, P.within, P.between);
      const rng = new RNG(seed * 17 + 3), perm = Array.from({ length: N }, (_, i) => i);
      for (let i = N - 1; i > 0; i--) { const j = rng.int(i + 1); [perm[i], perm[j]] = [perm[j], perm[i]]; }
      const S = perm.map((i) => perm.map((j) => bc.S[i][j])), cl = perm.map((i) => bc.cl[i]);
      U = { N, K, S, cl, L: cholesky(S), rng: new RNG(seed * 101) };
      resetTrials();
    }
    function trial() {
      const X = sampleReturns(U.L, Math.max(U.N + 3, Math.round(E.T)), U.rng, 1);
      const Sh = shrink ? ledoitWolf(X).S : sampleCov(X);
      const lk = linkage(covToCorr(Sh));
      const w = { hrp: hrpWeights(Sh, lk.order), mv: minVarWeights(Sh) || eqWeights(Sh), ivp: ivpWeights(Sh), ew: eqWeights(Sh) };
      const oos = {}; for (const [k] of METHODS) oos[k] = portVol(w[k], U.S);
      return { Sh, lk, w, oos, ins: portVol(w.mv, Sh) };
    }
    function resetTrials() { trials = { hrp: [], mv: [], ivp: [], ew: [], ins: [], gross: [] }; cur = trial(); push(cur); sortT = 0; }
    function push(t) { for (const [k] of METHODS) trials[k].push(t.oos[k]); trials.ins.push(t.ins); trials.gross.push(t.w.mv.reduce((a, b) => a + Math.abs(b), 0)); }
    rebuild();

    function matrix(f, M, pos, n, cl) {
      f.clear();
      const o = f.o, s = Math.min(o.w - 20, o.h - 44), x0 = (o.w - s) / 2, y0 = 34, c = f.ctx, cs = s / n;
      c.save(); c.translate(0, 0);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        c.fillStyle = rgb(DIVERGE, 0.5 + 0.5 * Math.max(-1, Math.min(1, M[i][j])));
        c.fillRect(x0 + pos[j] * cs, y0 + pos[i] * cs, cs + 0.6, cs + 0.6);
      }
      for (let i = 0; i < n; i++) { c.fillStyle = rgb(SPECTRAL, cl[i] / Math.max(1, U.K - 1)); c.fillRect(x0 - 6, y0 + pos[i] * cs, 4, cs); c.fillRect(x0 + pos[i] * cs, y0 + s + 2, cs, 4); }
      c.restore();
      c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillStyle = C.text; c.font = `600 10.5px ${FONT}`;
      c.fillText(f.title.toUpperCase(), 10, 15);
    }

    const stop = loop((dt) => {
      if (!U) return;
      timer += dt;
      if (timer > 0.05 && trials.hrp.length < 400) { timer = 0; push(trial()); }
      sortT += dt / 3.2;
      if (sortT > 1.8) { cur = trial(); sortT = 0; }
      const n = U.N, Cr = covToCorr(cur.Sh), order = cur.lk.order;
      const rank = new Array(n); order.forEach((a, i) => { rank[a] = i; });
      const ident = Array.from({ length: n }, (_, i) => i);
      const e = ease(Math.max(0, Math.min(1, (sortT - 0.25) / 0.6)));
      matrix(fR, Cr, ident, n, U.cl);
      matrix(fQ, Cr, ident.map((i) => i + (rank[i] - i) * e), n, U.cl);
      // weights
      const ws = METHODS.slice(0, 3).map(([k]) => order.map((i) => cur.w[k][i]));
      const all = ws.flat(), wlo = Math.min(0, ...all), whi = Math.max(...all);
      fW.clear().set(-0.5, n - 0.5, wlo * 1.1, whi * 1.1).axes({ fx: () => '', fy: (v) => (v * 100).toFixed(0) + '%', nx: 1 });
      fW.clip((c) => {
        const bw = (fW.X(1) - fW.X(0)) / 3.4;
        ws.forEach((arr, m) => arr.forEach((v, i) => {
          const X = fW.X(i) + (m - 1) * bw - bw / 2;
          c.fillStyle = METHODS[m][2]; c.globalAlpha = m === 0 ? 0.95 : 0.7;
          c.fillRect(X, Math.min(fW.Y(0), fW.Y(v)), bw - 0.5, Math.abs(fW.Y(v) - fW.Y(0)));
        }));
        c.globalAlpha = 1;
        order.forEach((a, i) => { c.fillStyle = rgb(SPECTRAL, U.cl[a] / Math.max(1, U.K - 1)); c.fillRect(fW.X(i) - 3, fW.Y(wlo * 1.1) - 4, 6, 3); });
      });
      fW.hline(0, C.dim, []);
      fW.legend(METHODS.slice(0, 3).map(([, l, c]) => [l, c]));
      // dendrogram
      const root = cur.lk.root, H = root.h || 1;
      fD.clear().set(-0.5, n - 0.5, 0, H * 1.08).axes({ fx: () => '', fy: (v) => v.toFixed(2), nx: 1, ylabel: 'distance' });
      const grow = Math.min(1, sortT / 0.8);
      const xpos = (nd) => (nd.left ? (xpos(nd.left) + xpos(nd.right)) / 2 : rank[nd.id]);
      fD.clip((c) => {
        c.lineWidth = 1.3;
        const draw = (nd) => {
          if (!nd.left) return;
          if (nd.h <= H * grow) {
            const xl = xpos(nd.left), xr = xpos(nd.right), hl = nd.left.h, hr = nd.right.h;
            c.strokeStyle = nd.h > H * 0.75 ? C.white : 'rgba(63,200,255,0.85)';
            c.beginPath(); c.moveTo(fD.X(xl), fD.Y(hl)); c.lineTo(fD.X(xl), fD.Y(nd.h)); c.lineTo(fD.X(xr), fD.Y(nd.h)); c.lineTo(fD.X(xr), fD.Y(hr)); c.stroke();
          }
          draw(nd.left); draw(nd.right);
        };
        draw(root);
        order.forEach((a, i) => { c.fillStyle = rgb(SPECTRAL, U.cl[a] / Math.max(1, U.K - 1)); c.beginPath(); c.arc(fD.X(i), fD.Y(0) - 4, 3.2, 0, 7); c.fill(); });
      });
      // histograms
      const vals = METHODS.map(([k]) => trials[k]);
      const [lo, hi] = extent(vals, 0.04);
      const hs = vals.map((v) => histogram(v, lo, hi, 40));
      const top = Math.max(...hs.flatMap((x) => x.counts));
      fH.clear().set(lo, hi, 0, top * 1.12).axes({ fx: (v) => (v * 100).toFixed(1) + '%', fy: (v) => v.toFixed(0), xlabel: 'realised annual vol on true Σ' });
      hs.forEach((hh, m) => { fH.hist(hh.edges, hh.counts, METHODS[m][2], m === 3 ? 0.25 : 0.45); fH.vline(mean(vals[m]), METHODS[m][2]); });
      fH.legend(METHODS.map(([, l, c]) => [l, c]));
      const best = METHODS.reduce((b, [k]) => (mean(trials[k]) < mean(trials[b]) ? k : b), 'hrp');
      for (const [k] of METHODS) st(k, pct(mean(trials[k])), k === best ? 'good' : k === 'mv' && mean(trials.mv) > mean(trials.hrp) ? 'bad' : '');
      st('ins', pct(mean(trials.ins)), 'warn'); st('gross', mean(trials.gross).toFixed(2) + '×', mean(trials.gross) > 2 ? 'bad' : '');
      st('nt', (n / Math.max(n + 3, E.T)).toFixed(2), n / Math.max(n + 3, E.T) > 0.5 ? 'bad' : ''); st('tr', String(trials.hrp.length));
    });
    return () => { stop(); [cr, cq, cw, cd, chs].forEach((o) => o.dispose()); };
  },
};
