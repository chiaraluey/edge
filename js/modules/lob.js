import { sliders, stats, scaffold, group, toggle } from '../ui.js';
import { makeCanvas, Frame, C, FONT, MAGMA, fmt } from '../plot.js';
import { coinbase } from '../feeds.js';
import { ols } from '../math.js';

const hhmmss = (t) => new Date(t).toISOString().slice(11, 19);

export default {
  id: 'book', code: 'BOOK', short: 'Order book',
  mount(root) {
    const { ctl, stage, status } = scaffold(root, {
      code: 'BOOK', title: 'BTC-USD  L2 order book', src: 'COINBASE EXCHANGE · WS level2_batch + matches',
      math: `Order-flow imbalance between book samples n−1, n (Cont, Kukanov & Stoikov 2014):
<code>eₙ = 1[Pᵇₙ ≥ Pᵇₙ₋₁]·qᵇₙ − 1[Pᵇₙ ≤ Pᵇₙ₋₁]·qᵇₙ₋₁ − 1[Pᵃₙ ≤ Pᵃₙ₋₁]·qᵃₙ + 1[Pᵃₙ ≥ Pᵃₙ₋₁]·qᵃₙ₋₁</code>
Summed over 1s buckets and regressed: <code>ΔMidₖ = β·OFIₖ + ε</code>.  β ≈ 1/(market depth).
Realised vol from 1s mid log returns, annualised by √(365·86400).`,
    });
    const g = group(ctl, 'View');
    const P = sliders(g, [
      { key: 'range', label: 'Price window ±$', min: 10, max: 600, value: 80, step: 5 },
      { key: 'span', label: 'History (s)', min: 30, max: 360, value: 180, step: 10 },
      { key: 'gamma', label: 'Heat contrast', min: 0.15, max: 1, value: 0.45, step: 0.05 },
    ]);
    let paused = false;
    toggle(group(ctl, 'Feed'), 'Freeze', false, (v) => (paused = v));
    const S = stats(stage, [['mid', 'Mid'], ['spr', 'Spread $'], ['bps', 'Spread bp'], ['bd', 'Bid 10bp BTC'], ['ad', 'Ask 10bp BTC'], ['imb', 'L1 imbal'], ['tpm', 'Trades/min'], ['bv', 'Taker buy %'], ['rv', 'RV 1s ann.'], ['beta', 'OFI β $/BTC'], ['r2', 'OFI R²']]);
    const heat = makeCanvas(stage, 'span8 h420'), lad = makeCanvas(stage, 'span4 h420');
    const sc = makeCanvas(stage, 'span4 h300'), dep = makeCanvas(stage, 'span4 h300'), tape = makeCanvas(stage, 'span4 h300');
    const fH = new Frame(heat, { title: 'Liquidity heatmap · trades', pad: { l: 64, r: 8, t: 22, b: 22 } });
    const fS = new Frame(sc, { title: 'OFI vs Δmid · 1s buckets', pad: { l: 50 } });
    const fD = new Frame(dep, { title: 'Cumulative depth', pad: { l: 50 } });
    const feed = coinbase();
    const off = document.createElement('canvas'), octx = off.getContext('2d');

    function draw() {
      const snaps = feed.snaps;
      if (!snaps.length) { status(feed.status.toUpperCase(), feed.status === 'error' ? 'err' : ''); return; }
      const lag = Date.now() - feed.lastMsg;
      status(`${lag < 3000 ? 'LIVE' : 'STALE'} ${hhmmss(feed.lastMsg)}  msgs ${feed.msgs}`, lag < 3000 ? 'live' : 'err');
      const s = snaps[snaps.length - 1], mid = s.mid;
      const nCol = Math.min(snaps.length, Math.round(P.span * 4)), view = snaps.slice(-nCol);
      const lo = mid - P.range, hi = mid + P.range, rows = Math.max(40, Math.round(fH.ih / 3));
      const rowOf = (p) => Math.floor(((hi - p) / (hi - lo)) * rows);

      // Heatmap: one column per 250ms sample, resting size binned into price rows.
      off.width = nCol; off.height = rows;
      const img = octx.createImageData(nCol, rows), acc = new Float32Array(rows);
      let vmax = 0;
      const cols = view.map((v) => {
        acc.fill(0);
        for (const side of [v.bids, v.asks]) for (const [p, q] of side) { const r = rowOf(p); if (r >= 0 && r < rows) acc[r] += q; }
        for (const a of acc) if (a > vmax) vmax = a;
        return Float32Array.from(acc);
      });
      cols.forEach((col, x) => col.forEach((a, y) => {
        const c = MAGMA[Math.min(255, Math.round(255 * Math.pow(a / vmax, P.gamma)))], i = (y * nCol + x) * 4;
        img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
      }));
      octx.putImageData(img, 0, 0);
      const t0 = view[0].t, t1 = Math.max(s.t, t0 + 1000);
      fH.clear().set(t0, t1, lo, hi);
      const hc = fH.ctx;
      hc.imageSmoothingEnabled = false;
      hc.drawImage(off, fH.pad.l, fH.pad.t, fH.iw, fH.ih);
      fH.clip(() => {
        fH.line(view.map((v) => v.t), view.map((v) => v.bb), C.green, 1.2);
        fH.line(view.map((v) => v.t), view.map((v) => v.ba), C.red, 1.2);
        for (const tr of feed.trades) {
          if (tr.t < t0) continue;
          hc.beginPath(); hc.arc(fH.X(tr.t), fH.Y(tr.px), 1.5 + 4 * Math.sqrt(Math.min(1, tr.sz / 0.5)), 0, 7);
          hc.strokeStyle = tr.buy ? C.green : C.red; hc.lineWidth = 1; hc.stroke();
        }
      });
      fH.axes({ fx: hhmmss, fy: (v) => v.toFixed(0), nx: 6, ny: 8 });
      fH.legend([['bid', C.green], ['ask', C.red], [`max ${vmax.toFixed(2)} BTC/row`, C.amber]]);

      // Ladder
      ladder(lad, s);

      // OFI regression on 1s buckets.
      const xs = [], ys = [];
      for (let i = 4; i + 4 <= snaps.length; i += 4) {
        let o = 0; for (let j = i - 3; j <= i; j++) o += snaps[j].ofi;
        xs.push(o); ys.push(snaps[Math.min(snaps.length - 1, i)].mid - snaps[i - 4].mid);
      }
      if (xs.length > 10) {
        const fit = ols(xs, ys), xl = Math.max(...xs.map(Math.abs)) || 1, yl = Math.max(...ys.map(Math.abs)) || 1;
        fS.clear().set(-xl, xl, -yl, yl);
        fS.clip(() => { fS.dots(xs, ys, C.blue, 2, 0.6); fS.line([-xl, xl], [fit.a - fit.b * xl, fit.a + fit.b * xl], C.amber, 1.5); });
        fS.axes({ fy: (v) => v.toFixed(1), fx: (v) => v.toFixed(1), xlabel: 'OFI BTC', ylabel: 'Δmid $' });
        S('beta', fit.b.toFixed(2), 'am'); S('r2', fit.r2.toFixed(3));
        const r = []; for (let i = 4; i < snaps.length; i += 4) r.push(Math.log(snaps[i].mid / snaps[i - 4].mid));
        const m = r.reduce((a, b) => a + b, 0) / r.length, sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length);
        S('rv', (sd * Math.sqrt(365 * 86400) * 100).toFixed(1) + '%');
      }

      // Depth
      const cum = (side) => { let c = 0; return side.filter(([p]) => Math.abs(p / mid - 1) < 0.004).map(([p, q]) => [Math.abs(p / mid - 1) * 1e4, (c += q)]); };
      const cb = cum(s.bids), ca = cum(s.asks), dmax = Math.max(cb.at(-1)?.[1] || 1, ca.at(-1)?.[1] || 1);
      fD.clear().set(0, 40, 0, dmax * 1.05);
      fD.clip(() => {
        fD.area(cb.map((v) => v[0]), cb.map((v) => v[1]), 0, C.green, 0.15); fD.line(cb.map((v) => v[0]), cb.map((v) => v[1]), C.green, 1.4);
        fD.area(ca.map((v) => v[0]), ca.map((v) => v[1]), 0, C.red, 0.15); fD.line(ca.map((v) => v[0]), ca.map((v) => v[1]), C.red, 1.4);
      });
      fD.axes({ fx: (v) => v.toFixed(0), xlabel: 'distance from mid, bp', ylabel: 'BTC' });

      drawTape();
      const d10 = (side) => side.filter(([p]) => Math.abs(p / mid - 1) <= 1e-3).reduce((a, [, q]) => a + q, 0);
      const rec = feed.trades.filter((t) => t.t > Date.now() - 60000), bv = rec.filter((t) => t.buy).reduce((a, t) => a + t.sz, 0), tv = rec.reduce((a, t) => a + t.sz, 0);
      S('mid', mid.toFixed(2)); S('spr', (s.ba - s.bb).toFixed(2)); S('bps', ((s.ba - s.bb) / mid * 1e4).toFixed(2));
      S('bd', d10(s.bids).toFixed(2), 'up'); S('ad', d10(s.asks).toFixed(2), 'dn');
      const imb = (s.bbs - s.bas) / (s.bbs + s.bas); S('imb', imb.toFixed(2), imb > 0 ? 'up' : 'dn');
      S('tpm', String(rec.length)); S('bv', tv ? (100 * bv / tv).toFixed(0) : '—', bv / tv > 0.5 ? 'up' : 'dn');
    }

    function ladder(o, s) {
      const c = o.ctx, W = o.w, H = o.h, n = Math.floor((H - 40) / 2 / 14), rh = 14;
      c.clearRect(0, 0, W, H);
      c.font = `500 10px ${FONT}`; c.fillStyle = C.text; c.textAlign = 'left'; c.fillText('LADDER  BTC', 8, 15);
      const asks = s.asks.slice(0, n), bids = s.bids.slice(0, n), qmax = Math.max(...asks.map((x) => x[1]), ...bids.map((x) => x[1]));
      const midY = 24 + n * rh;
      const row = (y, p, q, cumq, col) => {
        c.globalAlpha = 0.25; c.fillStyle = col; c.fillRect(W - 8 - (W * 0.45) * Math.sqrt(q / qmax), y, (W * 0.45) * Math.sqrt(q / qmax), rh - 2); c.globalAlpha = 1;
        c.font = `11px ${FONT}`; c.textAlign = 'left'; c.fillStyle = col; c.fillText(p.toFixed(2), 8, y + 10);
        c.textAlign = 'right'; c.fillStyle = C.text; c.fillText(q.toFixed(4), W * 0.62, y + 10);
        c.fillStyle = C.dim; c.fillText(cumq.toFixed(2), W - 10, y + 10);
      };
      let cq = 0; asks.forEach(([p, q], i) => { cq += q; row(midY - (i + 1) * rh - 6, p, q, cq, C.red); });
      cq = 0; bids.forEach(([p, q], i) => { cq += q; row(midY + i * rh + 6, p, q, cq, C.green); });
      c.fillStyle = C.amber; c.textAlign = 'left'; c.font = `600 11px ${FONT}`;
      c.fillText(`${s.mid.toFixed(2)}  spr ${(s.ba - s.bb).toFixed(2)}`, 8, midY + 2);
    }

    function drawTape() {
      const c = tape.ctx, W = tape.w, H = tape.h;
      c.clearRect(0, 0, W, H);
      c.font = `500 10px ${FONT}`; c.fillStyle = C.text; c.textAlign = 'left'; c.fillText('TIME & SALES', 8, 15);
      const n = Math.floor((H - 30) / 13), tr = feed.trades.slice(-n).reverse();
      c.font = `11px ${FONT}`;
      tr.forEach((t, i) => {
        const y = 34 + i * 13;
        c.textAlign = 'left'; c.fillStyle = C.dim; c.fillText(hhmmss(t.t), 8, y);
        c.fillStyle = t.buy ? C.green : C.red; c.fillText(t.px.toFixed(2), W * 0.36, y);
        c.textAlign = 'right'; c.fillStyle = t.sz >= 0.5 ? C.amber : C.text; c.fillText(t.sz.toFixed(5), W - 10, y);
      });
    }

    const unsub = feed.on(() => { if (!paused) draw(); });
    const t = setInterval(() => { if (!feed.snaps.length) draw(); }, 500);
    return () => { unsub(); clearInterval(t); [heat, lad, sc, dep, tape].forEach((o) => o.dispose()); };
  },
};
