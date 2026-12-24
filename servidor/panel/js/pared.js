'use strict';
// Modo pared: recorre solo la vista general, cada edificio y las últimas 24 horas.
// Al mover el mouse vuelve suavemente a la general y espera; se puede elegir una escena abajo o con
// las flechas. Tras un minuto sin tocar nada retoma el recorrido. Esc o el botón vuelven al panel.
// Recorre lo que este equipo eligió en «Viendo». Con ?nodos=ID,ID muestra solo esos nodos.
const M = window.Monitor, D = window.Datos, A = window.Dibujos, V = window.Viendo;
const { h } = M, { num, enPunto } = D;
const $ = id => document.getElementById(id);
const ESCENA = 14000, ESPERA = 60000, FUNDIDO = 420, POCOS = 4;
const fijos = (new URLSearchParams(location.search).get('nodos') || '').split(',').map(s => s.trim()).filter(Boolean);

let nodos = [], recibidos = null, llegada = 0, sinPanel = null, actual = 'general', desde = Date.now(), quietoHasta = 0, cambiando = null, punto = null;

const vivo = (q, c) => q.e === 'sin' ? null : q[c];
const linea = (d, clase) => h('svg:path.' + clase, { d, 'vector-effect': 'non-scaling-stroke' });
const especie = q => A.ESPECIES[q.dibujo];
const arteDe = (q, clase, filas) => A.arte(clase, t => especie(q)(t + q.d.num * 3, filas * 2, filas, q.energia, true));

function leer() {
  const suyos = fijos.length ? nodos.filter(d => fijos.some(f => f === d._id || f === d.nodo || f === d.alias)) : nodos;
  const todos = D.leer(suyos, (performance.now() - llegada) / 1000), edsTodos = D.edificios(todos), lista = fijos.length ? todos : V.visibles(todos), eds = D.soloDe(edsTodos, lista);
  // Un solo grupo sin nombre es lo mismo que la general: no necesita escena propia.
  const escenas = [{ clave: 'general', nombre: 'General' }, ...(eds.length > 1 || eds[0] && !eds[0].sinNombre ? eds.map((b, i) => ({ clave: 'edificio-' + b.clave, nombre: i ? b.letra : b.nombre, largo: b.nombre, edificio: b })) : []), { clave: 'horas', nombre: '24 horas' }];
  return { lista, eds, escenas, tab: D.tabla(lista, 0) };
}

const nodoPared = (q, clase, filas) => h('div.p-nodo', { 'data-estado': q.e }, arteDe(q, clase, filas), h('span.p-datos', null, h('span', null, h('small', null, q.conNumero ? q.id : q.nombre), h('b', null, num(vivo(q, 'ph')))), h('small', null, q.e === 'sin' ? 'Sin señal' : num(q.temp) + ' °C')));

function general({ lista, eds }) {
  const bien = lista.filter(q => !q.mal).length, renglones = eds.reduce((n, b) => n + Math.ceil(b.nodos.length / 5), 0);
  return {
    arte: t => A.esfera(t, 136, 68, 1, true), tamano: 'borde',
    titulo: bien === lista.length ? (lista.length === 1 ? 'El nodo está bien' : 'Los ' + lista.length + ' nodos están bien') : bien + ' de ' + lista.length + (lista.length === 1 ? ' nodo' : ' nodos') + (bien === 1 ? ' está bien' : ' están bien'),
    cuerpo: lista.length <= POCOS
      ? h('div.p-pocos', { 'data-cuantos': lista.length }, lista.map(q => h('div.p-fila', { 'data-estado': q.e }, arteDe(q, 'p-arte-fila', 11), h('div.p-fila-datos', null, h('div', null, h('b', null, q.nombre), h('span', null, q.corto)), h('div.p-fila-numeros', null, h('span', null, num(vivo(q, 'ph')), h('small', null, 'pH')), h('span', null, num(vivo(q, 'temp')), h('small', null, '°C')))))))
      : h('div.p-bloques', { estilo: { '--escala': Math.min(1.15, 4 / renglones).toFixed(3) } }, eds.map(b => { const v = D.conSenal(b.nodos); return h('div.p-bloque', null, h('div.p-edificio', null, h('b', null, b.nombre), h('span', null, 'pH ' + num(D.media(v, 'ph'))), h('span', null, num(D.media(v, 'temp')) + ' °C')), h('div.p-nodos', null, b.nodos.map(q => nodoPared(q, 'p-arte-mini', 10)))); })),
  };
}

function edificio(b, { tab }) {
  const v = D.conSenal(b.nodos), malos = b.nodos.filter(q => q.mal), n = b.nodos.length;
  const relieves = [['pH en 24 horas', 'ph', ''], ['Temperatura', 'temp', ' °C']].map(([nombre, c, u]) => ({ nombre, u, m: tab.extremos(b.nodos, c), s: Array.from({ length: 24 }, (_, a) => tab.promedio(b.nodos, 23 - a, c)) }));
  return {
    arte: t => A.ESPECIES[b.dibujo](t + 15, 128, 64, 1, true), estado: b.peor, titulo: b.nombre,
    sub: malos.length ? malos.slice(0, 2).map(q => q.nombre + ': ' + D.enMinuscula(q.corto)).join('. ') : n === 1 ? 'Su nodo está bien' : 'Los ' + n + ' nodos están bien',
    cuerpo: h('div.p-escena-edificio', null,
      h('div.p-numeros', null, h('span', null, num(D.media(v, 'ph')), h('small', null, 'pH')), h('span', null, num(D.media(v, 'temp')), h('small', null, '°C'))),
      h('div.p-nodos.p-nodos-grandes', { estilo: { '--por-fila': Math.min(5, n) } }, b.nodos.slice(0, 10).map(q => nodoPared(q, n > 5 ? 'p-arte-mini' : n > 3 ? 'p-arte-medio' : 'p-arte-amplio', n > 5 ? 10 : n > 3 ? 11 : 18))),
      h('div.p-relieves', null, relieves.map(r => { const s = D.ok(r.s); return h('div', null, h('span', null, h('b', null, r.nombre), h('small', null, r.m ? 'de ' + num(r.m[0]) + ' a ' + num(r.m[1]) + r.u : 'Sin datos')), s.length ? A.arte('p-arte-relieve', t => A.relieve(r.s, t, 60, 9)) : null); }))),
  };
}

function horas({ lista, tab }) {
  const deDia = D.esDeDia(Date.now()), vivos = D.conSenal(lista), eje = tab.de(lista[0]);
  const curvas = [['pH', 'ph', 'ahora', 0.6], ['Temperatura', 'temp', '°C ahora', 2]].map(([nombre, c, u, m]) => ({ nombre, u, v: D.media(vivos, c), ...D.curvasDia(tab, lista, lista, c, m, false) })), aparte = [...new Set(curvas.flatMap(g => g.aparte))], porRango = aparte.every(q => q.rangos.ph || q.rangos.temp), sinContar = [...new Set(curvas.flatMap(g => g.dudosos))];
  return {
    cielo: deDia ? 'lima' : 'oceano', arte: t => (deDia ? A.sol : A.luna)(t, 128, 64, 1, !deDia), tamano: 'sol', titulo: 'Las últimas 24 horas',
    cuerpo: h('div.p-horas', null, curvas.map(g => h('div.p-curva', null,
      h('div.p-curva-cabeza', null, h('h2', null, g.nombre), h('span', null, num(g.v), h('small', null, g.u))),
      h('div.p-curva-cuerpo', null, h('div.p-escala', null, h('span', null, g.vacio ? '' : num(g.hi)), h('span', null, g.vacio ? '' : num(g.lo))),
        h('div.p-lienzo', null, g.vacio ? h('p', null, 'Sin datos todavía') : h('svg:svg.curva', { viewBox: '0 0 240 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': g.nombre + ' de todos los nodos en las últimas 24 horas' }, h('svg:path.franja', { d: g.franja }), linea(g.linea, 'linea'), linea(g.suelto, 'suelto')),
          g.aparte.length > 0 && h('span.nombre-suelto', { estilo: { top: g.altoSuelto } }, g.aparte[0].nombre))))),
      h('div.p-pie-horas', null, h('div.eje', null, [23, 18, 12, 6, 0].map(k => h('span', { estilo: k ? { left: (23 - k) / 24 * 100 + '%' } : { right: '0' } }, k ? enPunto(eje[k].t) : 'Ahora'))),
        h('div.leyenda', null, [['linea', lista.length > 1 ? 'Promedio' : lista[0].nombre], ['franja', 'Del mínimo al máximo' + (lista.length > 1 && (aparte.length || sinContar.length) ? ' de los demás' : '')], aparte.length > 0 && ['suelto', aparte.map(q => q.nombre).join(' y ') + (porRango ? ', fuera de su rango' : ', lejos del resto')], sinContar.length > 0 && ['nota', 'Sin contar ' + (sinContar.length > 2 ? sinContar.length + ' nodos' : sinContar.map(q => q.nombre).join(' y ')) + ', con mediciones dudosas']].filter(Boolean).map(([c, t]) => h('span.' + c, null, c !== 'nota' && h('i'), t))))),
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
  M.igualarHijos($('pared-escena'), [h('header.p-cabeza', { 'data-clave': 'cabeza-' + actual }, h('div', null, h('h1', null, e.titulo), e.sub && h('p', null, e.sub)), h('span.p-reloj', null, D.reloj())), h('div.p-cuerpo', { 'data-clave': actual }, e.cuerpo)]);
  M.igualarHijos($('pared-pasos'), escenas.map(s => h('button', { 'aria-current': s.clave === actual ? 'true' : null, title: s.largo, onclick: () => { elegir(s.clave); } }, s.nombre)));
  $('sin-panel').hidden = !(sinPanel && recibidos);
  if (sinPanel) $('sin-panel').textContent = 'Sin conexión. Datos de las ' + D.reloj(sinPanel);
  A.estrenar();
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
  } catch (e) { sinPanel = sinPanel || recibidos || Date.now(); }
  if (!cambiando) pintar();
}

pintar();
actualizar();
A.animar();
setInterval(actualizar, M.POLL_SECONDS * 1000);
