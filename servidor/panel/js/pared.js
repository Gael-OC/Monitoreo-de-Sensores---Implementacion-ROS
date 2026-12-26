'use strict';
// Modo pared: recorre solo la vista general, cada edificio y las últimas 24 horas. Se lee desde lejos:
// un número por nodo, nunca promedios que escondan al que está mal.
// Al mover el mouse vuelve suavemente a la general y espera; se puede elegir una escena abajo o con
// las flechas. Tras un minuto sin tocar nada retoma el recorrido. Esc o el botón vuelven al panel.
// Recorre lo que este equipo eligió en «Viendo». Con ?nodos=ID,ID muestra solo esos nodos.
const M = window.Monitor, D = window.Datos, A = window.Dibujos, V = window.Viendo;
const { h } = M;
const $ = id => document.getElementById(id);
const ESCENA = 14000, ESPERA = 60000, FUNDIDO = 420, POCOS = 4;
const fijos = (new URLSearchParams(location.search).get('nodos') || '').split(',').map(s => s.trim()).filter(Boolean);

let nodos = [], recibidos = null, llegada = 0, sinPanel = null, actual = 'general', desde = Date.now(), quietoHasta = 0, cambiando = null, punto = null;

const vivo = (q, c) => q.e === 'sin' ? null : q[c];
const especie = q => A.ESPECIES[q.dibujo];
const arteDe = (q, clase, filas) => A.arte(clase, t => especie(q)(t + q.d.num * 3, filas * 2, filas, q.energia, true));
const desdeCuando = (q, tab) => { const x = D.desde(q, tab, pintar); return x ? ' ' + D.decirDesde(x) : ''; };

function leer() {
  const suyos = fijos.length ? nodos.filter(d => fijos.some(f => f === d._id || f === d.nodo || f === d.alias)) : nodos;
  const todos = D.leer(suyos, (performance.now() - llegada) / 1000), edsTodos = D.edificios(todos), lista = fijos.length ? todos : V.visibles(todos), eds = D.soloDe(edsTodos, lista);
  // Con un solo edificio, la general ya lo muestra entero: no necesita escena propia.
  const escenas = [{ clave: 'general', nombre: 'General' }, ...(eds.length > 1 ? eds.map((b, i) => ({ clave: 'edificio-' + b.clave, nombre: i ? b.letra : b.nombre, largo: b.nombre, edificio: b })) : []), { clave: 'horas', nombre: '24 horas' }];
  return { lista, eds, escenas, tab: D.tabla(lista, 0, todos) };
}

// Quiénes necesitan que alguien vaya a verlos: hasta tres con su motivo, y cuántos más.
function porRevisar(lista, tab) {
  const malos = lista.filter(q => q.mal), dichos = malos.slice(0, malos.length > 3 ? 2 : 3);
  return malos.length ? h('ul.p-revisar', null, dichos.map(q => h('li', { 'data-estado': q.e }, h('i', { 'aria-hidden': 'true' }), h('b', null, q.nombre), ' ' + D.enMinuscula(q.corto) + (malos.length < 3 ? desdeCuando(q, tab) : ''))), malos.length > dichos.length && h('li', null, 'Y ' + (malos.length - dichos.length) + ' más')) : null;
}

// El cerro de una medida: verde, y naranjo solo el tramo que se salió de su rango. `rem` lo hace crecer con la pantalla.
function cerros(lista, c, tab, cielo, juntas) {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), fin = cielo === 'lima' ? 'L' : 'O', series = lista.map(q => tab.serie(q, c)), cajas = juntas ? window.Cerro.escalas(series, window.Cerro.MINIMO[c]) : series.map(v => window.Cerro.escala(v, window.Cerro.MINIMO[c]));
  return (q, letra) => {
    const i = lista.indexOf(q), r = q.rangos[c], e = D.estadoMedida(q, c);
    return window.Cerro.lona({ v: series[i], ...cajas[i], tinte: (e === 'lejos' && r ? 'ok' : e) + fin, mal: e === 'tarde' ? 'tarde' + fin : fin === 'L' ? 'lejosL' : 'lejosN', sano: r, callado: true, fs: letra * rem, grosor: 0.32 * rem }, { etiqueta: q.nombre + ', ' + (c === 'ph' ? 'pH' : 'temperatura') + ' de las últimas 24 horas' });
  };
}

// Pocos nodos: uno por fila, con su número de ahora y su día al lado.
function filas(lista, tab, cielo) {
  const n = lista.length, letra = n > 2 ? 0.95 : 1.2, dia = [['ph', 'pH'], ['temp', '°C']].map(([c, u]) => ({ c, u, de: cerros(lista, c, tab, cielo, true) })), eje = D.enPunto(tab.de(lista[0])[23].t);
  return h('div.p-filas', { 'data-cuantos': n },
    lista.map(q => h('div.p-fila24', { 'data-clave': q.clave }, h('div.p-quien', { 'data-estado': q.e }, h('b', null, q.nombre), h('span', null, q.corto)),
      dia.map(({ c, u, de }) => h('div.p-medida', null, h('span.p-valor', { 'data-estado': D.estadoMedida(q, c) }, D.cifra(c, vivo(q, c)), h('small', null, u)), de(q, letra))))),
    h('div.p-fila24.p-eje', { 'data-clave': 'eje' }, h('div'), dia.map(() => h('div.p-medida', null, h('span.p-valor'), h('span.p-horas', null, h('span', null, eje), h('span', null, 'Ahora'))))));
}

// Muchos nodos: el número de cada uno y, si se pide, su cerro de pH debajo.
const celda = (q, de) => h('div.p-celda', { 'data-estado': q.e, 'data-clave': q.clave }, h('small.p-nombre', null, q.conNumero ? q.id : q.nombre), h('b', { 'data-estado': D.estadoMedida(q, 'ph') }, D.cifra('ph', vivo(q, 'ph'))),
  (!de || q.ph == null || q.e === 'sin') && h('small' + (q.d.calibrando ? '.justo' : ''), null, q.mal || q.d.calibrando ? q.breve : D.cifra('temp', q.temp) + ' °C'), de && de(q, 0.85));
const renglones = eds => eds.reduce((n, b) => n + Math.ceil(b.nodos.length / 5), 0);
const escalar = (n, holgado) => ({ '--escala': Math.max(0.55, Math.min(1.12, holgado / n)).toFixed(3) });

function general({ lista, eds, tab }) {
  const bien = lista.filter(q => !q.mal).length, solo = lista.length === 1 && lista[0];
  return {
    arte: t => solo ? especie(solo)(t + 15, 128, 64, 1, true) : A.gota(t, 136, 68, 1, true), estado: solo && solo.e, largo: lista.length > POCOS, titulo: D.cuantosBien(bien, lista.length), sub: porRevisar(lista.length > POCOS ? lista : [], tab),
    cuerpo: lista.length <= POCOS
      ? h('div.p-pocos', { 'data-cuantos': lista.length }, lista.map(q => h('div.p-fila', { 'data-estado': q.e, 'data-clave': q.clave }, !solo && arteDe(q, 'p-arte-fila', 11), h('div.p-fila-datos', null, h('div', null, h('b', null, q.nombre), h('span', null, q.corto + (q.mal ? desdeCuando(q, tab) : ''))),
        h('div.p-fila-numeros', null, [['ph', 'pH'], ['temp', '°C']].map(([c, u]) => h('span', { 'data-estado': D.estadoMedida(q, c) }, D.cifra(c, vivo(q, c)), h('small', null, u))))))))
      : h('div.p-bloques', { estilo: escalar(renglones(eds), 4.4) }, eds.map(b => h('div.p-bloque', { 'data-clave': b.clave, 'data-nombres': b.nodos.some(q => !q.conNumero) }, A.arte('p-arte-bloque', t => A.ESPECIES[b.dibujo](t + 3, 20, 10, 1, true)),
        h('div.p-edificio', { 'data-estado': b.peor }, h('b', null, b.nombre), h('span', null, b.cultivo), h('span.p-cuenta', null, b.mal ? b.mal + ' por revisar' : 'Todo bien')), h('div.p-celdas', null, b.nodos.map(q => celda(q)))))),
  };
}

function edificio(b, { tab }) {
  const n = b.nodos.length, malos = porRevisar(b.nodos, tab);
  return {
    arte: t => A.ESPECIES[b.dibujo](t + 15, 128, 64, 1, true), estado: b.peor, titulo: b.nombre, sub: malos || h('p', null, [b.cultivo, D.cuantosBien(n, n)].filter(Boolean).join('. ')),
    cuerpo: n <= 5 ? filas(b.nodos, tab, 'bosque') : h('div.p-bloques.con-cerros', { estilo: escalar(Math.ceil(n / 5), 3) }, h('div.p-celdas', null, (de => b.nodos.map(q => celda(q, de)))(cerros(b.nodos, 'ph', tab, 'bosque')))),
  };
}

function horas({ lista, eds, tab }) {
  const cielo = D.esDeDia(Date.now()) ? 'lima' : 'oceano', pocos = lista.length <= POCOS, de = pocos ? null : cerros(lista, 'ph', tab, cielo), listo = D.listas(lista, 0);
  return {
    cielo, arte: t => (cielo === 'lima' ? A.sol : A.luna)(t, 128, 64, 1, cielo !== 'lima'), tamano: 'sol', titulo: 'Las últimas 24 horas',
    sub: h('p', null, !listo ? 'Buscando los datos…' : pocos ? 'El pH y la temperatura de cada nodo' : 'El pH de cada nodo, de las ' + D.enPunto(tab.de(lista[0])[23].t) + ' a ahora'),
    cuerpo: pocos ? filas(lista, tab, cielo) : h('div.p-bloques.con-cerros', { estilo: escalar(renglones(eds), 4) }, eds.map(b => h('div.p-lugar', { 'data-clave': b.clave, estilo: { '--renglones': Math.ceil(b.nodos.length / 5) } }, eds.length > 1 && h('b', null, b.nombre), h('div.p-celdas', null, b.nodos.map(q => celda(q, de)))))),
  };
}

function pintar() {
  const c = nodos.length ? leer() : null;
  if (!c?.lista.length) {
    const texto = recibidos === null ? (sinPanel ? 'Sin conexión con el panel' : 'Conectando…') : nodos.length ? 'No se encontraron esos nodos' : 'Todavía no llega ninguna señal';
    montar({ arte: t => A.gota(t, 128, 64, recibidos === null ? 0.45 : 1, true), titulo: texto, cuerpo: null }, [{ clave: 'general', nombre: 'General' }]);
    return;
  }
  D.cargarHoras(c.lista, 0, pintar);
  const escena = c.escenas.find(e => e.clave === actual) || c.escenas[0];
  actual = escena.clave;
  montar(escena.edificio ? edificio(escena.edificio, c) : actual === 'horas' ? horas(c) : general(c), c.escenas);
}

function montar(e, escenas) {
  const pared = $('pared');
  pared.dataset.cielo = e.cielo || 'bosque';
  M.igualarHijos($('pared-arte'), [h('div.p-arte-lugar', { 'data-estado': e.estado || 'ok', 'data-tamano': e.tamano || 'medio', 'data-clave': actual }, A.arte('p-arte-gran', e.arte))]);
  M.igualarHijos($('pared-escena'), [h('header.p-cabeza', { 'data-clave': 'cabeza-' + actual, 'data-largo': e.largo }, h('div', null, h('h1', null, e.titulo), e.sub), h('span.p-reloj', null, D.reloj())), h('div.p-cuerpo', { 'data-clave': actual }, e.cuerpo)]);
  M.igualarHijos($('pared-pasos'), escenas.map(s => h('button', { 'aria-current': s.clave === actual ? 'true' : null, title: s.largo, onclick: () => { elegir(s.clave); } }, s.nombre)));
  $('sin-panel').hidden = !(sinPanel && recibidos);
  if (sinPanel) $('sin-panel').textContent = 'Sin conexión. Datos de las ' + D.reloj(sinPanel);
  A.estrenar();
  window.Cerro.pintar();
}

// Cada cambio funde la escena que sale, y al volver a aparecer ya es la nueva.
function cambiar(clave) {
  desde = Date.now();
  if (clave === actual && !cambiando) return;
  clearTimeout(cambiando);
  $('pared').classList.add('saliendo');
  cambiando = setTimeout(() => { cambiando = null; actual = clave; pintar(); requestAnimationFrame(() => $('pared').classList.remove('saliendo')); }, M.reducedMotion() ? 0 : FUNDIDO);
}

// ---------- Recorrido, mouse y teclado ----------
const pausado = () => Date.now() < quietoHasta;
function esperar() { quietoHasta = Date.now() + ESPERA; $('pared').classList.add('en-uso'); }
function elegir(clave) { esperar(); cambiar(clave); }
function tocar() { const corria = !pausado(); esperar(); if (corria) cambiar('general'); }
function mover(paso) { const e = nodos.length ? leer().escenas : []; if (e.length) elegir(e[(e.findIndex(x => x.clave === actual) + paso + e.length) % e.length].clave); }

setInterval(() => {
  if (pausado() || document.hidden) { desde = Math.max(desde, Date.now() - ESCENA / 2); return; }
  $('pared').classList.remove('en-uso');
  if (nodos.length && !cambiando && Date.now() - desde >= ESCENA) { const e = leer().escenas; cambiar(e[(e.findIndex(x => x.clave === actual) + 1) % e.length].clave); }
}, 500);

// El navegador puede avisar de un movimiento sin que nadie toque el mouse: solo cuenta si avanzó.
window.addEventListener('pointermove', e => { if (punto && Math.hypot(e.clientX - punto.x, e.clientY - punto.y) < 8) return; const primero = !punto; punto = { x: e.clientX, y: e.clientY }; if (!primero) tocar(); });
window.addEventListener('pointerdown', e => { if (!e.target.closest('button, a')) tocar(); });
window.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') volver();
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); mover(e.key === 'ArrowRight' ? 1 : -1); }
  else if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') esperar();
  else if (e.key.length === 1 || e.key.startsWith('Arrow')) tocar();
});

// Al panel se vuelve donde estaba. La tele abre directo aquí: desde ahí se va a la vista general.
function volver() { if (document.referrer.startsWith(location.origin + '/') && history.length > 1) history.back(); else location.href = '/'; }
document.querySelector('.p-volver').onclick = e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); volver(); };

async function actualizar() {
  try {
    const datos = await M.json('/api/v1/nodos');
    recibidos = Date.now();
    llegada = performance.now();
    nodos = M.numerar(datos.nodos);
    sinPanel = null;
    M.recargarSiCambio(() => true);
  } catch (e) { sinPanel = sinPanel || recibidos || Date.now(); }
  if (!cambiando) pintar();
}

pintar();
actualizar();
A.animar();
setInterval(actualizar, M.POLL_SECONDS * 1000);
