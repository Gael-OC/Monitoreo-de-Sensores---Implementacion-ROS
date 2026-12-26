'use strict';
// El panel completo en una sola página: Ahora, Por hora, Comparar, Historial y Calibrar, y dentro de ellas un
// nodo, su calibración y su configuración. Cada vista (en su propio archivo) arma su pantalla entera con h();
// M.igualar aplica solo lo que cambió. Aquí viven el estado, las direcciones, la carga y las piezas comunes.
const M = window.Monitor, D = window.Datos, A = window.Dibujos, V = window.Viendo;
const { h } = M;
const $ = id => document.getElementById(id);

// ---------- Estado y direcciones ----------
// `hora` es el momento elegido en Por hora y en un nodo: null (ahora) o el instante en que empezó esa hora.
const E = { vista: 'ahora', lugar: null, nodo: null, medida: null, sel: null, dia: 0, hora: null, pestana: 'hoy', ayer: false, alDia: false, periodo: '7', atras: 0, inicio: '', fin: '', visto: null };
const SELECCION = 'microalgas.comparar', JUNTOS = 4;
// A estas se entra desde otra vista, y «Volver» regresa a ella. Las demás son secciones.
const DENTRO = ['nodo', 'calibrar', 'configurar'], CON_NOMBRE = ['hora', 'comparar', 'historial', 'calibraciones', 'calibrar', 'configurar'];
const SECCIONES = [
  ['ahora', 'Ahora', 'M12 3.5c3.6 4.2 5.8 7 5.8 10a5.8 5.8 0 0 1-11.6 0c0-3 2.2-5.8 5.8-10Z'],
  ['hora', 'Por hora', 'M12 3.8a8.2 8.2 0 1 0 0 16.4 8.2 8.2 0 0 0 0-16.4ZM12 7.5V12l3 2'],
  ['comparar', 'Comparar', 'M7 19V9M12 19V5M17 19v-7'],
  ['historial', 'Historial', 'M4 15c2.5 0 2.5-6 5-6s2.5 8 5 8 2.5-9 6-9'],
  ['calibraciones', 'Calibrar', 'M9 4h6M10 4v6l-4.5 7.5A1.7 1.7 0 0 0 7 20h10a1.7 1.7 0 0 0 1.5-2.5L14 10V4'],
];
const NOMBRES = Object.fromEntries(SECCIONES);
let nodos = [], recibidos = null, llegada = 0, servidor = {}, sinPanel = null;
let pila = [];          // De dónde se vino: cada paso guarda la vista completa, con su hora, su día y su altura.
let alturaPendiente = null;

// En el teléfono las dos mitades van una sobre otra y las secciones quedan abajo, al alcance del pulgar.
const CHICO = window.matchMedia('(max-width: 900px)'), chico = () => CHICO.matches;
const pasado = () => (performance.now() - llegada) / 1000;

function direccion(c) {
  const p = new URLSearchParams();
  if (CON_NOMBRE.includes(c.vista) && c.vista !== 'historial') p.set('vista', c.vista);
  if (DENTRO.includes(c.vista)) p.set('nodo', c.nodo);
  else if (c.lugar != null && c.vista !== 'historial') p.set('edificio', c.lugar);
  if (c.vista === 'calibrar' && c.medida) p.set('medida', c.medida);
  if (['comparar', 'historial'].includes(c.vista) && c.sel?.length) p.set('nodos', c.sel.join(','));
  const q = p.toString();
  return (c.vista === 'historial' ? '/historial' : '/') + (q ? '?' + q : '');
}

function leerDireccion() {
  const p = new URLSearchParams(location.search), vista = p.get('vista'), historial = location.pathname === '/historial';
  E.vista = historial ? 'historial' : CON_NOMBRE.includes(vista) && (!DENTRO.includes(vista) || p.has('nodo')) ? vista : p.has('nodo') ? 'nodo' : 'ahora';
  E.lugar = p.get('edificio')?.toLowerCase() ?? null;
  E.nodo = p.get('nodo');
  E.medida = p.get('medida');
  if (p.has('nodos')) elegir(p.get('nodos').split(',').filter(Boolean).slice(0, JUNTOS));
  else if (historial && p.has('nodo')) elegir([p.get('nodo')]);
}

// Cada paso del historial del navegador guarda su vista y su pila: el botón «Volver», el del navegador y el
// gesto del teléfono hacen lo mismo, y también funciona al regresar desde el modo pared.
const RECUERDA = ['vista', 'lugar', 'nodo', 'medida', 'dia', 'hora', 'pestana', 'ayer', 'alDia', 'periodo', 'atras', 'inicio', 'fin'];
const foto = () => ({ ...Object.fromEntries(RECUERDA.map(k => [k, E[k]])), y: alturaPendiente ?? window.scrollY });
const guardarPaso = (modo = 'replaceState') => history[modo]({ foto: foto(), pila, visto: E.visto }, '', direccion(E));

function ir(cambios, { reemplazar = false } = {}) {
  const antes = foto(), vista = cambios.vista || E.vista, dentro = DENTRO.includes(vista), otra = vista !== E.vista, nuevoPaso = !reemplazar && (otra || ('lugar' in cambios && cambios.lugar !== E.lugar && vista === 'ahora'));
  if (nuevoPaso) {
    guardarPaso();
    pila = dentro ? [...pila, antes] : [];
    if (!dentro) Object.assign(E, { visto: null, dia: 0, hora: null });
    if (vista === 'nodo' && otra) Object.assign(E, { pestana: 'hoy', ayer: false, hora: null });
  }
  Object.assign(E, cambios);
  if ('sel' in cambios) elegir(cambios.sel);
  guardarPaso(nuevoPaso ? 'pushState' : 'replaceState');
  if (nuevoPaso) { alturaPendiente = null; window.scrollTo(0, 0); }
  pintar();
}
// Para lo que cambia muchas veces por segundo, como arrastrar: la dirección se guarda al terminar.
let anotar = null;
const anotarPronto = () => { clearTimeout(anotar); anotar = setTimeout(() => { if (alturaPendiente == null) guardarPaso(); }, 250); };
function mover(cambios) { Object.assign(E, cambios); anotarPronto(); pintar(); }

function restaurar(paso) {
  const visitado = DENTRO.includes(E.vista) ? E.nodo : E.visto;
  if (paso?.foto) { const { y, ...f } = paso.foto; Object.assign(E, f); pila = paso.pila || []; alturaPendiente = y; }
  else { Object.assign(E, { dia: 0, hora: null, pestana: 'hoy', ayer: false }); leerDireccion(); pila = []; alturaPendiente = 0; }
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
  Object.assign(E, E.vista === 'nodo' ? { vista: 'ahora', visto: visitado } : E.vista === 'calibrar' ? { vista: 'calibraciones', visto: visitado } : { vista: 'nodo' }, { hora: null, dia: 0 });
  guardarPaso();
  window.scrollTo(0, 0);
  pintar();
}
function textoVolver({ todos }) {
  const p = pila.at(-1) || { vista: E.vista === 'nodo' ? 'ahora' : E.vista === 'calibrar' ? 'calibraciones' : 'nodo', nodo: E.nodo };
  return 'Volver a ' + (NOMBRES[p.vista] || (p.vista === 'nodo' && todos.find(q => q.clave === p.nodo)?.nombre) || { calibrar: 'Calibrar', configurar: 'Configurar' }[p.vista] || 'Ahora');
}

// Enlaces de verdad: se pueden abrir en otra pestaña y funcionan con el teclado.
const enlace = (cambios, opciones) => ({ href: direccion({ ...E, ...cambios }), onclick: e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); ir(cambios, opciones); } });
const aNodo = q => ({ ...enlace({ vista: 'nodo', nodo: q.clave }), 'data-visto': q.clave === E.visto && !DENTRO.includes(E.vista) });

// Los nodos elegidos valen para Comparar y para Historial: se eligen una vez.
function elegir(sel) {
  E.sel = sel;
  try { sessionStorage.setItem(SELECCION, JSON.stringify(sel)); } catch (e) { /* Modo privado */ }
}
function elegidos(lista) {
  if (!E.sel) { try { E.sel = JSON.parse(sessionStorage.getItem(SELECCION) || 'null'); } catch (e) { /* Modo privado */ } }
  if (!E.sel) {
    // Para empezar: el que más atención necesita y su vecino, o los dos primeros.
    const vivos = lista.filter(q => q.e !== 'sin'), uno = vivos.find(q => q.e === 'lejos') || vivos[0] || lista[0];
    E.sel = uno ? [uno, vivos.find(q => q !== uno && q.edificio === uno.edificio)].filter(Boolean).map(q => q.clave) : [];
  }
  return E.sel.map(clave => lista.find(q => q.clave === clave || q.d.nodo === clave)).filter(Boolean).slice(0, JUNTOS);
}

// ---------- Piezas comunes ----------
// Dentro de un nodo sigue marcada la sección de la que se vino.
const seccionActiva = () => DENTRO.includes(E.vista) ? pila[0]?.vista || (E.vista === 'calibrar' ? 'calibraciones' : 'ahora') : E.vista;
const aSeccion = vista => ({ ...enlace({ vista, ...(vista === 'ahora' ? { lugar: null } : {}) }), 'aria-current': vista === seccionActiva() ? 'page' : null });
const viendo = c => c && V.boton({ todos: c.todos, eds: c.edsTodos, alGuardar: () => { Object.assign(E, { visto: null, lugar: null }); guardarPaso(); pintar(); } });
const cabecera = c => h('header.cabecera', null,
  h('div.marca-linea', null, h('strong.marca', null, 'Microalgas'), h('span.de-equipo', null, viendo(c), h('a', { href: '/pared' }, 'Modo pared'))),
  h('nav.secciones', { 'aria-label': 'Secciones' }, SECCIONES.map(([vista, nombre]) => h('a', aSeccion(vista), nombre))));
const barra = () => h('nav.barra', { 'aria-label': 'Secciones' }, SECCIONES.map(([vista, nombre, d]) => h('a', aSeccion(vista), h('svg:svg', { width: 22, height: 22, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('svg:path', { d })), nombre)));

const pastilla = (nombre, activa, atributos) => h((atributos.href ? 'a' : 'button') + '.pastilla', { ...atributos, 'aria-pressed': atributos.href ? null : String(!!activa), 'aria-current': atributos.href && activa ? 'true' : null }, nombre);
const redondo = (signo, voz, atributos) => h('button.redondo', { 'aria-label': voz, title: voz, ...atributos }, signo);
const botonVolver = (c, texto) => h('button.pastilla.volver', { onclick: volver }, h('span.solo-grande', null, '‹ ' + (texto || textoVolver(c))), h('span.solo-chico', null, '‹ ' + (texto || 'Volver')));

// Todo o un edificio. Vale para Ahora, Por hora y Calibrar.
function lugares(c, { todo = true } = {}) {
  const varios = c.eds.length > 1, v = chico() && c.todos.length > 1 && viendo(c), filtrado = c.mios.length < c.todos.length;
  // Con un solo lugar, el botón «Viendo» basta con que esté en Ahora.
  if (!varios && (!v || (!filtrado && E.vista !== 'ahora'))) return null;
  return h('div.lugares', { role: 'group', 'aria-label': 'Qué lugar ver' }, filtrado && v, varios && todo && pastilla('Todo', !c.lugar, { onclick: () => ir({ lugar: null }) }), varios && c.eds.map(b => pastilla(b.nombre, b === c.lugar, { onclick: () => ir({ lugar: b.clave }) })), !filtrado && v);
}

// Un nodo con problemas que este equipo no eligió ver: se avisa igual, en una línea.
function avisoFuera({ fuera, todos, edsTodos }) {
  if (!fuera.length || DENTRO.includes(E.vista)) return null;
  const uno = fuera.length === 1 && fuera[0], ver = () => V.abrir({ todos, eds: edsTodos, ademas: fuera, alGuardar: () => { guardarPaso(); pintar(); } });
  return h('p.fuera', null, 'Fuera de lo que elegiste: ', uno ? h('a', aNodo(uno), uno.nombre + ', ' + D.enMinuscula(uno.corto)) : h('button', { onclick: ver }, fuera.length + ' nodos por revisar'));
}

// La mitad de color. `arriba` son los botones que en el teléfono van sobre el título.
function mitad(c, { cielo = 'bosque', estado = 'ok', clave, claveArte = clave, clase = '', arriba, dibujo, titulo, sub, cuerpo }) {
  const [cols, filas] = chico() ? [52, 26] : [88, 44];
  return h('section.mitad' + clase, { 'data-cielo': cielo, 'data-estado': estado, 'aria-label': 'Lo que estás mirando' },
    cabecera(c),
    arriba && h('div.mitad-arriba.solo-chico', null, arriba),
    h('div.mitad-arte', { 'data-clave': claveArte + '-' + filas }, A.arte('gran', t => dibujo(t, cols, filas))),
    h('div.mitad-pie', { 'data-clave': clave },
      h('div.titular', null, h('h1', null, titulo), sub && h('p', null, sub)),
      cuerpo, c && avisoFuera(c)));
}
const detalle = (clave, cabeza, ...cuerpo) => h('section.detalle.papel', { 'aria-label': 'Detalle' }, cabeza, h('div.detalle-cuerpo', { 'data-clave': clave }, cuerpo));
const numeros = pares => h('div.numeros', null, pares.map(([v, u]) => h('span.numero', null, v, h('small', null, u))));

const especie = q => A.ESPECIES[q.dibujo];
const mini = (q, clase, filas) => A.arte(clase, t => especie(q)(t + q.d.num * 3, filas * 2, filas, q.energia, false));
const vivo = (q, m) => q.e === 'sin' ? null : q[m];
const describir = q => q.nombre + (q.e === 'sin' ? '' : ', pH ' + D.cifra('ph', q.ph) + ', ' + D.cifra('temp', q.temp) + ' grados') + '. ' + q.corto;
const punteado = () => h('i.punteado', { 'aria-hidden': 'true' });

// El cerro de una medida de un nodo. Verde siempre: solo se pone naranjo el tramo que se salió de su rango.
function cerro(q, m, tab, { oscuro, corte, caja, ayer, lineas = false, fs = 8, grosor = 2.25, hondo, etiqueta, arrastrar } = {}) {
  const v = tab.serie(q, m), r = q.rangos[m], e = !tab.dia ? D.estadoMedida(q, m) : tab.de(q).some(x => x.dudas.includes(m)) ? 'tarde' : 'ok', noche = oscuro ? 'O' : '', dudoso = e === 'tarde';
  return window.Cerro.lona({ v, ...(caja || window.Cerro.escala([...v, ...(ayer || []), ...(lineas && r || [])], window.Cerro.MINIMO[m], hondo)), tinte: (e === 'lejos' && r ? 'ok' : e) + noche, mal: (dudoso ? 'tarde' : 'lejos') + noche, sano: r, callado: !lineas, corte, ayer, fs, grosor }, { etiqueta, arrastrar });
}
// Tocar o arrastrar sobre un cerro elige una de sus `n` posiciones.
const alArrastrar = (n, elegida) => e => {
  if (e.type === 'pointermove' && !e.buttons) return;
  const r = e.currentTarget.getBoundingClientRect();
  elegida(Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left) / r.width * (n - 1)))));
};
// Mientras los datos llegan, o si no llegaron, se dice cuál de las dos cosas pasa.
const esperando = (lista, dia) => D.fallaron(lista, dia) || sinPanel ? 'No se pudieron traer los datos. Reintentando…' : D.listas(lista, dia) ? null : 'Buscando los datos…';

const propio = q => servidor.modo_servidor !== 'central' && q.d.gateway_id === servidor.gateway_id;
const MEDIDA = { ph: 'el pH', temperatura: 'la temperatura', orp: 'el potencial redox', conductividad: 'la conductividad', salinidad: 'la salinidad', tds: 'los sólidos disueltos', gravedad_especifica: 'la gravedad específica', oxigeno: 'el oxígeno disuelto' };
const medida = m => MEDIDA[m] || M.label(m).toLowerCase();
const rutaDe = q => '/api/v1/nodos/' + encodeURIComponent(q.d.gateway_id) + '/' + encodeURIComponent(q.d.nodo);
const enviar = (url, method, cuerpo) => M.json(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });

function bienvenida() {
  const vacio = recibidos !== null;
  return [
    mitad(null, { clave: 'inicio-' + vacio, claveArte: 'inicio', dibujo: (t, x, y) => A.gota(t, x, y, vacio ? 1 : 0.45, true), titulo: vacio ? 'Todavía no llega ninguna señal' : sinPanel ? 'Sin conexión con el panel' : 'Conectando…', sub: vacio ? 'Cuando un nodo se conecte, aparecerá aquí solo.' : sinPanel ? 'Revisa la red de este equipo. Se vuelve a intentar solo.' : null }),
  ];
}

// ---------- Datos y arranque ----------
const VISTAS = { ahora: c => window.VistaAhora(c), nodo: c => window.VistaNodo(c), hora: c => window.VistaHora(c), comparar: c => window.VistaComparar(c), historial: c => window.VistaHistorial(c), calibraciones: c => window.VistaCalibraciones(c), calibrar: c => window.Calibrar.vista(c), configurar: c => window.Configurar.vista(c) };

function leer() {
  const todos = D.leer(nodos, pasado()), edsTodos = D.edificios(todos), mios = V.visibles(todos), eds = D.soloDe(edsTodos, mios);
  let nodo = null;
  if (DENTRO.includes(E.vista)) {
    nodo = todos.find(q => q.clave === E.nodo || q.d.nodo === E.nodo);
    // Un enlace a un nodo que ya no existe: nunca abrir otro en su lugar, y menos para calibrarlo.
    if (nodo) E.nodo = nodo.clave; else { E.vista = 'ahora'; pila = []; guardarPaso(); }
  }
  const lugar = eds.length > 1 && eds.find(b => b.clave === E.lugar) || null, dia = E.vista === 'hora' && E.dia ? 'c' + E.dia : 0, conHoras = nodo && !mios.includes(nodo) ? [...mios, nodo] : mios;
  const c = { todos, edsTodos, mios, lista: mios, eds, lugar, nodo, dia, fuera: V.recuerdo().avisar && mios.length < todos.length ? todos.filter(q => q.mal && !mios.includes(q)) : [], tab: D.tabla(conHoras, dia, todos), servidor, recibidos };
  c.desde = q => D.desde(q, c.tab, pintar);
  return c;
}

// Las horas que hacen falta para lo que se está mirando. Con muchos nodos, en Ahora solo las de los que están mal.
function cargar(c) {
  const de = c.lugar ? c.lugar.nodos : c.lista;
  const que = { ahora: () => de.length <= window.VistaAhora.POCOS ? de : de.filter(q => q.mal), nodo: () => [c.nodo], hora: () => window.VistaHora.lista(c), comparar: () => elegidos(c.lista) }[E.vista]?.() || [];
  // Los que no tienen rango se juzgan contra los de su mismo cultivo: también hacen falta sus horas.
  const pares = c.todos.filter(q => !q.rangos.ph && !que.includes(q) && que.some(o => !o.rangos.ph && o.grupo === q.grupo));
  D.cargarHoras([...que, ...pares], c.dia, pintar);
  if (E.vista === 'nodo' && E.ayer) D.cargarHoras([c.nodo], 1, pintar);
}

function pintar() {
  $('sin-panel').hidden = !(sinPanel && nodos.length);
  if (sinPanel) $('sin-panel').textContent = 'Sin conexión con el panel. Estás viendo los datos de las ' + D.reloj(sinPanel) + '.';
  let arbol, sola = false;
  if (!nodos.length) arbol = h('main.mitades', null, bienvenida());
  else {
    const c = leer();
    if (E.vista !== 'calibrar') window.Calibrar.salir();
    if (E.vista !== 'configurar') window.Configurar.salir(E.vista);
    cargar(c);
    arbol = h('main.' + (E.vista === 'comparar' ? 'comparar' : 'mitades'), { 'data-vista': E.vista }, VISTAS[E.vista](c));
    sola = ['calibrar', 'configurar'].includes(E.vista);
    V.contarRecibido(c.todos, c.edsTodos);
  }
  M.igualarHijos($('app'), [arbol, !sola && nodos.length > 0 && barra()].filter(Boolean));
  A.estrenar();
  window.Cerro.pintar();
  acomodar();
  document.title = 'Microalgas · ' + (NOMBRES[E.vista] || document.querySelector('h1')?.textContent);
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

window.Panel = { E, JUNTOS, chico, ir, mover, volver, enlace, elegidos, lugares, pastilla, redondo, botonVolver, viendo, mitad, detalle, numeros, aNodo, especie, mini, vivo, describir, punteado, cerro, alArrastrar, esperando, propio, medida, rutaDe, enviar, actualizar, pintar: () => pintar(), sinPanel: () => sinPanel, pila: () => pila };

history.scrollRestoration = 'manual';
if (history.state?.foto) restaurar(history.state); else leerDireccion();
guardarPaso();
window.addEventListener('popstate', e => { restaurar(e.state); pintar(); });
// La altura se anota sola, para volver al mismo lugar también desde el modo pared.
window.addEventListener('scroll', anotarPronto, { passive: true });
CHICO.addEventListener('change', () => pintar());
window.addEventListener('pageshow', e => { if (e.persisted) actualizar(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) actualizar(); });
// Con el teclado: las flechas cambian de hora o de nodo, y Esc vuelve.
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
  if (e.key === 'Escape' && E.vista === 'nodo') { volver(); return; }
  const paso = { ArrowLeft: -1, ArrowRight: 1 }[e.key], boton = paso && document.querySelector('[data-paso="' + paso + '"]');
  if (boton) { e.preventDefault(); boton.click(); }
});
pintar();
actualizar();
A.animar();
setInterval(() => { if (!document.hidden) actualizar(); }, M.POLL_SECONDS * 1000);
// Una versión nueva entra sola cuando nadie está usando la página, y nunca en medio de una calibración o un formulario.
let ultimoToque = Date.now();
for (const evento of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(evento, () => { ultimoToque = Date.now(); }, { passive: true, capture: true });
setInterval(() => M.recargarSiCambio(() => !sinPanel && Date.now() - ultimoToque > 30000 && E.vista !== 'calibrar' && E.vista !== 'configurar' && !document.querySelector('dialog[open]')), 5000);
M.reposo(() => !sinPanel && nodos.length > 0 && E.vista !== 'calibrar' && E.vista !== 'configurar');
