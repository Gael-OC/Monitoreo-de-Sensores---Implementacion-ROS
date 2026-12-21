'use strict';
// Panel principal v2 (rutas /, /nodos y /historial) con el diseño visual original.
const M = window.Monitor;
const $ = id => document.getElementById(id);
const PAGE = document.body.dataset.page;
const CONTEXT_LABELS = { prueba_en_seco: 'Prueba en seco', cultivo: 'En cultivo', calibracion: 'Calibración', sin_definir: 'Sin definir' };
const dateTime = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayFormat = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, day: '2-digit', month: '2-digit' });
const RING = 2 * Math.PI * 27;
const SPARK_REFRESH = 2 * 60 * 1000;
const reduce = M.reducedMotion();

let devices = [], fetchedAt = performance.now(), gatewayLabel = '', modoServidor = 'gateway', initialized = false;
let shownIds = M.loadShown();
const cards = new Map(), minis = new Map(), seen = new Map(), arrivals = new Map(), sparks = new Map();
let log = [], chipSignature = null, offSignature = null, modulesSignature = null, downloadSignature = null, compareIds = null, marksSignature = null, tagSignature = null, algaSize = { cols: 80, rows: 38 };
let finder = null, lastData = null, editing = null, historyBusy = false, historyAbort = null, historyRequest = 0;
let requestedDevice = new URLSearchParams(location.search).get('nodo');

const elapsed = () => (performance.now() - fetchedAt) / 1000;
const visible = () => M.onScreen(devices, shownIds);
const statesNow = () => { const e = elapsed(); return new Map(devices.map(d => [d._id, M.status(d, e)])); };

function fit(text, width) {
  const s = String(text);
  return (s.length > width - 1 ? s.slice(0, width - 2) + '…' : s).padEnd(width);
}

const SNAPSHOT_KEY = 'microalgas.ultimoEstadoV2';
const SNAPSHOT_MAX_AGE = 5 * 60 * 1000;

function saveSnapshot(data) {
  try {
    sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
      at: Date.now(), data, log,
      sparks: [...sparks].filter(([, s]) => s.rows).map(([id, s]) => [id, { at: s.at, rows: s.rows }]),
    }));
  } catch (e) { /* Modo privado */ }
}

function restoreSnapshot() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SNAPSHOT_KEY) || 'null');
    if (!saved || Date.now() - saved.at > SNAPSHOT_MAX_AGE) return false;
    log = saved.log || [];
    for (const [id, s] of saved.sparks || []) sparks.set(id, s);
    applyDevices(saved.data, saved.at, true);
    return true;
  } catch (e) { return false; }
}

function applyDevices(data, receivedAt, fromSnapshot) {
  fetchedAt = performance.now() - (Date.now() - receivedAt) / 1000;
  gatewayLabel = data.gateway_id || '';
  modoServidor = data.modo_servidor || 'gateway';
  for (const d of data.nodos) {
    const at = d.ultima?.recibido_en;
    if (!at || seen.get(d._id) === at) continue;
    if (initialized) arrivals.set(d._id, performance.now());
    seen.set(d._id, at);
    if (!fromSnapshot) addLog(d);
  }
  const first = !initialized;
  initialized = true;
  devices = data.nodos;
  devices.forEach((d, i) => { d.num = i + 1; });
  if (!fromSnapshot) {
    const link = M.central(data);
    $('connection').dataset.state = link.state;
    $('connection-text').textContent = link.text;
    $('connection').title = link.title;
  }
  if ($('chips')) renderChips();
  if (PAGE === 'vivo') { renderStrip(); if (first && !fromSnapshot) primeLog(); }
  if (PAGE === 'nodos') { renderCards(); if (!fromSnapshot) loadSparks(); }
  if (PAGE === 'historial') renderModules();
  tick();
  if (PAGE === 'vivo') drawAscii(statesNow());
}

async function refresh() {
  try {
    const data = await M.json('/api/v1/nodos');
    const needsLog = PAGE === 'vivo' && initialized && !log.length;
    applyDevices(data, Date.now(), false);
    if (needsLog) primeLog();
    lastData = data;
    saveSnapshot(data);
    if (PAGE === 'historial' && !historyBusy) await loadHistory();
  } catch (e) {
    $('connection').dataset.state = 'offline';
    $('connection-text').textContent = 'Sin conexión con el panel · ' + e.message;
  }
}

function addLog(d, reading = d.ultima) {
  const at = new Date(reading.recibido_en || reading.timestamp);
  if (log.some(l => l.id === d._id && l.at === +at)) return;
  const parts = M.readings(reading.mediciones).map(([k, m]) => {
    if (M.esInvalida(m)) return M.short(k) + '=inválida';
    return M.short(k) + '=' + M.number(m.valor, M.decimals(k)) + (m.error ? '!' : '');
  });
  const when = (dayFormat.format(at) === dayFormat.format(new Date()) ? M.clock(at) : dayFormat.format(at) + ' ' + M.clock(at).slice(0, 5)).padEnd(11);
  log.push({ id: d._id, at: +at, text: when + '  ' + fit(M.name(d), 18) + parts.join('  ') });
  log.sort((a, b) => b.at - a.at);
  log = log.slice(0, 40);
}

async function primeLog() {
  if (modoServidor === 'central') return;
  const end = new Date(Date.now() + 1000), start = new Date(end - 30 * 60000);
  await Promise.all(devices.filter(d => d.ultima && d.gateway_id === gatewayLabel).map(async d => {
    try {
      const p = new URLSearchParams({ gateway: d.gateway_id, nodo: d.nodo, inicio: start.toISOString(), fin: end.toISOString(), resolucion: 'minuto' });
      for (const r of (await M.json('/api/v1/historial?' + p)).registros) addLog(d, r);
    } catch (e) { /* Se llenará con las lecturas nuevas */ }
  }));
  tick();
}

function crossIcon() {
  const icon = M.svg('svg', { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'aria-hidden': 'true' });
  icon.append(M.svg('path', { d: 'M6 6l12 12M18 6L6 18' }));
  return icon;
}

function renderChips() {
  const list = visible();
  const signature = list.map(d => d._id + '|' + d.num + '|' + M.name(d)).join(',');
  if (signature === chipSignature) return;
  chipSignature = signature;
  const box = $('chips');
  box.dataset.compact = String(list.length > 4);
  box.replaceChildren(...list.map(d => {
    const chip = M.el('span', 'chip'), open = M.el('button', 'chip-open'), remove = M.el('button', 'chip-x'), dot = M.el('span', 'state-dot');
    open.type = remove.type = 'button';
    chip.dataset.id = d._id;
    dot.setAttribute('aria-hidden', 'true');
    open.append(M.el('span', 'chip-num', String(d.num)), M.el('span', 'chip-name', M.name(d)), dot);
    open.onclick = () => finder.open({ focusId: d._id });
    remove.title = 'Quitar de la pantalla';
    remove.setAttribute('aria-label', 'Quitar ' + M.name(d) + ' de la pantalla');
    remove.append(crossIcon());
    remove.onclick = () => setShown(visible().map(v => v._id).filter(id => id !== d._id));
    chip.append(open, remove);
    return chip;
  }));
}

function updateChips(states) {
  for (const chip of $('chips').children) {
    const d = devices.find(x => x._id === chip.dataset.id);
    if (!d) continue;
    const st = states.get(d._id), open = chip.firstChild;
    chip.dataset.state = st.state;
    open.title = M.name(d) + ' · ' + M.STATES[st.state];
    open.setAttribute('aria-label', 'Nodo ' + d.num + ', ' + M.name(d) + ', ' + M.STATES[st.state].toLowerCase() + '. Ver en el buscador');
  }
  const off = M.offScreen(devices, visible(), states), button = $('offscreen'), calm = $('offscreen-calm');
  const signature = off.text + '|' + off.rest + '|' + off.names.map(d => d._id).join(',');
  if (signature === offSignature) return;
  offSignature = signature;
  button.hidden = !off.text;
  if (off.text) {
    const names = off.names.map(M.name).join(', ');
    button.replaceChildren(M.el('span', 'offscreen-dot'), M.el('span', '', 'Fuera de pantalla: '), M.el('strong', '', off.text));
    button.title = names;
    button.setAttribute('aria-label', 'Fuera de pantalla: ' + off.text + ' (' + names + '). Ver en el buscador');
  }
  calm.hidden = !!off.text || !off.rest;
  calm.textContent = 'Sin alertas en ' + (off.rest === 1 ? 'el otro nodo' : 'los otros ' + off.rest + ' nodos');
}

function setShown(ids) {
  shownIds = ids.slice(0, M.MAX_SHOWN);
  M.saveShown(shownIds);
  selectionChanged();
}

function selectionChanged() {
  if ($('chips')) renderChips();
  offSignature = null;
  if (PAGE === 'vivo') { renderStrip(); measureAlga(); }
  if (PAGE === 'nodos') { renderCards(); loadSparks(); }
  tick();
}

function trendFor(d) {
  if (!d.ultima) return [];
  const s = sparks.get(d._id);
  if (!s?.loading && !(s?.at > Date.now() - SPARK_REFRESH)) fetchSpark(d).then(() => finder?.refresh());
  return s?.rows || null;
}

// ---------- En vivo ----------
function buildMini() {
  const root = M.el('a', 'mini');
  root.href = '/nodos';
  const top = M.el('span', 'mini-top'), num = M.el('span', 'mini-num'), name = M.el('span', 'mini-name'), dot = M.el('span', 'state-dot');
  dot.setAttribute('aria-hidden', 'true');
  top.append(num, name, dot);
  const values = M.el('span', 'mini-values'), state = M.el('span', 'mini-state'), bar = M.el('span', 'mini-bar'), fill = M.el('span');
  bar.append(fill);
  root.append(top, values, state, bar);
  return { root, num, name, values, state, fill };
}

function renderStrip() {
  const list = visible(), box = $('strip'), ids = new Set(list.map(d => d._id));
  for (const [id, m] of minis) if (!ids.has(id)) { m.root.remove(); minis.delete(id); }
  list.forEach((d, i) => {
    let m = minis.get(d._id);
    if (!m) { m = buildMini(); minis.set(d._id, m); }
    m.device = d;
    m.num.textContent = d.num;
    m.name.textContent = M.name(d);
    const entries = M.readings(d.ultima?.mediciones).slice(0, 2);
    m.values.replaceChildren(...(entries.length ? entries.map(([k, v]) => {
      const item = M.el('span', 'mini-value');
      if (M.esInvalida(v)) item.append(M.el('em', '', M.label(k) + ': sin lectura válida'));
      else item.append(M.el('strong', '', M.number(v.valor, M.decimals(k))), M.el('span', '', v.unidad || M.label(k)));
      return item;
    }) : [M.el('span', 'mini-wait', 'Sin mediciones todavía')]));
    if (box.children[i] !== m.root) box.insertBefore(m.root, box.children[i] || null);
  });
  box.dataset.count = String(list.length);
  box.dataset.compact = String(list.length > 4);
  $('strip-empty').hidden = list.length > 0;
  $('strip-empty').textContent = devices.length ? 'No hay nodos en pantalla. Búscalos con «Buscar o añadir nodo» en la barra de arriba.' : 'Esperando la primera señal de los ESP32.';
}

function updateStrip(states) {
  const now = performance.now();
  for (const m of minis.values()) {
    const st = states.get(m.device._id);
    if (!st) continue;
    const r = M.ring(st);
    m.root.dataset.state = st.state;
    m.root.classList.toggle('fresh', now - (arrivals.get(m.device._id) ?? -1e9) < 1800);
    const errs = M.readings(m.device.ultima?.mediciones).map(([, v]) => v.error).filter(Boolean);
    m.state.textContent = M.STATES[st.state] + (st.age == null ? '' : ' · hace ' + M.ageText(st.age)) + (errs.length ? ' · ' + errs[0] : '');
    m.fill.style.width = (st.state === 'stale' || st.state === 'waiting' ? 0 : r.progress * 100) + '%';
    const values = M.readings(m.device.ultima?.mediciones).slice(0, 2)
      .map(([k, v]) => M.label(k) + ' ' + (M.esInvalida(v) ? 'sin lectura válida' : M.number(v.valor, M.decimals(k)) + ' ' + (v.unidad || ''))).join(', ');
    m.root.setAttribute('aria-label', 'Nodo ' + m.device.num + ', ' + M.name(m.device) + ': ' + M.STATES[st.state].toLowerCase() + (values ? '. ' + values : '') + '. ' + r.aria + '. Ver en Nodos');
  }
}

function renderHero(states) {
  const list = visible(), c = M.counts(list.map(d => states.get(d._id)));
  $('hero-status').textContent = list.length ? M.summary(c) : 'Sin nodos en pantalla';
  const withData = list.filter(d => states.get(d._id).age != null);
  const newest = withData.sort((a, b) => states.get(a._id).age - states.get(b._id).age)[0];
  $('last-signal').textContent = newest ? 'Última señal: ' + M.name(newest) + ' · hace ' + M.ageText(states.get(newest._id).age) : 'Esperando la primera señal';
  const focus = list.find(d => d.ultima && ['ok', 'late'].includes(states.get(d._id).state));
  const signature = focus ? focus._id + focus.ultima.recibido_en + M.name(focus) : '';
  if (signature !== tagSignature) {
    tagSignature = signature;
    const tags = !focus ? [] : M.readings(focus.ultima.mediciones)
      .filter(([, m]) => !M.esInvalida(m)).slice(0, 2)
      .map(([k, m]) => {
        const tag = M.el('span', 'hero-tag');
        tag.append(M.el('strong', '', M.number(m.valor, M.decimals(k)) + (m.unidad && m.unidad !== 'pH' ? ' ' + m.unidad : '')), M.el('span', '', M.label(k) + ' · ' + M.name(focus)));
        return tag;
      });
    $('hero-tags').replaceChildren(...tags);
  }
  const all = M.counts(devices.map(d => states.get(d._id)));
  $('net-label').textContent = (list.length < devices.length ? list.length + ' en pantalla · ' : '') + all.ok + ' de ' + devices.length + ' al día';
  $('net-wrap').setAttribute('aria-label', 'Red de sensores: ' + (devices.length ? M.summary(all) : 'sin módulos todavía'));
  const mood = c.ok ? 'gira y respira: hay nodos al día' : c.late ? 'se mueve lenta: los nodos visibles están atrasados' : 'se desarma: no hay lecturas recientes en pantalla';
  $('alga-wrap').setAttribute('aria-label', 'Microalga animada que ' + mood);
}

function measureAlga() {
  const art = $('alga-wrap'), pre = $('alga');
  if (!art) return;
  const size = parseFloat(getComputedStyle(pre).fontSize) || 10, charW = size * 0.6, lineH = size * 1.2;
  const rows = Math.max(14, Math.min(60, Math.floor((art.clientHeight - 32) / lineH)));
  const cols = Math.max(30, Math.min(Math.floor(art.clientWidth / charW) - 4, Math.round(rows * 2.1)));
  algaSize = { cols, rows: Math.min(rows, Math.floor(cols / 1.8)) };
}

function drawAscii(states) {
  const c = M.counts(visible().map(d => states.get(d._id)));
  const energy = c.ok ? 1 : c.late ? 0.45 : 0.1;
  $('alga').textContent = M.alga(reduce ? 1.7 : performance.now() / 1000, algaSize.cols, algaSize.rows, energy, false);
}

// ---------- Red de sensores (SVG) ----------
const NET = { W: 420, H: 156, gwW: 150, gwH: 40, gwY: 4, nodeY: 98, r: 16, nameY: 132, ageY: 147, flight: 1300, row: 6, upper: 84, lower: 122, small: 14 };
let net = null, packetFrame = 0;
const packets = new Map(), launched = new Map();

function svgText(cls, x, y, text) {
  const node = M.svg('text', { class: cls, x, y });
  node.textContent = text;
  return node;
}

function shortName(text, chars) {
  if (text.length <= chars) return text;
  const words = text.split(' '), tail = words.length > 1 && words.at(-1).length <= 4 ? words.at(-1) : '';
  return tail ? text.slice(0, Math.max(1, chars - tail.length - 2)).trimEnd() + '… ' + tail : text.slice(0, chars - 1).trimEnd() + '…';
}

function buildNet() {
  const list = visible(), n = list.length, cx = NET.W / 2, two = n > NET.row;
  const spacing = two ? (NET.W - 48) / (n - 1) : n > 1 ? Math.min(84, (NET.W - 56) / (n - 1)) : 0;
  const chars = Math.max(4, Math.floor(((spacing || 150) - 10) / 6.2));
  const svg = $('net');
  svg.setAttribute('viewBox', '0 0 ' + NET.W + ' ' + NET.H);
  const links = M.svg('g', { class: 'net-links' }), nodes = M.svg('g'), flying = M.svg('g', { class: 'net-packets' });
  const gw = M.svg('g', { class: 'net-gw' }), left = cx - NET.gwW / 2, mid = NET.gwY + NET.gwH / 2;
  gw.append(
    M.svg('rect', { class: 'net-gw-box', x: left, y: NET.gwY, width: NET.gwW, height: NET.gwH, rx: NET.gwH / 2 }),
    M.svg('circle', { class: 'net-gw-ring', cx: left + 22, cy: mid, r: 9 }),
    M.svg('circle', { class: 'net-gw-dot', cx: left + 22, cy: mid, r: 4 }),
    svgText('net-gw-kind', left + 40, mid - 4, modoServidor === 'central' ? 'CENTRAL' : 'GATEWAY'),
    svgText('net-gw-name', left + 40, mid + 11, fit(gatewayLabel || 'atlas', 15).trim()));
  const parts = new Map();
  list.forEach((d, k) => {
    const y = two ? (k % 2 ? NET.lower : NET.upper) : NET.nodeY, r = two ? NET.small : NET.r;
    const x = +(cx + (k - (n - 1) / 2) * spacing).toFixed(1), top = y - r, from = NET.gwY + NET.gwH - 2;
    const start = +(cx + (x - cx) * 0.16).toFixed(1);
    const link = M.svg('path', { class: 'net-link', d: `M${start} ${from} C${start} ${from + 30} ${x} ${top - 28} ${x} ${top}` });
    links.append(link);
    const g = M.svg('g', { class: 'net-node' }), title = M.svg('title');
    const lbl = shortName(M.name(d), chars);
    const age = svgText('net-age', x, two ? y + r + 12 : NET.ageY, '');
    g.append(title,
      M.svg('circle', { class: 'net-halo', cx: x, cy: y, r: r + 7 }),
      M.svg('circle', { class: 'net-dot', cx: x, cy: y, r }),
      svgText('net-num', x, y + 4.5, String(d.num)));
    if (!two) g.append(svgText('net-name', x, NET.nameY, lbl));
    g.append(age);
    nodes.append(g);
    const packet = M.svg('circle', { class: 'net-packet', r: 4.5, cx: x, cy: top, opacity: 0 });
    flying.append(packet);
    parts.set(d._id, { g, link, title, age, packet, length: 0 });
  });
  if (!n) gw.append(svgText('net-empty', cx, NET.nodeY, devices.length ? 'Elige nodos con el buscador' : 'Esperando el primer módulo'));
  svg.replaceChildren(links, gw, nodes, flying);
  for (const p of parts.values()) p.length = p.link.getTotalLength();
  net = { signature: netSignature(), gw, parts };
}

function netSignature() {
  return modoServidor + '|' + gatewayLabel + '|' + visible().map(d => d._id + ':' + d.num + ':' + M.name(d)).join(',');
}

function renderNet(states) {
  if (!net || net.signature !== netSignature()) buildNet();
  const now = performance.now();
  for (const [id, p] of net.parts) {
    const d = devices.find(x => x._id === id), st = states.get(id);
    if (!d || !st) continue;
    p.g.setAttribute('data-state', st.state);
    p.link.setAttribute('data-state', st.state);
    p.age.textContent = st.age == null ? 'sin señal' : M.ageText(st.age);
    p.title.textContent = d.num + ' · ' + M.name(d) + ' · ' + M.STATES[st.state].toLowerCase() + (st.age == null ? '' : ', hace ' + M.ageText(st.age));
    const arrived = arrivals.get(id);
    p.g.classList.toggle('fresh', now - (arrived ?? -1e9) < 1800);
    if (arrived && arrived !== launched.get(id)) {
      launched.set(id, arrived);
      if (!reduce && !document.hidden) { packets.set(id, now); if (!packetFrame) packetFrame = requestAnimationFrame(flyPackets); }
    }
  }
}

function flyPackets(now) {
  packetFrame = 0;
  for (const [id, start] of packets) {
    const p = net?.parts.get(id), t = (now - start) / NET.flight;
    if (!p || t >= 1) {
      packets.delete(id);
      if (p) {
        p.packet.setAttribute('opacity', 0);
        net.gw.classList.remove('hit');
        net.gw.getBoundingClientRect();
        net.gw.classList.add('hit');
      }
      continue;
    }
    const e = t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const point = p.link.getPointAtLength(p.length * (1 - e));
    p.packet.setAttribute('cx', point.x.toFixed(1));
    p.packet.setAttribute('cy', point.y.toFixed(1));
    p.packet.setAttribute('opacity', Math.min(1, t * 8, (1 - t) * 8).toFixed(2));
  }
  if (packets.size) packetFrame = requestAnimationFrame(flyPackets);
}

function renderPh(states) {
  const marks = [];
  for (const d of visible()) {
    const st = states.get(d._id), m = d.ultima?.mediciones?.ph;
    if (M.esInvalida(m) || st.state === 'stale' || st.state === 'waiting') continue;
    marks.push({ num: d.num, name: M.name(d), value: m.valor, state: st.state });
  }
  const signature = marks.map(m => m.num + ':' + m.value + ':' + m.state).join('|') + '@' + $('ph-marks').parentElement.clientHeight;
  if (signature === marksSignature) return;
  marksSignature = signature;
  const values = marks.map(m => m.value);
  const lo = Math.min(6, ...values.map(Math.floor)), hi = Math.max(9, ...values.map(Math.ceil)), span = hi - lo;
  const step = span > 4 ? 2 : 1, ticks = [];
  for (let v = hi; v >= lo; v -= step) {
    const tick = M.el('span', 'ph-tick', String(v));
    tick.style.top = ((hi - v) / span * 100) + '%';
    ticks.push(tick);
  }
  $('ph-ticks').replaceChildren(...ticks);
  const height = $('ph-marks').parentElement.clientHeight || 120, sorted = [...marks].sort((a, b) => b.value - a.value);
  const many = sorted.length > 5, tops = sorted.map(m => (hi - m.value) / span * height);
  if (!many) {
    for (let i = 1; i < tops.length; i++) tops[i] = Math.max(tops[i], tops[i - 1] + 24);
    for (let i = tops.length - 1; i >= 0; i--) tops[i] = Math.max(0, Math.min(tops[i], i === tops.length - 1 ? height : tops[i + 1] - 24));
  }
  $('ph-marks').replaceChildren(...sorted.map((m, i) => {
    const edge = i === 0 || i === sorted.length - 1, mark = M.el('div', many && !edge ? 'ph-mark ph-dot' : 'ph-mark');
    mark.dataset.state = m.state;
    mark.style.top = tops[i] + 'px';
    mark.title = 'Nodo ' + m.num + ' · ' + M.number(m.value, 2);
    mark.append(M.el('span', '', String(m.num)), M.el('span', '', M.number(m.value, 2)));
    return mark;
  }));
  $('ph-list').replaceChildren(...sorted.map(m => {
    const item = M.el('li');
    item.dataset.state = m.state;
    item.append(M.el('span', 'mini-num', String(m.num)), M.el('span', 'ph-name', m.name), M.el('strong', '', M.number(m.value, 2)));
    if (m.state === 'late') item.append(M.el('em', '', 'atrasado'));
    return item;
  }));
  const list = $('ph-list'), items = [...list.children], overflows = () => list.scrollHeight > list.clientHeight + 1;
  if (overflows()) {
    const more = M.el('li', 'ph-more');
    list.append(more);
    let shown = items.length;
    do { items[--shown].hidden = true; more.textContent = 'y ' + (items.length - shown) + ' más en la escala'; } while (shown > 1 && overflows());
  }
  $('ph-range').textContent = !values.length ? '—' : values.length === 1 ? M.number(values[0], 2)
    : M.number(Math.min(...values), 2) + '–' + M.number(Math.max(...values), 2);
  $('ph-caption').textContent = values.length ? 'Última lectura de ' + values.length + (values.length === 1 ? ' nodo en pantalla' : ' nodos en pantalla') + ' con pH reciente' : 'Ningún nodo en pantalla con pH reciente';
  $('ph-scale').setAttribute('aria-label', 'Escala de pH de ' + lo + ' a ' + hi + (marks.length ? ': ' + marks.map(m => 'nodo ' + m.num + ' en ' + M.number(m.value, 2)).join(', ') : ', sin lecturas'));
}

function renderLog(states) {
  const shown = new Set(visible().map(d => d._id));
  const alerts = visible()
    .map(d => [d, states.get(d._id)])
    .filter(([, st]) => st.state === 'late' || st.state === 'stale')
    .map(([d, st]) => (st.state === 'late' ? '!! ' : '?? ') + fit(M.name(d), 18) + (st.state === 'late' ? 'atrasado' : 'sin datos') + ' · hace ' + M.ageText(st.age));
  const lines = log.filter(l => shown.has(l.id)).map(l => l.text);
  $('log').textContent = alerts.concat(lines).join('\n') || 'Esperando lecturas…';
}

// ---------- Nodos ----------
function buildCard() {
  const root = M.el('article', 'node-card');
  const head = M.el('div', 'node-head'), ident = M.el('div', 'node-id'), titles = M.el('div', 'node-titles');
  const num = M.el('span', 'node-num'), kind = M.el('span', 'node-kind'), name = M.el('h2', 'node-name'), place = M.el('span', 'node-place');
  num.setAttribute('aria-hidden', 'true');
  titles.append(kind, name, place);
  ident.append(num, titles);
  const ring = M.el('div', 'ring');
  ring.setAttribute('role', 'img');
  const svg = M.svg('svg', { viewBox: '0 0 64 64', width: 64, height: 64, 'aria-hidden': 'true' });
  const progress = M.svg('circle', { class: 'ring-progress', cx: 32, cy: 32, r: 27, 'stroke-dasharray': '0 ' + RING.toFixed(1) });
  svg.append(M.svg('circle', { class: 'ring-track', cx: 32, cy: 32, r: 27 }), progress);
  const ringText = M.el('span', 'ring-text');
  ringText.setAttribute('aria-hidden', 'true');
  ring.append(svg, ringText);
  head.append(ident, ring);
  const metrics = M.el('div', 'metrics');
  const tags = M.el('div', 'node-tags'), pill = M.el('span', 'state-pill'), pillText = M.el('span');
  pill.append(M.el('span', 'state-dot'), pillText);
  const ctx = M.el('span', 'tag'), quality = M.el('span', 'tag'), hour = M.el('span', 'tag'), diag = M.el('span', 'tag');
  tags.append(pill, ctx, quality, hour, diag);
  const foot = M.el('div', 'node-foot'), meta = M.el('div', 'node-meta'), age = M.el('span', 'node-age'), ids = M.el('span', 'node-ids');
  meta.append(age, ids);
  const actions = M.el('div', 'node-actions');
  const medir = M.el('button', 'pill-button', 'Medir');
  medir.type = 'button';
  const history = M.el('a', 'pill-button', 'Historial');
  const edit = M.el('button', 'pill-button', 'Configurar');
  edit.type = 'button';
  actions.append(medir, history, edit);
  foot.append(meta, actions);
  root.append(head, metrics, tags, foot);
  return { root, num, kind, name, place, ring, progress, ringText, metrics, pillText, ctx, quality, hour, diag, age, ids, medir, history, edit, keys: null, tiles: new Map() };
}

function fillCard(c, d) {
  c.device = d;
  c.num.textContent = d.num;
  c.kind.textContent = M.source(d);
  c.name.textContent = M.name(d);
  c.place.textContent = d.ubicacion || 'Ubicación sin asignar';
  c.ids.textContent = d.gateway_id + ' · ' + d.nodo;
  c.history.href = '/historial?nodo=' + encodeURIComponent(d._id);
  c.history.setAttribute('aria-label', 'Historial de ' + M.name(d));
  c.edit.onclick = () => openEditor(d);
  c.edit.setAttribute('aria-label', 'Configurar ' + M.name(d));
  c.medir.hidden = modoServidor === 'central' || d.gateway_id !== gatewayLabel;
  c.medir.onclick = async () => {
    c.medir.disabled = true;
    c.medir.textContent = 'Enviando…';
    try {
      await M.json('/api/v1/nodos/' + encodeURIComponent(d.gateway_id) + '/' + encodeURIComponent(d.nodo) + '/orden', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'medir_ahora' }),
      });
      c.medir.textContent = 'Orden enviada';
    } catch (e) {
      c.medir.textContent = 'Error';
    }
    setTimeout(() => { c.medir.disabled = false; c.medir.textContent = 'Medir'; }, 2500);
  };
  const measurements = Object.fromEntries(M.readings(d.ultima?.mediciones));
  c.ctx.textContent = M.context(d.ultima?.contexto || d.contexto);
  const vals = Object.values(measurements);
  const errs = vals.map(m => m.error).filter(Boolean);
  c.quality.textContent = !vals.length ? 'Sin mediciones'
    : vals.every(m => m.calidad === 'valida') ? 'Calidad válida'
    : vals.some(m => m.calidad === 'invalida') ? 'Lecturas inválidas'
    : vals.some(m => m.calidad === 'sospechosa') ? 'Sospechosa' + (errs.length ? ' · ' + errs[0] : '')
    : 'Sin calibrar';
  const rows = sparks.get(d._id)?.rows;
  const coverage = hourCoverage(rows);
  c.hour.hidden = !coverage;
  if (coverage) c.hour.textContent = 'Hora en curso: ' + coverage.count + ' de ' + coverage.gone + ' min';
  const rssi = d.ultima?.estado_conexion?.rssi_dbm ?? d.ultima?.diagnostico?.rssi_dbm;
  const cola = d.ultima?.diagnostico?.cola_pendiente;
  const diagParts = [];
  if (rssi != null) diagParts.push(rssi + ' dBm');
  if (cola != null && cola > 0) diagParts.push('cola ' + cola + ' h');
  c.diag.hidden = !diagParts.length;
  c.diag.textContent = diagParts.join(' · ');
  const keys = Object.keys(measurements).join(',');
  if (keys !== c.keys) {
    c.keys = keys;
    forgetCharts(c);
    if (!keys) c.metrics.replaceChildren(M.el('p', 'spark-empty', 'Sin mediciones todavía'));
    else c.metrics.replaceChildren(...Object.keys(measurements).map(k => {
      const tile = M.el('div', 'metric'), top = M.el('div', 'metric-top'), name = M.el('div');
      tile.dataset.sensor = M.short(k);
      const value = M.el('span', 'metric-value'), range = M.el('span', 'metric-range'), view = chartView(d._id + '|' + k, true), wait = M.el('span', 'spark-empty');
      name.append(M.el('span', 'metric-label', M.label(k)), value);
      top.append(name, range);
      view.plot.append(wait);
      tile.append(top, view.plot);
      c.tiles.set(k, { value, range, view, wait });
      return tile;
    }));
  }
  for (const [k, m] of Object.entries(measurements)) {
    const tile = c.tiles.get(k);
    if (M.esInvalida(m)) tile.value.replaceChildren(M.el('span', 'invalid', 'Sin lectura válida'));
    else tile.value.replaceChildren(M.el('strong', '', M.number(m.valor, M.decimals(k))), M.el('span', '', m.unidad || ''));
    const r = range24(rows, k), trend = (rows || []).filter(row => row.mediciones?.[k]);
    tile.range.textContent = r ? 'Últimas 24 h: ' + M.number(r.min, M.decimals(k)) + ' – ' + M.number(r.max, M.decimals(k)) + (m.unidad && m.unidad !== 'pH' ? ' ' + m.unidad : '') : '';
    tile.wait.textContent = !rows ? 'Cargando tendencia…' : trend.length ? '' : 'Sin datos en las últimas 24 h';
    tile.wait.hidden = !!trend.length;
    if (trend.length) {
      const end = Date.now();
      setChart(tile.view, [{ index: 0, name: M.name(d), records: trend }], k, null, 'hora', true, { start: (Math.floor(end / HOUR) - 23) * HOUR, end });
      drawChart(tile.view);
    }
  }
}

function forgetCharts(c) {
  for (const t of c.tiles.values()) chartObserver?.unobserve(t.view.plot);
  c.tiles.clear();
}

function setColumns() {
  const box = $('devices'), count = visible().length;
  let cols = count <= 1 ? 1 : count <= 4 ? count : count <= 6 ? 3 : 5;
  cols = Math.max(1, Math.min(cols, Math.floor((box.clientWidth || window.innerWidth) / (count > 6 ? 230 : 300))));
  box.style.setProperty('--cols', String(cols));
  box.dataset.compact = String(count > 6);
}

function renderCards() {
  const list = visible(), box = $('devices'), ids = new Set(list.map(d => d._id));
  for (const [id, c] of cards) if (!ids.has(id)) { forgetCharts(c); c.root.remove(); cards.delete(id); }
  list.forEach((d, i) => {
    let c = cards.get(d._id);
    if (!c) { c = buildCard(); cards.set(d._id, c); }
    fillCard(c, d);
    if (box.children[i] !== c.root) box.insertBefore(c.root, box.children[i] || null);
  });
  setColumns();
  $('empty').hidden = devices.length > 0;
  $('none-visible').hidden = !(devices.length && !list.length);
}

function updateCards(states) {
  const now = performance.now();
  for (const c of cards.values()) {
    const st = states.get(c.device._id);
    if (!st) continue;
    const r = M.ring(st);
    c.root.dataset.state = st.state;
    c.progress.setAttribute('stroke-dasharray', (r.progress * RING).toFixed(1) + ' ' + RING.toFixed(1));
    c.ringText.textContent = r.text;
    c.ring.setAttribute('aria-label', r.aria);
    c.pillText.textContent = M.STATES[st.state];
    const every = c.device.intervalo_esperado_seg ? 'se espera cada ' + c.device.intervalo_esperado_seg + ' s' : 'intervalo sin configurar';
    c.age.textContent = (st.age == null ? 'Sin lecturas todavía' : 'Última señal hace ' + M.ageText(st.age)) + ' · ' + every;
    c.root.classList.toggle('fresh', now - (arrivals.get(c.device._id) ?? -1e9) < 1800);
  }
}

function range24(rows, key) {
  const stats = (rows || []).map(r => r.resumen?.[key]).filter(s => s && typeof s.minimo === 'number');
  return stats.length ? { min: Math.min(...stats.map(s => s.minimo)), max: Math.max(...stats.map(s => s.maximo)) } : null;
}

function hourCoverage(rows) {
  if (!rows) return null;
  const hourStart = Math.floor(Date.now() / 3600000) * 3600000;
  const count = Math.min(60, rows.filter(r => Date.parse(r.timestamp) === hourStart).reduce((s, r) => s + (r.total_muestras || 0), 0));
  return { count, gone: Math.min(60, Math.floor((Date.now() - hourStart) / 60000) + 1) };
}

async function fetchSpark(d) {
  const now = Date.now(), previous = sparks.get(d._id) || {};
  sparks.set(d._id, Object.assign({}, previous, { loading: true }));
  const start = new Date((Math.floor(now / 3600000) - 23) * 3600000).toISOString(), end = new Date(now + 1000).toISOString();
  try {
    const p = new URLSearchParams({ gateway: d.gateway_id, nodo: d.nodo, inicio: start, fin: end, resolucion: 'hora', modo: 'resumen' });
    const data = await M.json('/api/v1/historial?' + p);
    sparks.set(d._id, { at: Date.now(), rows: data.registros });
  } catch (e) {
    sparks.set(d._id, { at: Date.now() - SPARK_REFRESH + 60000, rows: previous.rows || [] });
  }
}

async function loadSparks() {
  const now = Date.now();
  const due = visible().filter(d => d.ultima && !sparks.get(d._id)?.loading && !(sparks.get(d._id)?.at > now - SPARK_REFRESH));
  if (!due.length) return;
  await Promise.all(due.map(fetchSpark));
  for (const c of cards.values()) fillCard(c, c.device);
  if (lastData) saveSnapshot(lastData);
}

// ---------- Cada segundo ----------
function tick() {
  const states = statesNow();
  if ($('chips')) updateChips(states);
  finder?.refresh();
  if (PAGE === 'nodos') updateCards(states);
  if (PAGE === 'vivo') {
    updateStrip(states);
    renderHero(states);
    renderNet(states);
    renderPh(states);
    renderLog(states);
    if (reduce || document.hidden) drawAscii(states);
  }
}

// ---------- Historial ----------
function dateChile(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: M.TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function midnightChile(day) {
  const [y, m, d] = day.split('-').map(Number);
  let t = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: M.TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
    const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
    t += Date.UTC(y, m - 1, d) - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  }
  return new Date(t).toISOString();
}

const COMPARE_KEY = 'microalgas.compararV2', MAX_COMPARE = 4;
const compared = () => (compareIds || []).map(id => devices.find(d => d._id === id)).filter(Boolean);

function initialCompare() {
  const known = id => devices.some(d => d._id === id);
  if (requestedDevice) { const id = requestedDevice; requestedDevice = null; if (known(id)) return [id]; }
  try {
    const saved = JSON.parse(sessionStorage.getItem(COMPARE_KEY) || 'null');
    if (Array.isArray(saved) && saved.some(known)) return saved.filter(known).slice(0, MAX_COMPARE);
  } catch (e) { /* Usar nodos en pantalla */ }
  const screen = M.onScreen(devices, M.loadShown()).map(d => d._id);
  return screen.length ? screen.slice(0, MAX_COMPARE) : devices.slice(0, 1).map(d => d._id);
}

function setCompare(ids) {
  compareIds = ids.slice(0, MAX_COMPARE);
  try { sessionStorage.setItem(COMPARE_KEY, JSON.stringify(compareIds)); } catch (e) { /* Solo pestaña */ }
  renderModules();
  loadHistory();
}

function swatch(index) {
  const sw = M.el('i', 'swatch s' + index);
  sw.setAttribute('aria-hidden', 'true');
  return sw;
}

function renderModules() {
  if (compareIds === null) { if (!devices.length) return; compareIds = initialCompare(); }
  const list = compared(), signature = list.map(d => d._id + '|' + M.name(d)).join(',');
  if (signature === modulesSignature) return;
  modulesSignature = signature;
  $('modules').replaceChildren(...list.map((d, i) => {
    const chip = M.el('span', 'module-chip'), remove = M.el('button', 'module-x');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Quitar ' + M.name(d) + ' del gráfico');
    remove.append(crossIcon());
    remove.onclick = () => setCompare(compareIds.filter(id => id !== d._id));
    chip.append(swatch(i), M.el('span', 'module-name', M.name(d)), remove);
    return chip;
  }));
  if (!list.length) $('modules').append(M.el('span', 'modules-empty', 'Ningún módulo'));
  $('modules-add').textContent = list.length >= MAX_COMPARE ? 'Cambiar' : '+ Añadir';
}

const picked = name => document.querySelector('input[name="' + name + '"]:checked')?.value;

function historyRange() {
  if (!$('start').value || !$('end').value) return null;
  const endDay = new Date($('end').value + 'T12:00:00Z');
  endDay.setUTCDate(endDay.getUTCDate() + 1);
  return { start: midnightChile($('start').value), end: midnightChile(endDay.toISOString().slice(0, 10)) };
}

function params(device, range) {
  const p = new URLSearchParams({
    gateway: device.gateway_id,
    nodo: device.nodo,
    inicio: range.start,
    fin: range.end,
    resolucion: picked('resolution'),
    modo: picked('mode'),
  });
  if ($('context').value) p.set('contexto', $('context').value);
  return p;
}

// ---------- Gráficos del historial ----------
const chartViews = new Map();
const tipDay = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, weekday: 'short', day: 'numeric', month: 'short' });
const tickDay = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, day: 'numeric', month: 'short' });
const hourMinute = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const hourParts = new Intl.DateTimeFormat('en-GB', { timeZone: M.TZ, hour: '2-digit', hourCycle: 'h23' });
const chartObserver = window.ResizeObserver ? new ResizeObserver(entries => { for (const e of entries) if (e.target.view) drawChart(e.target.view); }) : null;
const HOUR = 3600000, MINUTE = 60000;

function chartView(key, compact) {
  const card = M.el('section', 'chart'), head = M.el('div', 'chart-head'), titles = M.el('div', 'chart-titles');
  const title = M.el('h3', 'chart-title'), ctx = M.el('span', 'tag'), stats = M.el('dl', 'chart-stats');
  titles.append(title, ctx);
  head.append(titles, stats);
  const plot = M.el('div', 'chart-plot'), svg = M.svg('svg', { class: 'chart-svg', role: 'img' }), tip = M.el('div', 'chart-tip');
  plot.tabIndex = 0;
  tip.hidden = true;
  tip.setAttribute('aria-live', 'polite');
  plot.append(svg, tip);
  const foot = M.el('div', 'chart-foot'), legend = M.el('div', 'chart-legend'), span = M.el('span', 'chart-span');
  foot.append(legend, span);
  card.append(head, plot, foot);
  const view = { key, compact: !!compact, card, title, ctx, stats, plot, svg, tip, legend, span, series: [], points: [], xs: [], hover: null };
  plot.view = view;
  plot.addEventListener('pointermove', e => {
    if (!view.xs.length) return;
    const x = e.clientX - plot.getBoundingClientRect().left;
    let lo = 0, hi = view.xs.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (view.xs[mid] < x) lo = mid; else hi = mid; }
    setHover(view, Math.abs(view.xs[lo] - x) <= Math.abs(view.xs[hi] - x) ? lo : hi);
  });
  plot.addEventListener('pointerleave', () => setHover(view, null));
  plot.addEventListener('blur', () => setHover(view, null));
  plot.addEventListener('keydown', e => {
    const last = (view.points?.length || 0) - 1, at = view.hover == null ? null : view.points.indexOf(view.hover);
    const next = { ArrowLeft: at == null ? last : Math.max(0, at - 1), ArrowRight: at == null ? last : Math.min(last, at + 1), Home: 0, End: last }[e.key];
    if (next === undefined || last < 0) return;
    e.preventDefault();
    setHover(view, next);
  });
  chartObserver?.observe(plot);
  return view;
}

function setChart(view, series, sensor, context, resolution, summary, range) {
  const hourly = resolution === 'hora';
  view.series = series.map(s => ({
    index: s.index,
    name: s.name,
    rows: s.records
      .filter(r => (context == null || r.contexto === context) && r.mediciones?.[sensor] && r.mediciones[sensor].valor != null)
      .map(r => {
        const m = r.mediciones[sensor], st = r.resumen?.[sensor], t = Date.parse(r.timestamp);
        return { t, x: hourly ? t + HOUR / 2 : t, v: m.valor, min: st?.minimo, max: st?.maximo, count: hourly ? (st?.conteo ?? 0) : 1, closed: r.cerrada !== false };
      }),
  })).filter(s => s.rows.length);
  const multi = view.series.length > 1, all = view.series.flatMap(s => s.rows);
  Object.assign(view, { sensor, context, hourly, summary, multi, band: !multi && hourly && summary && all.some(r => r.min != null) });
  view.points = [...new Set(all.map(r => r.t))].sort((a, b) => a - b);
  view.unit = series.flatMap(s => s.records).find(r => r.mediciones?.[sensor])?.mediciones[sensor].unidad || '';
  const last = Math.max(...all.map(r => r.x));
  view.t0 = range.start;
  view.t1 = Math.max(Math.min(range.end, Date.now()), last + (hourly ? HOUR / 2 : MINUTE));
  const digits = M.decimals(sensor), unit = view.unit && view.unit !== 'pH' ? ' ' + view.unit : '';
  const lows = all.map(r => r.min ?? r.v), highs = all.map(r => r.max ?? r.v);
  view.title.textContent = M.label(sensor);
  view.ctx.textContent = context == null ? 'Todos los contextos' : CONTEXT_LABELS[context] || context;
  view.card.classList.toggle('multi', multi);
  if (!multi) {
    const rows = view.series[0].rows, values = rows.map(r => r.v);
    const weights = rows.map(r => hourly && summary ? r.count || 1 : 1), total = weights.reduce((a, b) => a + b, 0);
    const mean = rows.reduce((a, r, i) => a + r.v * weights[i], 0) / total;
    const stat = (n, value) => [M.el('dt', '', n), M.el('dd', '', M.number(value, digits) + unit)];
    view.stats.replaceChildren(...stat('Última', values.at(-1)), ...stat('Mín', Math.min(...lows)), ...stat('Máx', Math.max(...highs)), ...stat(summary && hourly ? 'Promedio' : 'Media', mean));
  } else {
    view.stats.replaceChildren(...view.series.flatMap(s => {
      const name = M.el('dt');
      name.append(swatch(s.index), M.el('span', '', s.name));
      return [name, M.el('dd', '', M.number(s.rows.at(-1).v, digits) + unit)];
    }));
  }
  const legend = [['line', hourly ? (summary ? 'promedio por hora' : 'lectura puntual de cada hora') : 'lectura por minuto']];
  if (view.band) legend.push(['band', 'mínimo a máximo de la hora']);
  if (multi) legend.push(['shared', 'misma escala para todos']);
  view.legend.replaceChildren(...legend.map(([cls, text]) => { const item = M.el('span'); item.append(M.el('i', cls), text); return item; }));
  view.span.textContent = dateTime.format(new Date(view.points[0])) + ' → ' + dateTime.format(new Date(view.points.at(-1)));
  const who = multi ? ' de ' + view.series.length + ' módulos (' + view.series.map(s => s.name).join(', ') + ')' : '';
  view.svg.setAttribute('aria-label', M.label(sensor) + who + ', ' + view.ctx.textContent.toLowerCase() + ': ' + view.points.length + (hourly ? ' horas' : ' minutos') +
    ' con datos, entre ' + M.number(Math.min(...lows), digits) + ' y ' + M.number(Math.max(...highs), digits) + unit + '. Los huecos son intervalos sin señal.');
  view.plot.setAttribute('aria-label', 'Gráfico de ' + M.label(sensor) + who + '. Usa las flechas para recorrer los valores.');
}

function niceTicks(lo, hi, count) {
  if (hi - lo < 1e-9) { const pad = Math.abs(hi) * 0.02 || 0.5; lo -= pad; hi += pad; }
  const raw = (hi - lo) / count, power = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(f => f * power).find(s => s >= raw);
  const first = Math.floor(lo / step + 1e-9) * step, last = Math.ceil(hi / step - 1e-9) * step;
  const ticks = [];
  for (let v = first; v <= last + step / 2; v += step) ticks.push(+v.toFixed(10));
  const digits = Math.max(0, (String(+step.toPrecision(6)).split('.')[1] || '').length);
  return { ticks, lo: first, hi: last, digits };
}

function timeTicks(t0, t1, fit) {
  const steps = [10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080];
  const step = steps.find(s => (t1 - t0) / (s * MINUTE) <= fit) || 10080;
  const ticks = [];
  if (step <= 60) {
    for (let t = Math.ceil(t0 / (step * MINUTE)) * step * MINUTE; t <= t1; t += step * MINUTE) ticks.push(t);
  } else {
    let day = 0;
    for (let t = Math.ceil(t0 / HOUR) * HOUR; t <= t1; t += HOUR) {
      const hour = +hourParts.format(t) % 24;
      if (step < 1440 ? hour % (step / 60) === 0 : hour === 0 && day++ % (step / 1440) === 0) ticks.push(t);
    }
  }
  return { ticks, daily: step >= 1440 };
}

function drawChart(view) {
  const W = view.plot.clientWidth, H = view.plot.clientHeight, all = view.series.flatMap(s => s.rows);
  if (!W || !H || !all.length) return;
  const small = view.compact, pad = small ? { l: 40, r: 6, t: 8, b: 22 } : { l: 48, r: 14, t: 12, b: 40 }, iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  const y = niceTicks(Math.min(...all.map(r => view.band ? r.min ?? r.v : r.v)), Math.max(...all.map(r => view.band ? r.max ?? r.v : r.v)), Math.max(2, Math.min(6, Math.floor(ih / (small ? 30 : 46)))));
  const X = t => pad.l + iw * (t - view.t0) / (view.t1 - view.t0), Y = v => pad.t + ih * (1 - (v - y.lo) / (y.hi - y.lo));
  const svg = view.svg, parts = [];
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  const grid = M.svg('g', { class: 'chart-grid' }), labels = M.svg('g', { class: 'chart-axis' });
  for (const v of y.ticks) {
    const py = Y(v).toFixed(1);
    grid.append(M.svg('line', { x1: pad.l, x2: W - pad.r, y1: py, y2: py }));
    labels.append(svgText('chart-ylabel', pad.l - (small ? 7 : 10), +py + 4, M.number(v, y.digits)));
  }
  const x = timeTicks(view.t0, view.t1, Math.max(2, Math.floor(iw / (small ? 56 : 78))));
  let previousDay = null;
  for (const t of x.ticks) {
    const px = X(t).toFixed(1), day = dateChile(new Date(t)), newDay = day !== previousDay;
    const midnight = !x.daily && +hourParts.format(t) % 24 === 0 && hourMinute.format(t).endsWith('00');
    grid.append(M.svg('line', { class: midnight ? 'day' : '', x1: px, x2: px, y1: pad.t, y2: pad.t + ih }));
    const anchor = +px < pad.l + 20 ? 'start' : +px > W - pad.r - 20 ? 'end' : 'middle';
    const label = svgText('chart-xlabel', px, H - pad.b + (small ? 15 : 19), x.daily ? tickDay.format(t) : hourMinute.format(t));
    label.setAttribute('text-anchor', anchor);
    labels.append(label);
    if (!small && !x.daily && newDay && (midnight || previousDay === null)) {
      const dayLabel = svgText('chart-xday', px, H - pad.b + 33, tickDay.format(t));
      dayLabel.setAttribute('text-anchor', anchor);
      labels.append(dayLabel);
    }
    previousDay = day;
  }
  grid.append(M.svg('line', { class: 'base', x1: pad.l, x2: W - pad.r, y1: pad.t + ih, y2: pad.t + ih }));
  parts.push(grid, labels);
  const gap = (view.hourly ? HOUR : MINUTE) * 1.1, lines = [], dots = M.svg('g', { class: 'chart-dots' });
  for (const s of view.series) {
    const rows = s.rows;
    let line = '', band = '', top = [], bottom = [], prev = null;
    const flush = () => { if (top.length > 1) band += 'M' + top.join(' L') + ' L' + bottom.reverse().join(' L') + ' Z '; top = []; bottom = []; };
    rows.forEach(r => {
      const px = X(r.x), joined = prev !== null && r.t - prev <= gap;
      if (!joined) flush();
      line += (joined ? ' L' : ' M') + px.toFixed(1) + ' ' + Y(r.v).toFixed(1);
      if (view.band && r.min != null) { top.push(px.toFixed(1) + ' ' + Y(r.max).toFixed(1)); bottom.push(px.toFixed(1) + ' ' + Y(r.min).toFixed(1)); }
      prev = r.t;
    });
    flush();
    if (band) parts.push(M.svg('path', { class: 'chart-band', d: band.trim() }));
    lines.push(M.svg('path', { class: 'chart-line s' + s.index, d: line.trim() }));
    rows.forEach((r, i) => {
      const alone = (i === 0 || r.t - rows[i - 1].t > gap) && (i === rows.length - 1 || rows[i + 1].t - r.t > gap);
      if (alone || iw / rows.length > (small ? 14 : 9)) dots.append(M.svg('circle', { class: 's' + s.index, cx: X(r.x).toFixed(1), cy: Y(r.v).toFixed(1), r: alone ? 3 : 2.2 }));
    });
  }
  parts.push(...lines, dots);
  view.xs = view.points.map(t => X(view.hourly ? t + HOUR / 2 : t));
  view.cross = M.svg('line', { class: 'chart-cross', y1: pad.t, y2: pad.t + ih, visibility: 'hidden' });
  view.marks = view.series.map(s => M.svg('circle', { class: 'chart-mark s' + s.index, r: 5, visibility: 'hidden' }));
  view.Y = Y;
  parts.push(view.cross, ...view.marks);
  svg.replaceChildren(...parts);
  setHover(view, view.hover == null ? null : view.points.indexOf(view.hover));
}

function setHover(view, index) {
  const t = index == null || index < 0 ? null : view.points[index];
  view.hover = t;
  const hide = () => { view.tip.hidden = true; view.cross?.setAttribute('visibility', 'hidden'); for (const m of view.marks || []) m.setAttribute('visibility', 'hidden'); };
  if (t == null || !view.cross) { hide(); return; }
  const px = view.xs[index], digits = M.decimals(view.sensor), unit = view.unit && view.unit !== 'pH' ? ' ' + view.unit : '';
  view.cross.setAttribute('x1', px.toFixed(1));
  view.cross.setAttribute('x2', px.toFixed(1));
  view.cross.setAttribute('visibility', 'visible');
  const found = view.series.map(s => s.rows.find(r => r.t === t));
  const ys = [];
  found.forEach((row, i) => {
    const mark = view.marks[i];
    if (!row) { mark.setAttribute('visibility', 'hidden'); return; }
    const py = view.Y(row.v);
    ys.push(py);
    mark.setAttribute('cx', px.toFixed(1));
    mark.setAttribute('cy', py.toFixed(1));
    mark.setAttribute('visibility', 'visible');
  });
  const day = tipDay.format(t), when = day.charAt(0).toUpperCase() + day.slice(1) + ' · ' + hourMinute.format(t) + (view.hourly ? '–' + hourMinute.format(t + HOUR) : '');
  const kind = view.hourly ? (view.summary ? 'promedio' : 'lectura puntual') : 'lectura';
  const lines = [M.el('div', 'tip-time', when)];
  const pair = (name, text) => { const item = M.el('div', 'tip-row'); item.append(name, M.el('b', '', text)); return item; };
  if (!view.multi) {
    const row = found[0], value = M.el('div', 'tip-value');
    value.append(M.el('strong', '', M.number(row.v, digits)), M.el('span', '', (unit || ' pH').trim() + ' · ' + kind));
    lines.push(value);
    if (row.min != null) lines.push(pair(M.el('span', '', 'Mín – máx'), M.number(row.min, digits) + ' – ' + M.number(row.max, digits) + unit));
    if (view.hourly) lines.push(pair(M.el('span', '', 'Minutos con datos'), row.count + ' de 60'));
    if (view.hourly && !row.closed) lines.push(M.el('div', 'tip-note', 'Hora en curso: puede cambiar'));
  } else {
    lines.push(M.el('div', 'tip-kind', M.label(view.sensor) + ' · ' + kind));
    view.series.forEach((s, i) => {
      const name = M.el('span', 'tip-name');
      name.append(swatch(s.index), s.name);
      lines.push(pair(name, found[i] ? M.number(found[i].v, digits) + unit : 'sin datos'));
    });
    if (view.hourly && found.some(r => r && !r.closed)) lines.push(M.el('div', 'tip-note', 'Hora en curso: puede cambiar'));
  }
  view.tip.replaceChildren(...lines);
  view.tip.hidden = false;
  const W = view.plot.clientWidth, tw = view.tip.offsetWidth, th = view.tip.offsetHeight;
  const py = ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : th / 2;
  view.tip.style.left = (px + 14 + tw > W ? px - 14 - tw : px + 14) + 'px';
  view.tip.style.top = Math.max(0, Math.min(view.plot.clientHeight - th, py - th / 2)) + 'px';
}

function renderTable(sets, resolution) {
  if (sets.length > 1) return renderCompareTable(sets);
  const records = sets[0]?.records || [];
  const sensors = [...new Set(records.flatMap(r => M.readings(r.mediciones).map(([k]) => k)))];
  const head = M.el('tr');
  head.append(M.el('th', '', 'Fecha · Chile'), M.el('th', '', 'Contexto'), ...sensors.map(k => M.el('th', 'num', M.label(k))),
    M.el('th', 'num', resolution === 'hora' ? 'Minutos' : 'Muestra'));
  $('rows-head').replaceChildren(head);
  $('rows').replaceChildren(...records.slice(-200).reverse().map(r => {
    const tr = M.el('tr'), when = M.el('td', 'when', dateTime.format(new Date(r.timestamp)));
    if (resolution === 'hora' && !r.cerrada) when.append(M.el('small', '', 'en curso'));
    const ctx = M.el('td');
    ctx.append(M.el('span', 'tag', CONTEXT_LABELS[r.contexto] || r.contexto));
    tr.append(when, ctx, ...sensors.map(k => {
      const cell = M.el('td', 'num'), m = r.mediciones?.[k], s = r.resumen?.[k];
      if (!m || m.valor == null) { cell.append(M.el('span', 'none', '—')); return cell; }
      cell.append(M.el('strong', '', M.number(m.valor, M.decimals(k)) + (m.unidad && m.unidad !== 'pH' ? ' ' + m.unidad : '')));
      if (s && resolution === 'hora') cell.append(M.el('small', '', M.number(s.minimo, M.decimals(k)) + ' – ' + M.number(s.maximo, M.decimals(k))));
      return cell;
    }));
    const cover = M.el('td', 'num');
    if (resolution === 'hora') {
      cover.append(M.el('strong', r.completa ? '' : 'partial', (r.total_muestras ?? 0) + '/60'));
      if (!r.completa) cover.append(M.el('small', '', 'parcial'));
    } else cover.append(M.el('span', 'none', '1'));
    tr.append(cover);
    return tr;
  }));
}

function renderCompareTable(sets) {
  const head = M.el('tr');
  head.append(M.el('th', '', 'Fecha · Chile'), ...sets.map(set => {
    const th = M.el('th', 'num'), label = M.el('span', 'th-module');
    label.append(swatch(set.index), M.el('span', '', M.name(set.d)));
    th.append(label);
    return th;
  }));
  $('rows-head').replaceChildren(head);
  const byTime = new Map();
  sets.forEach((set, i) => { for (const r of set.records) { const t = Date.parse(r.timestamp); if (!byTime.has(t)) byTime.set(t, []); byTime.get(t)[i] ??= r; } });
  const times = [...byTime.keys()].sort((a, b) => b - a).slice(0, 200);
  $('rows').replaceChildren(...times.map(t => {
    const tr = M.el('tr'), row = byTime.get(t);
    tr.append(M.el('td', 'when', dateTime.format(new Date(t))), ...sets.map((set, i) => {
      const cell = M.el('td', 'num'), readings = row[i] ? M.readings(row[i].mediciones) : [];
      if (!readings.length) { cell.append(M.el('span', 'none', '—')); return cell; }
      const [first, ...rest] = readings;
      const text = ([k, m]) => M.number(m.valor, M.decimals(k)) + (m.unidad && m.unidad !== 'pH' ? ' ' + m.unidad : ' pH');
      cell.append(M.el('strong', '', text(first)), ...rest.map(e => M.el('small', '', text(e))));
      return cell;
    }));
    return tr;
  }));
}

function renderCharts(sets, resolution, range) {
  const box = $('charts'), summary = picked('mode') === 'resumen';
  const records = sets.flatMap(set => set.records);
  const sensors = new Set(records.flatMap(r => M.readings(r.mediciones).map(([k]) => k)));
  const contexts = new Set(records.map(r => r.contexto)), keep = [];
  for (const sensor of sensors) for (const context of contexts) {
    const series = sets.map(set => ({ index: set.index, name: M.name(set.d), records: set.records }))
      .filter(s => s.records.some(r => r.contexto === context && r.mediciones?.[sensor]));
    if (!series.length) continue;
    const key = sensor + '|' + context, view = chartViews.get(key) || chartView(key);
    chartViews.set(key, view);
    setChart(view, series, sensor, context, resolution, summary, range);
    keep.push(view);
  }
  for (const [key, view] of chartViews) if (!keep.includes(view)) { chartObserver?.unobserve(view.plot); view.card.remove(); chartViews.delete(key); }
  const empty = keep.length ? [] : [M.el('p', 'charts-empty', sets.length ? 'Sin mediciones de temperatura ni pH en este rango.' : 'Elige al menos un módulo para ver sus gráficos.')];
  box.replaceChildren(...keep.map(v => v.card), ...empty);
  box.dataset.count = String(keep.length);
  for (const view of keep) drawChart(view);
}

function renderDownloads(sets) {
  const ready = sets.filter(set => set.records.length);
  const signature = ready.map(set => set.p.toString()).join('|');
  if (signature === downloadSignature) return;
  downloadSignature = signature;
  const link = (set, cls, text) => { const a = M.el('a', cls); a.href = '/api/v1/exportar.csv?' + set.p; a.append(...text); return a; };
  if (!ready.length) {
    const a = M.el('a', 'button', 'Descargar CSV');
    a.href = '#';
    a.setAttribute('aria-disabled', 'true');
    $('downloads').replaceChildren(a);
  } else if (ready.length === 1) {
    $('downloads').replaceChildren(link(ready[0], 'button', ['Descargar CSV']));
  } else {
    const menu = M.el('details', 'download-menu'), summary = M.el('summary', 'button', 'Descargar CSV de los ' + ready.length), list = M.el('div', 'download-list');
    list.append(...ready.map(set => link(set, 'download-item', [swatch(set.index), M.name(set.d)])));
    menu.append(summary, list);
    $('downloads').replaceChildren(menu);
  }
}

function seriesOf(set, key) {
  return set.records.filter(r => r.mediciones?.[key] && r.mediciones[key].valor != null).map(r => ({
    t: Date.parse(r.timestamp),
    v: r.mediciones[key].valor,
    lo: r.resumen?.[key]?.minimo ?? r.mediciones[key].valor,
    hi: r.resumen?.[key]?.maximo ?? r.mediciones[key].valor,
  }));
}

function hoursWithData(set) {
  return new Set(set.records.filter(r => M.readings(r.mediciones).length).map(r => Math.floor(Date.parse(r.timestamp) / HOUR))).size;
}

function renderCompare(sets, range) {
  const several = sets.length > 1;
  $('compare').hidden = !several;
  $('insights').hidden = true;
  if (!several) return;
  const tempKey = sets.some(set => set.records.some(r => r.mediciones?.temperatura)) ? 'temperatura' : '';
  const expected = Math.max(1, Math.ceil((Math.min(Date.parse(range.end), Date.now()) - Date.parse(range.start)) / HOUR));
  const stat = (points, digits) => {
    if (!points.length) return [M.el('strong', '', '—')];
    const mean = points.reduce((a, p) => a + p.v, 0) / points.length;
    return [M.el('strong', '', M.number(mean, digits)), M.el('small', '', M.number(Math.min(...points.map(p => p.lo)), digits) + '–' + M.number(Math.max(...points.map(p => p.hi)), digits))];
  };
  const cell = (cls, children) => { const c = M.el('span', cls); c.setAttribute('role', 'cell'); c.append(...children); return c; };
  const header = M.el('div', 'compare-row head');
  header.setAttribute('role', 'row');
  for (const text of ['Módulo', 'pH', tempKey ? '°C' : '', 'Horas']) { const h = M.el('span', '', text); h.setAttribute('role', 'columnheader'); header.append(h); }
  $('compare-rows').replaceChildren(header, ...sets.map(set => {
    const row = M.el('div', 'compare-row'), hours = hoursWithData(set), name = M.el('span', 'compare-name');
    row.setAttribute('role', 'row');
    name.append(swatch(set.index), M.el('span', '', M.name(set.d)));
    const coverage = cell('num' + (hours < expected ? ' short' : ''), [hours + '/' + expected]);
    row.append(cell('', [name]), cell('num', stat(seriesOf(set, 'ph'), 2)), cell('num', tempKey ? stat(seriesOf(set, tempKey), 1) : []), coverage);
    return row;
  }));
  const notes = [];
  const changes = sets.map(set => { const p = seriesOf(set, 'ph'); return p.length > 1 ? { set, from: p[0].v, to: p.at(-1).v, delta: p.at(-1).v - p[0].v } : null; }).filter(Boolean);
  if (changes.length) {
    const top = changes.reduce((a, b) => Math.abs(b.delta) > Math.abs(a.delta) ? b : a), others = changes.filter(c => c !== top);
    if (Math.abs(top.delta) >= 0.3) {
      const calm = others.length && others.every(c => Math.abs(c.delta) < 0.3);
      notes.push([top.set, (top.delta > 0 ? ' sube de ' : ' baja de ') + M.number(top.from, 2) + ' a ' + M.number(top.to, 2) + ' de pH en el rango.' + (calm ? (others.length === 1 ? ' El otro módulo se mueve menos de 0,3.' : ' Los otros se mueven menos de 0,3.') : '')]);
    }
  }
  let silent = null;
  for (const set of sets) {
    const hours = [...new Set(set.records.map(r => Math.floor(Date.parse(r.timestamp) / HOUR)))].sort((a, b) => a - b);
    for (let i = 1; i < hours.length; i++) if (hours[i] - hours[i - 1] > 1 && (!silent || hours[i] - hours[i - 1] > silent.length)) silent = { set, from: hours[i - 1] + 1, to: hours[i], length: hours[i] - hours[i - 1] - 1 };
  }
  if (silent && silent.length >= 1) notes.push([silent.set, ' no envió datos entre las ' + hourMinute.format(silent.from * HOUR) + ' y las ' + hourMinute.format(silent.to * HOUR) + (silent.length > 1 ? ' (' + silent.length + ' h).' : '.')]);
  if (tempKey) {
    const spans = sets.map(set => { const p = seriesOf(set, tempKey); return p.length > 2 ? { set, span: Math.max(...p.map(x => x.hi)) - Math.min(...p.map(x => x.lo)) } : null; }).filter(Boolean);
    if (spans.length > 1) {
      const steady = spans.reduce((a, b) => b.span < a.span ? b : a);
      notes.push([steady.set, ' es el más estable en temperatura: varía ' + M.number(steady.span, 1) + ' °C en el rango.']);
    }
  }
  $('insights').hidden = !notes.length;
  $('insights-list').replaceChildren(...notes.map(([set, text]) => {
    const li = M.el('li'), body = M.el('span');
    body.append(M.el('b', '', M.name(set.d)), text);
    li.append(swatch(set.index), body);
    return li;
  }));
}

async function loadHistory() {
  if (historyAbort) historyAbort.abort();
  const request = ++historyRequest;
  historyAbort = new AbortController();
  const list = compared(), range = historyRange();
  for (const radio of document.getElementsByName('mode')) radio.disabled = picked('resolution') === 'minuto';
  if (!list.length || !range) {
    historyBusy = false;
    renderDownloads([]);
    renderCharts([], 'hora', range || { start: Date.now(), end: Date.now() });
    renderCompare([], range);
    $('rows').replaceChildren();
    $('history-status').textContent = list.length ? 'Elige un rango de fechas.' : 'Elige al menos un módulo para consultar.';
    return;
  }
  historyBusy = true;
  $('history-status').textContent = 'Cargando mediciones…';
  try {
    const answers = await Promise.all(list.map(d => M.json('/api/v1/historial?' + params(d, range), { signal: historyAbort.signal })));
    if (request !== historyRequest) return;
    const sets = list.map((d, i) => ({ d, index: i, p: params(d, range), records: answers[i].registros }));
    const total = sets.reduce((a, set) => a + set.records.length, 0), resolution = answers[0].resolucion;
    renderDownloads(sets);
    $('rows').replaceChildren();
    $('history-status').textContent = !total ? 'Sin datos en este rango. No se rellenan intervalos sin señal.'
      : sets.length === 1 ? total + ' registros · los contextos se muestran por separado. La hora actual puede estar incompleta.'
      : total + ' registros de ' + sets.length + ' módulos · comparten la escala de cada gráfico · los contextos se muestran por separado.';
    if (sets.some(set => set.records.length > 200)) $('history-status').textContent += ' Tabla: últimos 200 registros; el CSV incluye todos.';
    renderTable(sets, resolution);
    renderCharts(sets, resolution, { start: Date.parse(range.start), end: Date.parse(range.end) });
    renderCompare(sets, range);
  } catch (e) {
    if (e.name !== 'AbortError' && request === historyRequest) $('history-status').textContent = e.message;
  } finally {
    if (request === historyRequest) historyBusy = false;
  }
}

// ---------- Editor (/nodos) ----------
function openEditor(d) {
  editing = d;
  $('alias').value = d.alias || d.nodo;
  $('location').value = d.ubicacion || '';
  $('edit-context').value = d.contexto || 'prueba_en_seco';
  $('interval').value = d.intervalo_esperado_seg || '';
  $('edit-error').textContent = '';
  $('editor').showModal();
}

if ($('editor')) {
  $('cancel').onclick = () => $('editor').close();
  $('edit-form').onsubmit = async e => {
    e.preventDefault();
    const body = { alias: $('alias').value, ubicacion: $('location').value, contexto: $('edit-context').value };
    const interval = parseInt($('interval').value, 10);
    if (interval > 0) body.intervalo_esperado_seg = interval;
    try {
      await M.json('/api/v1/nodos/' + encodeURIComponent(editing.gateway_id) + '/' + encodeURIComponent(editing.nodo),
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      $('editor').close();
      await refresh();
    } catch (error) {
      $('edit-error').textContent = error.message;
    }
  };
}

// ---------- Arranque ----------
if (PAGE === 'historial') {
  finder = window.Finder.create({
    max: MAX_COMPARE, devices: () => devices, states: statesNow, selected: () => compared().map(d => d._id), onChange: setCompare, trend: trendFor,
    selectedLabel: 'En el gráfico', where: 'el gráfico', countText: n => n + ' de ' + MAX_COMPARE + ' en el gráfico',
    roomText: left => (left === 1 ? 'Cabe 1 más' : 'Caben ' + left + ' más') + ' en el mismo gráfico',
    fullText: 'El gráfico ya compara 4: quita uno para sumar otro'
  });
  $('modules-add').onclick = () => finder.open();
  $('filters').onsubmit = e => { e.preventDefault(); loadHistory(); };
  for (const id of ['context', 'start', 'end']) $(id).onchange = loadHistory;
  for (const radio of document.querySelectorAll('input[name=resolution], input[name=mode]')) radio.onchange = loadHistory;
  $('start').value = $('end').value = dateChile(new Date());
}
if (PAGE === 'vivo') {
  measureAlga();
  if (window.ResizeObserver) new ResizeObserver(() => { measureAlga(); drawAscii(statesNow()); }).observe($('alga-wrap'));
  if (!reduce) setInterval(() => { if (!document.hidden) drawAscii(statesNow()); }, 110);
}
if (PAGE === 'nodos') window.addEventListener('resize', setColumns);
if (PAGE === 'vivo' || PAGE === 'nodos') {
  finder = window.Finder.create({
    max: M.MAX_SHOWN, devices: () => devices, states: statesNow, selected: () => visible().map(d => d._id), onChange: setShown, trend: trendFor,
    selectedLabel: 'En pantalla', where: 'la pantalla', countText: n => n + ' de ' + M.MAX_SHOWN + ' en pantalla',
    roomText: left => (left === 1 ? 'Queda 1 lugar' : 'Quedan ' + left + ' lugares') + ' · lo ideal son 2 a 4',
    fullText: 'Pantalla llena: quita un nodo para sumar otro'
  });
  $('finder-open').onclick = () => finder.open();
  $('offscreen').onclick = () => finder.open({ query: 'atención' });
  window.addEventListener('storage', e => { if (e.key === M.SHOWN_KEY) { shownIds = M.loadShown(); selectionChanged(); } });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
restoreSnapshot();
refresh();
setInterval(refresh, M.POLL_SECONDS * 1000);
setInterval(tick, 1000);
