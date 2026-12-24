'use strict';
// Panel principal: General, Edificios, Nodo, Por hora, Comparar, Calibraciones, Calibrar y Configurar en una
// sola página. Cada vista arma su pantalla completa con h(); M.igualar aplica solo lo que cambió.
const M = window.Monitor, D = window.Datos, A = window.Dibujos, V = window.Viendo;
const { h } = M, { num, enPunto, contar, HORA } = D;
const $ = id => document.getElementById(id);

// ---------- Estado y direcciones ----------
// `hora` es el momento elegido en los gráficos: null (la última hora completa), 'ahora' o el instante en que empezó.
const E = { vista: 'general', edificio: null, nodo: null, grupo: null, sel: null, dia: 0, hora: null, todas: false, soloMal: false, orden: null, visto: null };
const SELECCION = 'microalgas.comparar', POCOS = 6;
// A estas se entra desde otra vista, y «Volver» regresa a ella. Las demás son secciones.
const DENTRO = ['nodo', 'calibrar', 'configurar'], CON_NOMBRE = ['hora', 'comparar', 'calibraciones', 'calibrar', 'configurar'];
let nodos = [], recibidos = null, llegada = 0, servidor = {}, sinPanel = null;
let pila = [];          // De dónde se vino: cada paso guarda la vista completa, con su hora, su día y su altura.
let alturaPendiente = null;

const pasado = () => (performance.now() - llegada) / 1000;
const elegirHora = (k, dia) => k === 0 && dia === 0 ? 'ahora' : D.inicioHora(dia) - k * HORA;
function horaElegida(dia) {
  if (E.hora === 'ahora') return dia ? null : 0;
  const k = E.hora == null ? -1 : (D.inicioHora(dia) - E.hora) / HORA;
  return k >= 0 && k < 24 ? k : null;
}

function direccion(c) {
  const p = new URLSearchParams();
  if (CON_NOMBRE.includes(c.vista)) p.set('vista', c.vista);
  if (c.vista === 'edificio') { if (c.edificio != null) p.set('edificio', c.edificio); else p.set('vista', 'edificio'); }
  if (DENTRO.includes(c.vista)) p.set('nodo', c.nodo);
  if (c.vista === 'hora' && c.grupo != null) p.set('edificio', c.grupo);
  if (c.vista === 'comparar' && c.sel?.length) p.set('nodos', c.sel.join(','));
  const q = p.toString();
  return q ? '/?' + q : '/';
}

function leerDireccion() {
  const p = new URLSearchParams(location.search), vista = p.get('vista');
  E.vista = CON_NOMBRE.includes(vista) && (!DENTRO.includes(vista) || p.has('nodo')) ? vista : p.has('nodo') ? 'nodo' : p.has('edificio') || vista === 'edificio' ? 'edificio' : 'general';
  E.edificio = E.vista === 'edificio' ? p.get('edificio') : null;
  E.nodo = p.get('nodo');
  E.grupo = E.vista === 'hora' ? p.get('edificio') : null;
  if (p.has('nodos')) elegir(p.get('nodos').split(',').filter(Boolean));
}

// Cada paso del historial del navegador guarda su vista y su pila: el botón «Volver», el del navegador y el
// gesto del teléfono hacen lo mismo, y también funciona al regresar desde el historial o el modo pared.
const foto = () => ({ vista: E.vista, edificio: E.edificio, nodo: E.nodo, grupo: E.grupo, dia: E.dia, hora: E.hora, todas: E.todas, soloMal: E.soloMal, y: alturaPendiente ?? window.scrollY });
const guardarPaso = (modo = 'replaceState') => history[modo]({ foto: foto(), pila, visto: E.visto }, '', direccion(E));

function ir(cambios, { reemplazar = false } = {}) {
  const antes = foto(), vista = cambios.vista || E.vista, dentro = DENTRO.includes(vista), otra = vista !== E.vista, nuevoPaso = !reemplazar && (otra || cambios.edificio != null && cambios.edificio !== E.edificio);
  if (nuevoPaso) {
    // Si se entra a un nodo desde una hora, esa es la hora a la que hay que volver.
    if (dentro && cambios.hora != null) antes.hora = E.hora = cambios.hora;
    guardarPaso();
    pila = dentro ? [...pila, antes] : [];
    if (!dentro) Object.assign(E, { visto: null, dia: 0, hora: null, grupo: null });
  }
  Object.assign(E, otra ? { todas: false } : {}, cambios);
  if (E.vista === 'comparar') elegir(E.sel || elegidos());
  guardarPaso(nuevoPaso ? 'pushState' : 'replaceState');
  if (nuevoPaso) { alturaPendiente = null; window.scrollTo(0, 0); }
  pintar();
}

function restaurar(paso) {
  const visitado = DENTRO.includes(E.vista) ? E.nodo : E.visto;
  if (paso?.foto) { const { y, ...f } = paso.foto; Object.assign(E, { sel: null }, f); pila = paso.pila || []; alturaPendiente = y; if (E.vista === 'comparar') leerDireccion(); }
  else { Object.assign(E, { dia: 0, hora: null, todas: false, soloMal: false }); leerDireccion(); pila = []; alturaPendiente = 0; }
  E.visto = DENTRO.includes(E.vista) ? null : visitado ?? paso?.visto ?? null;
}
// Después de volver, la página queda a la misma altura y con el nodo visitado a la vista.
function acomodar() {
  if (alturaPendiente == null || !nodos.length) return;
  window.scrollTo(0, alturaPendiente);
  alturaPendiente = null;
  const visto = document.querySelector('[data-visto]');
  visto?.scrollIntoView({ block: 'nearest' });
  visto?.focus({ preventScroll: true });
}

function volver() {
  if (pila.length) { history.back(); return; }
  // Se llegó con un enlace directo: no hay a dónde regresar, así que se sube un nivel.
  const visitado = E.nodo;
  Object.assign(E, E.vista === 'nodo' ? { vista: 'general', visto: visitado } : { vista: 'nodo' }, { hora: null, dia: 0, todas: false });
  guardarPaso();
  window.scrollTo(0, 0);
  pintar();
}
function textoVolver({ todos, edsTodos }) {
  const p = pila.at(-1) || { vista: E.vista === 'nodo' ? 'general' : 'nodo', nodo: E.nodo };
  const lugar = { general: 'General', hora: p.hora == null ? 'Por hora' : p.hora === 'ahora' ? 'esta hora' : 'las ' + enPunto(p.hora), comparar: 'Comparar', calibraciones: 'Calibraciones', configurar: 'Configurar', calibrar: 'Calibrar' }[p.vista];
  return 'Volver a ' + (lugar || (p.vista === 'nodo' ? todos.find(q => q.clave === p.nodo)?.nombre : (edsTodos.find(b => b.clave === (p.edificio || '').toLowerCase()) || edsTodos[0])?.nombre) || 'General');
}

// Enlaces de verdad: se pueden abrir en otra pestaña y funcionan con el teclado.
const enlace = (cambios, opciones) => ({ href: direccion({ ...E, ...cambios }), onclick: e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); ir(cambios, opciones); } });
const aNodo = (q, hora) => ({ ...enlace({ vista: 'nodo', nodo: q.clave, ...(hora == null ? {} : { hora }) }), 'data-visto': q.clave === E.visto && !DENTRO.includes(E.vista) });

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
// Dentro de un nodo sigue marcada la sección de la que se vino.
const seccionActiva = () => DENTRO.includes(E.vista) ? pila[0]?.vista || 'general' : E.vista;
function navegacion() {
  const activa = seccionActiva();
  return [
    h('strong.marca', null, 'Microalgas'),
    h('nav.secciones', { 'aria-label': 'Secciones' }, SECCIONES.map(([vista, nombre]) => h('a', { ...enlace({ vista, ...(vista === 'edificio' ? { edificio: E.edificio } : {}) }), 'aria-current': vista === activa ? 'page' : null }, nombre))),
  ];
}
const alLado = antes => h('div.al-lado', null, antes, h('a', { ...enlace({ vista: 'calibraciones' }), 'aria-current': seccionActiva() === 'calibraciones' ? 'page' : null }, 'Calibrar'), h('a', { href: '/historial' }, 'Historial'), h('a.a-pared', { href: '/pared' }, 'Modo pared'), h('span.hora', null, D.reloj()));
const pastilla = (nombre, activa, atributos) => h((atributos.href ? 'a' : 'button') + '.pastilla', { ...atributos, 'aria-pressed': atributos.href ? null : String(!!activa), 'aria-current': atributos.href && activa ? 'true' : null }, nombre);
const botonVolver = c => h('button.pastilla.volver', { onclick: volver }, '‹ ' + textoVolver(c));

const viendo = c => V.boton({ todos: c.todos, eds: c.edsTodos, alGuardar: () => { E.soloMal = false; E.visto = null; guardarPaso(); pintar(); } });
const filtros = c => [
  viendo(c),
  h('button.pastilla.por-revisar', { 'aria-pressed': String(E.soloMal), disabled: !c.malos.length, title: E.soloMal ? 'Volver a mostrar todos' : 'Dejar solo los nodos con problemas', onclick: () => ir({ soloMal: !E.soloMal }) }, 'Por revisar: ' + c.malos.length),
];

// Un nodo con problemas que este equipo no eligió ver: se avisa igual, en una línea.
function avisoFuera({ fuera, todos, edsTodos }) {
  if (!fuera.length || DENTRO.includes(E.vista)) return null;
  const uno = fuera.length === 1 && fuera[0], ver = () => V.abrir({ todos, eds: edsTodos, ademas: fuera, alGuardar: () => { guardarPaso(); pintar(); } });
  return h('p.fuera', null, 'Fuera de lo que elegiste: ', uno ? h('a', aNodo(uno), uno.nombre + ', ' + D.enMinuscula(uno.corto)) : h('button', { onclick: ver }, fuera.length + ' nodos por revisar'));
}

function mitad(c, { cielo = 'bosque', estado = 'ok', clave, claveArte = clave, clase = '', arriba, dibujo, titulo, sub, cuerpo }) {
  return h('section.mitad', { 'data-cielo': cielo, 'data-estado': estado, 'aria-label': 'Lo que estás mirando' },
    h('header.cabecera', null, arriba || navegacion()),
    h('div.mitad-arte', { 'data-clave': claveArte }, A.arte('gran', dibujo)),
    h('div.mitad-pie' + clase, { 'data-clave': clave },
      h('div.titular', null, h('h1', null, titulo), sub && h('p', null, sub)),
      cuerpo, c && avisoFuera(c)));
}
const detalle = (clave, cabeza, ...cuerpo) => h('section.detalle.papel', { 'aria-label': 'Detalle' }, h('div.detalle-cabeza', null, h('div.pastillas', null, cabeza), alLado()), h('div.detalle-cuerpo', { 'data-clave': clave }, cuerpo));
const numeros = pares => h('div.numeros', null, pares.map(([v, u]) => h('span.numero', null, num(v), h('small', null, u))));

const especie = q => A.ESPECIES[q.dibujo];
const mini = (q, clase, filas) => A.arte(clase, t => especie(q)(t + q.d.num * 3, filas * 2, filas, q.energia, false));
const vivo = (q, c) => q.e === 'sin' ? null : q[c];
const cuantosBien = (n, de) => n === de ? (de === 1 ? 'El nodo está bien' : 'Los ' + de + ' nodos están bien') : n + ' de ' + de + ' nodos ' + (n === 1 ? 'está bien' : 'están bien');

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
    mitad(null, { clave: 'inicio', dibujo: t => A.gota(t, 88, 44, vacio ? 1 : 0.45, true), titulo: vacio ? 'Todavía no llega ninguna señal' : sinPanel ? 'Sin conexión con el panel' : 'Conectando…', sub: vacio ? 'Cuando un nodo se conecte, aparecerá aquí solo.' : null }),
    detalle('inicio', [], null),
  ];
}

// ---------- General ----------
function pista({ todos, edsTodos, mios }) {
  if (E.soloMal || todos.length < 2 || mios.length < todos.length || !V.recuerdo().pista) return null;
  return h('div.pista', { 'data-clave': 'pista' }, h('span', null, '¿Solo te interesan algunos? Este equipo puede recordarlos.'), h('span', null,
    h('button.texto', { onclick: () => V.abrir({ todos, eds: edsTodos, alGuardar: () => pintar() }) }, 'Elegir mis nodos'),
    h('button.texto.suave', { onclick: () => { V.recordar({ pista: false }); pintar(); } }, 'Ahora no')));
}

function general(c) {
  const { lista, eds, tab, mios, todos } = c, malos = lista.filter(q => q.mal), pocos = lista.length <= POCOS, uno = eds.length === 1 && mios.length < todos.length && !eds[0].sinNombre && eds[0];
  const nube = servidor.modo_servidor === 'gateway' && !servidor.atlas_disponible && servidor.pendientes_atlas > 0;
  return [
    mitad(c, {
      clave: 'general', claveArte: uno ? 'general-' + uno.dibujo : 'general', dibujo: uno ? t => A.ESPECIES[uno.dibujo](t + 15, 88, 44, 1, true) : t => A.gota(t, 88, 44, 1, true),
      titulo: E.soloMal ? contar(lista.length, 'nodo', 'nodos') + ' por revisar' : cuantosBien(lista.length - malos.length, lista.length),
      sub: eds.length === 1 ? [!eds[0].sinNombre && eds[0].nombre, eds[0].cultivo].filter(Boolean).join(', ') : eds.every(b => !b.sinNombre) ? 'En ' + eds.length + ' edificios' : null,
      cuerpo: malos.length > 0 && h('div.avisos', null, malos.slice(0, 4).map(q => h('a.aviso', { ...aNodo(q), 'data-visto': null, 'data-estado': q.e }, h('span.ficha', null, q.id), h('span', null, h('b', null, q.corto), h('span', null, q.nombre + (q.edificio.sinNombre ? '. ' : ', ' + q.edificio.nombre + '. ') + q.frase)))),
        malos.length > 4 && h('p', null, 'y ' + (malos.length - 4) + ' más, marcados al lado')),
    }),
    detalle('general', filtros(c),
      nube && h('p.nota', { 'data-clave': 'nube' }, 'Sin conexión con la nube. Todo se sigue guardando aquí.'),
      pista(c),
      h('div.bloques', { 'data-clave': 'bloques', 'data-pocos': pocos }, eds.map(b => pocos ? bloquePocos(b, lista, tab) : bloque(b)))),
  ];
}

function nombreEdificio(b) {
  const vivos = D.conSenal(b.nodos);
  return h('a.edificio', enlace({ vista: 'edificio', edificio: b.clave }), h('span.edificio-nombre', null, b.nombre), h('span', null, b.cultivo || 'pH ' + num(D.media(vivos, 'ph')) + ' · ' + num(D.media(vivos, 'temp')) + ' °C'), h('span.edificio-estado', { 'data-estado': b.peor }, b.mal ? b.mal + ' por revisar' : 'Todo bien'));
}
function bloque(b) {
  return h('div.bloque', { 'data-clave': 'bloque-' + b.clave }, nombreEdificio(b), h('div.bloque-nodos', null, b.nodos.map(q => h('a.mini', { ...aNodo(q), 'data-estado': q.e, title: q.nombre, 'aria-label': describir(q) }, mini(q, 'arte-mini', 12),
    h('span.mini-datos', null, h('span', null, h('small', null, q.id), h('b', { 'data-estado': D.estadoMedida(q, 'ph') }, num(vivo(q, 'ph')))), h('small.mini-temp', { 'data-estado': D.estadoMedida(q, 'temp') }, q.e === 'sin' ? 'Sin señal' : [num(q.temp) + '\u00a0°', h('i', null, 'C')]), !q.conNumero && h('small.mini-nombre', null, q.nombre))))));
}
// Con pocos nodos hay lugar para mostrar cada uno con su nombre y su día completo.
function bloquePocos(b, lista, tab) {
  return h('div.bloque-pocos', { 'data-clave': 'bloque-' + b.clave, estilo: { '--nodos': b.nodos.length } }, !(b.sinNombre && b.nodos.length === lista.length) && nombreEdificio(b), filas(b.nodos, lista, tab, lista.length));
}
const describir = q => q.nombre + (q.e === 'sin' ? '' : ', pH ' + num(q.ph) + ', ' + num(q.temp) + ' grados') + '. ' + q.corto;

// Con pocos nodos (`cuantos`) cada renglón crece hasta llenar el alto, y su dibujo gana detalle en vez de solo agrandarse.
const RENGLONES = { 1: 30, 2: 22, 3: 17, 4: 13 };
function filas(qs, escala, tab, cuantos) {
  const alto = cuantos ? RENGLONES[cuantos] || 10 : 9, letras = Math.max(9, ...escala.flatMap(q => q.nombre.split(/\s+/).map(p => p.length)));
  return h('div.filas', { 'data-pocos': cuantos || null, estilo: { '--renglones': alto, '--letras': letras } }, qs.map(q => h('a.fila', { ...aNodo(q), 'data-clave': 'fila-' + q.clave, 'data-estado': q.e, 'aria-label': 'Ver ' + describir(q) }, mini(q, 'arte-fila', alto),
    h('span.fila-nombre', null, h('b', null, q.nombre), h('span', null, q.corto)),
    [['ph', 'pH'], ['temp', '°C']].map(([c, u]) => h('span.fila-medida', { 'data-medida': c, 'data-estado': D.estadoMedida(q, c) }, h('span', null, num(vivo(q, c)), h('small', null, u)), curvita(tab.delDia(q, c)))))));
}

// ---------- Edificio ----------
function edificio(c) {
  const { eds, tab } = c, b = eds.find(x => x.clave === (E.edificio || '').toLowerCase()) || eds[0], vivos = D.conSenal(b.nodos), malos = b.nodos.filter(q => q.mal), n = b.nodos.length;
  const relieves = [['pH del edificio', 'ph', ''], ['Temperatura', 'temp', ' °C']].map(([nombre, m, u]) => ({ nombre: b.sinNombre ? nombre.replace(' del edificio', '') : nombre, u, m: tab.extremos(b.nodos, m), v: Array.from({ length: 24 }, (_, a) => tab.promedio(b.nodos, 23 - a, m)) }));
  return [
    mitad(c, {
      clave: 'edificio-' + b.clave, estado: b.peor, clase: '.grande', dibujo: t => A.ESPECIES[b.dibujo](t + 15, 88, 44, 1, true), titulo: b.nombre,
      sub: (b.cultivo ? b.cultivo + '. ' : '') + (malos.length ? (n > 1 && !E.soloMal ? cuantosBien(n - malos.length, n) + '. ' : '') + malos.slice(0, 3).map(q => q.nombre + ': ' + D.enMinuscula(q.corto)).join('. ') + '.' : n === 1 ? 'Su nodo está bien' : 'Los ' + n + ' nodos están bien'),
      cuerpo: numeros([[D.media(vivos, 'ph'), 'pH'], [D.media(vivos, 'temp'), '°C']]),
    }),
    detalle('edificio-' + b.clave, filtros(c),
      eds.length > 1 && h('nav.pastillas', { 'aria-label': 'Qué edificio ver' }, eds.map(x => pastilla(x.nombre, x === b, enlace({ vista: 'edificio', edificio: x.clave })))),
      b.sinNombre && h('p.nota', null, 'Para verlos por edificio, escribe el edificio al configurar cada nodo.'),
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
function grafico(g, k, horas, listo, dia = 0) {
  const etiquetas = listo && g.etiquetas?.length ? g.etiquetas : null, cortas = etiquetas?.every(e => e.texto.length <= 3);
  return h('div.grafico', null,
    h('div.grafico-cabeza', null, h('h2', null, g.nombre), h('span', null, g.lectura)),
    h('div.grafico-cuerpo', null,
      h('div.grafico-escala', { 'aria-hidden': 'true' }, h('span', null, g.vacio ? '' : num(g.hi)), h('span', null, g.vacio ? '' : num(g.lo))),
      h('div.grafico-lienzo', { 'data-etiquetas': etiquetas && (cortas ? 'fuera' : 'dentro') },
        h('span.marca-hora', { 'aria-hidden': 'true', estilo: { transform: 'translateX(' + (23 - k) * 100 + '%)' } }),
        g.vacio || !listo ? h('p.grafico-vacio', null, listo ? 'Sin datos en estas 24 horas' : 'Cargando…') : h('svg:svg.curva', { viewBox: '0 0 240 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': g.aria }, g.banda && h('svg:rect.sano', { x: 0, width: 240, y: g.banda.y, height: g.banda.alto }), h('svg:path.franja', { d: g.franja }), linea(g.resto, 'resto'), linea(g.linea, 'linea'), linea(g.suelto || 'M0 0', 'suelto')),
        g.nombreSuelto && h('span.nombre-suelto', { 'aria-hidden': 'true', estilo: { top: g.altoSuelto } }, g.nombreSuelto),
        etiquetas?.map(e => h('span.etiqueta', { 'aria-hidden': 'true', 'data-suelta': e.suelta, estilo: { top: e.y + '%' } }, e.texto)),
        h('div.toques', null, D.reves(horas).map((x, i) => h('button', { tabindex: '-1', 'aria-label': 'Ver las ' + enPunto(x.t), title: enPunto(x.t), onclick: () => ir({ hora: elegirHora(23 - i, dia) }) }))))));
}
function eje(horas, conEtiquetas) {
  return h('div.eje', { 'aria-hidden': 'true', 'data-etiquetas': conEtiquetas ? 'fuera' : null }, [23, 18, 12, 6, 0].map(k => h('span', { estilo: k ? { left: (23 - k) / 24 * 100 + '%' } : { right: '0' } }, k || horas[0].t < D.inicioHora(0) ? enPunto(horas[k].t) : 'Ahora')));
}
const leyenda = partes => h('div.leyenda', null, partes.filter(Boolean).map(([c, t]) => h('span.' + c, null, c !== 'nota' && h('i'), t)));
const cuando = x => x.corre ? 'Esta hora' : 'A las ' + enPunto(x.t);

// ---------- Nodo ----------
const propio = q => servidor.modo_servidor !== 'central' && q.d.gateway_id === servidor.gateway_id;

// «Anterior» y «Siguiente» recorren lo que se estaba mirando: el edificio, la comparación o la lista de este equipo.
function vecinos(q, { todos, lista, mios, edsTodos }) {
  const p = pila.at(-1), b = p?.vista === 'edificio' && (edsTodos.find(x => x.clave === (p.edificio || '').toLowerCase()) || edsTodos[0]);
  const base = p?.vista === 'comparar' ? elegidos().map(clave => todos.find(x => x.clave === clave)).filter(Boolean) : b ? lista.filter(x => x.edificio === b) : p?.vista === 'calibraciones' ? mios : lista;
  return base.includes(q) ? base : mios.includes(q) ? mios : todos;
}

function nodo(c) {
  const { todos, tab, nodo: q } = c, f = tab.de(q), k = horaElegida(0) ?? Math.max(0, f.findIndex((x, j) => j > 0 && !x.sin)), x = f[k], fila = vecinos(q, c), i = fila.indexOf(q), conPares = todos.some(o => o !== q && o.grupo === q.grupo);
  const graficos = [['pH', 'ph', '', 0.6], ['Temperatura', 'temp', ' °C', 2]].map(([nombre, m, u, minimo]) => {
    const sano = q.rangos[m], s = D.reves(f).map(z => z[m]), mins = D.reves(f).map(z => z[m + 'Min'] ?? null), maxs = D.reves(f).map(z => z[m + 'Max'] ?? null), otros = conPares && !sano ? Array.from({ length: 24 }, (_, j) => tab.demas(q, 23 - j, m)) : [];
    const [lo, hi] = D.limites([...mins, ...maxs, ...otros, ...(sano || [])], minimo), demas = otros[23 - k], v = D.ok(s);
    return { m, nombre, lo, hi, vacio: !v.length, banda: D.banda(sano, lo, hi), franja: D.franja(mins, maxs, lo, hi), linea: D.trazo(s, lo, hi), resto: D.trazo(otros, lo, hi), conResto: D.ok(otros).length > 0,
      aria: nombre + ' en las últimas 24 horas' + (v.length ? ', entre ' + num(Math.min(...v)) + ' y ' + num(Math.max(...v)) : '') + (sano ? ', con el rango sano de su cultivo' : ''),
      lectura: cuando(x) + (x[m] == null ? ', sin datos' : ': ' + num(x[m]) + u) + (sano ? '. Rango sano: ' + num(sano[0]) + ' a ' + num(sano[1]) + u : demas == null ? '' : '. Los demás: ' + num(demas) + u) };
  });
  const listo = D.listas([q], 0), desde = E.todas ? 0 : Math.max(0, Math.min(20, k - 1)), vecino = d => fila[(i + d + fila.length) % fila.length];
  const paso = (d, nombre) => h('button.pastilla', { 'data-paso': d, disabled: fila.length < 2, title: fila.length > 1 ? vecino(d).nombre : null, onclick: () => ir({ nodo: vecino(d).clave }, { reemplazar: true }) }, nombre);
  const entre = (z, m) => h('small', null, ' entre ' + num(z[m + 'Min']) + ' y ' + num(z[m + 'Max']));
  const conRango = graficos.some(g => g.banda), conResto = graficos.some(g => g.conResto);
  return [
    mitad(c, {
      // En el teléfono «Volver» va arriba de todo: la otra mitad queda más abajo.
      arriba: [navegacion()[0], botonVolver(c), navegacion()[1]],
      clave: 'nodo-' + q.clave, estado: q.e, clase: '.grande', dibujo: t => especie(q)(t + q.d.num * 3, 88, 44, q.energia, true), titulo: q.nombre,
      sub: (q.donde ? q.donde + '. ' : '') + (q.mal ? q.corto + '. ' + q.frase + '.' + (q.e === 'sin' && q.d.ultima ? ' Esto fue lo último que midió.' : '') : q.frase + '.'),
      cuerpo: numeros([[q.ph, 'pH'], [q.temp, '°C']]),
    }),
    detalle('nodo-' + q.clave, [botonVolver(c), paso(-1, 'Anterior'), paso(1, 'Siguiente')],
      h('div.graficos', null, graficos.map(g => h('div', { 'data-estado': D.estadoMedida(q, g.m) }, grafico(g, k, f, listo))), eje(f),
        leyenda([['linea', 'Promedio de cada hora'], ['franja', 'Del mínimo al máximo'], conRango && ['sano', 'Rango sano de su cultivo'], conResto && ['resto', 'Los demás nodos']])),
      otrasMedidas(q),
      tarjetaCalibrar(q),
      h('div.tabla', null,
        h('div.tabla-cabeza', null, h('h2', null, 'Resumen por hora'), h('button.texto', { onclick: () => ir({ todas: !E.todas }) }, E.todas ? 'Ver menos' : 'Ver las 24 horas')),
        h('div', { role: 'table', 'aria-label': 'Resumen por hora' },
          h('div.tabla-fila.tabla-titulos', { role: 'row' }, ['Hora', 'pH', 'Temperatura', 'Lecturas'].map(t => h('span', { role: 'columnheader' }, t))),
          f.slice(desde, E.todas ? 24 : desde + 4).map(z => h('div.tabla-fila', { role: 'row', 'data-actual': z === x },
            h('span', { role: 'cell' }, z.corre ? 'Esta hora' : enPunto(z.t)),
            h('span', { role: 'cell', 'data-lejos': !!z.fuera.ph }, h('b', null, num(z.ph)), z.ph != null && entre(z, 'ph')),
            h('span', { role: 'cell', 'data-lejos': !!z.fuera.temp }, h('b', null, num(z.temp)), z.temp != null && [h('small.unidad', null, ' °C'), entre(z, 'temp')]),
            h('span', { role: 'cell' }, z.sin ? (listo ? 'Sin datos' : 'Cargando…') : z.lecturas ?? '—'))))),
      equipo(q)),
  ];
}

const OTRAS = { conductividad: ['Conductividad', 0], salinidad: ['Salinidad', 2], tds: ['Sólidos disueltos', 0], orp: ['Potencial redox', 0], oxigeno: ['Oxígeno disuelto', 1], gravedad_especifica: ['Gravedad específica', 3] };
function otrasMedidas(q) {
  const otras = Object.entries(OTRAS).filter(([c]) => q.d.ultima?.mediciones?.[c]);
  return otras.length > 0 && h('div.otras', null, otras.map(([c, [nombre, d]]) => { const m = q.d.ultima.mediciones[c]; return h('span', null, h('small', null, nombre), h('b', null, M.esInvalida(m) ? '—' : num(m.valor, d), h('small', null, ' ' + (m.unidad || '')))); }));
}

// Hace cuánto se calibró y si conviene repetirlo. Solo en los nodos de este servidor.
const MEDIDA = { ph: ['el pH', 'pH calibrado', 'pH sin calibrar'], temperatura: ['la temperatura', 'Temperatura calibrada', 'Temperatura sin calibrar'], orp: ['el potencial redox', 'Potencial redox calibrado', 'Potencial redox sin calibrar'] };
const medida = m => MEDIDA[m] || ['la ' + M.label(m).toLowerCase(), M.label(m) + ' calibrada', M.label(m) + ' sin calibrar'];
function tarjetaCalibrar(q) {
  if (!propio(q)) return null;
  const cal = D.calibracion(q), tarjeta = (tono, titulo, texto, boton) => h('div.tarjeta', { 'data-tono': tono }, h('div', null, h('b', null, titulo), h('span', null, texto)), boton && h('a.pastilla' + (tono === 'aviso' ? '.principal' : ''), enlace({ vista: 'calibrar', nodo: q.clave }), 'Calibrar'));
  if (!cal) return tarjeta('calma', 'Este nodo todavía no se calibra desde aquí', 'Hay que actualizar su programa a la versión 2.2.0 o más nueva.');
  if (q.e === 'sin') return tarjeta('calma', 'Primero hay que recuperar su señal', 'Revisa que esté enchufado y cerca del wifi. Cuando vuelva, podrás calibrarlo aquí.');
  const texto = cal.medidas.filter(x => D.PRINCIPALES.includes(x.m) || !x.nunca || x.toca).map(x => x.nunca ? medida(x.m)[2] : medida(x.m)[1] + (x.dias == null ? '' : ' ' + D.haceDias(x.dias).toLowerCase())).join('. ') + '.';
  if (q.dudas.length || q.falla.length) return tarjeta('aviso', 'Revisa la sonda antes de calibrar', 'Su señal no es confiable: mira que esté bien conectada y sumergida. ' + texto, true);
  if (!cal.pendientes.length) return tarjeta('calma', 'Calibración al día', texto, true);
  return tarjeta('aviso', q.e === 'lejos' ? 'Antes de corregir el cultivo, revisa la sonda' : 'Conviene calibrar ' + D.juntar(cal.pendientes.map(x => medida(x.m)[0])), texto, true);
}

const CALIDAD = { valida: 'Calibrada', sin_calibrar: 'Sin calibrar', sospechosa: 'Dudosa', invalida: 'No válida' };
function equipo(q) {
  const u = q.d.ultima, vals = M.readings(u?.mediciones).map(([, m]) => m), peorCalidad = ['invalida', 'sospechosa', 'sin_calibrar', 'valida'].find(c => vals.some(m => m.calidad === c)), error = vals.find(m => m.error)?.error;
  const wifi = u?.estado_conexion?.rssi_dbm ?? u?.diagnostico?.rssi_dbm, cola = u?.diagnostico?.cola_pendiente;
  const datos = [
    ['Uso', M.context(q.contexto)], ['Medición', (CALIDAD[peorCalidad] || 'Sin mediciones') + (error ? ' (' + error + ')' : '')], ['Última señal', q.edad == null ? 'Todavía ninguna' : 'hace ' + M.ageText(q.edad)],
    wifi != null && ['Señal wifi', (wifi >= -60 ? 'Buena' : wifi >= -72 ? 'Regular' : 'Débil') + ' (' + wifi + ' dBm)'], cola > 0 && ['Horas por enviar', cola], ['Mide cada', (q.d.intervalo_esperado_seg || 60) + ' segundos'], ['Código', q.d.gateway_id + ' · ' + q.d.nodo],
  ].filter(Boolean);
  return h('div.equipo', null,
    h('div.pastillas', null, propio(q) && h('button.pastilla', { onclick: () => medir(q), disabled: E.orden === q.clave }, 'Medir ahora'), h('a.pastilla', enlace({ vista: 'comparar', sel: [q.clave] }), 'Comparar'), h('a.pastilla', enlace({ vista: 'configurar', nodo: q.clave }), 'Configurar'), h('a.pastilla', { href: '/historial?nodo=' + encodeURIComponent(q.clave) }, 'Otras fechas y descarga')),
    h('details', null, h('summary', null, 'Datos del equipo'), h('dl', null, datos.map(([t, v]) => h('div', null, h('dt', null, t), h('dd', null, String(v)))))));
}

const rutaDe = q => '/api/v1/nodos/' + encodeURIComponent(q.d.gateway_id) + '/' + encodeURIComponent(q.d.nodo);
const enviar = (url, method, cuerpo) => M.json(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
async function medir(q) {
  E.orden = q.clave;
  pintar();
  try {
    await enviar(rutaDe(q) + '/orden', 'POST', { accion: 'medir_ahora' });
    M.avisar('Pedido enviado. ' + q.nombre + ' mide en unos segundos.');
  } catch (e) { M.avisar('No se pudo enviar el pedido. Vuelve a intentarlo.'); }
  setTimeout(() => { E.orden = null; pintar(); }, 2500);
}

// ---------- Por hora ----------
const DIAS = ['Últimas 24 horas', 'El día anterior', 'Hace dos días'];
function porHora(c) {
  const { lista, eds, tab } = c, dia = E.dia, b = E.grupo == null ? null : eds.find(x => x.clave === E.grupo.toLowerCase()), grupo = b ? b.nodos : lista, todas = lista.map(q => tab.de(q));
  const conDatos = Array.from({ length: 24 }, (_, j) => j).find(j => j > 0 && todas.some(f => !f[j].sin)), k = horaElegida(dia) ?? conDatos ?? 0, x = todas[0][k], deDia = D.esDeDia(x.t), ya = x.corre, hora = elegirHora(k, dia);
  // Con varios cultivos, un promedio de todos no dice nada: va una línea por edificio.
  const separados = !b && D.variosCultivos(eds), nombres = qs => qs.length > 2 ? qs.length + ' nodos' : qs.map(q => q.nombre).join(' y ');
  const arriba = h('div.hora-barra', null,
    h('span.dias', { role: 'group', 'aria-label': 'Qué día ver' }, h('button', { 'aria-label': 'Un día antes', title: 'Un día antes', disabled: dia >= 2, onclick: () => ir({ dia: dia + 1, hora: null }) }, '‹'), h('span', null, DIAS[dia]), h('button', { 'aria-label': 'Un día después', title: 'Un día después', disabled: dia <= 0, onclick: () => ir({ dia: dia - 1, hora: null }) }, '›')),
    eds.length > 1 && h('span.pastillas', { role: 'group', 'aria-label': 'Qué edificio ver' }, pastilla('Todos', !b, { onclick: () => ir({ grupo: null }) }), eds.map(e => pastilla(e.letra, e === b, { title: e.nombre, 'aria-label': e.nombre, onclick: () => ir({ grupo: e.clave }) }))));
  if (!D.listas(lista, dia)) return [mitad(c, { cielo: deDia ? 'lima' : 'oceano', clave: 'cargando', claveArte: deDia ? 'sol' : 'luna', dibujo: t => (deDia ? A.sol : A.luna)(t, 80, 40, 1, !deDia), titulo: 'Por hora', sub: 'Buscando los datos…' }), detalle('cargando', filtros(c), arriba)];

  const en = q => tab.de(q)[k], lejos = lista.filter(q => en(q).lejos), sin = lista.filter(q => en(q).sin), dudan = lista.filter(q => en(q).dudas.length), phs = tab.valores(lista, k, 'ph');
  const juzgados = lista.filter(q => !en(q).sin && (q.rangos.ph || q.rangos.temp)), tiene = ya ? 'tiene' : 'tenía';
  function resumen() {
    if (sin.length === lista.length) return 'No hay datos de esta hora';
    if (lejos.length === 1) {
      const q = lejos[0], m = en(q).fuera.ph ? 'ph' : 'temp', como = en(q).fuera[m];
      return q.rangos[m] ? q.nombre + ' ' + tiene + (m === 'ph' ? ' el pH ' + como : ' la temperatura ' + (como === 'alto' ? 'alta' : 'baja')) + ' para su cultivo: ' + num(en(q)[m]) + D.UNIDAD[m] : q.nombre + ' se alejó del resto: pH ' + num(en(q).ph);
    }
    if (lejos.length) return nombres(lejos) + (lejos.every(q => q.rangos.ph || q.rangos.temp) ? (ya ? ' están' : ' estaban') + ' fuera de su rango' : ' se alejaron del resto');
    if (sin.length) return nombres(sin) + (sin.length > 1 ? ' no enviaron' : ' no envió') + ' datos a esta hora';
    if (dudan.length) return nombres(dudan) + (dudan.length > 1 ? ' dieron mediciones dudosas' : ' dio una medición dudosa');
    if (juzgados.length === lista.length) return lista.length > 1 ? 'Todos en el rango de su cultivo' : 'En el rango de su cultivo';
    if (lista.length < 2 || !phs.length || separados) return null;
    return Math.max(...phs) - Math.min(...phs) <= 1.2 ? 'Todos los nodos midieron parecido' : 'El pH va de ' + num(Math.min(...phs)) + ' a ' + num(Math.max(...phs));
  }
  const curvas = [['pH', 'ph', '', 0.6], ['Temperatura', 'temp', ' °C', 2]].map(([nombre, m, u, minimo]) => ({ nombre, m, u, ...(separados ? D.curvasEdificios(tab, eds, lista, m, minimo) : D.curvasDia(tab, b && D.variosCultivos(eds) ? grupo : lista, grupo, m, minimo)) }));
  const aparte = [...new Set(curvas.flatMap(g => g.aparte))], sinContar = [...new Set(curvas.flatMap(g => g.dudosos || []))], conRango = curvas.some(g => g.banda), porRango = aparte.length > 0 && aparte.every(q => q.rangos.ph || q.rangos.temp);
  const renglon = (nombre, qs) => h('div', null, h('span', null, nombre), h('span', null, h('b', null, num(tab.promedio(qs, k, 'ph'))), ' pH'), h('span', null, h('b', null, num(tab.promedio(qs, k, 'temp'))), ' °C'));
  const partes = separados
    ? [['linea', 'Promedio de cada edificio'], aparte.length > 0 && ['suelto', porRango ? 'Fuera de su rango' : 'Lejos del resto']]
    : [['linea', grupo.length > 1 ? 'Promedio' : grupo[0].nombre], ['franja', 'Del mínimo al máximo' + (grupo.length < 2 ? '' : aparte.length || sinContar.length ? ' de los demás nodos' : b ? ' de sus ' + grupo.length + ' nodos' : ' de los ' + lista.length + ' nodos')], conRango && ['sano', 'Rango sano'], b && eds.length > 1 && !D.variosCultivos(eds) && ['resto', 'Los otros edificios'], aparte.length > 0 && ['suelto', D.juntar(aparte.map(q => q.nombre)) + (porRango ? ', fuera de su rango' : ', lejos del resto')], sinContar.length > 0 && ['nota', 'Sin contar ' + nombres(sinContar) + ', con mediciones dudosas']];
  return [
    mitad(c, {
      cielo: deDia ? 'lima' : 'oceano', clave: 'hora', claveArte: deDia ? 'sol' : 'luna', clase: '.reloj', dibujo: t => (deDia ? A.sol : A.luna)(t, 80, 40, 1, !deDia), titulo: ya ? 'Esta hora' : enPunto(x.t), sub: resumen(),
      cuerpo: [
        h('div.cambiar-hora', null, h('button', { 'aria-label': 'Hora anterior', disabled: k >= 23, onclick: () => ir({ hora: elegirHora(Math.min(23, k + 1), dia) }) }, '‹'), h('button', { 'aria-label': 'Hora siguiente', disabled: k <= 0, onclick: () => ir({ hora: elegirHora(Math.max(0, k - 1), dia) }) }, '›')),
        h('div.renglones', null, !separados && renglon(eds.length > 1 ? 'Todos' : eds[0].cultivo || (lista.length > 1 ? 'Todos' : lista[0].nombre), lista), eds.length > 1 && eds.length <= 6 && eds.map(e => renglon(e.nombre + (e.cultivo ? ', ' + e.cultivo : ''), e.nodos))),
      ],
    }),
    detalle('hora', filtros(c), arriba,
      h('div.graficos', { 'data-alto': !separados && (b || lista.length <= POCOS) ? 'mucho' : 'normal', 'data-clave': 'curvas-' + dia + '-' + (b ? b.clave : 'todos') }, curvas.map(g => {
        if (separados) return grafico({ ...g, lectura: 'Una línea por cultivo', aria: g.nombre + ' de cada edificio en 24 horas' }, k, todas[0], true, dia);
        const r = g.rango(k), v = D.ok(g.media);
        return grafico({ ...g, nombreSuelto: g.aparte[0]?.nombre, aria: g.nombre + (b ? ' ' + D.delEdificio(b) : ' de todos los nodos') + ' en 24 horas' + (v.length ? ', promedio entre ' + num(Math.min(...v)) + ' y ' + num(Math.max(...v)) : ''), lectura: cuando(x) + (r ? ': ' + num(g.media[23 - k]) + g.u + (grupo.length > 1 ? ' en promedio, de ' : ', de ') + num(r[0]) + ' a ' + num(r[1]) : ', sin datos') + (g.sano ? '. Sano: ' + num(g.sano[0]) + ' a ' + num(g.sano[1]) + g.u : '') }, k, todas[0], true, dia);
      }), eje(todas[0], separados), leyenda(partes)),
      h('div.cada-nodo', null, h('h2', null, (b ? 'Los nodos ' + D.delEdificio(b) : 'Cada nodo') + (ya ? ' en esta hora' : ' a las ' + enPunto(x.t))),
        (b ? [b] : eds).map(e => h('div.cada-edificio' + (b || eds.length < 2 ? '.solo' : '') + (lista.length > POCOS && e.nodos.every(q => q.conNumero) ? '' : '.con-nombres'), null, !b && eds.length > 1 && h('span', null, e.nombre), h('div', null, e.nodos.map(q => {
          const z = en(q);
          return h('a.cada', { ...aNodo(q, hora), 'data-estado': z.sin ? 'sin' : z.lejos ? 'lejos' : z.dudas.length ? 'tarde' : 'ok', title: q.nombre, 'aria-label': 'Ver ' + q.nombre + (z.sin ? ', sin datos' : ', pH ' + num(z.ph) + ', ' + num(z.temp) + ' grados') }, h('small', null, e.nodos.every(n => n.conNumero) ? q.id : q.nombre), h('b', null, num(z.ph)), h('small', null, z.sin ? 'Sin datos' : num(z.temp) + '°'),
            lista.length <= POCOS && !z.sin && h('small.cada-margen', null, [['ph', 'pH ', '', 2], ['temp', '', ' °C', 1]].filter(([m]) => z[m] != null).map(([m, antes, u, d]) => antes + num(z[m + 'Min'], d) + ' a ' + num(z[m + 'Max'], d) + u).join(' · ')));
        })))))),
  ];
}

// ---------- Datos y arranque ----------
const VISTAS = { general, edificio, nodo, hora: porHora, comparar: c => window.VistaComparar(c), calibraciones: c => window.VistaCalibraciones(c), calibrar: c => window.Calibrar.vista(c), configurar: c => window.Configurar.vista(c) };
const TITULOS = { calibraciones: 'Calibraciones', ...Object.fromEntries(SECCIONES) };

function leer() {
  const todos = D.leer(nodos, pasado()), edsTodos = D.edificios(todos), mios = V.visibles(todos), malos = mios.filter(q => q.mal);
  if (!malos.length) E.soloMal = false;
  let nodo = null;
  if (DENTRO.includes(E.vista)) {
    nodo = todos.find(q => q.clave === E.nodo || q.d.nodo === E.nodo);
    // Un enlace a un nodo que ya no existe: nunca abrir otro en su lugar, y menos para calibrarlo.
    if (nodo) E.nodo = nodo.clave; else { E.vista = 'general'; pila = []; guardarPaso(); }
  }
  const lista = E.soloMal && !['comparar', 'calibraciones'].includes(E.vista) ? malos : mios, dia = E.vista === 'hora' ? E.dia : 0, conHoras = nodo && !lista.includes(nodo) ? [...lista, nodo] : lista;
  return { todos, edsTodos, mios, malos, lista, nodo, dia, eds: D.soloDe(edsTodos, lista), fuera: V.recuerdo().avisar && mios.length < todos.length ? todos.filter(q => q.mal && !mios.includes(q)) : [], conHoras, tab: D.tabla(conHoras, dia, todos) };
}

function pintar(medido) {
  $('sin-panel').hidden = !(sinPanel && nodos.length);
  if (sinPanel) $('sin-panel').textContent = 'Sin conexión con el panel. Estás viendo los datos de las ' + D.reloj(sinPanel) + '.';
  let arbol;
  if (!nodos.length) arbol = h('main.mitades', null, bienvenida());
  else {
    const c = leer();
    if (E.vista !== 'calibrar') window.Calibrar.salir();
    if (E.vista !== 'configurar') window.Configurar.salir();
    if (!['calibraciones', 'calibrar', 'configurar'].includes(E.vista) && (E.vista !== 'general' || c.lista.length <= POCOS)) {
      // Los que no tienen rango se juzgan contra los de su mismo cultivo: también hacen falta sus horas.
      const pares = c.todos.filter(q => !q.rangos.ph && !c.conHoras.includes(q) && c.conHoras.some(o => !o.rangos.ph && o.grupo === q.grupo));
      D.cargarHoras([...c.conHoras, ...pares], c.dia, () => pintar());
    }
    const vista = VISTAS[E.vista](c);
    arbol = E.vista === 'comparar' ? vista : h('main.mitades', { 'data-vista': E.vista }, vista);
    V.contarRecibido(c.todos, c.edsTodos);
  }
  M.igualarHijos($('app'), [arbol]);
  if (E.vista === 'comparar' && nodos.length && medido !== true && window.VistaComparar.medir()) { pintar(true); return; }
  A.estrenar();
  acomodar();
  document.title = 'Microalgas · ' + (TITULOS[E.vista] && E.vista !== 'edificio' ? TITULOS[E.vista] : document.querySelector('h1')?.textContent);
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

window.Panel = { E, POCOS, ir, volver, enlace, elegidos, elegir, navegacion, alLado, botonVolver, pastilla, viendo, filtros, avisoFuera, mitad, detalle, aNodo, especie, mini, curvita, describir, propio, medida, rutaDe, enviar, actualizar, pintar: () => pintar(), devices: () => nodos };

history.scrollRestoration = 'manual';
if (history.state?.foto) restaurar(history.state); else leerDireccion();
guardarPaso();
window.addEventListener('popstate', e => { restaurar(e.state); pintar(); });
// La altura se anota sola, para volver al mismo lugar también desde el historial o el modo pared.
let anotar = null;
window.addEventListener('scroll', () => { clearTimeout(anotar); anotar = setTimeout(() => { if (alturaPendiente == null) guardarPaso(); }, 250); }, { passive: true });
window.addEventListener('resize', () => { if (E.vista === 'comparar') pintar(); });
window.addEventListener('pageshow', e => { if (e.persisted) actualizar(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) pintar(); });
// Con el teclado: las flechas cambian de hora o de nodo, y Esc vuelve.
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
  if (e.key === 'Escape' && E.vista === 'nodo') { volver(); return; }
  const paso = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  const boton = paso && (E.vista === 'hora' ? document.querySelectorAll('.cambiar-hora button')[paso < 0 ? 0 : 1] : E.vista === 'nodo' ? document.querySelector('[data-paso="' + paso + '"]') : null);
  if (boton) { e.preventDefault(); boton.click(); }
});
pintar();
actualizar();
A.animar();
setInterval(actualizar, M.POLL_SECONDS * 1000);
M.reposo(() => !sinPanel && nodos.length > 0 && E.vista !== 'calibrar' && E.vista !== 'configurar');
