// Core numerics. No dependencies; runs in the browser and in Node (tests/).

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class RNG {
  constructor(seed = 1) { this.r = mulberry32(seed); this.spare = null; }
  u() { return this.r(); }
  n() {
    if (this.spare !== null) { const s = this.spare; this.spare = null; return s; }
    let u, v, s;
    do { u = 2 * this.r() - 1; v = 2 * this.r() - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s);
    this.spare = v * m;
    return u * m;
  }
  exp(rate) { return -Math.log(1 - this.r()) / rate; }
  int(n) { return Math.floor(this.r() * n); }
}

// ---------- normal distribution ----------
export function erfc(x) {
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 +
    t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
export const ncdf = (x) => 0.5 * erfc(-x / Math.SQRT2);
export const npdf = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);

export function ninv(p) {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= 1 - pl) {
    const q = p - 0.5, r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

// ---------- Black-Scholes ----------
export function bs(S, K, T, r, sig, call = true) {
  const df = Math.exp(-r * T);
  if (T <= 0 || sig <= 0) {
    const F = S / df;
    return df * Math.max(call ? F - K : K - F, 0);
  }
  const sT = sig * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sig * sig) * T) / sT, d2 = d1 - sT;
  return call ? S * ncdf(d1) - K * df * ncdf(d2) : K * df * ncdf(-d2) - S * ncdf(-d1);
}

export function impliedVol(price, S, K, T, r, call = true) {
  const df = Math.exp(-r * T), F = S / df;
  const intrinsic = df * Math.max(call ? F - K : K - F, 0);
  const upper = call ? S : K * df;
  if (!(price > intrinsic + 1e-12) || price >= upper) return NaN;
  let lo = 1e-4, hi = 5;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (bs(S, K, T, r, mid, call) > price) hi = mid; else lo = mid;
  }
  return 0.5 * (lo + hi);
}

// ---------- complex helpers ([re, im]) ----------
const cadd = (a, b) => [a[0] + b[0], a[1] + b[1]];
const csub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const cdiv = (a, b) => { const m = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / m, (a[1] * b[0] - a[0] * b[1]) / m]; };
const cexp = (a) => { const e = Math.exp(a[0]); return [e * Math.cos(a[1]), e * Math.sin(a[1])]; };
const clog = (a) => [Math.log(Math.hypot(a[0], a[1])), Math.atan2(a[1], a[0])];
const csqrt = (a) => { const m = Math.hypot(a[0], a[1]); const re = Math.sqrt(0.5 * (m + a[0])); const im = Math.sqrt(0.5 * (m - a[0])); return [re, a[1] < 0 ? -im : im]; };
const cscale = (a, s) => [a[0] * s, a[1] * s];

// Characteristic function of ln(F_T/F_0) under Heston (Albrecher "little trap" form, as in Gatheral).
export function hestonCF(u, T, p) {
  const { kappa, theta, xi, rho, v0 } = p;
  const iu = [-u[1], u[0]];
  const beta = csub([kappa, 0], cscale(iu, rho * xi));
  const d = csqrt(cadd(cmul(beta, beta), cscale(cadd(cmul(u, u), iu), xi * xi)));
  const bmd = csub(beta, d);
  const g = cdiv(bmd, cadd(beta, d));
  const edt = cexp(cscale(d, -T));
  const one = [1, 0];
  const den = csub(one, cmul(g, edt));
  const C = cscale(csub(cscale(bmd, T), cscale(clog(cdiv(den, csub(one, g))), 2)), (kappa * theta) / (xi * xi));
  const D = cmul(cscale(bmd, 1 / (xi * xi)), cdiv(csub(one, edt), den));
  return cexp(cadd(C, cscale(D, v0)));
}

export const bsCF = (sig) => (u, T) => cexp(cscale(cadd(cmul(u, u), [-u[1], u[0]]), -0.5 * sig * sig * T));

// Lewis (2001) single-integral call prices for many strikes at one maturity.
export function lewisCalls(cf, S, strikes, T, r, U = 400, N = 4000) {
  const h = U / N, re = new Float64Array(N + 1), im = new Float64Array(N + 1), us = new Float64Array(N + 1);
  for (let j = 0; j <= N; j++) {
    const u = j * h; us[j] = u;
    const f = cf([u, -0.5], T);
    const w = (j === 0 || j === N ? 1 : j % 2 ? 4 : 2) * h / 3 / (u * u + 0.25);
    re[j] = f[0] * w; im[j] = f[1] * w;
  }
  const F = S * Math.exp(r * T);
  return strikes.map((K) => {
    const x = Math.log(F / K);
    let s = 0;
    for (let j = 0; j <= N; j++) { const a = us[j] * x; s += re[j] * Math.cos(a) - im[j] * Math.sin(a); }
    return S - Math.sqrt(S * K) * Math.exp(-0.5 * r * T) * s / Math.PI;
  });
}

// ---------- statistics ----------
export const mean = (a) => { let s = 0; for (const v of a) s += v; return s / a.length; };
export function variance(a, m = mean(a)) { let s = 0; for (const v of a) s += (v - m) * (v - m); return s / (a.length - 1); }
export const std = (a) => Math.sqrt(variance(a));
export function moments(a) {
  const n = a.length, m = mean(a);
  let m2 = 0, m3 = 0, m4 = 0;
  for (const v of a) { const d = v - m; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
  m2 /= n; m3 /= n; m4 /= n;
  return { mean: m, sd: Math.sqrt(m2), skew: m3 / Math.pow(m2, 1.5), kurt: m4 / (m2 * m2) };
}
export function ols(x, y) {
  const n = x.length, mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  const b = sxy / sxx;
  return { a: my - b * mx, b, r2: (sxy * sxy) / (sxx * syy) };
}
export function sharpe(r) { const m = mean(r), s = std(r); return s > 0 ? m / s : 0; }

// Bailey & Lopez de Prado: probabilistic / deflated Sharpe ratio (per-period SR units).
export function psr(sr, srStar, T, skew, kurt) {
  const den = Math.sqrt(Math.max(1e-12, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr));
  return ncdf(((sr - srStar) * Math.sqrt(T - 1)) / den);
}
export const EULER_GAMMA = 0.5772156649;
export function expectedMaxSR(nTrials, varSR) {
  if (nTrials < 2) return 0;
  return Math.sqrt(varSR) * ((1 - EULER_GAMMA) * ninv(1 - 1 / nTrials) + EULER_GAMMA * ninv(1 - 1 / (nTrials * Math.E)));
}

// ---------- linear algebra ----------
export function matInv(A) {
  const n = A.length, M = A.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    const piv = M[c][c];
    for (let j = 0; j < 2 * n; j++) M[c][j] /= piv;
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = M[r][c];
      if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((r) => r.slice(n));
}
export const matVec = (A, v) => A.map((r) => r.reduce((s, a, j) => s + a * v[j], 0));
export const quad = (w, A) => w.reduce((s, wi, i) => s + wi * A[i].reduce((t, a, j) => t + a * w[j], 0), 0);

export function sampleCov(X) { // X: T x N
  const T = X.length, N = X[0].length, m = new Array(N).fill(0);
  for (const row of X) for (let j = 0; j < N; j++) m[j] += row[j] / T;
  const S = Array.from({ length: N }, () => new Array(N).fill(0));
  for (const row of X) for (let i = 0; i < N; i++) { const di = row[i] - m[i]; for (let j = i; j < N; j++) S[i][j] += di * (row[j] - m[j]); }
  for (let i = 0; i < N; i++) for (let j = i; j < N; j++) { S[i][j] /= T - 1; S[j][i] = S[i][j]; }
  return S;
}

// Ledoit & Wolf (2004) shrinkage toward a scaled identity. Returns {S, delta}.
export function ledoitWolf(X) {
  const T = X.length, N = X[0].length, m = new Array(N).fill(0);
  for (const row of X) for (let j = 0; j < N; j++) m[j] += row[j] / T;
  const Y = X.map((r) => r.map((v, j) => v - m[j]));
  const S = Array.from({ length: N }, () => new Array(N).fill(0));
  for (const y of Y) for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) S[i][j] += (y[i] * y[j]) / T;
  let mu = 0; for (let i = 0; i < N; i++) mu += S[i][i] / N;
  let d2 = 0, s2 = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) { const e = S[i][j] - (i === j ? mu : 0); d2 += e * e / N; s2 += S[i][j] * S[i][j]; }
  let b2 = 0;
  for (const y of Y) {
    let yy = 0; for (const v of y) yy += v * v;
    const Sy = matVec(S, y); let ySy = 0; for (let i = 0; i < N; i++) ySy += y[i] * Sy[i];
    b2 += (yy * yy - 2 * ySy + s2) / N;
  }
  b2 = Math.min(b2 / (T * T), d2);
  const delta = d2 > 0 ? b2 / d2 : 1;
  return { S: S.map((r, i) => r.map((v, j) => (1 - delta) * v * T / (T - 1) + (i === j ? delta * mu * T / (T - 1) : 0))), delta };
}

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
