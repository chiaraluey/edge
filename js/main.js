import { h } from './ui.js';
import { coinbase, prices } from './feeds.js';
import book from './modules/lob.js';
import mm from './modules/mm.js';
import exec from './modules/exec.js';
import vol from './modules/heston.js';
import pairs from './modules/pairs.js';
import overfit from './modules/overfit.js';
import hrp from './modules/hrp.js';

const MODS = [book, mm, exec, vol, pairs, overfit, hrp];
const rail = document.getElementById('rail'), app = document.getElementById('app'), top = document.getElementById('top');

for (const m of MODS) rail.append(h('a', { href: '#/' + m.id, 'data-id': m.id }, h('span', { class: 'c' }, m.code), h('span', {}, m.short)));
rail.append(h('div', { class: 'foot', html: 'Coinbase · Deribit · Yahoo<br><a href="https://github.com/chiaraluey/edge">github</a>' }));

const tk = (lab) => { const v = h('span', {}, '—'); top.append(h('div', { class: 'tk' }, h('b', {}, lab), v)); return v; };
top.append(h('div', { class: 'brand' }, 'EDGE'));
const btc = tk('BTC-USD'), btcChg = tk('24H'), eq = ['SPY', 'QQQ', 'TLT', 'GLD'].map((s) => [s, tk(s)]);
const asof = tk('CLOSE'), clock = h('div', { class: 'clock' });
top.append(clock);
const col = (v) => (v >= 0 ? 'color:#2bd47d' : 'color:#f0504a');

const feed = coinbase();
setInterval(() => {
  clock.textContent = new Date().toISOString().slice(11, 19) + ' UTC';
  if (isFinite(feed.last)) {
    btc.textContent = feed.last.toFixed(2);
    const c = feed.last / feed.open24 - 1;
    btcChg.textContent = (c * 100).toFixed(2) + '%'; btcChg.style.cssText = col(c);
  }
}, 500);
prices().then((d) => {
  asof.textContent = d.dates[d.dates.length - 1];
  for (const [s, el] of eq) {
    const a = d.px[s], n = a.length, c = a[n - 1] / a[n - 2] - 1;
    el.innerHTML = `${a[n - 1].toFixed(2)} <span style="${col(c)}">${(c * 100 >= 0 ? '+' : '') + (c * 100).toFixed(2)}%</span>`;
  }
});

let current = null;
function route() {
  const id = location.hash.replace('#/', '') || MODS[0].id;
  const m = MODS.find((x) => x.id === id) || MODS[0];
  if (current) current();
  app.innerHTML = '';
  for (const a of rail.querySelectorAll('a[data-id]')) a.classList.toggle('on', a.dataset.id === m.id);
  current = m.mount(app) || null;
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
route();
