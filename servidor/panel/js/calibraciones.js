'use strict';
// Calibraciones: qué nodos toca calibrar, qué hay que llevar y cuáles están al día.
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
      M.avisar('Listo. El aviso será a los ' + dias + ' días' + (nodos.length > 1 ? ' en los ' + nodos.length + ' nodos que estás viendo.' : ' en ' + nodos[0].nombre + '.'));
    } catch (e) { M.avisar('No se pudo guardar: ' + e.message); }
    guardando = null;
    await P.actualizar();
  }

  function celda(x) {
    if (!x) return h('span', { 'data-toca': 'no' }, '—');
    return h('span', { 'data-toca': x.nunca ? 'nunca' : x.toca ? 'si' : null }, x.texto);
  }
  function fila(q, cal, principal) {
    const P = window.Panel, otras = cal.pendientes.filter(x => !D.PRINCIPALES.includes(x.m)), conSenal = q.e !== 'sin';
    return h('div.cal-fila', { role: 'row', 'data-clave': q.clave, 'data-visto': q.clave === P.E.visto, tabindex: q.clave === P.E.visto ? '-1' : null },
      h('span.cal-nodo', { role: 'rowheader', 'data-estado': q.e }, P.mini(q, 'arte-cal', 8), h('span', null, h('b', null, q.nombre), h('small', null, q.donde || M.context(q.contexto)), otras.length > 0 && h('small', null, 'También ' + D.juntar(otras.map(x => P.medida(x.m)[0]))))),
      h('span', { role: 'cell' }, h('small.cal-medida', null, 'pH'), celda(cal.de('ph'))),
      h('span', { role: 'cell' }, h('small.cal-medida', null, 'Temperatura'), celda(cal.de('temperatura'))),
      h('span.cal-accion', { role: 'cell' }, conSenal ? h('a' + (principal ? '.pastilla.principal' : '.texto'), { ...P.enlace({ vista: 'calibrar', nodo: q.clave }), 'aria-label': 'Calibrar ' + q.nombre }, 'Calibrar') : h('small', null, 'Primero revisa su señal')));
  }
  const tabla = (titulo, filas) => filas.length > 0 && h('section.cal-grupo', { 'data-clave': titulo }, h('h2', null, titulo),
    h('div', { role: 'table', 'aria-label': titulo }, h('div.cal-fila.cal-titulos', { role: 'row' }, ['Nodo', 'pH', 'Temperatura', ''].map(t => h('span', { role: 'columnheader' }, t))), filas));

  window.VistaCalibraciones = function (c) {
    const P = window.Panel, con = c.mios.filter(q => P.propio(q)).map(q => [q, D.calibracion(q)]).filter(([, cal]) => cal), sinPoder = c.mios.filter(q => !con.some(([o]) => o === q));
    const peso = ([q, cal]) => D.PRINCIPALES.reduce((a, m) => { const x = cal.de(m); return a + (!x ? 0 : x.nunca ? 999 : x.dias ?? 0); }, 0) - (q.e === 'sin' ? 99999 : 0);
    const porHacer = con.filter(([, cal]) => cal.pendientes.length).sort((a, b) => peso(b) - peso(a)), alDia = con.filter(([, cal]) => !cal.pendientes.length), n = porHacer.length;
    const tocan = m => porHacer.filter(([, cal]) => cal.pendientes.some(x => x.m === m)).length, ph = tocan('ph'), temp = tocan('temperatura'), otras = porHacer.some(([, cal]) => cal.pendientes.some(x => !D.PRINCIPALES.includes(x.m)));
    const llevar = [ph && 'las soluciones de pH', ph && 'agua destilada', temp && 'un termómetro de confianza', otras && 'las soluciones de las otras medidas'].filter(Boolean);
    const plazos = [...new Set(con.flatMap(([, cal]) => cal.medidas.filter(x => D.PRINCIPALES.includes(x.m)).map(x => x.plazo)))], actual = guardando ?? (plazos.length === 1 ? plazos[0] : null);
    return [
      P.mitad(c, {
        clave: 'calibraciones', dibujo: t => A.ESPECIES.volvox(t, 88, 44, 1, true), titulo: n ? D.contar(n, 'nodo', 'nodos') + ' por calibrar' : con.length ? 'Todo está calibrado' : 'Ningún nodo se calibra desde aquí',
        sub: n ? D.juntar([ph && ph + ' de pH', temp && temp + ' de temperatura', otras && !ph && !temp && 'otras medidas'].filter(Boolean)) + '. Lleva ' + D.juntar(llevar) + '.' : con.length ? 'No hay nada pendiente por ahora.' : 'Hace falta que tengan la versión 2.2.0 o más nueva de su programa.',
        cuerpo: con.length > 0 && h('div.plazo', null, h('b', { id: 'plazo' }, 'Avisarme cuando pasen'), h('div.pastillas', { role: 'group', 'aria-labelledby': 'plazo' }, PLAZOS.map(z => P.pastilla(z + ' días', z === actual, { disabled: guardando != null, onclick: () => cambiarPlazo(z, con.map(([q]) => q)) })))),
      }),
      P.detalle('calibraciones', P.viendo(c),
        h('div.calibraciones', null, tabla('Toca calibrar', porHacer.map(([q, cal]) => fila(q, cal, true))), tabla('Al día', alDia.map(([q, cal]) => fila(q, cal, false))),
          sinPoder.length > 0 && con.length > 0 && h('p.nota', { 'data-clave': 'sin-poder' }, D.juntar(sinPoder.map(q => q.nombre)) + (sinPoder.length > 1 ? ' no se calibran' : ' no se calibra') + ' desde aquí: ' + (sinPoder.length > 1 ? 'necesitan' : 'necesita') + ' la versión 2.2.0 o más nueva de su programa.'))),
    ];
  };
})();
