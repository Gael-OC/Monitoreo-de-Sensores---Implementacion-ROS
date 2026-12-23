'use strict';
// Historial: otras fechas (hasta 31 días), varios nodos en el mismo gráfico, tablas y descarga en CSV.
const M = window.Monitor;
const $ = id => document.getElementById(id);
const CONTEXT_LABELS = { prueba_en_seco: 'Prueba en seco', cultivo: 'En cultivo', calibracion: 'Calibración', sin_definir: 'Sin definir' };
const dateTime = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const SPARK_REFRESH = 2 * 60 * 1000;

let devices = [], fetchedAt = performance.now(), lastSeen = null;
const sparks = new Map();
let modulesSignature = null, downloadSignature = null, compareIds = null;
let finder = null, historyBusy = false, historyAbort = null, historyRequest = 0;
let requestedDevice = new URLSearchParams(location.search).get('nodo');

const elapsed = () => (performance.now() - fetchedAt) / 1000;
const statesNow = () => { const e = elapsed(); return new Map(devices.map(d => [d._id, M.status(d, e)])); };

async function refresh() {
  try {
    const data = await M.json('/api/v1/nodos');
    fetchedAt = performance.now();
    lastSeen = Date.now();
    devices = M.numerar(data.nodos);
    $('sin-panel').hidden = true;
    renderModules();
    finder.refresh();
    if (!historyBusy) await loadHistory();
  } catch (e) {
    $('sin-panel').textContent = 'Sin conexión con el panel.' + (lastSeen ? ' Estás viendo los datos de las ' + hourMinute.format(lastSeen) + '.' : '');
    $('sin-panel').hidden = false;
  }
}

// ---------- Tendencia del buscador ----------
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

function trendFor(d) {
  if (!d.ultima) return [];
  const s = sparks.get(d._id);
  if (!s?.loading && !(s?.at > Date.now() - SPARK_REFRESH)) fetchSpark(d).then(() => finder?.refresh());
  return s?.rows || null;
}

// ---------- Fechas ----------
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

// ---------- Nodos elegidos ----------
function crossIcon() {
  const icon = M.svg('svg', { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'aria-hidden': 'true' });
  icon.append(M.svg('path', { d: 'M6 6l12 12M18 6L6 18' }));
  return icon;
}

const COMPARE_KEY = 'microalgas.compararV2', MAX_COMPARE = 4;
const compared = () => (compareIds || []).map(id => devices.find(d => d._id === id)).filter(Boolean);

function initialCompare() {
  const known = id => devices.some(d => d._id === id);
  if (requestedDevice) { const id = requestedDevice; requestedDevice = null; const d = devices.find(d => d._id === id || d.nodo === id); if (d) return [d._id]; }
  try {
    const saved = JSON.parse(sessionStorage.getItem(COMPARE_KEY) || 'null');
    if (Array.isArray(saved) && saved.some(known)) return saved.filter(known).slice(0, MAX_COMPARE);
  } catch (e) { /* Empezar con el primero */ }
  return devices.filter(d => d.ultima).slice(0, 1).map(d => d._id);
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
    const chip = M.el('span', 'module-chip'), remove = M.el('pastilla', 'module-x');
    remove.type = 'pastilla';
    remove.setAttribute('aria-label', 'Quitar ' + M.name(d) + ' del gráfico');
    remove.append(crossIcon());
    remove.onclick = () => setCompare(compareIds.filter(id => id !== d._id));
    chip.append(swatch(i), M.el('span', 'module-name', M.name(d)), remove);
    return chip;
  }));
  if (!list.length) $('modules').append(M.el('span', 'modules-empty', 'Ningún nodo'));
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
  view.ctx.textContent = context == null ? 'Todos los usos' : CONTEXT_LABELS[context] || context;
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
  const legend = [['line', hourly ? (summary ? 'promedio por hora' : 'primera lectura de cada hora') : 'lectura por minuto']];
  if (view.band) legend.push(['band', 'entre el mínimo y el máximo']);
  if (multi) legend.push(['shared', 'misma escala para todos']);
  view.legend.replaceChildren(...legend.map(([cls, text]) => { const item = M.el('span'); item.append(M.el('i', cls), text); return item; }));
  view.span.textContent = dateTime.format(new Date(view.points[0])) + ' → ' + dateTime.format(new Date(view.points.at(-1)));
  const who = multi ? ' de ' + view.series.length + ' nodos (' + view.series.map(s => s.name).join(', ') + ')' : '';
  view.svg.setAttribute('aria-label', M.label(sensor) + who + ', ' + view.ctx.textContent.toLowerCase() + ': ' + view.points.length + (hourly ? ' horas' : ' minutos') +
    ' con datos, entre ' + M.number(Math.min(...lows), digits) + ' y ' + M.number(Math.max(...highs), digits) + unit + '. Los huecos son intervalos sin señal.');
  view.plot.setAttribute('aria-label', 'Gráfico de ' + M.label(sensor) + who + '. Usa las flechas para recorrer los valores.');
}

function svgText(cls, x, y, text) {
  const node = M.svg('text', { class: cls, x, y });
  node.textContent = text;
  return node;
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
  const kind = view.hourly ? (view.summary ? 'promedio' : 'primera lectura') : 'lectura';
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
  head.append(M.el('th', '', 'Fecha'), M.el('th', '', 'Uso'), ...sensors.map(k => M.el('th', 'num', M.label(k))),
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
  head.append(M.el('th', '', 'Fecha'), ...sets.map(set => {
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
  const empty = keep.length ? [] : [M.el('p', 'charts-empty', sets.length ? 'No hay mediciones de temperatura ni pH en estas fechas.' : 'Elige al menos un nodo para ver sus gráficos.')];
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
    const a = M.el('a', 'pastilla', 'Descargar datos');
    a.href = '#';
    a.setAttribute('aria-disabled', 'true');
    $('downloads').replaceChildren(a);
  } else if (ready.length === 1) {
    $('downloads').replaceChildren(link(ready[0], 'pastilla', ['Descargar datos']));
  } else {
    const menu = M.el('details', 'download-menu'), summary = M.el('summary', 'pastilla', 'Descargar datos de los ' + ready.length), list = M.el('div', 'download-list');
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
  for (const text of ['Nodo', 'pH', tempKey ? '°C' : '', 'Horas']) { const h = M.el('span', '', text); h.setAttribute('role', 'columnheader'); header.append(h); }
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
      notes.push([top.set, (top.delta > 0 ? ' sube de ' : ' baja de ') + M.number(top.from, 2) + ' a ' + M.number(top.to, 2) + ' de pH en el rango.' + (calm ? (others.length === 1 ? ' El otro nodo se mueve menos de 0,3.' : ' Los otros se mueven menos de 0,3.') : '')]);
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

// ---------- Consulta ----------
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
    $('history-status').textContent = list.length ? 'Elige un rango de fechas.' : 'Elige al menos un nodo para consultar.';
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
    $('history-status').textContent = !total ? 'No hay datos en estas fechas.'
      : sets.length === 1 ? total + ' registros. La hora actual todavía puede cambiar.'
      : total + ' registros de ' + sets.length + ' nodos, con la misma escala en cada gráfico.';
    if (sets.some(set => set.records.length > 200)) $('history-status').textContent += ' La tabla muestra los últimos 200 y la descarga los incluye todos.';
    renderTable(sets, resolution);
    renderCharts(sets, resolution, { start: Date.parse(range.start), end: Date.parse(range.end) });
    renderCompare(sets, range);
  } catch (e) {
    if (e.name !== 'AbortError' && request === historyRequest) $('history-status').textContent = e.message;
  } finally {
    if (request === historyRequest) historyBusy = false;
  }
}

// ---------- Arranque ----------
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
const reloj = () => { $('reloj').textContent = hourMinute.format(Date.now()); };
reloj();
refresh();
setInterval(() => { reloj(); if (!document.hidden) refresh(); }, M.POLL_SECONDS * 1000);
M.reposo(() => $('sin-panel').hidden && devices.length > 0);
