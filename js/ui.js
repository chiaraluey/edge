// Small DOM helpers for module layouts and controls.
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

// specs: [{key,label,min,max,step,value,log,fmt,hint}] -> live params object
export function sliders(parent, specs, onChange) {
  const params = {};
  for (const s of specs) {
    const toV = (x) => (s.log ? Math.pow(10, x) : x);
    const fromV = (v) => (s.log ? Math.log10(v) : v);
    params[s.key] = s.value;
    const out = h('span', { class: 'val' });
    const inp = h('input', { type: 'range', min: fromV(s.min), max: fromV(s.max), step: s.step ?? (fromV(s.max) - fromV(s.min)) / 200, value: fromV(s.value) });
    const show = () => { out.textContent = (s.fmt || ((v) => +v.toPrecision(3)))(params[s.key]); };
    inp.addEventListener('input', () => { params[s.key] = toV(+inp.value); show(); onChange && onChange(s.key, params); });
    show();
    parent.append(h('label', { class: 'ctl', title: s.hint || '' }, h('span', { class: 'lab' }, s.label, out), inp));
  }
  return params;
}

export function button(parent, label, fn, cls = '') {
  const b = h('button', { class: 'btn ' + cls, onclick: fn }, label);
  parent.append(b);
  return b;
}

export function toggle(parent, label, value, fn) {
  const inp = h('input', { type: 'checkbox' });
  inp.checked = value;
  inp.addEventListener('change', () => fn(inp.checked));
  parent.append(h('label', { class: 'tog' }, inp, h('span', {}, label)));
  return inp;
}

export function stats(parent, keys) { // keys: [[id,label]] -> setter(id, text, cls)
  const cells = {};
  const box = h('div', { class: 'stats' });
  for (const [id, lab] of keys) {
    const v = h('div', { class: 'sv' }, '—');
    cells[id] = v;
    box.append(h('div', { class: 'stat' }, h('div', { class: 'sl' }, lab), v));
  }
  parent.append(box);
  return (id, text, cls = '') => { const c = cells[id]; if (c.textContent !== text) c.textContent = text; c.className = 'sv ' + cls; };
}

// Module scaffold: header bar with status, controls column, stage grid, collapsible model notes.
export function scaffold(root, { code, title, src, math }) {
  const ctl = h('div', { class: 'controls' });
  const stage = h('div', { class: 'stage' });
  const st = h('span', { class: 'st' }, h('i'), h('span', {}, 'LOADING'));
  const el = h('section', { class: 'module' },
    h('header', { class: 'mhead' }, h('span', { class: 'code' }, code), h('h1', {}, title), h('span', { class: 'src' }, src + '  '), st),
    h('div', { class: 'mbody' }, ctl, stage),
    math ? h('details', { class: 'math' }, h('summary', {}, 'MODEL'), h('div', { class: 'eq', html: math })) : null);
  root.append(el);
  const status = (text, cls = '') => { st.className = 'st ' + cls; st.lastChild.textContent = text; };
  return { el, ctl, stage, status };
}

export function select(parent, label, options, value, fn) {
  const s = h('select', { onchange: () => fn(s.value) }, options.map((o) => h('option', { value: o }, o)));
  s.value = value;
  parent.append(h('label', { class: 'ctl' }, h('span', { class: 'lab' }, label), s));
  return s;
}

export function table(parent, cls = 'span4') {
  const box = h('div', { class: 'tbl ' + cls });
  parent.append(box);
  return (head, rows) => { box.innerHTML = '<table><tr>' + head.map((x) => `<th>${x}</th>`).join('') + '</tr>' + rows.map((r) => '<tr>' + r.map((x) => `<td>${x}</td>`).join('') + '</tr>').join('') + '</table>'; };
}

export function group(parent, title) {
  const g = h('div', { class: 'group' }, h('div', { class: 'gt' }, title));
  parent.append(g);
  return g;
}

export function loop(fn) {
  let id = 0, alive = true, last = performance.now();
  const tick = (t) => { if (!alive) return; const dt = Math.min(0.1, (t - last) / 1000); last = t; fn(dt, t); id = requestAnimationFrame(tick); };
  id = requestAnimationFrame(tick);
  return () => { alive = false; cancelAnimationFrame(id); };
}
