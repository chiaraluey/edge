// Market data: Coinbase Exchange websocket (public), Deribit public REST, daily closes from data/prices.json.

const levelsOf = (m, desc, n) => [...m].sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0])).slice(0, n);

class CoinbaseFeed {
  constructor(product) {
    this.product = product;
    this.bids = new Map(); this.asks = new Map();
    this.trades = []; this.snaps = []; this.subs = new Set();
    this.status = 'idle'; this.last = NaN; this.open24 = NaN; this.vol24 = NaN; this.msgs = 0; this.lastMsg = 0;
  }
  start() {
    if (this.ws) return this;
    this.status = 'connecting';
    const ws = (this.ws = new WebSocket('wss://ws-feed.exchange.coinbase.com'));
    ws.onopen = () => ws.send(JSON.stringify({ type: 'subscribe', product_ids: [this.product], channels: ['level2_batch', 'matches', 'ticker'] }));
    ws.onmessage = (m) => this.onMsg(JSON.parse(m.data));
    ws.onclose = () => { this.status = 'reconnecting'; this.ws = null; clearInterval(this.timer); setTimeout(() => this.start(), 2000); };
    ws.onerror = () => { this.status = 'error'; };
    this.timer = setInterval(() => this.sample(), 250);
    return this;
  }
  onMsg(d) {
    this.msgs++; this.lastMsg = Date.now();
    if (d.type === 'snapshot') {
      this.bids.clear(); this.asks.clear();
      for (const [p, s] of d.bids) this.bids.set(+p, +s);
      for (const [p, s] of d.asks) this.asks.set(+p, +s);
      this.status = 'live';
    } else if (d.type === 'l2update') {
      for (const [side, p, s] of d.changes) {
        const m = side === 'buy' ? this.bids : this.asks;
        +s === 0 ? m.delete(+p) : m.set(+p, +s);
      }
    } else if (d.type === 'match' || d.type === 'last_match') {
      // `side` is the maker's side, so a 'sell' maker means an aggressive buy.
      this.trades.push({ t: Date.parse(d.time), px: +d.price, sz: +d.size, buy: d.side === 'sell' });
      if (this.trades.length > 4000) this.trades.splice(0, 1000);
    } else if (d.type === 'ticker') {
      this.last = +d.price; this.open24 = +d.open_24h; this.vol24 = +d.volume_24h;
    }
  }
  best() {
    let bb = -Infinity, ba = Infinity;
    for (const p of this.bids.keys()) if (p > bb) bb = p;
    for (const p of this.asks.keys()) if (p < ba) ba = p;
    return { bb, ba, bbs: this.bids.get(bb) || 0, bas: this.asks.get(ba) || 0, mid: (bb + ba) / 2 };
  }
  book(n = 50) { return { bids: levelsOf(this.bids, true, n), asks: levelsOf(this.asks, false, n) }; }
  sample() {
    if (this.status !== 'live' || !this.bids.size || !this.asks.size) return;
    // level2_batch can leave stale levels outside the top of book; keep the nearest 400 per side.
    if (this.bids.size > 600) this.bids = new Map(levelsOf(this.bids, true, 400));
    if (this.asks.size > 600) this.asks = new Map(levelsOf(this.asks, false, 400));
    const b = this.best(), prev = this.snaps[this.snaps.length - 1];
    let ofi = 0;
    if (prev) ofi = (b.bb >= prev.bb ? b.bbs : 0) - (b.bb <= prev.bb ? prev.bbs : 0) - (b.ba <= prev.ba ? b.bas : 0) + (b.ba >= prev.ba ? prev.bas : 0);
    const { bids, asks } = this.book(200);
    this.snaps.push({ t: Date.now(), ...b, ofi, bids, asks });
    if (this.snaps.length > 1440) this.snaps.shift();
    for (const f of this.subs) f(this);
  }
  on(f) { this.subs.add(f); return () => this.subs.delete(f); }
}

let cb;
export const coinbase = () => (cb ||= new CoinbaseFeed('BTC-USD').start());

const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
export async function deribitChain(currency = 'BTC') {
  const get = (base) => Promise.all([
    fetch(`${base}get_book_summary_by_currency?currency=${currency}&kind=option`).then((r) => r.json()),
    fetch(`${base}get_index_price?index_name=${currency.toLowerCase()}_usd`).then((r) => r.json()),
  ]);
  // Deribit only sends CORS headers for some origins; scripts/serve.py proxies /deribit/ for local use.
  const [sum, idx] = await get('https://www.deribit.com/api/v2/public/').catch(() => get('deribit/'));
  const now = Date.now(), byExp = new Map();
  for (const o of sum.result) {
    const [, e, k, cp] = o.instrument_name.split('-');
    const m = e.match(/^(\d+)([A-Z]{3})(\d\d)$/);
    const exp = Date.UTC(2000 + +m[3], MON[m[2]], +m[1], 8);
    const T = (exp - now) / (365.25 * 864e5);
    if (!(T > 0) || !(o.mark_iv > 0)) continue;
    if (!byExp.has(e)) byExp.set(e, { name: e, T, F: o.underlying_price, opts: [] });
    byExp.get(e).opts.push({ K: +k, cp, iv: o.mark_iv / 100, bidIv: NaN, oi: o.open_interest, vol: o.volume_usd, mark: o.mark_price * o.underlying_price });
  }
  const expiries = [...byExp.values()].sort((a, b) => a.T - b.T);
  // One smile per expiry: OTM options only (puts below the forward, calls above).
  for (const e of expiries) {
    e.smile = e.opts.filter((o) => (o.cp === 'P' ? o.K < e.F : o.K >= e.F)).sort((a, b) => a.K - b.K)
      .map((o) => ({ ...o, k: Math.log(o.K / e.F) }));
  }
  return { spot: idx.result.index_price, t: now, expiries: expiries.filter((e) => e.smile.length >= 5) };
}

let px;
export const prices = () => (px ||= fetch('data/prices.json').then((r) => r.json()));

export const logRet = (a) => a.slice(1).map((v, i) => Math.log(v / a[i]));
export const yearOf = (d) => +d.slice(0, 4) + (+d.slice(5, 7) - 1) / 12 + (+d.slice(8, 10) - 1) / 365;
