'use strict';
// Historial: otras fechas (hasta 31 días), hasta 4 nodos juntos, lo que destaca, tabla y descarga para Excel.
const M = window.Monitor, D = window.Datos, V = window.Viendo;
const { h } = M, { num } = D;
const $ = id => document.getElementById(id);
const dateTime = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

// ---------- Lo elegido ----------
const GUARDADO = 'microalgas.historial', MAXIMO = 4, RANGOS = [['1', '24 horas'], ['7', '7 días'], ['30', '30 días'], ['fechas', 'Elegir fechas']];
const pedido = new URLSearchParams(location.search).get('nodo'); // Se llegó desde un nodo: a él se vuelve.
const S = { sel: null, rango: '7', inicio: '', fin: '', paso: 'hora', modo: 'resumen', uso: '' };
try { Object.assign(S, JSON.parse(sessionStorage.getItem(GUARDADO) || '{}')); } catch (e) { /* Empieza con lo habitual */ }
if (pedido) S.sel = null;

let nodos = [], llegada = 0, recibidos = null, sinPanel = false;
let consulta = 0, corte = null, cargando = false, cargado = 0, falla = null, datos = null; // datos: { sets, rango, resolucion }

function leer() {
  const todos = D.leer(nodos, (performance.now() - llegada) / 1000), eds = D.edificios(todos), elegido = todos.find(q => q.clave === pedido || q.d.nodo === pedido) || null;
  const v = V.visibles(todos), lista = elegido && !v.includes(elegido) ? todos.filter(q => v.includes(q) || q === elegido) : v;
  if (!S.sel) S.sel = elegido ? [elegido.clave] : inicial(lista);
  let qs = S.sel.map(c => lista.find(q => q.clave === c)).filter(Boolean);
  if (!qs.length && S.sel.length) { S.sel = inicial(lista); qs = S.sel.map(c => lista.find(q => q.clave === c)); }
  return { todos, eds, lista, qs, elegido };
}
// Para empezar: el primer nodo con datos y su vecino de edificio.
function inicial(lista) {
  const con = lista.filter(q => q.d.ultima), uno = con[0] || lista[0];
  return uno ? [uno, con.find(q => q !== uno && q.edificio === uno.edificio)].filter(Boolean).map(q => q.clave) : [];
}
function cambiar(cambios) {
  Object.assign(S, cambios);
  try { sessionStorage.setItem(GUARDADO, JSON.stringify(S)); } catch (e) { /* Modo privado */ }
  pintar();
  cargar();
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


const HORAS = n => { const base = Math.floor(Date.now() / HOUR) * HOUR; return { inicio: base - (n * 24 - 1) * HOUR, fin: base + HOUR }; };
function periodo() {
  if (S.rango !== 'fechas') return HORAS(Number(S.rango));
  if (!S.inicio || !S.fin) return null;
  const otroDia = new Date(S.fin + 'T12:00:00Z');
  otroDia.setUTCDate(otroDia.getUTCDate() + 1);
  return { inicio: Date.parse(midnightChile(S.inicio)), fin: Date.parse(midnightChile(otroDia.toISOString().slice(0, 10))) };
}
function decirPeriodo() {
  if (S.rango === '1') return 'las últimas 24 horas';
  if (S.rango !== 'fechas') return 'los últimos ' + S.rango + ' días';
  if (!S.inicio || !S.fin) return 'elige las fechas';
  const dia = t => tickDay.format(new Date(t + 'T15:00:00Z'));
  return S.inicio === S.fin ? 'el ' + dia(S.inicio) : 'del ' + dia(S.inicio) + ' al ' + dia(S.fin);
}

// ---------- Gráficos del historial ----------
const swatch = i => h('i.swatch.s' + i, { 'aria-hidden': 'true' });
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

function setChart(view, series, sensor, context, resolution, summary, range, { sano, conUso }) {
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
  view.sano = sano;
  view.ctx.textContent = M.context(context);
  view.ctx.hidden = !conUso;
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
  if (sano) legend.push(['sano', 'rango sano de su cultivo: ' + M.number(sano[0], 1) + ' a ' + M.number(sano[1], 1) + unit]);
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
  const y = niceTicks(Math.min(...(view.sano || []), ...all.map(r => view.band ? r.min ?? r.v : r.v)), Math.max(...(view.sano || []), ...all.map(r => view.band ? r.max ?? r.v : r.v)), Math.max(2, Math.min(6, Math.floor(ih / (small ? 30 : 46)))));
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
  if (view.sano) parts.push(M.svg('rect', { class: 'chart-sano', x: pad.l, width: iw, y: Y(view.sano[1]).toFixed(1), height: (Y(view.sano[0]) - Y(view.sano[1])).toFixed(1) }));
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

// ---------- Lo que destaca ----------
// Cada medida, hora por hora: con el detalle por minuto se promedia dentro de la hora.
function porHora(registros, medida) {
  const filas = new Map();
  for (const r of registros) {
    const m = r.mediciones?.[medida];
    if (!m || M.esInvalida(m) || m.calidad === 'sospechosa') continue;
    const t = Math.floor(Date.parse(r.timestamp) / HOUR) * HOUR, n = r.total_muestras || 1, f = filas.get(t) || { t, suma: 0, n: 0 };
    f.suma += m.valor * n;
    f.n += n;
    filas.set(t, f);
  }
  return [...filas.values()].map(f => ({ t: f.t, v: f.suma / f.n, n: f.n })).sort((a, b) => a.t - b.t);
}
const promedio = filas => { const n = filas.reduce((a, f) => a + f.n, 0); return n ? filas.reduce((a, f) => a + f.v * f.n, 0) / n : null; };

function destacados({ sets, rango }) {
  const notas = [], horas = n => D.contar(n, 'hora', 'horas'), sanos = [];
  for (const { q, registros } of sets) {
    const cs = [['ph', 'ph', 'el pH'], ['temperatura', 'temp', 'la temperatura']].map(([medida, c, cual]) => ({ c, cual, f: porHora(registros, medida), r: q.rangos[c] }));
    if (!cs.some(x => x.f.length)) { notas.push({ tono: 'calma', q, texto: ' no tiene mediciones en estas fechas.' }); continue; }
    let fuera = false;
    for (const { c, cual, f, r } of cs) for (const [lado, n] of r ? [['sobre', f.filter(x => x.v > r[1]).length], ['bajo', f.filter(x => x.v < r[0]).length]] : []) if (n) {
      fuera = true;
      notas.push({ tono: 'lejos', q, texto: ' pasó ' + horas(n) + ' con ' + cual + ' ' + lado + ' su rango, que ' + (lado === 'sobre' ? 'llega a ' + num(r[1]) : 'parte en ' + num(r[0])) + D.UNIDAD[c] + '.' });
    }
    // Un hueco se cuenta desde su primera medición: antes, quizás el nodo no existía.
    const con = new Set(registros.map(r => Math.floor(Date.parse(r.timestamp) / HOUR))), primera = Math.min(...con), ultima = Math.min(Math.ceil(rango.fin / HOUR), Math.floor(Date.now() / HOUR)), faltan = Math.max(0, ultima - primera - [...con].filter(t => t < ultima).length);
    if (faltan) notas.push({ tono: 'calma', q, texto: ' no envió datos durante ' + horas(faltan) + '.' });
    if (!fuera && cs.some(x => x.r && x.f.length)) { if (faltan) notas.push({ tono: 'bien', q, texto: ' se mantuvo en su rango mientras midió.' }); else sanos.push(q); }
  }
  if (sanos.length && sanos.length === sets.length) notas.push({ tono: 'bien', texto: sanos.length === 1 ? sanos[0].nombre + ' se mantuvo en su rango todo el tiempo.' : 'Todos se mantuvieron en su rango todo el tiempo.' });
  else notas.push(...sanos.map(q => ({ tono: 'bien', q, texto: ' se mantuvo en su rango todo el tiempo.' })));
  // El vaivén entre la noche y la tarde: con luz el cultivo consume CO₂ y el pH sube.
  if (sets.length === 1) {
    const f = porHora(sets[0].registros, 'ph'), dia = f.filter(x => x.t > f.at(-1).t - 24 * HOUR);
    if (dia.length > 12) {
      const menor = dia.reduce((a, b) => b.v < a.v ? b : a), mayor = dia.reduce((a, b) => b.v > a.v ? b : a);
      notas.push({ tono: 'calma', texto: 'En su último día, el pH estuvo más bajo a las ' + D.enPunto(menor.t) + ' (' + num(menor.v, 2) + ') y más alto a las ' + D.enPunto(mayor.t) + ' (' + num(mayor.v, 2) + ').' });
    }
  }
  const sinRango = sets.filter(({ q }) => !q.rangos.ph && !q.rangos.temp).map(({ q }) => q);
  if (sinRango.length) notas.push({ tono: 'calma', texto: 'Si escribes el rango sano de ' + (sinRango.length === 1 ? sinRango[0].nombre : 'cada cultivo') + ', aquí verás cuándo se salió. ', enlace: ['/?vista=configurar&nodo=' + encodeURIComponent(sinRango[0].clave), 'Escribirlo'] });
  return notas;
}

// ---------- Descarga ----------
function direccionDescarga(qs) {
  const r = periodo();
  if (!qs.length || !r) return null;
  const p = new URLSearchParams({ nodos: qs.map(q => q.clave).join(','), inicio: new Date(r.inicio).toISOString(), fin: new Date(r.fin).toISOString(), resolucion: S.paso, modo: S.modo, formato: 'excel' });
  if (S.uso) p.set('contexto', S.uso);
  return '/api/v1/exportar.csv?' + p;
}

// ---------- Lo que se ve ----------
const SECCIONES = [['/', 'General'], ['/?vista=edificio', 'Edificios'], ['/?vista=hora', 'Por hora'], ['/?vista=comparar', 'Comparar']];
const boton = (nombre, activo, elegir, atributos) => h('button.pastilla', { 'aria-pressed': String(activo), onclick: elegir, ...atributos }, nombre);

function portada(c) {
  const { qs, elegido } = c || { qs: [] }, bajar = direccionDescarga(qs);
  const volver = e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; if (document.referrer.startsWith(location.origin + '/') && history.length > 1) { e.preventDefault(); history.back(); } };
  return [
    h('header.cabecera', null, h('strong.marca', null, 'Microalgas'), h('nav.secciones', { 'aria-label': 'Secciones' }, SECCIONES.map(([href, t]) => h('a', { href }, t))),
      h('div.al-lado', null, h('a', { href: '/?vista=calibraciones' }, 'Calibrar'), h('a', { href: '/historial', 'aria-current': 'page' }, 'Historial'), h('a.a-pared', { href: '/pared' }, 'Modo pared'), h('span.hora', null, D.reloj()))),
    h('div.titulo', null,
      h('div', null, elegido && h('a.pastilla.volver', { href: '/?nodo=' + encodeURIComponent(elegido.clave), onclick: volver }, '‹ Volver a ' + elegido.nombre), h('h1', null, 'Historial'),
        h('p', null, qs.length ? D.juntar(qs.map(q => q.nombre)) + ', ' + decirPeriodo() : c ? 'Elige qué nodos quieres revisar' : sinPanel ? 'Sin conexión con el panel' : 'Conectando…')),
      h('a.pastilla.alta', { href: bajar || '#', 'aria-disabled': bajar ? null : 'true', download: true, onclick: () => M.avisar('Descargando. Se abre con Excel o con cualquier planilla.') }, 'Descargar para Excel: ' + D.contar(qs.length, 'nodo', 'nodos'))),
  ];
}

function filtros({ todos, eds, lista, qs }) {
  const hoy = dateChile(new Date()), fechas = () => S.inicio && S.fin ? {} : { inicio: dateChile(new Date(Date.now() - 6 * 24 * HOUR)), fin: hoy };
  const fecha = (texto, campo, limites) => h('label.fecha', null, texto, h('input', { type: 'date', valor: S[campo], required: true, ...limites, onchange: e => { if (e.target.value) cambiar({ [campo]: e.target.value }); } }));
  return [
    h('div.filtro', null,
      V.boton({ todos, eds, alGuardar: () => { const v = V.visibles(todos); S.sel = S.sel.filter(c => v.some(q => q.clave === c)); if (!S.sel.length) S.sel = inicial(v); cambiar({}); } }),
      h('div.pastillas', { role: 'group', 'aria-label': 'Qué fechas ver' }, RANGOS.map(([v, t]) => boton(t, S.rango === v, () => cambiar({ rango: v, ...(v === 'fechas' ? fechas() : {}) })))),
      S.rango === 'fechas' && h('div.fechas', null, fecha('Desde', 'inicio', { max: S.fin || hoy }), fecha('Hasta', 'fin', { min: S.inicio || null, max: hoy }))),
    h('div.filtro', null, h('span.estado', null, 'Hasta ' + MAXIMO + ' juntos'), D.soloDe(eds, lista).map(b => h('div.juntos', { role: 'group', 'aria-label': b.nombre, 'data-clave': 'j-' + b.clave }, !(b.sinNombre && b.nodos.length === lista.length) && h('b', null, b.nombre), b.nodos.map(q => {
      const i = qs.indexOf(q), lleno = i < 0 && qs.length >= MAXIMO, nombre = b.nodos.every(o => o.conNumero) ? q.id : q.nombre;
      return h('button.elegible' + (nombre === q.id ? '' : '.con-nombre') + (i >= 0 ? '.s' + i : ''), { 'aria-pressed': String(i >= 0), 'aria-label': q.nombre, title: lleno ? 'Quita uno para sumar ' + q.nombre : q.nombre, disabled: lleno, onclick: () => cambiar({ sel: i >= 0 ? S.sel.filter(x => x !== q.clave) : [...qs.map(o => o.clave), q.clave] }) }, nombre);
    })))),
  ];
}

const CONTEXTOS = [['', 'Todos, por separado'], ['cultivo', 'En cultivo'], ['prueba_en_seco', 'Prueba en seco'], ['calibracion', 'Calibración'], ['sin_definir', 'Sin definir']];
function lado({ qs }) {
  const listos = datos && datos.sets.length > 0 && datos;
  return [
    listos && h('section', { 'data-clave': 'destaca' }, h('h2', null, 'Lo que destaca'), h('ul.destacados', null, destacados(datos).map(n => h('li', { 'data-tono': n.tono }, n.q && h('b', null, n.q.nombre), n.texto, n.enlace && h('a.texto', { href: n.enlace[0] }, n.enlace[1]))))),
    listos && h('section', { 'data-clave': 'promedios' }, h('h2', null, 'Promedio de cada nodo'), h('table.promedios', null, h('thead', null, h('tr', null, ['Nodo', 'pH', 'Temperatura'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, datos.sets.map(({ q, i, registros }) => { const t = promedio(porHora(registros, 'temperatura')); return h('tr', null, h('th', { scope: 'row' }, h('span.con-color', null, swatch(i), q.nombre)), h('td', null, num(promedio(porHora(registros, 'ph')), 2)), h('td', null, num(t) + (t == null ? '' : ' °C'))); })))),
    h('details.opciones', { 'data-clave': 'opciones' }, h('summary', null, 'Más opciones'), h('div', null,
      h('div.campo', null, h('span', { id: 'paso' }, 'Un dato por'), h('div.pastillas', { role: 'group', 'aria-labelledby': 'paso' }, boton('Hora', S.paso === 'hora', () => cambiar({ paso: 'hora' })), boton('Minuto, últimos 7 días', S.paso === 'minuto', () => cambiar({ paso: 'minuto' })))),
      S.paso === 'hora' && h('div.campo', null, h('span', { id: 'modo' }, 'De cada hora'), h('div.pastillas', { role: 'group', 'aria-labelledby': 'modo' }, boton('Promedio', S.modo === 'resumen', () => cambiar({ modo: 'resumen' })), boton('Primera lectura', S.modo === 'puntual', () => cambiar({ modo: 'puntual' })))),
      h('label.campo', null, 'Uso', h('select', { valor: S.uso, onchange: e => cambiar({ uso: e.target.value }) }, CONTEXTOS.map(([value, t]) => h('option', { value }, t)))))),
  ].filter(Boolean);
}

// La tabla solo se arma cuando se abre: con 30 días son muchas filas para una Raspberry.
const FILAS = 200;
function tabla() {
  const abierta = $('tabla').open;
  if (!abierta || !datos?.sets.length) { $('filas').replaceChildren(); $('tabla').hidden = !datos?.sets.length; return; }
  const { sets } = datos, medidas = [...new Set(sets.flatMap(s => s.registros.flatMap(r => M.readings(r.mediciones).map(([k]) => k))))].sort((a, b) => (b === 'ph') - (a === 'ph')), filas = sets.flatMap(s => s.registros.map(r => ({ r, s }))).sort((a, b) => b.r.timestamp.localeCompare(a.r.timestamp) || a.s.i - b.s.i);
  const celda = (r, k) => { const m = r.mediciones?.[k], x = r.resumen?.[k], d = M.decimals(k); return h('td', null, !m || m.valor == null ? '—' : [h('b', null, M.number(m.valor, d) + (m.unidad && m.unidad !== 'pH' ? ' ' + m.unidad : '')), x && S.paso === 'hora' && h('small', null, M.number(x.minimo, d) + ' a ' + M.number(x.maximo, d))]); };
  $('filas').replaceChildren(
    ...(filas.length > FILAS ? [h('p.estado', null, 'Las últimas ' + FILAS + ' filas. La descarga las trae todas.')] : []),
    h('div.tabla-ancha', { tabindex: '0', role: 'region', 'aria-label': 'Todos los datos' }, h('table', null, h('thead', null, h('tr', null, ['Fecha', sets.length > 1 && 'Nodo', ...medidas.map(M.label), S.paso === 'hora' && 'Lecturas'].filter(Boolean).map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, filas.slice(0, FILAS).map(({ r, s }) => h('tr', null, h('td', null, dateTime.format(new Date(r.timestamp)), r.cerrada === false && S.paso === 'hora' && h('small', null, 'en curso')), sets.length > 1 && h('td', null, h('span.con-color', null, swatch(s.i), s.q.nombre)), medidas.map(k => celda(r, k)), S.paso === 'hora' && h('td', null, String(r.total_muestras ?? 0))))))));
}

function graficos() {
  const caja = $('charts'), { sets, rango, resolucion } = datos || { sets: [] }, registros = sets.flatMap(s => s.registros), usos = [...new Set(registros.map(r => r.contexto))], quedan = [];
  const medidas = [...new Set(registros.flatMap(r => M.readings(r.mediciones).map(([k]) => k)))].sort((a, b) => (b === 'ph') - (a === 'ph'));
  for (const medida of medidas) for (const uso of usos) {
    const series = sets.map(s => ({ index: s.i, name: s.q.nombre, records: s.registros })).filter(s => s.records.some(r => r.contexto === uso && r.mediciones?.[medida]?.valor != null));
    if (!series.length) continue;
    const clave = medida + '|' + uso, vista = chartViews.get(clave) || chartView(clave), corta = { ph: 'ph', temperatura: 'temp' }[medida];
    chartViews.set(clave, vista);
    setChart(vista, series, medida, uso, resolucion, S.modo === 'resumen', { start: rango.inicio, end: rango.fin }, { sano: corta && uso !== 'prueba_en_seco' ? D.rangoComun(sets.map(s => s.q), corta) : null, conUso: usos.length > 1 });
    quedan.push(vista);
  }
  for (const [clave, vista] of chartViews) if (!quedan.includes(vista)) { chartObserver?.unobserve(vista.plot); vista.card.remove(); chartViews.delete(clave); }
  const vacio = falla ? falla + '.' : !S.sel?.length ? 'Elige al menos un nodo para ver sus gráficos.' : !datos ? 'Cargando mediciones…' : 'No hay mediciones en estas fechas.';
  const nuevos = quedan.length ? quedan.map(v => v.card) : [h('p.charts-empty', { role: 'status' }, vacio)];
  if (nuevos.length !== caja.children.length || nuevos.some((n, i) => n !== caja.children[i])) caja.replaceChildren(...nuevos);
  for (const vista of quedan) drawChart(vista);
}

function pintar() {
  const c = nodos.length ? leer() : null;
  M.igualarHijos($('portada'), portada(c));
  $('sin-panel').hidden = !(sinPanel && recibidos);
  if (sinPanel && recibidos) $('sin-panel').textContent = 'Sin conexión con el panel. Estás viendo los datos de las ' + D.reloj(recibidos) + '.';
  if (!c) { if (recibidos) $('charts').replaceChildren(h('p.charts-empty', null, 'Todavía no llega ninguna señal. Cuando un nodo se conecte, aparecerá aquí solo.')); return; }
  M.igualarHijos($('filtros'), filtros(c));
  M.igualarHijos($('lado'), lado(c));
  $('cuerpo').toggleAttribute('data-cargando', cargando);
  V.contarRecibido(c.todos, c.eds);
}

// ---------- Consulta ----------
async function cargar() {
  const { qs } = leer(), rango = periodo(), turno = ++consulta;
  corte?.abort();
  corte = new AbortController();
  falla = null;
  if (!qs.length || !rango) { cargando = false; datos = null; pintar(); graficos(); tabla(); return; }
  cargando = true;
  $('cuerpo').toggleAttribute('data-cargando', true);
  try {
    const respuestas = await Promise.all(qs.map(q => {
      const p = new URLSearchParams({ gateway: q.d.gateway_id, nodo: q.d.nodo, inicio: new Date(rango.inicio).toISOString(), fin: new Date(rango.fin).toISOString(), resolucion: S.paso, modo: S.modo });
      if (S.uso) p.set('contexto', S.uso);
      return M.json('/api/v1/historial?' + p, { signal: corte.signal });
    }));
    if (turno !== consulta) return;
    datos = { rango, resolucion: respuestas[0].resolucion, sets: qs.map((q, i) => ({ q, i, registros: respuestas[i].registros })) };
    cargado = Date.now();
  } catch (e) {
    if (turno !== consulta || e.name === 'AbortError') return;
    // Si se cortó la conexión se deja lo que había; si las fechas no sirven, se explica.
    if (!(e instanceof TypeError)) { falla = e.message; datos = null; }
  }
  cargando = false;
  pintar();
  graficos();
  tabla();
}

async function actualizar() {
  try {
    const r = await M.json('/api/v1/nodos');
    llegada = performance.now();
    recibidos = Date.now();
    nodos = M.numerar(r.nodos);
    sinPanel = false;
  } catch (e) { sinPanel = true; }
  pintar();
  // Un período largo cambia poco: se vuelve a pedir una vez por minuto.
  if (nodos.length && !sinPanel && !cargando && Date.now() - cargado > 60000) cargar();
}

$('tabla').addEventListener('toggle', tabla);
pintar();
actualizar();
setInterval(() => { if (!document.hidden) actualizar(); }, M.POLL_SECONDS * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) actualizar(); });
M.reposo(() => !sinPanel && nodos.length > 0);
