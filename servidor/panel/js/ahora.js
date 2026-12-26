'use strict';
// Ahora: cómo están los nodos en este momento, todos o los de un edificio, y qué hay que revisar.
// Con pocos nodos, un renglón por nodo con sus 24 horas; con muchos, una cuadrícula por edificio.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, V = window.Viendo, { h } = M;
  const POCOS = 6, AVISOS = 3, POR_RENGLON = 5;
  // Renglones de texto de cada dibujo: con pocos nodos gana detalle en vez de solo agrandarse.
  const RENGLONES = { 1: 30, 2: 22, 3: 17, 4: 13 };
  const PESO = { lejos: 0, sin: 1, tarde: 2 };

  // Qué le pasa a un nodo y desde cuándo, para leerlo debajo de su nombre. En el teléfono, en una sola línea.
  function detalleDe(q, c) {
    const x = c.desde(q), cuando = x ? D.enMayuscula(D.decirDesde(x)) : '';
    if (window.Panel.chico() && ['rango', 'resto'].includes(q.causa)) return D.cifra(q.medida, q[q.medida]) + D.UNIDAD[q.medida] + (x ? ' ' + D.decirDesde(x) : '');
    if (window.Panel.chico() && q.causa !== 'senal' && cuando) return cuando;
    if (q.causa === 'senal') return cuando ? cuando + (x.mas ? '' : ', ' + D.decirHace(x)) : q.frase;
    return [q.frase, cuando].filter(Boolean).join('. ');
  }
  const aviso = (q, c) => h('a.aviso', { ...window.Panel.aNodo(q), 'data-visto': null, 'data-estado': q.e, 'data-clave': 'aviso-' + q.clave }, h('span.ficha', { 'aria-hidden': 'true' }, q.conNumero ? q.id : '!'), h('span', null, h('b', null, q.nombre + ' ' + q.titulo), h('span', null, detalleDe(q, c))));

  function izquierda(c, qs) {
    const P = window.Panel, { lugar, lista } = c, malos = qs.filter(q => q.mal).sort((a, b) => PESO[a.e] - PESO[b.e]), bien = D.cuantosBien(qs.length - malos.length, qs.length);
    const edades = lista.map(q => q.edad).filter(x => x != null), ultima = edades.length ? 'Última lectura hace ' + M.ageText(Math.min(...edades)) : null, nube = c.servidor.modo_servidor === 'gateway' && !c.servidor.atlas_disponible && c.servidor.pendientes_atlas > 0 ? 'Sin conexión con la nube: todo se sigue guardando aquí' : null;
    const uno = lugar || (c.eds.length === 1 && !c.eds[0].sinNombre && c.eds[0]), vivos = D.conSenal(qs), mezcla = uno && uno.cultivo === 'Varios cultivos';
    return P.mitad(c, {
      clave: 'ahora-' + (lugar ? lugar.clave : 'todo'), claveArte: 'ahora-' + (uno ? uno.dibujo : 'gota'), dibujo: (t, x, y) => uno ? A.ESPECIES[uno.dibujo](t + 15, x, y, 1, true) : A.gota(t, x, y, 1, true),
      titulo: lugar ? lugar.nombre : bien, sub: lugar ? (lugar.cultivo ? lugar.cultivo + '. ' : '') + bien : (P.chico() && nube ? [nube] : [ultima, nube]).filter(Boolean).map(x => x + '.').join(' '),
      cuerpo: lugar && !mezcla && vivos.length > 0 ? P.numeros([[D.cifra('ph', D.media(vivos, 'ph')), 'pH'], [D.cifra('temp', D.media(vivos, 'temp')), '°C']])
        : malos.length > 0 && h('div.avisos', null, malos.slice(0, AVISOS).map(q => aviso(q, c)), malos.length > AVISOS && h('p', null, 'y ' + (malos.length - AVISOS) + ' más, marcados ' + (P.chico() ? 'abajo' : 'al lado'))),
    });
  }

  // ---------- Pocos nodos: un renglón por nodo ----------
  function fila(q, c, cuantos) {
    const P = window.Panel, x = q.mal && c.desde(q);
    return h('a.fila', { ...P.aNodo(q), 'data-clave': 'fila-' + q.clave, 'data-estado': q.e, 'aria-label': 'Ver ' + P.describir(q) }, P.mini(q, 'arte-fila', RENGLONES[cuantos] || 11),
      h('span.fila-nombre', null, h('b', null, q.nombre), h('span', null, q.corto + (x ? ' ' + D.decirDesde(x) : '')), !c.lugar && c.eds.length > 1 && h('small', null, q.edificio.nombre)),
      [['ph', 'pH'], ['temp', '°C']].map(([m, u]) => h('span.fila-medida', { 'data-estado': D.estadoMedida(q, m) }, h('span.fila-numero', null, D.cifra(m, P.vivo(q, m)), h('small', null, u)), P.cerro(q, m, c.tab, { fs: cuantos > 3 ? 6.6 : 8, grosor: 2 }))));
  }

  // ---------- Muchos nodos: cinco por renglón, por edificio ----------
  function mini(q, conDibujo) {
    const P = window.Panel;
    return h('a.mini', { ...P.aNodo(q), 'data-estado': q.e, 'data-clave': 'mini-' + q.clave, title: q.nombre, 'aria-label': 'Ver ' + P.describir(q) }, conDibujo && P.mini(q, 'arte-mini', 12), !q.conNumero && h('small.mini-nombre', null, q.nombre),
      h('span.mini-datos', null, q.conNumero && h('small', null, q.id), h('b', { 'data-estado': D.estadoMedida(q, 'ph') }, D.cifra('ph', P.vivo(q, 'ph')))), h('small.mini-pie', null, q.mal || q.d.calibrando ? q.breve : D.cifra('temp', q.temp) + ' °C'));
  }
  function bloque(b, c, conDibujo) {
    const P = window.Panel, solo = c.lugar || c.eds.length === 1, cabeza = [h('b', null, b.nombre), h('span', null, b.cultivo), h('span.edificio-estado', { 'data-estado': b.peor }, b.mal ? b.mal + ' por revisar' : 'Todo bien')];
    return h('div.bloque', { 'data-clave': 'bloque-' + b.clave, 'data-solo': !!solo, estilo: { '--renglones': Math.ceil(b.nodos.length / POR_RENGLON) } }, !solo && h('button.edificio', { onclick: () => P.ir({ lugar: b.clave }) }, cabeza), h('div.bloque-nodos', null, b.nodos.map(q => mini(q, conDibujo))));
  }

  function pista({ todos, edsTodos, mios }) {
    if (todos.length <= POCOS || mios.length < todos.length || !V.recuerdo().pista) return null;
    const P = window.Panel;
    return h('div.pista', { 'data-clave': 'pista' }, h('span', null, '¿Solo te interesan algunos?', h('span.solo-ancho', null, ' Este equipo puede recordarlos.')), h('span', null,
      h('button.texto', { onclick: () => V.abrir({ todos, eds: edsTodos, alGuardar: P.pintar }) }, 'Elegir mis nodos'),
      h('button.texto.suave', { onclick: () => { V.recordar({ pista: false }); P.pintar(); } }, 'Ahora no')));
  }

  window.VistaAhora = function (c) {
    const P = window.Panel, qs = c.lugar ? c.lugar.nodos : c.lista, bloques = c.lugar ? [c.lugar] : c.eds, renglones = bloques.reduce((n, b) => n + Math.ceil(b.nodos.length / POR_RENGLON), 0);
    return [
      izquierda(c, qs),
      P.detalle('ahora-' + (c.lugar ? c.lugar.clave : 'todo'), P.lugares(c),
        qs.length <= POCOS ? h('div.filas', { 'data-cuantos': qs.length }, qs.map(q => fila(q, c, qs.length)))
          : h('div.bloques', { 'data-apretado': renglones > 4 }, bloques.map(b => bloque(b, c, renglones <= 4 && !P.chico()))),
        !c.lugar && pista(c)),
    ];
  };
  Object.assign(window.VistaAhora, { POCOS, detalleDe });
})();
