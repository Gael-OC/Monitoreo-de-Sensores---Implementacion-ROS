'use strict';
// Comparar: de uno a cuatro nodos, cada uno en su panel de color, con la diferencia escrita arriba.
// Los dos cerros de cada medida usan la misma escala: lo que se ve más alto, está más alto.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M;

  // Elegir nodos: los lugares como texto y los nodos con su número. Lo usan Comparar e Historial.
  let abierto = null; // El lugar que se está mirando en el selector.
  function selector(c, qs, { minimo = 0, nombres = false } = {}) {
    const P = window.Panel, b = c.eds.find(x => x.clave === (abierto ?? P.E.lugar)) || c.eds.find(x => qs.some(q => x.nodos.includes(q))) || c.eds[0], claves = qs.map(q => q.clave), lleno = qs.length >= P.JUNTOS, cortos = !nombres && b.nodos.every(q => q.conNumero) && c.lista.length > 6;
    return [
      c.eds.length > 1 && h('div.lugares', { role: 'group', 'aria-label': 'Qué lugar ver' }, c.eds.map(x => { const n = x.nodos.filter(q => qs.includes(q)).length; return P.pastilla(x.nombre + (n && x !== b ? ' (' + n + ')' : ''), x === b, { onclick: () => { abierto = x.clave; P.pintar(); } }); })),
      h('div.elegibles', { role: 'group', 'aria-label': 'Hasta ' + P.JUNTOS + ' nodos', 'data-clave': 'elegibles-' + b.clave }, b.nodos.map(q => {
        const si = qs.includes(q);
        return h('button.elegible' + (cortos ? '' : '.con-nombre'), { 'aria-pressed': String(si), 'data-estado': q.e, 'aria-label': q.nombre + '. ' + q.corto, title: !si && lleno ? 'Quita uno para sumar ' + q.nombre : q.nombre, disabled: si ? qs.length <= minimo : lleno, onclick: () => P.ir({ sel: si ? claves.filter(x => x !== q.clave) : [...claves, q.clave] }) }, h('b', null, nombres && si ? '✓ ' : '', cortos ? q.id : q.nombre), !nombres && h('small', null, ['senal', 'falla'].includes(q.causa) ? q.breve : D.cifra('ph', q.ph)));
      })),
    ];
  }

  function panel(q, c, i, cuantos, cajas) {
    const P = window.Panel, claves = P.elegidos(c.lista).map(x => x.clave), x = q.mal && c.desde(q);
    const medida = (m, u) => { const v = D.ok(c.tab.serie(q, m)); return h('div.lado-medida', null, h('span.lado-numero', null, D.cifra(m, P.vivo(q, m)), h('small', null, u)), P.cerro(q, m, c.tab, { caja: cajas[m], oscuro: true }), h('small.lado-margen', null, v.length ? D.decirRango(m, [Math.min(...v), Math.max(...v)]) + (cuantos > 3 ? '' : ' en 24 h') : P.esperando([q], 0) || 'Sin datos')); };
    return h('article.lado', { 'data-estado': q.e, 'data-par': i % 2 === 1, 'data-clave': q.clave },
      !P.chico() && h('div.mitad-arte', null, A.arte('gran', t => P.especie(q)(t + q.d.num * 3, cuantos > 2 ? 64 : 88, cuantos > 2 ? 32 : 44, q.energia, true))),
      h('div.lado-cabeza', null, h('div', null, h('a.lado-nombre', P.aNodo(q), q.nombre), h('p', null, q.corto + (x ? ' ' + D.decirDesde(x) : '')), h('p.lado-donde', null, q.donde || ' ')), h('button.pastilla', { 'aria-label': 'Quitar ' + q.nombre, onclick: () => P.ir({ sel: claves.filter(k => k !== q.clave) }) }, 'Quitar')),
      h('div.lado-medidas', null, medida('ph', 'pH'), medida('temp', '°C')));
  }

  window.VistaComparar = function (c) {
    const P = window.Panel, qs = P.elegidos(c.lista), cajas = Object.fromEntries(['ph', 'temp'].map(m => [m, window.Cerro.escala(qs.filter(q => D.estadoMedida(q, m) !== 'tarde').flatMap(q => c.tab.serie(q, m)), window.Cerro.MINIMO[m])]));
    const base = P.mitad(c, { clave: 'comparar', titulo: D.comparar(qs), dibujo: () => '' }), fuera = base.querySelector('.fuera');
    return [
      h('header.comparar-cabeza', { 'data-cielo': 'bosque' }, base.querySelector('.cabecera'), h('h1', { role: 'status' }, D.comparar(qs)), fuera),
      h('div.lados', { 'data-cielo': 'bosque', 'data-cuantos': qs.length }, qs.length ? qs.map((q, i) => panel(q, c, i, qs.length, cajas)) : h('div.mitad-arte', { 'data-clave': 'vacio' }, A.arte('gran', t => A.cuarteto(t, 88, 44, 1, true)))),
      h('div.elegir.papel', null, selector(c, qs)),
    ];
  };
  window.VistaComparar.selector = selector;
})();
