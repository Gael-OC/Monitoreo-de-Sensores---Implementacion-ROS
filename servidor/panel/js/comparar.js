'use strict';
// Vista Comparar: de 1 a todos los nodos, cada uno en su propio panel de color.
// El tamaño de los dibujos y la cantidad de columnas dependen de cuántos se eligieron.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M, { num } = D;

  // Alto real del encabezado y de la barra para elegir: el dibujo ocupa lo que queda entre ellos.
  let ocupado = 303;
  function medir() {
    const alto = [...document.querySelectorAll('.comparar-cabeza, .elegir')].reduce((a, n) => a + n.offsetHeight, 0), cambio = alto > 0 && alto !== ocupado;
    if (cambio) ocupado = alto;
    return cambio;
  }

  function medidas(cuantos) {
    const escala = +getComputedStyle(document.documentElement).getPropertyValue('--escala') || 1, W = window.innerWidth / escala, alto = window.innerHeight / escala, chico = W < 640, K = Math.max(1, cuantos);
    const modo = K <= 4 ? 'pocos' : K <= 14 && !chico ? 'medio' : 'todos';
    const columnas = chico ? (K <= 4 ? 1 : 2) : modo === 'pocos' ? K : modo === 'medio' ? Math.ceil(K / 2) : 7;
    const amplio = modo === 'pocos' && K >= 3 && !chico && alto >= 780 && W / K >= 340;  // Con lugar, los números y las curvas crecen.
    const libres = Math.floor((alto - ocupado - (K <= 2 ? 266 : amplio ? 368 : 344)) / (K <= 2 ? 10.8 : 10.1));
    const filas = chico ? (K <= 4 ? 24 : 12) : modo === 'pocos' ? Math.max(12, Math.min(K <= 2 ? 40 : K === 3 ? 32 : 26, libres)) : modo === 'medio' ? Math.max(8, Math.min(11, Math.floor(((alto - ocupado) / 2 - 214) / 10.1))) : 8;
    return { K, W, chico, modo, columnas, filas, amplio };
  }

  function titulo(qs) {
    if (!qs.length) return 'Elige los nodos que quieres comparar';
    if (qs.length === 1) return qs[0].nombre + '. Elige otro para compararlo';
    if (qs.length === 2) return D.compararDos(qs);
    const mal = qs.filter(q => q.mal).length;
    return qs.length + ' nodos elegidos' + (mal ? ', ' + mal + ' por revisar' : ', todos bien');
  }

  function panel(q, m, par, tab) {
    const { especie, curvita, aNodo } = window.Panel, corto = m.K > 10 || (m.K === 4 && m.W < 1280 && !m.chico) ? q.corto.replace(' que el resto', '') : q.corto;
    return h('article.lado', { 'data-estado': q.e, 'data-par': par, 'data-clave': q.clave },
      h('div.lado-cuerpo', null, h('div.lado-arte', { 'data-clave': m.filas }, A.arte('arte-lado', t => especie(q)(t + q.d.num * 3, m.filas * 2, m.filas, q.energia, true))),
      h('div.lado-pie', null,
        h('a.lado-nombre', aNodo(q), h('b', null, q.nombre), h('span', null, corto), m.modo === 'pocos' && q.donde && h('small', null, q.donde)),
        h('div.lado-medidas', null, [['ph', 'pH', 'pH'], ['temp', 'grados', '°C']].map(([c, largo, u]) => h('span', null,
          h('span.lado-numero', null, num(q[c]), m.modo !== 'pocos' && h('small', null, u)),
          m.modo === 'pocos' && h('small', null, largo),
          m.modo !== 'todos' && curvita(tab.delDia(q, c), c === 'ph' ? 'pH' : 'Temperatura')))))));
  }

  window.VistaComparar = function (c) {
    const { lista, eds, tab } = c;
    const P = window.Panel, qs = P.elegidos().map(clave => lista.find(q => q.clave === clave)).filter(Boolean), claves = qs.map(q => q.clave), m = medidas(qs.length), junto = m.W < 820;
    const poner = sel => P.ir({ sel });
    let sanos = 0;
    return h('div.comparar', { 'data-cielo': 'bosque', 'data-modo': m.modo, 'data-cuantos': qs.length <= 4 ? qs.length : 'mas', 'data-amplio': m.amplio },
      h('div.comparar-cabeza', null, h('header.cabecera', null, P.navegacion(), P.alLado(P.viendo(c))), h('h1', { 'data-clave': claves.join() }, titulo(qs)), P.avisoFuera(c)),
      h('main.lados', { estilo: { '--columnas': qs.length ? m.columnas : 1 } },
        qs.length ? qs.map(q => panel(q, m, q.e === 'ok' && sanos++ % 2 === 1, tab))
          : h('div.lados-vacio', { 'data-clave': 'vacio' }, A.arte('gran', t => A.cuarteto(t, 88, 44, 1, true)), h('span', null, 'Toca los números de ' + (junto ? 'arriba' : 'abajo') + ', los que quieras'))),
      h('nav.elegir', { 'aria-label': 'Elegir nodos' },
        h('div.elegir-ayuda', null,
          h('span', null, h('b', null, qs.length ? 'Llevas ' + qs.length + ' de ' + lista.length + '.' : 'Todavía no eliges ninguno.'), ' Toca un número para agregarlo o quitarlo.' + (eds.length > 1 ? ' Con el nombre eliges el edificio completo.' : '')),
          h('span.pastillas', null, qs.length < lista.length && h('button.pastilla', { onclick: () => poner(lista.map(q => q.clave)) }, lista.length > 1 ? 'Elegir los ' + lista.length : 'Elegir el nodo'), qs.length > 0 && h('button.pastilla', { onclick: () => poner([]) }, 'Quitar todos'))),
        h('div.elegir-grupos', null, eds.map(b => {
          const suyos = b.nodos.map(q => q.clave), entero = suyos.every(c => claves.includes(c));
          return h('div.elegir-grupo', { role: 'group', 'aria-label': b.nombre },
            eds.length > 1 && h('button.letra', { 'aria-pressed': String(entero), 'aria-label': (entero ? 'Quitar' : 'Agregar') + ' todo ' + b.nombre, onclick: () => poner(entero ? claves.filter(c => !suyos.includes(c)) : claves.concat(suyos.filter(c => !claves.includes(c)))) }, b.nombre),
            b.nodos.map(q => {
              const si = claves.includes(q.clave);
              return h('button.numero-nodo' + (q.conNumero ? '' : '.con-nombre'), { 'aria-pressed': String(si), 'data-estado': q.e, 'aria-label': q.nombre + '. ' + q.corto, title: q.nombre, onclick: () => poner(si ? claves.filter(c => c !== q.clave) : claves.concat(q.clave)) }, q.conNumero ? q.id : q.nombre);
            }));
        }))));
  };
  window.VistaComparar.medir = medir;
})();
