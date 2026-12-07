import { sliders, stats, scaffold, group, toggle, table } from '../ui.js';
import { makeCanvas, Frame, C, FONT, DIVERGE, rgb } from '../plot.js';
import { prices, yearOf } from '../feeds.js';
import { covToCorr, linkage, hrpWeights, minVarWeights, ivpWeights, eqWeights, sampleCov, ledoitWolf } from '../models.js';

const U = ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'NVDA', 'JPM', 'BAC', 'GS', 'MS', 'V', 'MA', 'XOM', 'CVX', 'KO', 'PEP', 'WMT', 'TGT', 'HD', 'LOW', 'UNH', 'JNJ', 'PFE', 'MRK', 'TLT', 'IEF', 'GLD', 'SLV', 'USO', 'GDX'];
const METHODS = [['HRP', C.amber], ['Min-var', C.red], ['Inv-vol', C.blue], ['1/N', C.dim]];

function drawMat(o, M, order, title) {
  const c = o.ctx, n = order.length, pad = 40, sz = Math.min(o.w - pad - 6, o.h - pad - 6), cell = sz / n;
  c.clearRect(0, 0, o.w, o.h);
  c.font = `500 10px ${FONT}`; c.fillStyle = C.text; c.textAlign = 'left'; c.fillText(title.toUpperCase(), 8, 14);
  order.forEach((i, a) => order.forEach((j, b) => { c.fillStyle = rgb(DIVERGE, 0.5 + 0.5 * M[i][j]); c.fillRect(pad + b * cell, 22 + a * cell, cell + 0.5, cell + 0.5); }));
  c.font = `${Math.min(9, cell * 0.9)}px ${FONT}`; c.fillStyle = C.dim; c.textAlign = 'right'; c.textBaseline = 'middle';
  order.forEach((i, a) => c.fillText(U[i], pad - 3, 22 + (a + 0.5) * cell));
  c.textBaseline = 'alphabetic';
}

export default {
  id: 'hrp', code: 'HRP', short: 'Risk parity',
  mount(root) {
    const { ctl, stage, status } = scaffold(root, {
      code: 'HRP', title: 'Hierarchical risk parity · 30 US assets · walk-forward', src: 'Yahoo Finance daily adjusted close',
      math: `Every k days: estimate Σ on the trailing L days of log returns (sample or Ledoit–Wolf), compute weights, hold to the next rebalance.
HRP (López de Prado 2016): distance <code>dᵢⱼ = √(½(1 − ρᵢⱼ))</code>, single-linkage tree, quasi-diagonal order, recursive bisection with
<code>α = 1 − V₁/(V₁+V₂)</code> where Vᵢ is the inverse-variance cluster variance.  No matrix inversion.
Min-var: <code>w ∝ Σ⁻¹1</code> (shorts allowed).  Inv-vol: <code>w ∝ 1/σᵢ²</code>.  Stats are out-of-sample, gross of costs.`,
    });
    const P = sliders(group(ctl, 'Estimation'), [
      { key: 'L', label: 'Lookback L (d)', min: 30, max: 750, value: 60, step: 5 },
      { key: 'k', label: 'Rebalance every (d)', min: 5, max: 126, value: 21, step: 1 },
    ], () => run());
    let lw = false;
    toggle(group(ctl, 'Covariance'), 'Ledoit–Wolf shrinkage', false, (v) => { lw = v; run(); });
    const S = stats(stage, [['nt', 'N / L'], ['sh', 'Shrink δ'], ['hv', 'HRP vol'], ['mv', 'Min-var vol'], ['iv', 'Inv-vol vol'], ['ev', '1/N vol'], ['gr', 'Min-var gross']]);
    const cr = makeCanvas(stage, 'span4 h340'), cs = makeCanvas(stage, 'span4 h340'), cw = makeCanvas(stage, 'span4 h340');
    const ce = makeCanvas(stage, 'span8 h300'), tb = table(stage, 'span4'), cv = makeCanvas(stage, 'span6 h220'), cd = makeCanvas(stage, 'span6 h220');
    const fW = new Frame(cw, { title: 'Weights now · tree order', pad: { l: 44 } }), fE = new Frame(ce, { title: 'Out-of-sample growth of $1 (log scale)' });
    const fV = new Frame(cv, { title: 'Rolling 1y realised vol' }), fD = new Frame(cd, { title: 'Dendrogram · latest window', pad: { l: 30, b: 30 } });
    let D = null;

    function run() {
      if (!D) return;
      const L = Math.round(P.L), k = Math.round(P.k), n = D.dates.length - 1;
      const R = Array.from({ length: n }, (_, t) => U.map((s) => Math.log(D.px[s][t + 1] / D.px[s][t])));
      const port = METHODS.map(() => []), turn = METHODS.map(() => 0), gross = [];
      let last = null, prevW = null;
      for (let t0 = L; t0 < n; t0 += k) {
        const X = R.slice(t0 - L, t0), est = lw ? ledoitWolf(X) : { S: sampleCov(X), delta: 0 };
        const Sg = est.S.map((r) => r.map((v) => v * 252)), tree = linkage(covToCorr(Sg));
        const W = [hrpWeights(Sg, tree.order), minVarWeights(Sg) || eqWeights(Sg), ivpWeights(Sg), eqWeights(Sg)];
        gross.push(W[1].reduce((a, v) => a + Math.abs(v), 0));
        if (prevW) W.forEach((w, m) => { turn[m] += w.reduce((a, v, i) => a + Math.abs(v - prevW[m][i]), 0); });
        prevW = W;
        for (let t = t0; t < Math.min(n, t0 + k); t++) W.forEach((w, m) => port[m].push(w.reduce((a, v, i) => a + v * (Math.exp(R[t][i]) - 1), 0)));
        last = { Sg, tree, W, delta: est.delta };
      }
      const t = D.dates.slice(L + 1).map(yearOf), yrs = port[0].length / 252;
      status(`${U.length} assets · ${D.dates[L + 1]} → ${D.dates.at(-1)} · ${Math.ceil((n - L) / k)} rebalances`, 'live');
      const Cr = covToCorr(last.Sg), order = last.tree.order;
      drawMat(cr, Cr, U.map((_, i) => i), 'Correlation · input order');
      drawMat(cs, Cr, order, 'Correlation · tree order');
      const ws = last.W, wl = Math.max(...ws.slice(0, 3).flat().map(Math.abs));
      fW.clear().set(-0.5, order.length - 0.5, Math.min(0, ...ws[1]) * 1.05, wl * 1.05);
      fW.clip((c) => order.forEach((i, a) => {
        c.fillStyle = C.red; c.globalAlpha = 0.45; const y0 = fW.Y(0), y1 = fW.Y(ws[1][i]); c.fillRect(fW.X(a) - 3, Math.min(y0, y1), 6, Math.abs(y1 - y0)); c.globalAlpha = 1;
        c.fillStyle = C.amber; const h1 = fW.Y(ws[0][i]); c.fillRect(fW.X(a) - 1.5, h1, 3, y0 - h1);
        c.fillStyle = C.blue; c.fillRect(fW.X(a) - 2, fW.Y(ws[2][i]) - 1, 4, 2);
      }));
      fW.axes({ noX: true, fy: (v) => (v * 100).toFixed(0) + '%' }); fW.legend(METHODS.slice(0, 3));
      const curves = port.map((p) => { let c = 0; return p.map((r) => (c += Math.log(1 + r))); });
      const all = curves.flat();
      fE.clear().set(t[0], t.at(-1), Math.min(...all) - 0.05, Math.max(...all) + 0.05);
      fE.clip(() => curves.forEach((c, m) => fE.line(t, c, METHODS[m][1], m ? 1.2 : 1.8)));
      fE.axes({ fx: (v) => v.toFixed(0), fy: (v) => '$' + Math.exp(v).toFixed(2) }); fE.legend(METHODS);
      const st = port.map((p, m) => {
        const mu = p.reduce((a, b) => a + b, 0) / p.length, sd = Math.sqrt(p.reduce((a, b) => a + (b - mu) ** 2, 0) / p.length) * Math.sqrt(252);
        let pk = 0, dd = 0; for (const v of curves[m]) { pk = Math.max(pk, v); dd = Math.min(dd, v - pk); }
        return { cagr: Math.exp(curves[m].at(-1) / yrs) - 1, sd, sr: (mu * 252) / sd, dd: Math.exp(dd) - 1, to: turn[m] / Math.max(1, gross.length - 1) };
      });
      tb(['Method', 'CAGR', 'Vol', 'Sharpe', 'Max DD', 'Turnover'], st.map((s, m) => [METHODS[m][0], (s.cagr * 100).toFixed(1) + '%', (s.sd * 100).toFixed(1) + '%', s.sr.toFixed(2), (s.dd * 100).toFixed(1) + '%', (s.to * 100).toFixed(0) + '%']));
      const rv = port.map((p) => p.map((_, i) => { if (i < 252) return NaN; let s = 0, q = 0; for (let j = i - 252; j < i; j++) { s += p[j]; q += p[j] ** 2; } return Math.sqrt(q / 252 - (s / 252) ** 2) * Math.sqrt(252) * 100; }));
      fV.clear().set(t[0], t.at(-1), 0, Math.max(...rv.flat().filter(isFinite)) * 1.05);
      fV.clip(() => rv.forEach((v, m) => fV.line(t, v, METHODS[m][1], m ? 1 : 1.6)));
      fV.axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(0) + '%' });
      drawDendro(last.tree);
      S('nt', (U.length / L).toFixed(2), U.length / L > 0.3 ? 'dn' : ''); S('sh', last.delta.toFixed(2));
      ['hv', 'mv', 'iv', 'ev'].forEach((id, m) => S(id, (st[m].sd * 100).toFixed(1) + '%', m === 0 ? 'am' : ''));
      S('gr', (gross.reduce((a, b) => a + b, 0) / gross.length).toFixed(2) + 'x', 'dn');
    }

    function drawDendro(tree) {
      const pos = new Map(tree.order.map((i, a) => [i, a])), hmax = tree.root.h || 1;
      fD.clear().set(-0.5, tree.order.length - 0.5, 0, hmax * 1.05);
      const c = fD.ctx;
      const walk = (nd) => { if (!nd.left) return [pos.get(nd.id), 0]; const a = walk(nd.left), b = walk(nd.right);
        c.beginPath(); c.moveTo(fD.X(a[0]), fD.Y(a[1])); c.lineTo(fD.X(a[0]), fD.Y(nd.h)); c.lineTo(fD.X(b[0]), fD.Y(nd.h)); c.lineTo(fD.X(b[0]), fD.Y(b[1])); c.stroke();
        return [(a[0] + b[0]) / 2, nd.h]; };
      c.strokeStyle = C.amber; c.lineWidth = 1; walk(tree.root);
      fD.axes({ noX: true, fy: (v) => v.toFixed(2) });
      c.save(); c.font = `9px ${FONT}`; c.fillStyle = C.dim; c.textAlign = 'right';
      tree.order.forEach((i, a) => { c.save(); c.translate(fD.X(a), fD.o.h - fD.pad.b + 4); c.rotate(-Math.PI / 2); c.fillText(U[i], 0, 3); c.restore(); });
      c.restore();
    }
    const onR = () => run();
    addEventListener('resize', onR);
    prices().then((d) => { D = d; requestAnimationFrame(() => requestAnimationFrame(run)); }).catch((e) => { console.error(e); status('ERROR ' + e.message, 'err'); });
    return () => { removeEventListener('resize', onR); [cr, cs, cw, ce, cv, cd].forEach((o) => o.dispose()); };
  },
};
