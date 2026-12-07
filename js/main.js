import { h, loop } from './ui.js';
import { LOB, Heatmap, tickToPx } from './lob-sim.js';
import { C } from './plot.js';
import lob from './modules/lob.js';
import mm from './modules/mm.js';
import exec from './modules/exec.js';
import heston from './modules/heston.js';
import pairs from './modules/pairs.js';
import overfit from './modules/overfit.js';
import hrp from './modules/hrp.js';

const MODULES = [lob, mm, exec, heston, pairs, overfit, hrp];
const app = document.getElementById('app'), rail = document.getElementById('rail');
let current = null;

rail.append(h('a', { href: '#/', class: 'logo', title: 'Home' }, 'E'));
for (const [i, m] of MODULES.entries())
  rail.append(h('a', { href: '#/' + m.id, 'data-id': m.id, title: m.title }, h('span', { class: 'n' }, String(i + 1).padStart(2, '0')), h('span', { class: 'tt' }, m.short)));

function home(root) {
  const sim = new LOB(11, { informed: 3 });
  sim.advance(120);
  const hm = new Heatmap();
  const cv = h('canvas', { class: 'herobg' });
  const tick = h('div', { class: 'ticker' });
  const rows = MODULES.map((m, i) => h('a', { class: 'row', href: '#/' + m.id },
    h('span', { class: 'rn' }, String(i + 1).padStart(2, '0')),
    h('span', { class: 'rt' }, m.title),
    h('span', { class: 'rh' }, m.hook),
    h('span', { class: 'ra' }, '→')));
  root.append(h('section', { class: 'home' }, cv,
    h('div', { class: 'veil' }),
    h('div', { class: 'hero' },
      tick,
      h('h1', {}, 'Edge', h('em', {}, '?')),
      h('p', { class: 'lede' }, 'Seven quant models, running live in your browser. No data feed, no server: every price, fill and Sharpe ratio here is simulated or solved on the spot, from the same equations desks and papers use.'),
      h('p', { class: 'lede2' }, 'The background is a real limit order book simulation. Each pixel is resting liquidity. Bright cyan is bids, warm is asks, dots are trades, the dashed line is a hidden "true value" informed traders chase.')),
    h('div', { class: 'index' }, rows),
    h('footer', { class: 'foot' }, 'Built with vanilla JS + canvas. Tested numerics: Black–Scholes, Heston (Lewis integral vs Monte Carlo), expected max Sharpe, Ledoit–Wolf.')));
  const ctx = cv.getContext('2d');
  const fit = () => { const d = Math.min(2, devicePixelRatio || 1); cv.width = innerWidth * d; cv.height = innerHeight * d; ctx.setTransform(d, 0, 0, d, 0, 0); };
  fit(); addEventListener('resize', fit);
  let shock = 0;
  const stop = loop((dt) => {
    shock -= dt;
    if (shock < 0) { sim.value += (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 14); shock = 6 + Math.random() * 6; }
    sim.advance(dt * 14);
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, innerWidth, innerHeight);
    hm.draw(ctx, sim, 0, 0, innerWidth, innerHeight, { rows: Math.round(innerHeight / 7), labels: false });
    const last = sim.lastTrade;
    tick.innerHTML = `<span>SIM/USD</span><b>${tickToPx(sim.mid)}</b><span>bid ${tickToPx(sim.bb)} × ${sim.bid[sim.bb]}</span><span>ask ${tickToPx(sim.ba)} × ${sim.ask[sim.ba]}</span>` +
      (last ? `<span class="${last.side > 0 ? 'up' : 'dn'}">last ${last.side > 0 ? 'BUY' : 'SELL'} ${tickToPx(last.px)}</span>` : '') + `<span>${sim.events.toLocaleString()} events</span>`;
  });
  return () => { stop(); removeEventListener('resize', fit); };
}

function route() {
  const id = location.hash.replace(/^#\/?/, '');
  if (current) { current(); current = null; }
  app.innerHTML = '';
  for (const a of rail.querySelectorAll('a[data-id]')) a.classList.toggle('on', a.dataset.id === id);
  const m = MODULES.find((x) => x.id === id);
  const idx = MODULES.indexOf(m);
  if (!m) { current = home(app); document.title = 'EDGE — a quant research lab in your browser'; return; }
  document.title = `${m.title} — EDGE`;
  const unmount = m.mount(app, String(idx + 1).padStart(2, '0'));
  const next = MODULES[(idx + 1) % MODULES.length];
  app.append(h('a', { class: 'nextmod', href: '#/' + next.id }, h('span', {}, 'Next'), next.title, ' →'));
  window.scrollTo(0, 0);
  current = unmount;
}
addEventListener('hashchange', route);
route();
