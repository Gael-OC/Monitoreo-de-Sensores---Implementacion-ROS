'use strict';
// Por hora: el día de cada nodo como un cerro. Se arrastra sobre cualquiera y todos muestran esa hora.
// Todos usan la misma altura por grado y por unidad de pH, cada uno sobre su propio piso: así se comparan las formas.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M;
  const RENGLONES = 5, NOMBRES = ['Últimas 24 horas', 'Ayer', 'Hace 2 días', 'Hace 3 días'];

  // En el teléfono no caben veinte cerros a la vez: se empieza por el primer edificio.
  const lugarDe = c => c.lugar || (window.Panel.chico() && c.lista.length > RENGLONES && c.eds.length > 1 ? c.eds[0] : null);
  const lista = c => lugarDe(c)?.nodos || c.lista;

  // Qué pasaba a esa hora, en una frase.
  function resumen(qs, c, k, ya) {
    const f = q => c.tab.de(q)[k], nombres = xs => xs.length > 2 ? xs.length + ' nodos' : D.juntar(xs.map(q => q.nombre)), varios = xs => xs.length > 1;
    if (ya) { const malos = qs.filter(q => q.mal); return !malos.length ? D.cuantosBien(qs.length, qs.length) + '.' : malos.length === 1 ? malos[0].nombre + ' ' + malos[0].titulo + '.' : D.cuantosBien(qs.length - malos.length, qs.length) + '.'; }
    const sin = qs.filter(q => f(q).sin), lejos = qs.filter(q => f(q).lejos), dudan = qs.filter(q => f(q).dudas.length);
    if (sin.length === qs.length) return 'No hay datos de esta hora.';
    if (lejos.length === 1) { const q = lejos[0], m = f(q).fuera.ph ? 'ph' : 'temp'; return q.nombre + ' tenía ' + D.conArticulo(m, f(q).fuera[m]) + ': ' + D.cifra(m, f(q)[m]) + D.UNIDAD[m] + '.'; }
    if (lejos.length) return D.enMayuscula(nombres(lejos)) + ' estaban fuera de su rango.';
    if (sin.length) return nombres(sin) + (varios(sin) ? ' no enviaron' : ' no envió') + ' datos a esta hora.';
    if (dudan.length) return nombres(dudan) + (varios(dudan) ? ' dieron mediciones dudosas.' : ' dio mediciones dudosas.');
    return qs.length === 1 ? 'El nodo estaba bien.' : 'Los ' + qs.length + ' nodos estaban bien.';
  }

  window.VistaHora = function (c) {
    const P = window.Panel, { E } = P, lugar = lugarDe(c), qs = lista(c), base = D.inicioHora(c.dia), k = E.hora == null ? 0 : Math.max(0, Math.min(23, Math.round((base - E.hora) / D.HORA))), ya = c.dia === 0 && k === 0;
    const t = base - k * D.HORA, deDia = D.esDeDia(ya ? Date.now() : t), espera = P.esperando(qs, c.dia), elegir = hora => { if (hora !== E.hora) P.mover({ hora }); };
    const horaDe = i => (E.dia === 0 && i === 23 ? null : base - (23 - i) * D.HORA), arrastrar = P.alArrastrar(24, i => elegir(horaDe(i)));
    // Más allá del primer o del último momento, ‹ y › pasan al día de al lado.
    const antes = () => k < 23 ? P.ir({ hora: base - (k + 1) * D.HORA }) : E.dia < D.DIAS - 1 && P.ir({ dia: E.dia + 1, hora: null }), despues = () => k > 0 ? P.ir({ hora: k === 1 && E.dia === 0 ? null : base - (k - 1) * D.HORA }) : E.dia > 0 && P.ir({ dia: E.dia - 1, hora: D.inicioHora(E.dia > 1 ? 'c' + (E.dia - 1) : 0) - 23 * D.HORA });
    const atras = D.diasAtras(t), semana = D.enMayuscula(D.semana.format(t).replace(',', '')), fecha = atras === 0 ? 'Hoy, ' + semana.toLowerCase() : atras === 1 ? 'Ayer, ' + semana.toLowerCase() : semana + ' de ' + D.diaYMes.format(t).split(' de ')[1];
    const muchos = !lugar && qs.length > RENGLONES && !P.chico(), corte = 23 - k, valor = (q, m) => ya ? P.vivo(q, m) : c.tab.de(q)[k][m];
    const cajas = Object.fromEntries(['ph', 'temp'].map(m => [m, window.Cerro.escalas(qs.map(q => c.tab.serie(q, m)), window.Cerro.MINIMO[m], 1.3)]));
    const tono = (q, m) => { if (ya) return D.estadoMedida(q, m); const x = c.tab.de(q)[k]; return x.fuera[m] ? 'lejos' : x.dudas.includes(m) ? 'tarde' : 'ok'; };
    const cerro = (q, m, i, fs) => P.cerro(q, m, c.tab, { caja: cajas[m][i], corte, fs, arrastrar });
    const medida = (q, m, u, i) => h('div.hora-medida', { 'data-estado': tono(q, m) }, h('span.hora-numero', null, D.cifra(m, valor(q, m)), h('small', null, u)), cerro(q, m, i, P.chico() ? 7 : 8));
    const voz = q => q.nombre + (ya ? ' ahora' : ' a las ' + D.enPunto(t)) + ': pH ' + D.cifra('ph', valor(q, 'ph')) + ' y ' + D.cifra('temp', valor(q, 'temp')) + ' grados', eje = [h('span', null, D.enPunto(base - 23 * D.HORA)), h('span.solo-grande', null, D.enPunto(base - 11 * D.HORA)), h('span', null, E.dia ? D.enPunto(base) : 'Ahora')];
    return [
      P.mitad(c, {
        cielo: deDia ? 'lima' : 'oceano', clave: 'hora', claveArte: deDia ? 'sol' : 'luna', clase: '.con-reloj', dibujo: (x, a, b) => (deDia ? A.sol : A.luna)(x, a, b, 1, !deDia), titulo: ya ? 'Ahora' : D.enPunto(t), sub: fecha,
        cuerpo: [h('div.cambiar-hora', null, P.redondo('‹', 'Una hora antes', { 'data-paso': -1, disabled: k >= 23 && E.dia >= D.DIAS - 1, onclick: antes }), P.redondo('›', 'Una hora después', { 'data-paso': 1, disabled: ya, onclick: despues }), !ya && h('button.pastilla', { onclick: () => P.ir({ dia: 0, hora: null }) }, 'Volver a ahora')), h('p.resumen' + (espera ? '' : '.solo-grande'), { role: 'status' }, espera || resumen(qs, c, k, ya))],
      }),
      P.detalle('hora-' + E.dia + '-' + (lugar ? lugar.clave : 'todo'), [
        P.lugares({ ...c, lugar }, { todo: !P.chico() || c.lista.length <= RENGLONES }),
        h('div.detalle-cabeza', null, h('div.dias', { role: 'group', 'aria-label': 'Qué día ver' }, P.redondo('‹', 'El día anterior', { disabled: E.dia >= D.DIAS - 1, onclick: () => P.ir({ dia: E.dia + 1, hora: null }) }), h('span', null, NOMBRES[E.dia]), P.redondo('›', 'El día siguiente', { disabled: E.dia <= 0, onclick: () => P.ir({ dia: E.dia - 1, hora: null }) })), h('span.apoyo.solo-grande', null, 'Toca o arrastra para ver otra hora')),
      ],
      muchos ? h('div.rejilla', null, c.eds.map(b => h('section.rejilla-lugar', { 'data-clave': 'r-' + b.clave, estilo: { '--renglones': Math.ceil(b.nodos.length / RENGLONES) } }, c.eds.length > 1 && h('h2', null, b.nombre), h('div.rejilla-nodos', null, b.nodos.map(q => h('div.celda', { role: 'group', 'aria-label': voz(q) }, h('a', P.aNodo(q), h('small' + (q.conNumero ? '.celda-numero' : ''), null, q.conNumero ? q.id : q.nombre), h('b', { 'data-estado': tono(q, 'ph') }, D.cifra('ph', valor(q, 'ph'))), h('small', { 'data-estado': tono(q, 'temp') }, valor(q, 'temp') == null ? '' : D.cifra('temp', valor(q, 'temp')) + '°')), cerro(q, 'ph', qs.indexOf(q), 6.6)))))))
        : h('div.hora-nodos', { 'data-muchos': qs.length > 3, 'data-uno': qs.length === 1 }, qs.map((q, i) => h('div.hora-nodo', { 'data-clave': 'h-' + q.clave, role: 'group', 'aria-label': voz(q) }, h('a.hora-nombre', P.aNodo(q), q.nombre), h('div.par', null, medida(q, 'ph', 'pH', i), medida(q, 'temp', '°C', i))))),
      muchos ? h('p.apoyo', null, 'Cada cerro es el pH de las ' + D.enPunto(base - 23 * D.HORA) + ' a ' + (E.dia ? 'las ' + D.enPunto(base) : 'ahora') + '.' + (c.eds.length > 1 ? ' Elige un lugar para ver la temperatura.' : '')) : h('div.eje.par.hora-eje', { 'aria-hidden': 'true', 'data-muchos': qs.length > 3, 'data-uno': qs.length === 1 }, h('div', null, eje), qs.length > 1 && h('div', null, eje.map(x => x.cloneNode(true))))),
    ];
  };
  window.VistaHora.lista = lista;
})();
