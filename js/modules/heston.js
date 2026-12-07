import { sliders, stats, scaffold, group, button, select, loop } from '../ui.js';
import { makeCanvas, Frame, C, FONT, SPECTRAL, DIVERGE, rgb } from '../plot.js';
import { deribitChain } from '../feeds.js';
import { hestonCF, lewisCalls, impliedVol } from '../math.js';

const KGRID = Array.from({ length: 33 }, (_, i) => -0.45 + i * 0.025);
const interp = (xs, ys, x) => {
  if (x < xs[0] || x > xs[xs.length - 1]) return NaN;
  let i = 1; while (xs[i] < x) i++;
  const w = (x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1); return ys[i - 1] * (1 - w) + ys[i] * w;
};
const toP = (z) => ({ kappa: Math.exp(z[0]), theta: Math.exp(z[1]), xi: Math.exp(z[2]), rho: Math.tanh(z[3]), v0: Math.exp(z[4]) });

// Heston IVs on forward-normalised strikes (S = F = 1, r = 0).
function hestonSmile(p, T, Ks) {
  const U = Math.min(400, Math.max(30, 17 / Math.sqrt(T))), calls = lewisCalls((u, t) => hestonCF(u, t, p), 1, Ks, T, 0, U, 800);
  return calls.map((c, i) => impliedVol(c, 1, Ks[i], T, 0, true));
}

function nelderMead(f, x0, step = 0.4) {
  const n = x0.length, S = [x0.map((v) => v)];
  for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += step; S.push(x); }
  const F = S.map(f);
  return {
    get best() { let b = 0; F.forEach((v, i) => { if (v < F[b]) b = i; }); return { x: S[b], f: F[b] }; },
    iter() {
      const idx = F.map((_, i) => i).sort((a, b) => F[a] - F[b]);
      const o = idx.map((i) => S[i]), fo = idx.map((i) => F[i]);
      S.splice(0, S.length, ...o); F.splice(0, F.length, ...fo);
      const c = Array(n).fill(0); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += S[i][j] / n;
      const pt = (t) => c.map((v, j) => v + t * (S[n][j] - v));
      const xr = pt(-1), fr = f(xr);
      if (fr < F[0]) { const xe = pt(-2), fe = f(xe); [S[n], F[n]] = fe < fr ? [xe, fe] : [xr, fr]; }
      else if (fr < F[n - 1]) { S[n] = xr; F[n] = fr; }
      else { const xc = pt(0.5), fc = f(xc); if (fc < F[n]) { S[n] = xc; F[n] = fc; } else for (let i = 1; i <= n; i++) { S[i] = S[i].map((v, j) => S[0][j] + 0.5 * (v - S[0][j])); F[i] = f(S[i]); } }
    },
  };
}

export default {
  id: 'vol', code: 'VOL', short: 'Vol surface',
  mount(root) {
    const { ctl, stage, status } = scaffold(root, {
      code: 'VOL', title: 'BTC implied volatility surface · Heston calibration', src: 'DERIBIT public/get_book_summary_by_currency · OTM mark IV',
      math: `Market: Deribit mark IV per option. OTM only (puts K &lt; F, calls K ≥ F), k = ln(K/F) on each expiry's own future F.
Model: <code>dS = √v S dW₁,  dv = κ(θ − v)dt + ξ√v dW₂,  d⟨W₁,W₂⟩ = ρ dt</code>
Prices by Lewis (2001) Fourier integral, inverted to Black IV.  Fit: Nelder–Mead on (ln κ, ln θ, ln ξ, atanh ρ, ln v₀) minimising
<code>Σ (σᴴᵉˢᵗᵒⁿ(k,T) − σᵐᵏᵗ(k,T))²</code> over expiries ≥ 6 days, |k| ≤ 2.5·σ√T.`,
    });
    const g = group(ctl, 'Data');
    button(g, 'Reload chain', () => load());
    let expSel = null;
    const sel = select(g, 'Smile expiry', ['—'], '—', (v) => { expSel = v; drawSmile(); });
    const S = stats(stage, [['spot', 'BTC index'], ['atm', 'ATM ~30d'], ['rr', 'Skew ±10% ~30d'], ['term', 'ATM front → back'], ['n', 'Options'], ['par', 'κ θ ξ ρ v₀'], ['rmse', 'RMSE vol pt'], ['it', 'Iterations']]);
    const s3 = makeCanvas(stage, 'span7 h420'), sm = makeCanvas(stage, 'span5 h420'), ct = makeCanvas(stage, 'span6 h260'), cr = makeCanvas(stage, 'span6 h260');
    const fS = new Frame(sm, { title: 'Smile · market vs Heston' }), fT = new Frame(ct, { title: 'ATM term structure' }), fR = new Frame(cr, { title: 'Fit residual (model − market), vol pts' });
    let chain = null, surf = null, fitSet = [], nm = null, its = 0, z = [Math.log(2), Math.log(0.4), Math.log(1.5), -0.5, Math.log(0.4)];
    let yaw = -0.7, pitch = 0.5, drag = null;
    s3.cv.style.cursor = 'grab';
    s3.cv.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY, yaw, pitch]; s3.cv.setPointerCapture(e.pointerId); });
    s3.cv.addEventListener('pointermove', (e) => { if (drag) { yaw = drag[2] + (e.clientX - drag[0]) * 0.008; pitch = Math.max(0.05, Math.min(1.3, drag[3] + (e.clientY - drag[1]) * 0.006)); draw3d(s3, surf, yaw, pitch); } });
    s3.cv.addEventListener('pointerup', () => { drag = null; });

    const objective = (zz) => {
      const p = toP(zz); let s = 0, n = 0;
      for (const e of fitSet) { const iv = hestonSmile(p, e.T, e.Ks); iv.forEach((v, i) => { const d = isFinite(v) ? v - e.iv[i] : 1; s += d * d; n++; }); }
      return s / n + (p.xi > 8 ? 1 : 0);
    };

    async function load() {
      status('LOADING', '');
      try { chain = await deribitChain('BTC'); } catch (e) { status('DERIBIT UNREACHABLE', 'err'); return; }
      status(`LIVE  snapshot ${new Date(chain.t).toISOString().slice(11, 19)} UTC`, 'live');
      const ex = chain.expiries;
      surf = ex.filter((e) => e.T > 2 / 365).map((e) => {
        const ks = e.smile.map((o) => o.k), iv = e.smile.map((o) => o.iv), w = 3 * interp(ks, iv, 0) * Math.sqrt(e.T);
        return { T: e.T, ks: KGRID, iv: KGRID.map((k) => (Math.abs(k) <= w ? interp(ks, iv, k) : NaN)) };
      });
      fitSet = ex.filter((e) => e.T > 6 / 365).map((e) => {
        const w = 2.5 * (e.smile.find((o) => o.k >= 0)?.iv || 0.6) * Math.sqrt(e.T);
        const pts = e.smile.filter((o) => Math.abs(o.k) <= w), step = Math.max(1, Math.floor(pts.length / 14)), use = pts.filter((_, i) => i % step === 0);
        return { T: e.T, Ks: use.map((o) => Math.exp(o.k)), iv: use.map((o) => o.iv) };
      }).filter((e) => e.Ks.length >= 4);
      nm = nelderMead(objective, z); its = 0;
      sel.innerHTML = ex.map((e) => `<option>${e.name}</option>`).join('');
      expSel = (ex.find((e) => e.T > 25 / 365) || ex.at(-1)).name; sel.value = expSel;
      S('spot', chain.spot.toFixed(2)); S('n', String(ex.reduce((a, e) => a + e.smile.length, 0)));
      const e30 = ex.find((e) => e.T > 25 / 365) || ex.at(-1), atm = (e) => interp(e.smile.map((o) => o.k), e.smile.map((o) => o.iv), 0);
      S('atm', (atm(e30) * 100).toFixed(1) + '%', 'am');
      const rr = interp(e30.smile.map((o) => o.k), e30.smile.map((o) => o.iv), Math.log(0.9)) - interp(e30.smile.map((o) => o.k), e30.smile.map((o) => o.iv), Math.log(1.1));
      S('rr', (rr * 100).toFixed(1) + ' pt', rr > 0 ? 'dn' : 'up');
      S('term', `${(atm(ex[0]) * 100).toFixed(0)}% → ${(atm(ex.at(-1)) * 100).toFixed(0)}%`);
      draw3d(s3, surf, yaw, pitch); drawAll();
    }

    function drawSmile() {
      if (!chain) return;
      const e = chain.expiries.find((x) => x.name === expSel); if (!e) return;
      const ks = e.smile.map((o) => o.k), iv = e.smile.map((o) => o.iv * 100);
      const p = toP(nm ? nm.best.x : z), kk = Array.from({ length: 60 }, (_, i) => ks[0] + (i / 59) * (ks.at(-1) - ks[0]));
      const hv = e.T > 1 / 365 ? hestonSmile(p, e.T, kk.map(Math.exp)).map((v) => v * 100) : [];
      fS.clear().set(ks[0], ks.at(-1), Math.min(...iv) * 0.9, Math.max(...iv) * 1.08);
      fS.clip(() => {
        fS.line(kk, hv, C.amber, 1.6);
        fS.dots(ks, iv, C.blue, 3);
        fS.vline(0, C.dim);
      });
      fS.axes({ fx: (v) => v.toFixed(2), fy: (v) => v.toFixed(0), xlabel: `k = ln(K/F)   F=${e.F.toFixed(0)}  ${Math.round(e.T * 365)}d`, ylabel: 'IV %' });
      fS.legend([['Deribit mark', C.blue], ['Heston fit', C.amber]]);
    }

    function drawAll() {
      if (!chain) return;
      drawSmile();
      const p = toP(nm.best.x), ex = chain.expiries;
      const atmM = ex.map((e) => interp(e.smile.map((o) => o.k), e.smile.map((o) => o.iv), 0) * 100);
      const Ts = ex.map((e) => e.T * 365), atmH = ex.map((e) => (e.T > 1 / 365 ? hestonSmile(p, e.T, [1])[0] * 100 : NaN));
      fT.clear().set(0, Math.max(...Ts) * 1.03, Math.min(...atmM, ...atmH.filter(isFinite)) * 0.9, Math.max(...atmM, ...atmH.filter(isFinite)) * 1.08);
      fT.clip(() => { fT.line(Ts, atmH, C.amber, 1.5); fT.dots(Ts, atmM, C.blue, 3); });
      fT.axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(0), xlabel: 'days', ylabel: 'IV %' });
      fT.legend([['market', C.blue], ['Heston', C.amber]]);
      const pts = []; let se = 0;
      for (const e of fitSet) { const iv = hestonSmile(p, e.T, e.Ks); iv.forEach((v, i) => { pts.push([Math.log(e.Ks[i]), e.T * 365, (v - e.iv[i]) * 100]); se += (v - e.iv[i]) ** 2; }); }
      const lim = Math.max(1, ...pts.map((q) => Math.abs(q[2])).filter(isFinite));
      fR.clear().set(Math.min(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[0])), 0, Math.max(...pts.map((q) => q[1])) * 1.05);
      fR.clip((c) => pts.forEach(([k, d, r]) => { c.fillStyle = rgb(DIVERGE, 0.5 + 0.5 * r / lim); c.beginPath(); c.arc(fR.X(k), fR.Y(d), 4, 0, 7); c.fill(); }));
      fR.axes({ fx: (v) => v.toFixed(2), fy: (v) => v.toFixed(0), xlabel: 'k', ylabel: 'days' });
      fR.legend([[`−${lim.toFixed(1)}`, rgb(DIVERGE, 0)], [`+${lim.toFixed(1)}`, rgb(DIVERGE, 1)]]);
      S('rmse', (Math.sqrt(se / pts.length) * 100).toFixed(2), 'am');
      S('par', `${p.kappa.toFixed(2)} ${p.theta.toFixed(2)} ${p.xi.toFixed(2)} ${p.rho.toFixed(2)} ${p.v0.toFixed(2)}`);
    }

    let frame = 0;
    const stop = loop(() => {
      if (!nm || its >= 400) return;
      nm.iter(); its++; S('it', String(its));
      if (++frame % 10 === 0 || its === 400) { z = nm.best.x; drawAll(); }
    });
    const refresh = setInterval(load, 120000);
    load();
    return () => { stop(); clearInterval(refresh); [s3, sm, ct, cr].forEach((o) => o.dispose()); };
  },
};

function draw3d(o, surf, yaw, pitch) {
  const c = o.ctx, W = o.w, H = o.h;
  c.fillStyle = C.panel; c.fillRect(0, 0, W, H);
  c.font = `600 10.5px ${FONT}`; c.fillStyle = C.text; c.textAlign = 'left'; c.fillText('DERIBIT MARK IV SURFACE · drag to rotate', 10, 16);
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
  lab(`k=${kmin.toFixed(2)}`, -1.15, -1.15, -0.45); lab(`k=${kmax.toFixed(2)}`, 1.15, -1.15, -0.45);
  lab(`${Math.round(surf[0].T * 365)}d`, -1.25, -1, -0.5); lab(`${Math.round(surf[surf.length - 1].T * 365)}d`, -1.25, 1, -0.5);
  // colour bar
  const bx = W - 26, by = 34, bh = H - 80;
  for (let i = 0; i < bh; i++) { c.fillStyle = rgb(SPECTRAL, 1 - i / bh); c.fillRect(bx, by + i, 8, 1); }
  c.textAlign = 'right'; c.fillStyle = C.text;
  c.fillText((vmax * 100).toFixed(0) + '%', bx - 4, by + 8); c.fillText((vmin * 100).toFixed(0) + '%', bx - 4, by + bh);
}
