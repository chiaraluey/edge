// DOM-free model code shared by the modules and the Node tests.
import { RNG, mean, std, sharpe, ninv, ncdf, moments, expectedMaxSR, psr, matInv, quad, sampleCov, ledoitWolf } from './math.js';

// ---------- Avellaneda & Stoikov (2008) market making ----------
export function asQuotes(s, q, t, p) {
  const tau = p.T - t;
  const r = s - q * p.gamma * p.sigma * p.sigma * tau;
  const spread = p.gamma * p.sigma * p.sigma * tau + (2 / p.gamma) * Math.log(1 + p.gamma / p.k);
  return { r, spread, bid: r - spread / 2, ask: r + spread / 2 };
}
// One path for both strategies driven by the same mid and the same uniforms.
export function asPath(p, rng, record = false) {
  const n = Math.round(p.T / p.dt);
  let s = p.s0;
  const st = { inv: { q: 0, cash: 0 }, sym: { q: 0, cash: 0 } };
  const rec = record ? { t: [], s: [], r: [], bid: [], ask: [], q: [], qs: [], pnl: [], pnls: [], fills: [] } : null;
  for (let i = 0; i < n; i++) {
    const t = i * p.dt;
    const A = asQuotes(s, st.inv.q, t, p);
    const quotes = { inv: [A.bid, A.ask], sym: [s - A.spread / 2, s + A.spread / 2] };
    const ub = rng.u(), ua = rng.u();
    for (const key of ['inv', 'sym']) {
      const [b, a] = quotes[key], S = st[key];
      const pb = p.A * Math.exp(-p.k * (s - b)) * p.dt, pa = p.A * Math.exp(-p.k * (a - s)) * p.dt;
      if (ub < pb) { S.q += 1; S.cash -= b; if (rec && key === 'inv') rec.fills.push([t, b, 1]); }
      if (ua < pa) { S.q -= 1; S.cash += a; if (rec && key === 'inv') rec.fills.push([t, a, -1]); }
    }
    if (rec) {
      rec.t.push(t); rec.s.push(s); rec.r.push(A.r); rec.bid.push(A.bid); rec.ask.push(A.ask);
      rec.q.push(st.inv.q); rec.qs.push(st.sym.q); rec.pnl.push(st.inv.cash + st.inv.q * s); rec.pnls.push(st.sym.cash + st.sym.q * s);
    }
    s += p.sigma * Math.sqrt(p.dt) * (rng.u() < 0.5 ? 1 : -1);
  }
  return { inv: { pnl: st.inv.cash + st.inv.q * s, q: st.inv.q }, sym: { pnl: st.sym.cash + st.sym.q * s, q: st.sym.q }, rec };
}

// ---------- Almgren & Chriss (2000) optimal execution ----------
export function acTrajectory(p, lambda) {
  const { X, T, N, sigma, eta, gamma, eps } = p, tau = T / N;
  const etaT = eta - 0.5 * gamma * tau;
  const kt2 = (lambda * sigma * sigma) / etaT;
  const kappa = kt2 > 1e-14 ? Math.acosh(0.5 * kt2 * tau * tau + 1) / tau : 0;
  const x = [];
  for (let j = 0; j <= N; j++) {
    const t = j * tau;
    x.push(kappa * T > 1e-8 ? X * Math.exp(-kappa * t) * (1 - Math.exp(-2 * kappa * (T - t))) / (1 - Math.exp(-2 * kappa * T)) : X * (1 - t / T));
  }
  return { x, kappa, ...acCost(p, x) };
}
export function acCost(p, x) {
  const { X, T, N, sigma, eta, gamma, eps } = p, tau = T / N, etaT = eta - 0.5 * gamma * tau;
  let sn2 = 0, sx2 = 0, sn = 0;
  for (let k = 1; k <= N; k++) { const n = x[k - 1] - x[k]; sn2 += n * n; sn += Math.abs(n); sx2 += x[k] * x[k]; }
  return { E: 0.5 * gamma * X * X + eps * sn + (etaT / tau) * sn2, V: sigma * sigma * tau * sx2 };
}
// Simulate implementation shortfall for a holdings schedule.
export function acSimulate(p, x, z) {
  const { X, N, T, sigma, eta, gamma, eps, S0 } = p, tau = T / N;
  let S = S0, cap = 0;
  const path = [S0], exec = [];
  for (let k = 1; k <= N; k++) {
    const n = x[k - 1] - x[k], v = n / tau;
    const px = S - (n > 0 ? eps : 0) - eta * v;
    cap += n * px; exec.push(px);
    S = S + sigma * Math.sqrt(tau) * z[k - 1] - tau * gamma * v;
    path.push(S);
  }
  return { shortfall: X * S0 - cap, path, exec };
}

// ---------- Kalman-filter pairs trading ----------
export function pairsData(p, seed) {
  const r = new RNG(seed), n = p.n;
  const x = [], y = [], beta = [], spread = [];
  // Hedge ratio drifts in *returns* space: dy = b_t dx + ds, so the pair stays tradeable
  // locally but any fixed hedge accumulates exposure.
  let lx = 50, ly = 10 + 1.5 * 50, b = 1.5, s = 0, walk = 0;
  for (let t = 0; t < n; t++) {
    const dx = Math.max(5, lx + 0.6 * r.n()) - lx;
    lx += dx;
    walk += p.betaDrift * 0.004 * r.n();
    b = Math.max(0.3, 1.5 + p.betaDrift * 0.45 * Math.sin((2 * Math.PI * t) / (n * 0.7)) + walk);
    const ds = -p.ouSpeed * s + p.ouVol * r.n();
    s += ds; ly += b * dx + ds;
    x.push(lx); beta.push(b); spread.push(s); y.push(ly);
  }
  return { x, y, beta, spread };
}
export function kalman(x, y, delta, Ve = 1) {
  const n = x.length;
  let th = [0, 0], P = [[1e3, 0], [0, 1e3]];
  const Vw = delta / (1 - delta);
  const out = { alpha: [], beta: [], e: [], Q: [], Pb: [] };
  for (let t = 0; t < n; t++) {
    // predict
    const R = [[P[0][0] + Vw, P[0][1]], [P[1][0], P[1][1] + Vw]];
    const F = [1, x[t]];
    const yhat = th[0] + th[1] * x[t];
    const RF = [R[0][0] * F[0] + R[0][1] * F[1], R[1][0] * F[0] + R[1][1] * F[1]];
    const Q = F[0] * RF[0] + F[1] * RF[1] + Ve;
    const e = y[t] - yhat;
    const K = [RF[0] / Q, RF[1] / Q];
    th = [th[0] + K[0] * e, th[1] + K[1] * e];
    P = [[R[0][0] - K[0] * RF[0], R[0][1] - K[0] * RF[1]], [R[1][0] - K[1] * RF[0], R[1][1] - K[1] * RF[1]]];
    out.alpha.push(th[0]); out.beta.push(th[1]); out.e.push(e); out.Q.push(Q); out.Pb.push(P[1][1]);
  }
  return out;
}
export function rollingOLS(x, y, w) {
  const b = [], a = [];
  for (let t = 0; t < x.length; t++) {
    const s = Math.max(0, t - w + 1), m = t - s + 1;
    if (m < 10) { b.push(NaN); a.push(NaN); continue; }
    let mx = 0, my = 0; for (let i = s; i <= t; i++) { mx += x[i]; my += y[i]; } mx /= m; my /= m;
    let sxy = 0, sxx = 0; for (let i = s; i <= t; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
    b.push(sxy / sxx); a.push(my - (sxy / sxx) * mx);
  }
  return { a, b };
}
// Trade y - beta*x on z-score signal. z[t] uses info up to t; position applies to t -> t+1.
export function pairsBacktest(x, y, z, beta, p, warm = 30) {
  const n = x.length, eq = [0], trades = [];
  let pos = 0, hb = 0, cost = 0, ret = [];
  for (let t = 0; t < n - 1; t++) {
    let np = pos;
    if (t >= warm && isFinite(z[t])) {
      if (pos === 0 && z[t] > p.entry) np = -1;
      else if (pos === 0 && z[t] < -p.entry) np = 1;
      else if (pos === 1 && z[t] > -p.exit) np = 0;
      else if (pos === -1 && z[t] < p.exit) np = 0;
    }
    if (np !== pos) {
      const nb = np ? beta[t] : 0;
      const turnover = Math.abs(np - pos) * y[t] + Math.abs(np * nb - pos * hb) * x[t];
      cost = (turnover * p.costBps) / 1e4;
      trades.push([t, np, z[t]]);
      pos = np; hb = nb;
    } else cost = 0;
    const pnl = pos * ((y[t + 1] - y[t]) - hb * (x[t + 1] - x[t])) - cost;
    ret.push(pnl);
    eq.push(eq[eq.length - 1] + pnl);
  }
  const s = std(ret);
  return { eq, trades, sharpe: s > 0 ? (mean(ret) / s) * Math.sqrt(252) : 0, total: eq[eq.length - 1] };
}
export function halfLife(s) {
  const dx = [], lag = [];
  for (let i = 1; i < s.length; i++) { dx.push(s[i] - s[i - 1]); lag.push(s[i - 1]); }
  const ml = mean(lag), md = mean(dx);
  let sxy = 0, sxx = 0; for (let i = 0; i < dx.length; i++) { sxy += (lag[i] - ml) * (dx[i] - md); sxx += (lag[i] - ml) ** 2; }
  const b = sxy / sxx;
  return b < 0 ? -Math.log(2) / Math.log(1 + b) : Infinity;
}

// ---------- Backtest overfitting ----------
// Daily returns = slow hidden trend + i.i.d. noise. edge = trend sd / noise sd (0 = pure noise).
export function noiseMarket(n, edge, seed, vol = 0.01) {
  const r = new RNG(seed), ret = new Float64Array(n), rho = 0.995;
  let m = edge * vol * r.n();
  for (let t = 0; t < n; t++) { m = rho * m + Math.sqrt(1 - rho * rho) * edge * vol * r.n(); ret[t] = m + vol * r.n(); }
  return ret;
}
export function strategyFamily(N, seed) {
  const r = new RNG(seed), out = [], seen = new Set();
  let guard = 0;
  while (out.length < N && guard++ < 100000) {
    const fast = 2 + r.int(40), slow = fast + 3 + r.int(200), dir = r.u() < 0.8 ? 1 : -1;
    const key = fast + ':' + slow + ':' + dir;
    if (seen.has(key)) continue;
    seen.add(key); out.push({ fast, slow, dir });
  }
  return out;
}
export function strategyReturns(ret, fam, cost = 0) {
  const n = ret.length, cum = new Float64Array(n + 1);
  for (let t = 0; t < n; t++) cum[t + 1] = cum[t] + ret[t];
  // MA of log-price via prefix sums of cumulative returns
  const pre = new Float64Array(n + 2);
  for (let t = 0; t <= n; t++) pre[t + 1] = pre[t] + cum[t];
  const ma = (t, w) => { const a = Math.max(0, t - w + 1); return (pre[t + 1] - pre[a]) / (t - a + 1); };
  return fam.map((f) => {
    const out = new Float64Array(n);
    let pos = 0;
    for (let t = 0; t < n; t++) {
      const sig = t >= f.slow ? Math.sign(ma(t, f.fast) - ma(t, f.slow)) * f.dir : 0;
      out[t] = pos * ret[t] - Math.abs(sig - pos) * cost;
      pos = sig;
    }
    return out;
  });
}
const srOf = (a, s, e) => { let m = 0, q = 0; const n = e - s; for (let i = s; i < e; i++) { m += a[i]; q += a[i] * a[i]; } m /= n; const v = q / n - m * m; return v > 0 ? m / Math.sqrt(v) : 0; };
export function overfitStudy(R, split) {
  const N = R.length, n = R[0].length;
  const is = R.map((a) => srOf(a, 0, split)), oos = R.map((a) => srOf(a, split, n));
  let best = 0; for (let i = 1; i < N; i++) if (is[i] > is[best]) best = i;
  const mBest = moments(Array.from(R[best].subarray(0, split)));
  const srVar = std(is) ** 2;
  const sr0 = expectedMaxSR(N, srVar);
  const dsr = psr(is[best], sr0, split, mBest.skew, mBest.kurt);
  const naive = psr(is[best], 0, split, mBest.skew, mBest.kurt);
  return { is, oos, best, sr0, dsr, naive };
}
// Combinatorially symmetric cross-validation (Bailey, Borwein, Lopez de Prado & Zhu 2015).
export function pbo(R, S = 10) {
  const N = R.length, n = R[0].length, L = Math.floor(n / S);
  const sum = [], sq = [];
  for (let i = 0; i < N; i++) {
    sum.push([]); sq.push([]);
    for (let b = 0; b < S; b++) { let m = 0, q = 0; for (let t = b * L; t < (b + 1) * L; t++) { m += R[i][t]; q += R[i][t] ** 2; } sum[i].push(m); sq[i].push(q); }
  }
  const logits = [], pairs = [];
  const combos = [];
  const rec = (start, chosen) => { if (chosen.length === S / 2) { combos.push(chosen.slice()); return; } for (let b = start; b < S; b++) { chosen.push(b); rec(b + 1, chosen); chosen.pop(); } };
  rec(0, []);
  for (const cmb of combos) {
    if (cmb[0] !== 0) continue; // each split once (complement is the mirror)
    for (const flip of [false, true]) {
      const inIS = new Array(S).fill(flip); for (const b of cmb) inIS[b] = !flip;
      const sr = (i, which) => { let m = 0, q = 0; for (let b = 0; b < S; b++) if (inIS[b] === which) { m += sum[i][b]; q += sq[i][b]; } const cnt = (S / 2) * L; m /= cnt; const v = q / cnt - m * m; return v > 0 ? m / Math.sqrt(v) : 0; };
      let best = 0, bv = -Infinity; const isr = [];
      for (let i = 0; i < N; i++) { const v = sr(i, true); isr.push(v); if (v > bv) { bv = v; best = i; } }
      const osr = Array.from({ length: N }, (_, i) => sr(i, false)), ob = osr[best];
      let rank = 0; for (let i = 0; i < N; i++) if (osr[i] < ob) rank++;
      const w = (rank + 1) / (N + 1);
      logits.push(Math.log(w / (1 - w)));
      pairs.push([bv, ob]);
    }
  }
  return { logits, pairs, pbo: logits.filter((l) => l <= 0).length / logits.length };
}

// ---------- Hierarchical Risk Parity (Lopez de Prado 2016) ----------
export function blockCov(N, K, seed, within = 0.55, between = 0.12) {
  const r = new RNG(seed), cl = [], vol = [];
  for (let i = 0; i < N; i++) { cl.push(i % K); vol.push(0.1 + 0.25 * r.u()); }
  const S = [];
  for (let i = 0; i < N; i++) {
    S.push([]);
    for (let j = 0; j < N; j++) {
      const rho = i === j ? 1 : cl[i] === cl[j] ? within : between;
      S[i].push(rho * vol[i] * vol[j]);
    }
  }
  return { S, cl, vol };
}
export function cholesky(A) {
  const n = A.length, L = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-14)) : s / L[j][j];
  }
  return L;
}
export function sampleReturns(L, T, rng, scale = 1 / Math.sqrt(252)) {
  const n = L.length, X = [];
  for (let t = 0; t < T; t++) {
    const z = Array.from({ length: n }, () => rng.n()), row = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let k = 0; k <= i; k++) row[i] += L[i][k] * z[k] * scale;
    X.push(row);
  }
  return X;
}
export const covToCorr = (S) => S.map((r, i) => r.map((v, j) => v / Math.sqrt(S[i][i] * S[j][j])));
export function linkage(Cr) { // single linkage on distance-of-distances; returns merge list and leaf order
  const n = Cr.length;
  const d0 = Cr.map((r) => r.map((v) => Math.sqrt(Math.max(0, 0.5 * (1 - v)))));
  const D = d0.map((ri) => d0.map((rj) => Math.sqrt(ri.reduce((s, v, k) => s + (v - rj[k]) ** 2, 0))));
  let clusters = Array.from({ length: n }, (_, i) => ({ id: i, items: [i], left: null, right: null, h: 0 }));
  const merges = [];
  let next = n;
  const dist = (a, b) => { let m = Infinity; for (const i of a.items) for (const j of b.items) m = Math.min(m, D[i][j]); return m; };
  while (clusters.length > 1) {
    let bi = 0, bj = 1, bd = Infinity;
    for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) { const d = dist(clusters[i], clusters[j]); if (d < bd) { bd = d; bi = i; bj = j; } }
    const a = clusters[bi], b = clusters[bj];
    const m = { id: next++, items: [...a.items, ...b.items], left: a, right: b, h: bd };
    merges.push(m);
    clusters = clusters.filter((_, k) => k !== bi && k !== bj); clusters.push(m);
  }
  return { root: clusters[0], order: clusters[0].items, merges };
}
const ivp = (S, idx) => { const w = idx.map((i) => 1 / S[i][i]); const s = w.reduce((a, b) => a + b, 0); return w.map((v) => v / s); };
const clusterVar = (S, idx) => { const w = ivp(S, idx); let v = 0; idx.forEach((i, a) => idx.forEach((j, b) => { v += w[a] * w[b] * S[i][j]; })); return v; };
export function hrpWeights(S, order) {
  const w = new Array(S.length).fill(1);
  const stack = [order];
  while (stack.length) {
    const c = stack.pop();
    if (c.length < 2) continue;
    const h1 = c.slice(0, c.length >> 1), h2 = c.slice(c.length >> 1);
    const v1 = clusterVar(S, h1), v2 = clusterVar(S, h2), a = 1 - v1 / (v1 + v2);
    for (const i of h1) w[i] *= a; for (const i of h2) w[i] *= 1 - a;
    stack.push(h1, h2);
  }
  return w;
}
export function minVarWeights(S) {
  const I = matInv(S); if (!I) return null;
  const w = I.map((r) => r.reduce((a, b) => a + b, 0)); const s = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / s);
}
export const ivpWeights = (S) => ivp(S, S.map((_, i) => i));
export const eqWeights = (S) => S.map(() => 1 / S.length);
export const portVol = (w, S) => Math.sqrt(Math.max(0, quad(w, S)));
export { sampleCov, ledoitWolf };
