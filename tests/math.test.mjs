import * as M from '../js/math.js';
let fails = 0;
const ok = (name, cond, info = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + ' ' + info); if (!cond) fails++; };

ok('ncdf(1.96)', Math.abs(M.ncdf(1.96) - 0.9750021) < 1e-6);
ok('ninv roundtrip', [0.001, 0.02, 0.3, 0.5, 0.9, 0.999].every(p => Math.abs(M.ncdf(M.ninv(p)) - p) < 1e-6));
const c = M.bs(100, 100, 1, 0.05, 0.2);
ok('BS call ATM', Math.abs(c - 10.4506) < 1e-3, c.toFixed(4));
ok('put-call parity', Math.abs(c - M.bs(100, 100, 1, 0.05, 0.2, false) - (100 - 100 * Math.exp(-0.05))) < 1e-8);
ok('implied vol', Math.abs(M.impliedVol(c, 100, 100, 1, 0.05) - 0.2) < 1e-8);

// Lewis integral with BS CF must reproduce BS.
const Ks = [70, 90, 100, 110, 140];
for (const T of [0.1, 1, 3]) {
  const L = M.lewisCalls(M.bsCF(0.25), 100, Ks, T, 0.02);
  const err = Math.max(...Ks.map((K, i) => Math.abs(L[i] - M.bs(100, K, T, 0.02, 0.25))));
  ok('Lewis==BS T=' + T, err < 5e-5, err.toExponential(2));
}
// Heston CF martingale and Heston vs Monte Carlo.
const p = { kappa: 2, theta: 0.04, xi: 0.6, rho: -0.7, v0: 0.04 };
const f = M.hestonCF([0, -1], 1, p);
ok('Heston phi(-i)=1', Math.abs(f[0] - 1) < 1e-12 && Math.abs(f[1]) < 1e-12);
const H = M.lewisCalls((u, T) => M.hestonCF(u, T, p), 100, [80, 100, 120], 1, 0);
const rng = new M.RNG(7), n = 40000, steps = 250, dt = 1 / steps;
const pay = [[], [], []];
for (let i = 0; i < n; i++) {
  let x = 0, v = p.v0;
  for (let s = 0; s < steps; s++) {
    const z1 = rng.n(), z2 = p.rho * z1 + Math.sqrt(1 - p.rho ** 2) * rng.n(), vp = Math.max(v, 0);
    x += -0.5 * vp * dt + Math.sqrt(vp * dt) * z1;
    v += p.kappa * (p.theta - vp) * dt + p.xi * Math.sqrt(vp * dt) * z2;
  }
  const S = 100 * Math.exp(x);
  [80, 100, 120].forEach((K, j) => pay[j].push(Math.max(S - K, 0)));
}
[80, 100, 120].forEach((K, j) => {
  const m = M.mean(pay[j]), se = M.std(pay[j]) / Math.sqrt(n);
  ok('Heston MC K=' + K, Math.abs(m - H[j]) < 3 * se + 0.03, `analytic ${H[j].toFixed(4)} mc ${m.toFixed(4)}±${se.toFixed(4)}`);
});
const ivs = [80, 100, 120].map((K, j) => M.impliedVol(H[j], 100, K, 1, 0));
ok('negative rho => downward skew', ivs[0] > ivs[1] && ivs[1] > ivs[2], ivs.map(v => v.toFixed(4)).join(' '));

// Expected max Sharpe vs brute force simulation.
{
  const N = 100, T = 500, r = new M.RNG(3), maxes = [];
  for (let k = 0; k < 300; k++) {
    let best = -1e9;
    for (let i = 0; i < N; i++) { const a = Array.from({ length: T }, () => r.n()); best = Math.max(best, M.sharpe(a)); }
    maxes.push(best);
  }
  const em = M.expectedMaxSR(N, 1 / T), sim = M.mean(maxes);
  ok('E[max SR]', Math.abs(em - sim) / sim < 0.05, `formula ${em.toFixed(4)} sim ${sim.toFixed(4)}`);
}
// Matrix inverse
{
  const A = [[4, 1, 0.5], [1, 3, 0.2], [0.5, 0.2, 2]], I = M.matInv(A);
  const P = A.map(r => I[0].map((_, j) => r.reduce((s, a, k) => s + a * I[k][j], 0)));
  ok('matInv', P.every((r, i) => r.every((v, j) => Math.abs(v - (i === j)) < 1e-12)));
}
// Ledoit-Wolf shrinks more when T is small
{
  const r = new M.RNG(5), gen = (T) => Array.from({ length: T }, () => Array.from({ length: 20 }, () => r.n()));
  const a = M.ledoitWolf(gen(25)).delta, b = M.ledoitWolf(gen(2000)).delta;
  ok('LW shrinkage', a > b && a <= 1 && b >= 0, `T=25 ${a.toFixed(3)} T=2000 ${b.toFixed(3)}`);
}
process.exit(fails ? 1 : 0);
