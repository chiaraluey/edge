import { h, sliders, button, stats, scaffold, group, loop } from '../ui.js';
import { makeCanvas, Frame, C, FONT, fmt } from '../plot.js';
import { LOB, Heatmap, tickToPx } from '../lob-sim.js';
import { ols } from '../math.js';

export default {
  id: 'lob', short: 'Book', title: 'The Order Book', hook: 'Watch prices form from 1,000s of orders a second, and see why order-flow imbalance predicts the next tick.',
  mount(root, num) {
    const { ctl, stage } = scaffold(root, {
      num, title: 'The Order Book',
      thesis: 'A price is not a number, it is a queue. This is a live zero-intelligence limit order book (Cont–Stoikov–Talreja): random traders post, cancel and hit orders at empirically fitted rates. Add informed traders and shocks, then watch how liquidity, impact and price discovery emerge on their own.',
      notes: [
        'The price only ticks when the <b>queue at the touch is emptied</b>. Bright bands next to the price line are walls; thin ones are where it moves next.',
        '<b>Order-flow imbalance</b> (OFI) explains a large share of short-term moves. The fitted slope sits close to the theory line <b>1 / (2 × depth)</b>: halve the depth, double the impact.',
        'Turn on informed traders and fire a news shock. The price walks to the hidden value (dashed). How fast depends on depth: that lag is the informed traders\' profit.',
        'A whale sweep leaves a hole that refills in seconds, but in this model the price never comes back. Nobody here can tell an uninformed sweep from an informed one.',
      ],
      math: `Limit orders at distance i ticks from the opposite best quote arrive at rate
<code>λ(i) = k / i^α</code>Market orders arrive at rate μ per side; each resting order within L ticks cancels at rate θ. Simulated exactly event-by-event (Gillespie).
Order-flow imbalance per event (Cont, Kukanov & Stoikov 2014):
<code>e = 1{Pᵇ'≥Pᵇ}qᵇ' − 1{Pᵇ'≤Pᵇ}qᵇ − 1{Pᵃ'≤Pᵃ}qᵃ' + 1{Pᵃ'≥Pᵃ}qᵃ
ΔMid ≈ β · Σe,   β ≈ 1 / (2·D)   (D = mean depth at the best quote)</code>`,
    });
    let sim = new LOB(7);
    sim.advance(60);
    const hm = new Heatmap();
    const gS = group(ctl, 'Simulation');
    const P = sliders(gS, [
      { key: 'speed', label: 'Speed (sim-sec / sec)', min: 1, max: 120, value: 18, step: 1, fmt: (v) => v + '×' },
      { key: 'k', label: 'Limit order rate k', min: 1, max: 15, value: sim.p.k, step: 0.1 },
      { key: 'alpha', label: 'Placement decay α', min: 0.1, max: 2, value: sim.p.alpha, step: 0.01 },
      { key: 'mu', label: 'Market order rate μ', min: 0.5, max: 25, value: sim.p.mu, step: 0.1 },
      { key: 'theta', label: 'Cancel rate θ', min: 0.05, max: 2, value: sim.p.theta, step: 0.01 },
    ], (k, p) => { if (k !== 'speed') { sim.p[k] = p[k]; sim.recalc(); } });
    const gI = group(ctl, 'Informed flow & shocks');
    sliders(gI, [{ key: 'informed', label: 'Informed trader intensity', min: 0, max: 20, value: 0, step: 0.5 }], (k, p) => { sim.p.informed = p.informed; });
    button(gI, 'News ▲', () => { sim.value += 25; }, 'hot');
    button(gI, 'News ▼', () => { sim.value -= 25; }, 'hot');
    gI.append(h('div', { class: 'hint' }, 'News moves the hidden value. Only informed traders see it.'));
    const gW = group(ctl, 'Whale');
    button(gW, 'Sweep sell 80', () => sim.marketOrder(-1, 80, 'whale'), 'danger');
    button(gW, 'Sweep buy 80', () => sim.marketOrder(1, 80, 'whale'));
    button(gW, 'Reset', () => { const p = { ...sim.p }; sim = new LOB(Math.random() * 1e9 | 0, p); sim.advance(60); });

    const st = stats(stage, [['mid', 'Mid'], ['spr', 'Spread'], ['dep', 'Depth @ best'], ['beta', 'OFI impact β'], ['theory', 'Theory 1/2D'], ['r2', 'R²'], ['ev', 'Events/sec'], ['gap', 'Value − mid']]);
    const heat = makeCanvas(stage, 'span8 h480');
    const lad = makeCanvas(stage, 'span4 h480');
    const sc = makeCanvas(stage, 'span4 h300');
    const dc = makeCanvas(stage, 'span4 h300');
    const tapeBox = h('div', { class: 'cv span4 h300 tape' }, h('div', { class: 'panel-title' }, 'Time & sales'));
    const tapeRows = h('div');
    tapeBox.append(tapeRows); stage.append(tapeBox);
    const fs = new Frame(sc, { title: 'OFI vs next mid move (2s)' });
    const fd = new Frame(dc, { title: 'Cumulative depth' });

    let evAcc = 0, evT = 0, evRate = 0, lastEv = sim.events, tapeT = 0;
    const stop = loop((dt) => {
      sim.advance(dt * P.speed);
      evAcc += sim.events - lastEv; lastEv = sim.events; evT += dt;
      if (evT > 0.5) { evRate = evAcc / evT; evAcc = 0; evT = 0; }
      // heatmap
      const c = heat.ctx;
      c.fillStyle = C.bg; c.fillRect(0, 0, heat.w, heat.h);
      hm.draw(c, sim, 0, 0, heat.w, heat.h, { rows: 110 });
      c.font = `600 10.5px ${FONT}`; c.fillStyle = C.text; c.textAlign = 'left'; c.fillText('LIQUIDITY HEATMAP  ·  each column = 0.25 sim-sec', 10, 16);
      drawLadder(lad, sim);
      // OFI scatter
      const pts = sim.ofiPts.slice(-300);
      if (pts.length > 10) {
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const xm = Math.max(5, ...xs.map(Math.abs)), ym = Math.max(1, ...ys.map(Math.abs));
        const fit = ols(xs, ys), D = sim.avgDepth();
        fs.clear().set(-xm, xm, -ym, ym).axes({ fx: (v) => v.toFixed(0), fy: (v) => v.toFixed(1), xlabel: 'OFI (orders)', ylabel: 'Δmid (ticks)' });
        fs.dots(xs, ys, C.blue, 1.8, 0.55);
        fs.line([-xm, xm], [fit.a - fit.b * xm, fit.a + fit.b * xm], C.amber, 2);
        fs.line([-xm, xm], [-xm / (2 * D), xm / (2 * D)], C.white, 1, 0.6, [4, 4]);
        fs.legend([['fit', C.amber], ['1/2D', C.white]]);
        st('beta', fit.b.toFixed(3), 'warn'); st('theory', (1 / (2 * D)).toFixed(3)); st('r2', fit.r2.toFixed(2), 'blue'); st('dep', D.toFixed(1));
      }
      // depth chart
      const N = 40, bx = [], by = [], ax = [], ay = [];
      let cb = 0, ca = 0;
      for (let i = 0; i < N; i++) { cb += sim.bid[sim.bb - i]; ca += sim.ask[sim.ba + i]; bx.push(sim.bb - i); by.push(cb); ax.push(sim.ba + i); ay.push(ca); }
      fd.clear().set(sim.bb - N, sim.ba + N, 0, Math.max(cb, ca) * 1.08).axes({ fx: (v) => tickToPx(v), fy: (v) => v.toFixed(0), nx: 4 });
      fd.area(bx, by, 0, C.blue, 0.18); fd.line(bx, by, C.blue, 1.6);
      fd.area(ax, ay, 0, C.red, 0.18); fd.line(ax, ay, C.red, 1.6);
      fd.vline(sim.mid, C.dim);
      st('mid', tickToPx(sim.mid)); st('spr', sim.spread + (sim.spread === 1 ? ' tick' : ' ticks'), sim.spread > 2 ? 'warn' : '');
      st('ev', fmt(evRate, 0));
      const gap = sim.value - sim.mid;
      st('gap', sim.p.informed > 0 ? (gap >= 0 ? '+' : '') + gap.toFixed(1) + 't' : 'off', Math.abs(gap) > 5 ? 'warn' : '');
      tapeT -= dt;
      if (tapeT < 0) {
        tapeT = 0.12;
        tapeRows.innerHTML = sim.tape.slice(-14).reverse().map((t) =>
          `<div class="tr ${t.qty > 10 ? 'big' : ''}"><span class="tt">${t.t.toFixed(2)}s</span><span class="${t.side > 0 ? 'up' : 'dn'}">${t.side > 0 ? 'BUY' : 'SELL'}</span><span>${tickToPx(t.px)}${t.tag === 'inf' ? ' <span class="badge" style="color:#ffb020">INF</span>' : t.tag === 'whale' ? ' <span class="badge" style="color:#ff4466">WHALE</span>' : ''}</span><span>${t.qty}</span></div>`).join('');
      }
    });
    return () => { stop(); [heat, lad, sc, dc].forEach((o) => o.dispose()); };
  },
};

const flash = new Map();
function drawLadder(o, sim) {
  const c = o.ctx, rows = 30, rh = (o.h - 30) / rows, mid = Math.round(sim.mid), top = mid + rows / 2;
  c.fillStyle = C.panel; c.fillRect(0, 0, o.w, o.h);
  c.font = `600 10.5px ${FONT}`; c.fillStyle = C.text; c.textAlign = 'left'; c.fillText('PRICE LADDER', 10, 16);
  let qmax = 1;
  for (let r = 0; r < rows; r++) { const p = top - r; qmax = Math.max(qmax, sim.bid[p], sim.ask[p]); }
  const cx = o.w * 0.5;
  for (let r = 0; r < rows; r++) {
    const p = top - r, y = 26 + r * rh, qb = sim.bid[p], qa = sim.ask[p], q = qb || qa;
    const prev = flash.get(p);
    if (prev !== undefined && prev !== q) flash.set('f' + p, 1);
    flash.set(p, q);
    const f = flash.get('f' + p) || 0;
    if (f > 0) { c.fillStyle = `rgba(255,255,255,${0.08 * f})`; c.fillRect(0, y, o.w, rh - 1); flash.set('f' + p, f - 0.08); }
    const wBar = (q / qmax) * (o.w * 0.42);
    if (qb) { c.fillStyle = p === sim.bb ? 'rgba(63,200,255,0.75)' : 'rgba(63,200,255,0.32)'; c.fillRect(cx - 34 - wBar, y + 1, wBar, rh - 3); }
    if (qa) { c.fillStyle = p === sim.ba ? 'rgba(255,68,102,0.8)' : 'rgba(255,68,102,0.32)'; c.fillRect(cx + 34, y + 1, wBar, rh - 3); }
    c.font = `${p === sim.bb || p === sim.ba ? 600 : 400} 10.5px ${FONT}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = p === sim.bb ? C.blue : p === sim.ba ? C.red : p > sim.bb && p < sim.ba ? C.dim : '#8e9aa6';
    c.fillText(tickToPx(p), cx, y + rh / 2);
    c.fillStyle = C.white;
    if (qb) { c.textAlign = 'right'; c.fillText(qb, cx - 38 - wBar - 2 < 20 ? 30 : cx - 38 - wBar, y + rh / 2); }
    if (qa) { c.textAlign = 'left'; c.fillText(qa, cx + 38 + wBar, y + rh / 2); }
  }
}
