'use strict';
// Panel principal: General, Edificios, Nodo, Por hora y Comparar en una sola página.
// Cada vista arma su pantalla completa con h(); M.igualar aplica solo lo que cambió.
const M = window.Monitor, D = window.Datos, A = window.Dibujos;
const { h } = M, { num, enPunto, HORA } = D;
const $ = id => document.getElementById(id);

// ---------- Estado y direcciones ----------
const E = { vista: 'general', edificio: null, nodo: null, grupo: null, sel: null, dia: 0, k: null, todas: false, orden: null };
const SELECCION = 'microalgas.comparar', POCOS = 6;
let nodos = [], recibidos = null, llegada = 0, servidor = {}, sinPanel = null;

const pasado = () => (performance.now() - llegada) / 1000;

function direccion(c) {
  const p = new URLSearchParams();
  if (c.vista === 'edificio' && c.edificio != null) p.set('edificio', c.edificio);
  else if (c.vista === 'nodo') p.set('nodo', c.nodo);
  else if (c.vista !== 'general') p.set('vista', c.vista);
  if (c.vista === 'hora' && c.grupo != null) p.set('edificio', c.grupo);
  if (c.vista === 'comparar' && c.sel?.length) p.set('nodos', c.sel.join(','));
  const q = p.toString();
  return q ? '/?' + q : '/';
}

function leerDireccion() {
  const p = new URLSearchParams(location.search), vista = p.get('vista');
  E.vista = vista === 'hora' || vista === 'comparar' ? vista : p.has('nodo') ? 'nodo' : p.has('edificio') || vista === 'edificio' ? 'edificio' : 'general';
  E.edificio = E.vista === 'edificio' ? p.get('edificio') : null;
  E.nodo = p.get('nodo');
  E.grupo = E.vista === 'hora' ? p.get('edificio') : null;
  if (p.has('nodos')) elegir(p.get('nodos').split(',').filter(Boolean));
}

function ir(cambios) {
  const otra = cambios.vista && cambios.vista !== E.vista;
  Object.assign(E, { todas: false }, cambios);
  if (E.vista === 'comparar') elegir(E.sel || elegidos());
  const nueva = direccion(E);
  if (nueva !== location.pathname + location.search) history[otra || cambios.nodo || cambios.edificio != null ? 'pushState' : 'replaceState'](null, '', nueva);
  if (otra) window.scrollTo(0, 0);
  pintar();
}
// Enlaces de verdad: se pueden abrir en otra pestaña y funcionan con el teclado.
const enlace = cambios => ({ href: direccion({ ...E, ...cambios }), onclick: e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); ir(cambios); } });
const aNodo = q => enlace({ vista: 'nodo', nodo: q.clave });

function elegidos() {
  if (!E.sel) { try { E.sel = JSON.parse(sessionStorage.getItem(SELECCION) || 'null'); } catch (e) { /* Modo privado */ } }
  return E.sel || [];
}
function elegir(sel) {
  E.sel = sel;
  try { sessionStorage.setItem(SELECCION, JSON.stringify(sel)); } catch (e) { /* Modo privado */ }
}

// ---------- Piezas comunes ----------
const SECCIONES = [['general', 'General'], ['edificio', 'Edificios'], ['hora', 'Por hora'], ['comparar', 'Comparar']];
function navegacion() {
  return [
    h('strong.marca', null, 'Microalgas'),
    h('nav.secciones', { 'aria-label': 'Secciones' }, SECCIONES.map(([vista, nombre]) => h('a', { ...enlace({ vista, ...(vista === 'edificio' ? { edificio: E.edificio } : {}) }), 'aria-current': vista === E.vista || (vista === 'edificio' && E.vista === 'nodo') ? 'page' : null }, nombre))),
  ];
}
const alLado = () => h('div.al-lado', null, h('a', { href: '/historial' }, 'Historial'), h('a', { href: '/pared' }, 'Modo pared'), h('span.hora', null, D.reloj()));
const pastilla = (nombre, activa, atributos) => h((atributos.href ? 'a' : 'button') + '.pastilla', { ...atributos, 'aria-pressed': atributos.href ? null : String(!!activa), 'aria-current': atributos.href && activa ? 'true' : null }, nombre);

function mitad({ cielo = 'bosque', estado = 'ok', clave, claveArte = clave, clase = '', dibujo, titulo, sub, cuerpo }) {
  return h('section.mitad', { 'data-cielo': cielo, 'data-estado': estado, 'aria-label': 'Lo que estás mirando' },
    h('header.cabecera', null, navegacion()),
    h('div.mitad-arte', { 'data-clave': claveArte }, A.arte('gran', dibujo)),
    h('div.mitad-pie' + clase, { 'data-clave': clave },
      h('div.titular', null, h('h1', null, titulo), sub && h('p', null, sub)),
      cuerpo));
}
const detalle = (clave, cabeza, ...cuerpo) => h('section.detalle.papel', { 'aria-label': 'Detalle' }, h('div.detalle-cabeza', null, h('div.pastillas', null, cabeza), alLado()), h('div.detalle-cuerpo', { 'data-clave': clave }, cuerpo));
const numeros = pares => h('div.numeros', null, pares.map(([v, u]) => h('span.numero', null, num(v), h('small', null, u))));

const especie = q => A.ESPECIES[q.edificio.especie % A.ESPECIES.length];
const mini = (q, clase, filas) => A.arte(clase, t => especie(q)(t + q.d.num * 3, filas * 2, filas, q.energia, false));
const vivo = (q, c) => q.e === 'sin' ? null : q[c];
const contar = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);

function linea(d, clase) { return h('svg:path.' + clase, { d, 'vector-effect': 'non-scaling-stroke' }); }
// El día de un nodo: la línea es el promedio de cada hora y la franja va de su mínimo a su máximo. Debajo, los extremos del día.
function curvita(dia, nombre) {
  const [lo, hi] = dia.limites, extremo = v => num(v, dia.c === 'ph' ? 2 : 1), hay = dia.min != null;
  return h('span.dia', { title: hay ? 'Últimas 24 horas. Línea: promedio de cada hora. Franja: del mínimo al máximo.' : null },
    h('svg:svg.curvita', { viewBox: '0 0 240 100', preserveAspectRatio: 'none', role: nombre ? 'img' : null, 'aria-label': nombre ? nombre + ' en las últimas 24 horas' : null, 'aria-hidden': nombre ? null : 'true' }, h('svg:path.franja', { d: D.franja(dia.mins, dia.maxs, lo, hi) }), linea(D.trazo(dia.media, lo, hi), 'linea')),
    h('span.extremos', null, hay && [h('span', null, 'Mín ', h('b', null, extremo(dia.min))), h('span', null, 'Máx ', h('b', null, extremo(dia.max)))]));
}

function bienvenida() {
  const vacio = recibidos !== null;
  return [
    mitad({ clave: 'inicio', dibujo: t => A.gota(t, 88, 44, vacio ? 1 : 0.45, true), titulo: vacio ? 'Todavía no llega ninguna señal' : sinPanel ? 'Sin conexión con el panel' : 'Conectando…', sub: vacio ? 'Cuando un nodo se conecte, aparecerá aquí solo.' : null }),
    detalle('inicio', [], null),
  ];
}

// ---------- General ----------
function general({ lista, eds, tab }) {
  const malos = lista.filter(q => q.mal), pocos = lista.length <= POCOS;
  const nube = servidor.modo_servidor === 'gateway' && !servidor.atlas_disponible && servidor.pendientes_atlas > 0;
  return [
    mitad({
      clave: 'general', dibujo: t => A.gota(t, 88, 44, 1, true),
      titulo: !malos.length ? (lista.length === 1 ? 'El nodo está bien' : 'Los ' + lista.length + ' nodos están bien') : lista.length - malos.length + ' de ' + contar(lista.length, 'nodo', 'nodos') + (lista.length - malos.length === 1 ? ' está bien' : ' están bien'),
      cuerpo: malos.length > 0 && h('div.avisos', null, malos.slice(0, 5).map(q => h('a.aviso', { ...aNodo(q), 'data-estado': q.e }, h('span.ficha', null, q.id), h('span', null, h('b', null, q.corto), h('span', null, q.nombre + (q.edificio.sinNombre ? '. ' : ', ' + q.edificio.nombre + '. ') + q.frase)))),
        malos.length > 5 && h('p', null, 'y ' + (malos.length - 5) + ' más, marcados al lado')),
    }),
    detalle('general', h('span', null, nube ? 'Sin conexión con la nube. Todo se sigue guardando aquí' : 'Toca ' + (eds.length > 1 ? 'un edificio o ' : '') + 'un nodo para verlo de cerca'),
      h('div.bloques', { 'data-pocos': pocos }, eds.map(b => pocos ? bloquePocos(b, lista, tab) : bloque(b)))),
  ];
}

function nombreEdificio(b) {
  const vivos = D.conSenal(b.nodos);
  return h('a.edificio', enlace({ vista: 'edificio', edificio: b.clave }), h('span.edificio-nombre', null, b.nombre), h('span', null, 'pH ' + num(D.media(vivos, 'ph')) + ' · ' + num(D.media(vivos, 'temp')) + ' °C'), h('span.edificio-estado', { 'data-estado': b.peor }, b.mal ? b.mal + ' por revisar' : 'Todo bien'));
}
function bloque(b) {
  return h('div.bloque', null, nombreEdificio(b), h('div.bloque-nodos', null, b.nodos.map(q => h('a.mini', { ...aNodo(q), 'data-estado': q.e, title: q.nombre, 'aria-label': describir(q) }, mini(q, 'arte-mini', 12),
    h('span.mini-datos', null, h('span', null, h('small', null, q.id), h('b', null, num(vivo(q, 'ph')))), h('small', null, q.e === 'sin' ? 'Sin señal' : [num(q.temp) + '\u00a0°', h('i', null, 'C')]), !q.conNumero && h('small.mini-nombre', null, q.nombre))))));
}
// Con pocos nodos hay lugar para mostrar cada uno con su nombre y su día completo.
function bloquePocos(b, lista, tab) {
  return h('div.bloque-pocos', { estilo: { '--nodos': b.nodos.length } }, !(b.sinNombre && b.nodos.length === lista.length) && nombreEdificio(b), filas(b.nodos, lista, tab, lista.length));
}
const describir = q => q.nombre + (q.e === 'sin' ? '' : ', pH ' + num(q.ph) + ', ' + num(q.temp) + ' grados') + '. ' + q.corto;

// Con pocos nodos (`cuantos`) cada renglón crece hasta llenar el alto, y su dibujo gana detalle en vez de solo agrandarse.
const RENGLONES = { 1: 30, 2: 22, 3: 17, 4: 13 };
function filas(qs, escala, tab, cuantos) {
  const alto = cuantos ? RENGLONES[cuantos] || 10 : 9, letras = Math.max(9, ...escala.flatMap(q => q.nombre.split(/\s+/).map(p => p.length)));
  return h('div.filas', { 'data-pocos': cuantos || null, estilo: { '--renglones': alto, '--letras': letras } }, qs.map(q => h('a.fila', { ...aNodo(q), 'data-estado': q.e, 'aria-label': 'Ver ' + describir(q) }, mini(q, 'arte-fila', alto),
    h('span.fila-nombre', null, h('b', null, q.nombre), h('span', null, q.corto)),
    [['ph', 'pH'], ['temp', '°C']].map(([c, u]) => h('span.fila-medida', { 'data-medida': c }, h('span', null, num(vivo(q, c)), h('small', null, u)), curvita(tab.delDia(q, c)))))));
}

// ---------- Edificio ----------
function edificio({ lista, eds, tab }) {
  const b = eds.find(x => x.clave === (E.edificio || '').toLowerCase()) || eds[0], vivos = D.conSenal(b.nodos), malos = b.nodos.filter(q => q.mal), n = b.nodos.length;
  const relieves = [['pH del edificio', 'ph', ''], ['Temperatura', 'temp', ' °C']].map(([nombre, c, u]) => ({ nombre: b.sinNombre ? nombre.replace(' del edificio', '') : nombre, u, m: tab.extremos(b.nodos, c), v: Array.from({ length: 24 }, (_, a) => tab.promedio(b.nodos, 23 - a, c)) }));
  return [
    mitad({
      clave: 'edificio-' + b.clave, estado: b.peor, clase: '.grande', dibujo: t => A.ESPECIES[b.especie % A.ESPECIES.length](t + 15, 88, 44, 1, true), titulo: b.nombre,
      sub: malos.length ? (n > 1 ? (n - malos.length) + ' de ' + n + ' nodos están bien. ' : '') + malos.slice(0, 3).map(q => q.nombre + ': ' + D.enMinuscula(q.corto)).join('. ') + '.' : n === 1 ? 'Su nodo está bien' : 'Los ' + n + ' nodos están bien',
      cuerpo: numeros([[D.media(vivos, 'ph'), 'pH'], [D.media(vivos, 'temp'), '°C']]),
    }),
    detalle('edificio-' + b.clave, eds.length > 1 ? eds.map(x => pastilla(x === b ? x.nombre : x.letra, x === b, { ...enlace({ vista: 'edificio', edificio: x.clave }), title: x.nombre })) : h('span', null, b.sinNombre ? 'Para verlos por edificio, escribe el edificio al configurar cada nodo' : 'Toca un nodo para verlo de cerca'),
      filas(b.nodos, b.nodos, tab, n <= 4 ? n : 0),
      h('div.relieves', null, relieves.map(r => {
        const v = D.listas(b.nodos, 0) ? D.ok(r.v) : [];
        return h('div.relieve', null, h('div', null, h('b', null, r.nombre), h('span', null, v.length ? 'de ' + num(r.m[0]) + ' a ' + num(r.m[1]) + r.u : D.listas(b.nodos, 0) ? 'Sin datos' : 'Cargando…')),
          v.length ? A.arte('arte-relieve', t => A.relieve(r.v, t, 60, 10)) : h('span.relieve-vacio'),
          h('div', null, h('span', null, enPunto(tab.de(b.nodos[0])[23].t)), h('span', null, 'Ahora')));
      }))),
  ];
}

// ---------- Gráfico de 24 horas con su marca de hora ----------
function grafico(g, k, horas, listo) {
  return h('div.grafico', null,
    h('div.grafico-cabeza', null, h('h2', null, g.nombre), h('span', null, g.lectura)),
    h('div.grafico-cuerpo', null,
      h('div.grafico-escala', { 'aria-hidden': 'true' }, h('span', null, g.vacio ? '' : num(g.hi)), h('span', null, g.vacio ? '' : num(g.lo))),
      h('div.grafico-lienzo', null,
        h('span.marca-hora', { 'aria-hidden': 'true', estilo: { transform: 'translateX(' + (23 - k) * 100 + '%)' } }),
        g.vacio || !listo ? h('p.grafico-vacio', null, listo ? 'Sin datos en estas 24 horas' : 'Cargando…') : h('svg:svg.curva', { viewBox: '0 0 240 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': g.aria }, h('svg:path.franja', { d: g.franja }), linea(g.resto, 'resto'), linea(g.linea, 'linea'), linea(g.suelto || 'M0 0', 'suelto')),
        g.nombreSuelto && h('span.nombre-suelto', { 'aria-hidden': 'true', estilo: { top: g.altoSuelto } }, g.nombreSuelto),
        h('div.toques', null, D.reves(horas).map((x, i) => h('button', { tabindex: '-1', 'aria-label': 'Ver las ' + enPunto(x.t), title: enPunto(x.t), onclick: () => ir({ k: 23 - i }) }))))));
}
function eje(horas) {
  return h('div.eje', { 'aria-hidden': 'true' }, [23, 18, 12, 6, 0].map(k => h('span', { estilo: k ? { left: (23 - k) / 24 * 100 + '%' } : { right: '0' } }, k || horas[0].t < D.HORA * Math.floor(Date.now() / HORA) ? enPunto(horas[k].t) : 'Ahora')));
}
const cuando = x => x.corre ? 'Esta hora' : 'A las ' + enPunto(x.t);

// ---------- Nodo ----------
function nodo({ lista, tab }) {
  const q = lista.find(x => x.clave === E.nodo) || lista[0], i = lista.indexOf(q), n = lista.length, f = tab.de(q), k = E.k ?? Math.max(0, f.findIndex((x, j) => j > 0 && !x.sin)), x = f[k];
  const graficos = [['pH', 'ph', '', 0.6], ['Temperatura', 'temp', ' °C', 2]].map(([nombre, c, u, m]) => {
    const s = D.reves(f).map(z => z[c]), mins = D.reves(f).map(z => z[c + 'Min'] ?? null), maxs = D.reves(f).map(z => z[c + 'Max'] ?? null), otros = n > 1 ? Array.from({ length: 24 }, (_, j) => tab.demas(q, 23 - j, c)) : [];
    const [lo, hi] = D.limites([...mins, ...maxs, ...otros], m), demas = n > 1 ? tab.demas(q, k, c) : null, v = D.ok(s);
    return { nombre, lo, hi, vacio: !v.length, franja: D.franja(mins, maxs, lo, hi), linea: D.trazo(s, lo, hi), resto: D.trazo(otros, lo, hi), aria: nombre + ' en las últimas 24 horas' + (v.length ? ', entre ' + num(Math.min(...v)) + ' y ' + num(Math.max(...v)) : ''), lectura: cuando(x) + (x[c] == null ? ', sin datos' : ': ' + num(x[c]) + u) + (demas == null ? '' : '. Los demás: ' + num(demas) + u) };
  });
  const listo = D.listas([q], 0), desde = E.todas ? 0 : Math.max(0, Math.min(19, k - 2)), vecino = d => aNodo(lista[(i + d + n) % n]);
  const entre = (z, c) => h('small', null, ' entre ' + num(z[c + 'Min']) + ' y ' + num(z[c + 'Max']));
  return [
    mitad({
      clave: 'nodo-' + q.clave, estado: q.e, clase: '.grande', dibujo: t => especie(q)(t + q.d.num * 3, 88, 44, q.energia, true), titulo: q.nombre,
      sub: q.mal ? q.corto + '. ' + q.frase + '.' + (q.e === 'sin' && q.d.ultima ? ' Esto fue lo último que midió.' : '') : 'Está bien. ' + q.frase + '.',
      cuerpo: numeros([[q.ph, 'pH'], [q.temp, '°C']]),
    }),
    detalle('nodo-' + q.clave, [
      pastilla('‹ ' + (q.edificio.sinNombre && q.edificio.nodos.length === n ? 'Todos' : q.edificio.nombre), false, enlace({ vista: 'edificio', edificio: q.edificio.clave })),
      n > 1 && [pastilla('Anterior', false, vecino(-1)), pastilla('Siguiente', false, vecino(1)), pastilla('Comparar', false, enlace({ vista: 'comparar', sel: [q.clave] }))],
    ],
    h('div.graficos', { 'data-estado': q.e === 'sin' ? 'sin' : q.e }, h('div', { 'data-estado': q.e }, grafico(graficos[0], k, f, listo)), h('div', { 'data-estado': q.e === 'lejos' ? 'ok' : q.e }, grafico(graficos[1], k, f, listo)), eje(f)),
    otrasMedidas(q),
    h('div.tabla', null,
      h('div.tabla-cabeza', null, h('h2', null, 'Resumen por hora'), h('button.texto', { onclick: () => { E.todas = !E.todas; pintar(); } }, E.todas ? 'Ver menos' : 'Ver las 24 horas')),
      h('div', { role: 'table', 'aria-label': 'Resumen por hora' },
        h('div.tabla-fila.tabla-titulos', { role: 'row' }, ['Hora', 'pH', 'Temperatura', 'Lecturas'].map(t => h('span', { role: 'columnheader' }, t))),
        f.slice(desde, E.todas ? 24 : desde + 5).map(z => h('div.tabla-fila', { role: 'row', 'data-actual': z === x, 'data-lejos': z.lejos },
          h('span', { role: 'cell' }, z.corre ? 'Esta hora' : enPunto(z.t)),
          h('span', { role: 'cell' }, h('b', null, num(z.ph)), z.ph != null && entre(z, 'ph')),
          h('span', { role: 'cell' }, h('b', null, num(z.temp)), z.temp != null && [h('small.unidad', null, ' °C'), entre(z, 'temp')]),
          h('span', { role: 'cell' }, z.sin ? (listo ? 'Sin datos' : 'Cargando…') : z.lecturas ?? '—'))))),
    equipo(q)),
  ];
}

const OTRAS = { conductividad: ['Conductividad', 0], salinidad: ['Salinidad', 2], tds: ['Sólidos disueltos', 0], orp: ['Potencial redox', 0], oxigeno: ['Oxígeno disuelto', 1], gravedad_especifica: ['Gravedad específica', 3] };
function otrasMedidas(q) {
  const otras = Object.entries(OTRAS).filter(([c]) => q.d.ultima?.mediciones?.[c]);
  return otras.length > 0 && h('div.otras', null, otras.map(([c, [nombre, d]]) => { const m = q.d.ultima.mediciones[c]; return h('span', null, h('small', null, nombre), h('b', null, M.esInvalida(m) ? '—' : num(m.valor, d), h('small', null, ' ' + (m.unidad || '')))); }));
}

const CALIDAD = { valida: 'Calibrada', sin_calibrar: 'Sin calibrar', sospechosa: 'Dudosa', invalida: 'No válida' };
function equipo(q) {
  const u = q.d.ultima, vals = M.readings(u?.mediciones).map(([, m]) => m), peorCalidad = ['invalida', 'sospechosa', 'sin_calibrar', 'valida'].find(c => vals.some(m => m.calidad === c)), error = vals.find(m => m.error)?.error;
  const wifi = u?.estado_conexion?.rssi_dbm ?? u?.diagnostico?.rssi_dbm, cola = u?.diagnostico?.cola_pendiente, propio = servidor.modo_servidor !== 'central' && q.d.gateway_id === servidor.gateway_id;
  const datos = [
    ['Uso', M.context(q.contexto)], ['Medición', (CALIDAD[peorCalidad] || 'Sin mediciones') + (error ? ' (' + error + ')' : '')], ['Última señal', q.edad == null ? 'Todavía ninguna' : 'hace ' + M.ageText(q.edad)],
    wifi != null && ['Señal wifi', (wifi >= -60 ? 'Buena' : wifi >= -72 ? 'Regular' : 'Débil') + ' (' + wifi + ' dBm)'], cola > 0 && ['Horas por enviar', cola], ['Mide cada', (q.d.intervalo_esperado_seg || 60) + ' segundos'], ['Código', q.d.gateway_id + ' · ' + q.d.nodo],
  ].filter(Boolean);
  return h('div.equipo', null,
    h('div.pastillas', null, propio && h('button.pastilla', { onclick: () => medir(q), disabled: E.orden?.clave === q.clave }, E.orden?.clave === q.clave ? E.orden.texto : 'Medir ahora'), propio && h('button.pastilla', { onclick: () => window.Calibrador.abrir(q) }, 'Calibrar'), h('button.pastilla', { onclick: () => configurar(q) }, 'Configurar'), h('a.pastilla', { href: '/historial?nodo=' + encodeURIComponent(q.clave) }, 'Otras fechas y descarga')),
    h('details', null, h('summary', null, 'Datos del equipo'), h('dl', null, datos.map(([t, v]) => h('div', null, h('dt', null, t), h('dd', null, String(v)))))));
}

async function medir(q) {
  const decir = texto => { E.orden = texto && { clave: q.clave, texto }; pintar(); };
  decir('Enviando…');
  try {
    await M.json('/api/v1/nodos/' + encodeURIComponent(q.d.gateway_id) + '/' + encodeURIComponent(q.d.nodo) + '/orden', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'medir_ahora' }) });
    decir('Pedido enviado');
  } catch (e) { decir('No se pudo enviar'); }
  setTimeout(() => decir(null), 2500);
}

// ---------- Por hora ----------
const DIAS = ['Últimas 24 horas', 'El día anterior', 'Hace dos días'];
function porHora({ lista, eds, tab }) {
  const b = E.grupo == null ? null : eds.find(x => x.clave === E.grupo.toLowerCase()), grupo = b ? b.nodos : lista, todas = lista.map(q => tab.de(q));
  const conDatos = Array.from({ length: 24 }, (_, j) => j).find(j => j > 0 && todas.some(f => !f[j].sin)), k = E.k ?? conDatos ?? 0, x = todas[0][k], deDia = D.esDeDia(x.t), ya = x.corre;
  const lejos = lista.filter(q => tab.de(q)[k].lejos), sin = lista.filter(q => tab.de(q)[k].sin), curvas = [['pH', 'ph', '', 0.6], ['Temperatura', 'temp', ' °C', 2]].map(([nombre, c, u, m]) => ({ nombre, c, u, ...D.curvasDia(tab, lista, grupo, c, m) })), aparte = curvas[0].aparte;
  const renglon = (nombre, qs) => h('div', null, h('span', null, nombre), h('span', null, h('b', null, num(tab.promedio(qs, k, 'ph'))), ' pH'), h('span', null, h('b', null, num(tab.promedio(qs, k, 'temp'))), ' °C'));
  const dudan = lista.filter(q => tab.de(q)[k].dudas.length), phs = tab.valores(lista, k, 'ph'), sinContar = [...new Set(curvas.flatMap(g => g.dudosos))];
  const nombres = qs => qs.length > 2 ? qs.length + ' nodos' : qs.map(q => q.nombre).join(' y ');
  const botones = [
    eds.length > 1 && [pastilla('Todos', !b, { onclick: () => ir({ grupo: null }) }), eds.map(e => pastilla(e.letra, e === b, { title: e.nombre, 'aria-label': e.nombre, onclick: () => ir({ grupo: e.clave }) }))],
    h('span.dias', { role: 'group', 'aria-label': 'Qué día ver' }, h('button', { 'aria-label': 'Un día antes', title: 'Un día antes', disabled: E.dia >= 2, onclick: () => ir({ dia: E.dia + 1, k: null }) }, '‹'), h('span', null, DIAS[E.dia]), h('button', { 'aria-label': 'Un día después', title: 'Un día después', disabled: E.dia <= 0, onclick: () => ir({ dia: E.dia - 1, k: null }) }, '›')),
  ];
  if (!D.listas(lista, E.dia)) return [mitad({ cielo: deDia ? 'lima' : 'oceano', clave: 'cargando', claveArte: deDia ? 'sol' : 'luna', dibujo: t => (deDia ? A.sol : A.luna)(t, 80, 40, 1, !deDia), titulo: 'Por hora', sub: 'Buscando los datos…' }), detalle('cargando', botones, null)];
  return [
    mitad({
      cielo: deDia ? 'lima' : 'oceano', clave: 'hora', claveArte: deDia ? 'sol' : 'luna', clase: '.reloj', dibujo: t => (deDia ? A.sol : A.luna)(t, 80, 40, 1, !deDia), titulo: ya ? 'Esta hora' : enPunto(x.t),
      sub: sin.length === lista.length ? 'No hay datos de esta hora' : lejos.length ? nombres(lejos) + (lejos.length > 1 ? ' se alejaron' : ' se alejó') + ' del resto' + (lejos.length === 1 ? ': pH ' + num(tab.de(lejos[0])[k].ph) : '') : sin.length ? nombres(sin) + (sin.length > 1 ? ' no enviaron' : ' no envió') + ' datos a esta hora' : dudan.length ? nombres(dudan) + (dudan.length > 1 ? ' dieron mediciones dudosas' : ' dio una medición dudosa') : lista.length > 1 && phs.length ? (Math.max(...phs) - Math.min(...phs) <= 1.2 ? 'Todos los nodos midieron parecido' : 'El pH va de ' + num(Math.min(...phs)) + ' a ' + num(Math.max(...phs))) : null,
      cuerpo: [
        h('div.cambiar-hora', null, h('button', { 'aria-label': 'Hora anterior', disabled: k >= 23, onclick: () => ir({ k: Math.min(23, k + 1) }) }, '‹'), h('button', { 'aria-label': 'Hora siguiente', disabled: k <= 0, onclick: () => ir({ k: Math.max(0, k - 1) }) }, '›')),
        h('div.renglones', null, renglon('Todos', lista), eds.length > 1 && eds.length <= 6 && eds.map(e => renglon(e.nombre, e.nodos))),
      ],
    }),
    detalle('hora', botones,
    h('div.graficos', { 'data-alto': b || lista.length <= POCOS ? 'mucho' : 'normal', 'data-clave': 'curvas-' + E.dia + '-' + (b ? b.clave : 'todos') }, curvas.map(g => {
      const r = g.rango(k), v = D.ok(g.media);
      return grafico({ ...g, nombreSuelto: g.aparte[0]?.nombre, aria: g.nombre + (b ? ' ' + D.delEdificio(b) : ' de todos los nodos') + ' en 24 horas' + (v.length ? ', promedio entre ' + num(Math.min(...v)) + ' y ' + num(Math.max(...v)) : ''), lectura: (ya ? 'Esta hora' : 'A las ' + enPunto(x.t)) + (r ? ': ' + num(g.media[23 - k]) + g.u + (grupo.length > 1 ? ' en promedio, de ' : ', de ') + num(r[0]) + ' a ' + num(r[1]) : ', sin datos') }, k, todas[0], true);
    }), eje(todas[0])),
    h('div.leyenda', null, [['linea', grupo.length > 1 ? 'Promedio' : grupo[0].nombre], ['franja', 'Del mínimo al máximo' + (grupo.length < 2 ? '' : aparte.length || sinContar.length ? ' de los demás nodos' : b ? ' de sus ' + grupo.length + ' nodos' : ' de los ' + lista.length + ' nodos')], b && eds.length > 1 && ['resto', 'Los otros edificios'], aparte.length > 0 && ['suelto', aparte.map(q => q.nombre).join(' y ') + ', lejos del resto'], sinContar.length > 0 && ['nota', 'Sin contar ' + nombres(sinContar) + ', con mediciones dudosas']].filter(Boolean).map(([c, t]) => h('span.' + c, null, c !== 'nota' && h('i'), t))),
    h('div.cada-nodo', null, h('h2', null, (b ? 'Los nodos ' + D.delEdificio(b) : 'Cada nodo') + (ya ? ' en esta hora' : ' a las ' + enPunto(x.t))),
      (b ? [b] : eds).map(e => h('div.cada-edificio' + (b || eds.length < 2 ? '.solo' : '') + (lista.length > POCOS && e.nodos.every(q => q.conNumero) ? '' : '.con-nombres'), null, !b && eds.length > 1 && h('span', null, e.nombre), h('div', null, e.nodos.map(q => {
        const z = tab.de(q)[k];
        return h('a.cada', { ...aNodo(q), 'data-estado': z.sin ? 'sin' : z.lejos ? 'lejos' : z.dudas.length ? 'tarde' : 'ok', title: q.nombre, 'aria-label': 'Ver ' + q.nombre + (z.sin ? ', sin datos' : ', pH ' + num(z.ph) + ', ' + num(z.temp) + ' grados') }, h('small', null, e.nodos.every(n => n.conNumero) ? q.id : q.nombre), h('b', null, num(z.ph)), h('small', null, z.sin ? 'Sin datos' : num(z.temp) + '°'),
          lista.length <= POCOS && !z.sin && h('small.cada-margen', null, [['ph', 'pH ', '', 2], ['temp', '', ' °C', 1]].filter(([c]) => z[c] != null).map(([c, antes, u, d]) => antes + num(z[c + 'Min'], d) + ' a ' + num(z[c + 'Max'], d) + u).join(' · ')));
      })))))),
  ];
}

// ---------- Configurar un nodo ----------
let editando = null;
function configurar(q) {
  editando = q;
  $('alias').value = q.d.alias || q.d.nodo;
  $('lugar').value = q.d.ubicacion || '';
  $('contexto').value = q.d.contexto || 'prueba_en_seco';
  $('intervalo').value = q.d.intervalo_esperado_seg || '';
  $('editor-error').textContent = '';
  $('lugares').replaceChildren(...[...new Set(nodos.map(n => (n.ubicacion || '').trim()).filter(Boolean))].map(v => h('option', { value: v })));
  $('editor').showModal();
}
$('cancelar').onclick = () => $('editor').close();
$('editor-datos').onsubmit = async e => {
  e.preventDefault();
  const cuerpo = { alias: $('alias').value.trim(), ubicacion: $('lugar').value.trim(), contexto: $('contexto').value }, segundos = parseInt($('intervalo').value, 10);
  if (segundos > 0) cuerpo.intervalo_esperado_seg = segundos;
  try {
    await M.json('/api/v1/nodos/' + encodeURIComponent(editando.d.gateway_id) + '/' + encodeURIComponent(editando.d.nodo), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
    // El intervalo también se guarda en el propio nodo, si es de este servidor.
    if (segundos >= 5 && segundos !== editando.d.intervalo_esperado_seg && servidor.modo_servidor !== 'central' && editando.d.gateway_id === servidor.gateway_id) {
      await M.json('/api/v1/nodos/' + encodeURIComponent(editando.d.gateway_id) + '/' + encodeURIComponent(editando.d.nodo) + '/orden', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'ajustar_intervalo', intervalo_seg: segundos }) });
    }
    $('editor').close();
    await actualizar();
  } catch (error) { $('editor-error').textContent = error.message; }
};

// ---------- Datos y arranque ----------
const VISTAS = { general, edificio, nodo, hora: porHora, comparar: c => window.VistaComparar(c) };
function pintar(medido) {
  $('sin-panel').hidden = !(sinPanel && nodos.length);
  if (sinPanel) $('sin-panel').textContent = 'Sin conexión con el panel. Estás viendo los datos de las ' + D.reloj(sinPanel) + '.';
  let arbol;
  if (!nodos.length) arbol = h('main.mitades', null, bienvenida());
  else {
    const lista = D.leer(nodos, pasado()), eds = D.edificios(lista), dia = E.vista === 'hora' ? E.dia : 0, contexto = { lista, eds, dia, tab: D.tabla(lista, dia) };
    if (E.vista !== 'general' || lista.length <= POCOS) D.cargarHoras(lista, dia, () => pintar());
    const vista = VISTAS[E.vista](contexto);
    arbol = E.vista === 'comparar' ? vista : h('main.mitades', null, vista);
  }
  M.igualarHijos($('app'), [arbol]);
  if (E.vista === 'comparar' && nodos.length && medido !== true && window.VistaComparar.medir()) { pintar(true); return; }
  A.estrenar();
  document.title = 'Microalgas · ' + (E.vista === 'nodo' || E.vista === 'edificio' ? document.querySelector('h1')?.textContent : SECCIONES.find(([v]) => v === E.vista)[1]);
}

async function actualizar() {
  try {
    const datos = await M.json('/api/v1/nodos');
    recibidos = Date.now();
    llegada = performance.now();
    servidor = datos;
    nodos = M.numerar(datos.nodos);
    sinPanel = null;
  } catch (e) { sinPanel = sinPanel || recibidos || Date.now(); }
  pintar();
}

window.Panel = { E, ir, enlace, elegidos, elegir, navegacion, alLado, aNodo, especie, curvita, describir };
leerDireccion();
window.addEventListener('popstate', () => { leerDireccion(); pintar(); });
window.addEventListener('resize', () => { if (E.vista === 'comparar') pintar(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) pintar(); });
// Con el teclado: las flechas cambian de hora o de nodo.
document.addEventListener('keydown', e => {
  const paso = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!paso || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
  const boton = E.vista === 'hora' ? document.querySelectorAll('.cambiar-hora button')[paso < 0 ? 0 : 1] : E.vista === 'nodo' && nodos.length > 1 ? document.querySelectorAll('.detalle-cabeza .pastilla')[paso < 0 ? 1 : 2] : null;
  if (boton) { e.preventDefault(); boton.click(); }
});
pintar();
actualizar();
A.animar();
setInterval(actualizar, M.POLL_SECONDS * 1000);
M.reposo(() => !sinPanel && nodos.length > 0);
