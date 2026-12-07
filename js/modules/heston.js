import { h, sliders, button, stats, scaffold, group, loop } from '../ui.js';
import { makeCanvas, Frame, C, FONT, extent, histogram, rgb, SPECTRAL } from '../plot.js';
import { hestonCF, lewisCalls, impliedVol, RNG, mean, std, npdf } from '../math.js';

const ZS = Array.from({ length: 23 }, (_, i) => -2.6 + (4.8 * i) / 22);
const TS = Array.from({ length: 16 }, (_, i) => 0.08 + (2 - 0.08) * Math.pow(i / 15, 1.3));

function surface(p) {
  const rows = [];
  for (const T of TS) {
    const w = 0.22 * Math.sqrt(T);
    const ks = ZS.map((z) => z * w), Ks = ks.map((k) => 100 * Math.exp(k));
    const calls = lewisCalls((u, t) => hestonCF(u, t, p), 100, Ks, T, 0, 300, 3000);
    rows.push({ T, ks, iv: Ks.map((K, i) => (K < 100 ? impliedVol(calls[i] - (100 - K), 100, K, T, 0, false) : impliedVol(calls[i], 100, K, T, 0, true))) });
  }
  return rows;
}
function simulate(p, n, steps, T, rng, keep) {
  const dt = T / steps, sq = Math.sqrt(dt), out = [], term = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let x = 0, v = p.v0;
    const path = keep ? [[100, Math.sqrt(v)]] : null;
    for (let s = 0; s < steps; s++) {
      const z1 = rng.n(), z2 = p.rho * z1 + Math.sqrt(1 - p.rho * p.rho) * rng.n(), vp = Math.max(v, 0);
      x += -0.5 * vp * dt + Math.sqrt(vp) * sq * z1;
      v += p.kappa * (p.theta - vp) * dt + p.xi * Math.sqrt(vp) * sq * z2;
      if (keep) path.push([100 * Math.exp(x), Math.sqrt(Math.max(v, 0))]);
    }
    term[i] = x;
    if (keep) out.push(path);
  }
  return { paths: out, term };
}

export default {
  id: 'vol', short: 'Vol', title: 'The Volatility Surface', hook: 'Heston stochastic volatility, solved by Fourier integral in milliseconds. Drag the surface.',
  mount(root, num) {
    const { ctl, stage } = scaffold(root, {
      num, title: 'The Volatility Surface',
      thesis: 'Black–Scholes says every option on a stock should imply the same volatility. Real markets disagree: they price crashes, so out-of-the-money puts are expensive. In the Heston model volatility is itself random and correlated with price. Each frame here solves the full surface (368 options) by Fourier integration, then checks it against Monte Carlo.',
      notes: [
        '<b>ρ tilts the smile.</b> Negative correlation (vol up when price down) makes downside puts expensive: the equity skew. Set ρ positive and you get a commodity-style call skew.',
        '<b>ξ (vol of vol) bends it.</b> It fattens both tails, raising wings relative to the center. With ξ = 0 the surface collapses to a flat Black–Scholes sheet.',
        '<b>κ sets how fast the skew fades with maturity.</b> Strong mean reversion averages vol out over long horizons, so long-dated smiles are flatter.',
        'The return histogram is the same story in the real-world view: a left-skewed, fat-tailed distribution versus the dashed normal with the same variance.',
      ],
      math: `<code>dS = √v · S dW₁,   dv = κ(θ − v)dt + ξ√v dW₂,   dW₁dW₂ = ρ dt</code>Calls via Lewis (2001): one integral per strike over the characteristic function φ(u) of ln(F_T/F₀), using the "little trap" form to avoid branch cuts:
<code>C = S − √(SK)·e^(−rT/2)/π · ∫₀^∞ Re[e^(iu·ln(F/K)) φ(u − i/2)] du / (u² + ¼)</code>Implied vols by bisection on Black–Scholes. Feller condition 2κθ > ξ² keeps v strictly positive; when violated, the Monte Carlo uses full truncation.`,
    });
    const g = group(ctl, 'Heston parameters');
    const P = sliders(g, [
      { key: 'rho', label: 'Spot–vol correlation ρ', min: -0.95, max: 0.95, value: -0.7, step: 0.01, fmt: (v) => v.toFixed(2) },
      { key: 'xi', label: 'Vol of vol ξ', min: 0.02, max: 1.5, value: 0.6, step: 0.01, fmt: (v) => v.toFixed(2) },
      { key: 'kappa', label: 'Mean reversion κ', min: 0.1, max: 8, value: 1.5, step: 0.05, fmt: (v) => v.toFixed(2) },
      { key: 'theta', label: 'Long-run variance θ', min: 0.01, max: 0.2, value: 0.04, step: 0.002, fmt: (v) => v.toFixed(3) + ` (${(Math.sqrt(v) * 100).toFixed(0)}%)` },
      { key: 'v0', label: 'Spot variance v₀', min: 0.005, max: 0.25, value: 0.04, step: 0.001, fmt: (v) => v.toFixed(3) + ` (${(Math.sqrt(v) * 100).toFixed(0)}%)` },
    ], () => { dirty = true; mcDue = 0.35; });
    const g2 = group(ctl, 'Regimes');
    const preset = (o) => { Object.assign(P, o); ctl.querySelectorAll('.group')[0].querySelectorAll('input').forEach((inp, i) => { const key = ['rho', 'xi', 'kappa', 'theta', 'v0'][i]; inp.value = P[key]; inp.dispatchEvent(new Event('input')); }); };
    button(g2, 'Equity', () => preset({ rho: -0.7, xi: 0.6, kappa: 1.5, theta: 0.04, v0: 0.04 }));
    button(g2, 'Crash', () => preset({ rho: -0.9, xi: 1.2, kappa: 3, theta: 0.06, v0: 0.2 }));
    button(g2, 'FX', () => preset({ rho: 0, xi: 0.5, kappa: 1, theta: 0.01, v0: 0.01 }));
    button(g2, 'Commodity', () => preset({ rho: 0.5, xi: 0.7, kappa: 1, theta: 0.08, v0: 0.06 }));
    button(g2, 'Black–Scholes', () => preset({ rho: 0, xi: 0.02, kappa: 1.5, theta: 0.04, v0: 0.04 }));

    const st = stats(stage, [['atm', 'ATM vol 1y'], ['skew', 'Skew 90/110'], ['term', 'ATM 1m → 2y'], ['feller', 'Feller 2κθ/ξ²'], ['mc', 'MC check 1y ATM'], ['ms', 'Solve time']]);
    const s3 = makeCanvas(stage, 'span8 h480'), sm = makeCanvas(stage, 'span4 h480');
    const pc = makeCanvas(stage, 'span7 h300'), dc = makeCanvas(stage, 'span5 h300');
    const fS = new Frame(sm, { title: 'Smile by maturity' }), fP = new Frame(pc, { title: 'Monte Carlo paths · colour = instantaneous vol' }), fD = new Frame(dc, { title: '1y log-return vs normal' });

    let dirty = true, surf = null, mcDue = 0, mc = null, paths = null, head = 0, yaw = -0.7, pitch = 0.5, drag = null, idle = 0;
    s3.cv.style.cursor = 'grab';
    s3.cv.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY, yaw, pitch]; s3.cv.setPointerCapture(e.pointerId); s3.cv.style.cursor = 'grabbing'; });
    s3.cv.addEventListener('pointermove', (e) => { if (drag) { yaw = drag[2] + (e.clientX - drag[0]) * 0.008; pitch = Math.max(0.05, Math.min(1.3, drag[3] + (e.clientY - drag[1]) * 0.006)); idle = 0; } });
    s3.cv.addEventListener('pointerup', () => { drag = null; s3.cv.style.cursor = 'grab'; });

    const stop = loop((dt) => {
      const p = { kappa: P.kappa, theta: P.theta, xi: P.xi, rho: P.rho, v0: P.v0 };
      if (dirty) {
        const t0 = performance.now();
        surf = surface(p);
        st('ms', (performance.now() - t0).toFixed(0) + ' ms');
        paths = simulate(p, 70, 180, 1, new RNG(5), true).paths; head = 0;
        const yr = surf.find((r) => r.T >= 1) || surf[surf.length - 1];
        const ivAt = (row, k) => { let best = 0; row.ks.forEach((x, i) => { if (Math.abs(x - k) < Math.abs(row.ks[best] - k)) best = i; }); return row.iv[best]; };
        const atm = ivAt(yr, 0);
        st('atm', (atm * 100).toFixed(1) + '%');
        st('skew', ((ivAt(yr, Math.log(0.9)) - ivAt(yr, Math.log(1.1))) * 100).toFixed(1) + ' vol pts', p.rho < -0.2 ? 'warn' : '');
        st('term', (ivAt(surf[0], 0) * 100).toFixed(1) + '% → ' + (ivAt(surf[surf.length - 1], 0) * 100).toFixed(1) + '%');
        const fel = (2 * p.kappa * p.theta) / (p.xi * p.xi);
        st('feller', fel.toFixed(2) + (fel > 1 ? ' ✓' : ' ✗'), fel > 1 ? 'good' : 'bad');
        dirty = false;
      }
      if (mcDue > 0 && (mcDue -= dt) <= 0) {
        const { term } = simulate(p, 16000, 120, 1, new RNG(9), false);
        const pay = Array.from(term, (x) => Math.max(100 * Math.exp(x) - 100, 0));
        const an = lewisCalls((u, t) => hestonCF(u, t, p), 100, [100], 1, 0)[0];
        mc = { term, m: mean(pay), se: std(pay) / Math.sqrt(pay.length), an };
        st('mc', `${an.toFixed(2)} vs ${mc.m.toFixed(2)}±${(2 * mc.se).toFixed(2)}`, Math.abs(an - mc.m) < 3 * mc.se + 0.05 ? 'good' : 'warn');
      }
      if (!mc && mcDue <= 0) mcDue = 0.01;
      if (!drag) { idle += dt; if (idle > 1.5) yaw += dt * 0.12; }
      draw3d(s3, surf, yaw, pitch);
      // smiles
      const all = surf.flatMap((r) => r.iv);
      const [lo, hi] = extent([all], 0.08);
      fS.clear().set(70, 140, lo * 100, hi * 100).axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(0) + '%', xlabel: 'strike (spot 100)' });
      [0, 3, 6, 9, 15].forEach((ti, j) => { const r = surf[ti]; fS.line(r.ks.map((k) => 100 * Math.exp(k)), r.iv.map((v) => v * 100), rgb(SPECTRAL, 1 - j / 4), 1.8); fS.label(r.T < 1 ? (r.T * 12).toFixed(0) + 'm' : r.T.toFixed(1) + 'y', 100 * Math.exp(r.ks[r.ks.length - 1]), r.iv[r.iv.length - 1] * 100, rgb(SPECTRAL, 1 - j / 4), 'right', -2, -8); });
      fS.vline(100, C.dim);
      // paths
      head = Math.min(180, head + dt * 60);
      const n = Math.floor(head) + 1;
      let pmin = 1e9, pmax = -1e9;
      for (const pa of paths) for (const q of pa) { if (q[0] < pmin) pmin = q[0]; if (q[0] > pmax) pmax = q[0]; }
      fP.clear().set(0, 1, Math.max(0, pmin * 0.97), pmax * 1.03).axes({ fx: (v) => v.toFixed(1) + 'y', fy: (v) => v.toFixed(0) });
      fP.clip((c) => {
        c.lineWidth = 1.1;
        for (const pa of paths) for (let s = 1; s < n; s++) {
          c.strokeStyle = rgb(SPECTRAL, Math.min(1, pa[s][1] / 0.6)); c.globalAlpha = 0.65;
          c.beginPath(); c.moveTo(fP.X((s - 1) / 180), fP.Y(pa[s - 1][0])); c.lineTo(fP.X(s / 180), fP.Y(pa[s][0])); c.stroke();
        }
        c.globalAlpha = 1;
      });
      // density
      if (mc) {
        const sd = std(Array.from(mc.term)), m = mean(Array.from(mc.term)), lo2 = m - 5 * sd, hi2 = m + 4 * sd;
        const H = histogram(mc.term, lo2, hi2, 60), bw = (hi2 - lo2) / 60, dens = H.counts.map((c) => c / (mc.term.length * bw));
        const xs = H.edges.slice(0, 60).map((e) => e + bw / 2), nrm = xs.map((x) => npdf((x - m) / sd) / sd);
        const floor = 1e-3, ly = (v) => Math.log10(Math.max(floor, v));
        fD.clear().set(lo2, hi2, ly(floor), ly(Math.max(...dens, ...nrm)) + 0.2).axes({ fx: (v) => (v * 100).toFixed(0) + '%', fy: (v) => '1e' + v.toFixed(0), ny: 3, ylabel: 'log density' });
        fD.hist(H.edges, dens.map((d) => ly(d) - ly(floor)).map((v) => v + ly(floor)), C.blue, 0.0);
        fD.clip((c) => { c.fillStyle = 'rgba(63,200,255,0.55)'; dens.forEach((d, i) => { if (d > floor) { const y = fD.Y(ly(d)); c.fillRect(fD.X(H.edges[i]) + 0.5, y, fD.X(H.edges[i + 1]) - fD.X(H.edges[i]) - 1, fD.Y(ly(floor)) - y); } }); });
        fD.line(xs, nrm.map(ly), C.white, 1.4, 0.9, [4, 3]);
        fD.legend([['Heston', C.blue], ['normal', C.white]]);
      }
    });
    return () => { stop(); [s3, sm, pc, dc].forEach((o) => o.dispose()); };
  },
};

function draw3d(o, surf, yaw, pitch) {
  const c = o.ctx, W = o.w, H = o.h;
  c.fillStyle = C.panel; c.fillRect(0, 0, W, H);
  c.font = `600 10.5px ${FONT}`; c.fillStyle = C.text; c.textAlign = 'left'; c.fillText('IMPLIED VOLATILITY SURFACE · drag to rotate', 10, 16);
  if (!surf) return;
  const kmin = Math.min(...surf.map((r) => r.ks[0])), kmax = Math.max(...surf.map((r) => r.ks[r.ks.length - 1]));
  const ivs = surf.flatMap((r) => r.iv).filter(isFinite), vmin = Math.min(...ivs), vmax = Math.max(...ivs), vr = Math.max(0.02, vmax - vmin);
  const scale = Math.min(W, H) * 0.42, cx = W / 2, cy = H * 0.58;
  const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const proj = (x, y, z) => {
    const X = x * cyw - y * syw, Y = x * syw + y * cyw, Zs = z * cp - Y * sp, D = Y * cp + z * sp, s = scale * 3.2 / (3.2 + D);
    return [cx + X * s, cy - Zs * s, D];
  };
  const nx = (k) => ((k - kmin) / (kmax - kmin)) * 2 - 1, ny = (T) => ((T - surf[0].T) / (surf[surf.length - 1].T - surf[0].T)) * 2 - 1;
  const nz = (v) => ((v - vmin) / vr) * 1.1 - 0.35;
  // floor grid
  c.strokeStyle = C.grid; c.lineWidth = 1;
  for (let i = 0; i <= 8; i++) {
    const a = -1 + i / 4;
    for (const [p0, p1] of [[[a, -1], [a, 1]], [[-1, a], [1, a]]]) {
      const q0 = proj(p0[0], p0[1], -0.45), q1 = proj(p1[0], p1[1], -0.45);
      if (Math.abs(a) <= 1) { c.beginPath(); c.moveTo(q0[0], q0[1]); c.lineTo(q1[0], q1[1]); c.stroke(); }
    }
  }
  const quads = [];
  for (let j = 0; j < surf.length - 1; j++) for (let i = 0; i < surf[j].ks.length - 1; i++) {
    const r0 = surf[j], r1 = surf[j + 1];
    const v = [r0.iv[i], r0.iv[i + 1], r1.iv[i + 1], r1.iv[i]];
    if (!v.every(isFinite)) continue;
    const pts = [proj(nx(r0.ks[i]), ny(r0.T), nz(v[0])), proj(nx(r0.ks[i + 1]), ny(r0.T), nz(v[1])), proj(nx(r1.ks[i + 1]), ny(r1.T), nz(v[2])), proj(nx(r1.ks[i]), ny(r1.T), nz(v[3]))];
    quads.push({ pts, d: (pts[0][2] + pts[1][2] + pts[2][2] + pts[3][2]) / 4, t: ((v[0] + v[1] + v[2] + v[3]) / 4 - vmin) / vr });
  }
  quads.sort((a, b) => b.d - a.d);
  c.lineWidth = 0.6;
  for (const q of quads) {
    c.beginPath(); c.moveTo(q.pts[0][0], q.pts[0][1]); for (let k = 1; k < 4; k++) c.lineTo(q.pts[k][0], q.pts[k][1]); c.closePath();
    c.fillStyle = rgb(SPECTRAL, q.t); c.globalAlpha = 0.9; c.fill(); c.globalAlpha = 1;
    c.strokeStyle = 'rgba(5,7,10,0.55)'; c.stroke();
  }
  c.font = `10px ${FONT}`; c.fillStyle = C.dim; c.textAlign = 'center';
  const lab = (t, x, y, z) => { const q = proj(x, y, z); c.fillText(t, q[0], q[1]); };
  lab('low strike', -1.15, -1.15, -0.45); lab('high strike', 1.15, -1.15, -0.45);
  lab(`T=${surf[0].T.toFixed(2)}y`, -1.25, -1, -0.5); lab(`T=${surf[surf.length - 1].T.toFixed(0)}y`, -1.25, 1, -0.5);
  // colour bar
  const bx = W - 26, by = 34, bh = H - 80;
  for (let i = 0; i < bh; i++) { c.fillStyle = rgb(SPECTRAL, 1 - i / bh); c.fillRect(bx, by + i, 8, 1); }
  c.textAlign = 'right'; c.fillStyle = C.text;
  c.fillText((vmax * 100).toFixed(0) + '%', bx - 4, by + 8); c.fillText((vmin * 100).toFixed(0) + '%', bx - 4, by + bh);
}
