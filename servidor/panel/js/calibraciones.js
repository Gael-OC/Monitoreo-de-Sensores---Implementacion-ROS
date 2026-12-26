'use strict';
// Calibrar: a qué nodos les toca, qué hay que llevar y cuándo les toca a los demás.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M;
  const PLAZOS = [15, 30, 60];
  let guardando = null; // El plazo que se está guardando.

  async function cambiarPlazo(dias, nodos) {
    const P = window.Panel;
    guardando = dias;
    P.pintar();
    try {
      for (const q of nodos) await P.enviar(P.rutaDe(q), 'PATCH', { recordar_calibracion: Object.fromEntries(Object.keys(q.d.calibraciones).map(m => [m, dias])) });
      M.avisar('Listo. Te avisamos a los ' + dias + ' días' + (nodos.length > 1 ? ' en estos ' + nodos.length + ' nodos.' : ' en ' + nodos[0].nombre + '.'));
    } catch (e) { M.avisar('No se pudo guardar: ' + e.message + '.'); }
    guardando = null;
    await P.actualizar();
  }

  // Qué le toca a un nodo y hace cuánto se calibró.
  function queToca(q, cal) {
    if (q.e === 'sin') return { que: 'No tiene señal', cuando: 'Primero revisa el nodo', tono: 'sin', revisar: true };
    if (q.causa === 'falla' || q.causa === 'duda') return { que: D.enMayuscula(q.corto), cuando: 'Primero revisa la sonda', tono: 'tarde', revisar: true };
    const p = cal.pendientes, nunca = p.filter(x => x.nunca), que = D.enMayuscula(D.juntar(p.map(x => window.Panel.medida(x.m).replace(/^(el|la|los) /, ''))));
    const cuando = nunca.length === p.length ? (p.length > 1 ? 'Nunca se han calibrado' : 'Nunca se ha calibrado') : p.some(x => !x.valida && !x.nunca) ? 'La anterior no quedó bien' : 'Hace ' + D.juntar(p.map(x => x.nunca || x.dias == null ? '—' : String(x.dias))) + (p.length === 1 && p[0].dias === 1 ? ' día' : ' días');
    return { que, cuando, tono: 'lejos' };
  }
  // La primera fecha en que le volverá a tocar.
  function cuandoToca(cal) {
    const fechas = cal.medidas.filter(x => D.PRINCIPALES.includes(x.m) && x.plazo && x.fecha).map(x => x.fecha + x.plazo * 86400000);
    return fechas.length ? 'Toca el ' + D.diaCorto.format(Math.min(...fechas)) : 'Sin aviso';
  }

  function porHacer(q, cal) {
    const P = window.Panel, t = queToca(q, cal), uno = cal.pendientes.length === 1 ? cal.pendientes[0].m : null, destino = t.revisar ? P.enlace({ vista: 'nodo', nodo: q.clave }) : P.enlace({ vista: 'calibrar', nodo: q.clave, medida: uno });
    return h('div.toca-fila', { 'data-clave': 'toca-' + q.clave, 'data-visto': q.clave === P.E.visto, tabindex: q.clave === P.E.visto ? '-1' : null, 'data-estado': q.e }, P.mini(q, 'arte-toca', 12),
      h('span.toca-dato', null, h('b', null, q.nombre), h('span', null, (P.chico() && !q.edificio.sinNombre ? q.edificio.nombre : q.donde) || ' ')), h('span.toca-dato', { 'data-tono': t.tono }, h('b', null, t.que), h('span', null, t.cuando)),
      h('a.pastilla' + (t.revisar ? '' : '.principal'), { ...destino, 'aria-label': (t.revisar ? 'Qué revisar en ' : 'Calibrar ') + q.nombre }, t.revisar ? 'Qué revisar' : 'Calibrar'));
  }
  const alDia = (q, cal) => h('a.dia-fila', { ...window.Panel.enlace({ vista: 'calibrar', nodo: q.clave, medida: null }), 'data-clave': 'dia-' + q.clave }, h('span', null, h('b', null, q.nombre), h('small', null, cuandoToca(cal))), h('span.texto', { 'aria-hidden': 'true' }, 'Calibrar'));

  window.VistaCalibraciones = function (c) {
    const P = window.Panel, { E } = P, base = c.lugar ? c.lugar.nodos : c.lista, con = base.filter(q => P.propio(q)).map(q => [q, D.calibracion(q)]).filter(([, cal]) => cal), sinPoder = base.filter(q => !con.some(([o]) => o === q));
    const peso = ([q, cal]) => cal.pendientes.reduce((a, x) => a + (x.nunca ? 999 : x.dias ?? 0), 0) - (queToca(q, cal).revisar ? 99999 : 0);
    const tocan = con.filter(([, cal]) => cal.pendientes.length).sort((a, b) => peso(b) - peso(a)), bien = con.filter(([, cal]) => !cal.pendientes.length), n = tocan.length;
    const listos = tocan.filter(([q, cal]) => !queToca(q, cal).revisar), cuantos = m => listos.filter(([, cal]) => cal.pendientes.some(x => x.m === m)).length, ph = cuantos('ph'), temp = cuantos('temperatura'), otras = listos.some(([, cal]) => cal.pendientes.some(x => !D.PRINCIPALES.includes(x.m))), revisar = n - listos.length;
    const partes = [ph && ph + ' de pH', temp && temp + ' de temperatura', otras && 'otras medidas', revisar && D.contar(revisar, 'por revisar antes', 'por revisar antes')].filter(Boolean), llevar = [ph && 'las soluciones de pH', ph && 'agua destilada', temp && 'un termómetro de confianza', otras && 'las soluciones de las otras medidas'].filter(Boolean);
    const plazos = [...new Set(con.flatMap(([, cal]) => cal.medidas.filter(x => D.PRINCIPALES.includes(x.m)).map(x => x.plazo)))], actual = guardando ?? (plazos.length === 1 ? plazos[0] : null);
    const pestana = (nombre, cuantas, activa, alDiaNuevo) => h('button.pestana', { 'aria-pressed': String(activa), onclick: () => P.ir({ alDia: alDiaNuevo }) }, nombre + ' (' + cuantas + ')');
    return [
      P.mitad(c, {
        clave: 'calibraciones-' + (c.lugar?.clave || 'todo'), claveArte: 'calibraciones', dibujo: (t, a, b) => A.gota(t, a, b, 1, true), titulo: n ? D.contar(n, 'nodo', 'nodos') + ' por calibrar' : con.length ? 'Todo está calibrado' : 'Ningún nodo se calibra desde aquí',
        sub: n ? D.enMayuscula(D.juntar(partes)) + '.' + (llevar.length ? ' Lleva ' + D.juntar(llevar) + '.' : '') : con.length ? 'No tienes que hacer nada por ahora.' : 'Necesitan la versión 2.2.0 o más nueva de su programa.',
        cuerpo: con.length > 0 && h('div.plazo', null, h('b', { id: 'plazo' }, 'Avisarme cuando pasen'), h('div.pastillas', { role: 'group', 'aria-labelledby': 'plazo' }, PLAZOS.map(z => P.pastilla(z + ' días', z === actual, { disabled: guardando != null, onclick: () => cambiarPlazo(z, con.map(([q]) => q)) })))),
      }),
      P.detalle('calibraciones-' + (c.lugar?.clave || 'todo') + E.alDia, [P.lugares(c), con.length > 0 && h('div.pestanas-raya', { role: 'group', 'aria-label': 'Qué nodos ver' }, pestana('Toca calibrar', n, !E.alDia, false), pestana('Al día', bien.length, E.alDia, true))],
        E.alDia ? (bien.length ? h('div.dia-filas', null, bien.map(([q, cal]) => alDia(q, cal))) : h('div.vacio', null, h('b', null, 'Ninguno está al día todavía'), h('span', null, 'Aparecen aquí cuando los calibras.')))
          : n ? h('div.toca-filas', null, tocan.map(([q, cal]) => porHacer(q, cal))) : con.length > 0 && h('div.vacio', null, h('b', null, 'Nada por calibrar aquí'), h('span', null, 'Te avisamos cuando toque.')),
        sinPoder.length > 0 && con.length > 0 && h('p.apoyo', { 'data-clave': 'sin-poder' }, D.juntar(sinPoder.map(q => q.nombre)) + (sinPoder.length > 1 ? ' no se calibran' : ' no se calibra') + ' desde aquí: ' + (sinPoder.length > 1 ? 'necesitan' : 'necesita') + ' la versión 2.2.0 o más nueva de su programa.')),
    ];
  };
})();
