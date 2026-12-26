'use strict';
// Un nodo: qué le pasa y desde cuándo, su día con el rango sano, sus horas en una tabla y los datos del equipo.
(function () {
  const M = window.Monitor, D = window.Datos, { h } = M;
  const MEDIDAS = [['ph', 'pH'], ['temp', 'Temperatura']];
  let midiendo = null; // El nodo al que se le acaba de pedir una lectura.

  // «hoy a las 12:35», «ayer a las 9:10» o «el 23 de diciembre».
  const cuandoFue = t => { const n = D.diasAtras(t); return n === 0 ? 'hoy a las ' + D.enPunto(t) : n === 1 ? 'ayer a las ' + D.enPunto(t) : 'el ' + D.diaYMes.format(t); };
  function contar(q, x) {
    if (q.causa === 'senal') return x ? 'Su última lectura fue ' + cuandoFue(x.t) + ', ' + D.decirHace(x) + '. ' + q.frase : q.frase;
    const uno = q.causa === 'rango' && !(q.fuera.ph && q.fuera.temp);
    if (uno && x) { const alto = q.fuera[q.medida] === 'alto'; return (alto ? 'Pasó de ' : 'Bajó de ') + D.cifra(q.medida, q.rangos[q.medida][alto ? 1 : 0]) + D.UNIDAD[q.medida] + ' ' + (x.mas ? D.decirHace(x) : cuandoFue(x.t) + ', ' + D.decirHace(x)); }
    return [q.frase, x && D.enMayuscula(D.decirDesde(x))].filter(Boolean).join('. ');
  }

  // ‹ y › recorren lo que se estaba mirando: el edificio, la comparación o la lista de este equipo.
  function vecinos(q, c) {
    const P = window.Panel, p = P.pila().at(-1), b = p?.lugar != null && c.eds.find(x => x.clave === p.lugar), base = ['comparar', 'historial'].includes(p?.vista) ? P.elegidos(c.lista) : b ? b.nodos : c.mios;
    return base.includes(q) ? base : c.mios.includes(q) ? c.mios : c.todos;
  }
  function pasos(q, c) {
    const P = window.Panel, fila = vecinos(q, c), i = fila.indexOf(q), paso = (d, signo, voz) => { const o = fila[(i + d + fila.length) % fila.length]; return P.redondo(signo, voz + ': ' + o.nombre, { 'data-paso': d, onclick: () => P.ir({ nodo: o.clave, hora: null }, { reemplazar: true }) }); };
    return fila.length > 1 && h('span.pasar', null, paso(-1, '‹', 'Nodo anterior'), paso(1, '›', 'Nodo siguiente'));
  }

  // ---------- Hoy ----------
  function grafico([m, nombre], q, c, ayer, k) {
    const P = window.Panel, { cifra, UNIDAD } = D, r = q.rangos[m], v = c.tab.serie(q, m), hay = D.ok(v), otros = ayer ? ayer.serie(q, m) : null, caja = window.Cerro.escala([...v, ...(otros || []), ...(r || [])], window.Cerro.MINIMO[m]);
    const marcas = r || (hay.length ? [Math.min(...hay), Math.max(...hay)] : []), juntas = marcas.length > 1 && (marcas[1] - marcas[0]) / (caja.hi - caja.lo) < 0.2;
    const frase = r ? 'Rango sano: ' + D.decirRango(m, r) : hay.length ? 'De ' + D.decirRango(m, [Math.min(...hay), Math.max(...hay)]) : 'Sin datos';
    const x = k == null ? null : v[23 - k], t = k == null ? null : c.tab.de(q)[k].t;
    return h('section.grafico', { 'data-estado': D.estadoMedida(q, m) },
      h('div.grafico-cabeza', null, h('h2', null, nombre, k != null && h('span', null, (x == null ? 'Sin datos' : cifra(m, x) + UNIDAD[m]) + ' a las ' + D.enPunto(t))), h('span', null, r && P.punteado(), frase)),
      h('div.grafico-cuerpo', null, h('div.marcas', { 'aria-hidden': 'true' }, (juntas ? marcas.slice(1) : marcas).map(z => h('span', { estilo: { top: window.Cerro.altura(z, caja) } }, D.num(z, m === 'ph' ? 1 : 0)))),
        P.cerro(q, m, c.tab, { caja, ayer: otros, lineas: true, corte: k == null ? null : 23 - k, etiqueta: nombre + ' de las últimas 24 horas. ' + frase, arrastrar: P.alArrastrar(24, i => { const hora = i === 23 ? null : c.tab.de(q)[23 - i].t; if (hora !== P.E.hora) P.mover({ hora }); }) })));
  }
  const eje = (q, c) => { const f = c.tab.de(q); return h('div.eje.con-marcas', { 'aria-hidden': 'true' }, [23, 17, 11, 5].map(k => h('span', null, D.enPunto(f[k].t))), h('span', null, 'Ahora')); };

  // Qué hacer ahora, si hay algo que hacer. Antes de tocar el cultivo conviene descartar la sonda.
  function tarjeta(q) {
    const P = window.Panel, cal = P.propio(q) ? D.calibracion(q) : null, larga = D.LARGAS[q.medida], accion = (texto, medida) => h('a.pastilla.principal', P.enlace({ vista: 'calibrar', nodo: q.clave, medida }), texto);
    const caja = (titulo, texto, boton) => h('div.tarjeta', { 'data-tono': 'aviso' }, h('div', null, h('b', null, titulo), h('span', null, texto)), boton);
    const cuando = x => !x || x.nunca ? 'nunca se ha calibrado' : x.dias == null ? 'ya se calibró' : 'se calibró ' + D.haceDias(x.dias).toLowerCase(), decir = m => D.enMayuscula(P.medida(m)) + ' ' + cuando(cal.de(m)) + '.';
    if (q.causa === 'senal') return null;
    if (q.causa === 'falla' || q.causa === 'duda') return caja('Revisa la sonda y su conexión', 'Mira que esté bien conectada y sumergida. Si sigue igual, puede estar dañada.', null);
    if (!cal) return null;
    if (q.causa === 'rango' || q.causa === 'resto') return caja(P.chico() ? 'Primero revisa la sonda' : 'Antes de corregir el cultivo, revisa la sonda', decir(larga), accion('Calibrar ' + (larga === 'ph' ? 'pH' : 'temperatura'), larga));
    const toca = cal.pendientes[0];
    return toca ? caja('Conviene calibrar ' + D.juntar(cal.pendientes.map(x => P.medida(x.m))), cal.pendientes.map(x => decir(x.m)).join(' '), accion('Calibrar', toca.m)) : null;
  }

  function hoy(q, c, ayer) {
    const P = window.Panel, f = c.tab.de(q), i = P.E.hora == null ? -1 : f.findIndex(x => x.t === P.E.hora), k = i > 0 ? i : null, espera = P.esperando([q], 0);
    return h('div.hoy', null, espera && q.d.ultima && h('p.nota', { role: 'status' }, espera), MEDIDAS.map(x => grafico(x, q, c, ayer, k)), eje(q, c), tarjeta(q));
  }

  // ---------- Hora por hora, otras medidas y equipo ----------
  function tabla(q, c) {
    const { cifra } = D;
    return h('div.desliza', { tabindex: '0', role: 'region', 'aria-label': 'Hora por hora' }, h('table.horas', null, h('thead', null, h('tr', null, ['Hora', 'pH', 'Temperatura', 'Lecturas'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, c.tab.de(q).map(x => h('tr', null, h('th', { scope: 'row' }, x.corre ? 'Esta hora' : D.enPunto(x.t)), MEDIDAS.map(([m]) => h('td', { 'data-lejos': !!x.fuera[m], 'data-duda': x.dudas.includes(m) }, x[m] == null ? '—' : cifra(m, x[m]) + D.UNIDAD[m])), h('td', null, x.sin ? 'Sin datos' : x.lecturas ?? '—'))))));
  }
  const OTRAS = { conductividad: ['Conductividad', 0], salinidad: ['Salinidad', 2], tds: ['Sólidos disueltos', 0], orp: ['Potencial redox', 0], oxigeno: ['Oxígeno disuelto', 1], gravedad_especifica: ['Gravedad específica', 3] };
  const otrasDe = q => Object.entries(OTRAS).filter(([m]) => q.d.ultima?.mediciones?.[m]);
  const lista = datos => h('dl.datos', null, datos.map(([t, v, nota]) => h('div', null, h('dt', null, t), h('dd', null, String(v), nota && h('small', null, ' ' + nota)))));
  const CALIDAD = { sospechosa: '(dudosa)', invalida: '', sin_calibrar: '(sin calibrar)' };
  const otras = q => lista(otrasDe(q).map(([m, [nombre, d]]) => { const x = q.d.ultima.mediciones[m]; return [nombre, M.esInvalida(x) ? 'No la mide' : D.num(x.valor, d) + ' ' + (x.unidad || ''), CALIDAD[x.calidad]]; }));

  async function medir(q) {
    const P = window.Panel;
    midiendo = q.clave;
    P.pintar();
    try { await P.enviar(P.rutaDe(q) + '/orden', 'POST', { accion: 'medir_ahora' }); M.avisar('Pedido enviado. ' + q.nombre + ' mide en unos segundos.'); } catch (e) { M.avisar('No se pudo enviar el pedido. Vuelve a intentarlo.'); }
    setTimeout(() => { midiendo = null; P.pintar(); }, 2500);
  }
  function equipo(q) {
    const P = window.Panel, u = q.d.ultima, wifi = u?.estado_conexion?.rssi_dbm ?? u?.diagnostico?.rssi_dbm, cola = u?.diagnostico?.cola_pendiente, seg = q.d.intervalo_esperado_seg || 60, cal = P.propio(q) ? D.calibracion(q) : null;
    // Solo dice que está calibrado si de verdad lo está.
    const calibrado = m => { const x = cal?.de(m); return x && [m === 'ph' ? 'pH calibrado' : 'Temperatura calibrada', x.nunca ? 'Nunca' : !x.valida ? 'No quedó bien' : x.fecha ? 'El ' + D.diaYMes.format(x.fecha) : 'Sí']; };
    return h('div.equipo', null,
      lista([['Última lectura', q.edad == null ? 'Todavía ninguna' : 'Hace ' + M.ageText(q.edad)], ['Mide cada', seg % 60 ? seg + ' segundos' : D.contar(seg / 60, 'minuto', 'minutos')], wifi != null && ['Señal Wi-Fi', wifi >= -60 ? 'Buena' : wifi >= -72 ? 'Regular' : 'Débil'], ['Se usa', M.context(q.contexto)], ...D.PRINCIPALES.map(calibrado), cola > 0 && ['Horas por enviar', cola], ['Código', q.d.nodo]].filter(Boolean)),
      !cal && P.propio(q) && h('p.nota', null, 'Para calibrarlo desde aquí hay que actualizar su programa a la versión 2.2.0 o más nueva.'),
      h('div.pastillas', null, P.propio(q) && h('button.pastilla', { onclick: () => medir(q), disabled: midiendo === q.clave || q.e === 'sin' }, 'Medir ahora'), cal && q.e !== 'sin' && h('a.pastilla', P.enlace({ vista: 'calibrar', nodo: q.clave, medida: null }), 'Calibrar'), h('a.pastilla', P.enlace({ vista: 'configurar', nodo: q.clave }), 'Cambiar nombre, lugar o rango'), h('a.pastilla', P.enlace({ vista: 'historial', sel: [q.clave] }), 'Ver otras fechas')));
  }

  window.VistaNodo = function (c) {
    const P = window.Panel, { E } = P, q = c.nodo, x = q.mal ? c.desde(q) : null, ayer = E.ayer && D.listas([q], 1) ? D.tabla([q], 1) : null;
    const pestanas = [['hoy', 'Hoy'], ['horas', 'Hora por hora'], otrasDe(q).length > 0 && ['otras', 'Otras medidas'], ['equipo', 'Equipo']].filter(Boolean), abierta = pestanas.some(([p]) => p === E.pestana) ? E.pestana : 'hoy';
    return [
      P.mitad(c, {
        clave: 'nodo-' + q.clave, claveArte: 'nodo-' + q.clave + q.dibujo, estado: q.e, arriba: [P.botonVolver(c), pasos(q, c)], dibujo: (t, a, b) => P.especie(q)(t + q.d.num * 3, a, b, q.energia, true),
        titulo: q.nombre + ' ' + q.titulo, sub: [contar(q, x), q.donde].filter(Boolean).join('. ') + (q.donde || q.mal ? '.' : ''),
        cuerpo: [q.d.ultima && P.numeros([[D.cifra('ph', q.ph), 'pH'], [D.cifra('temp', q.temp), '°C']]), q.e === 'sin' && q.d.ultima && h('p.ultimo', null, 'Esto fue lo último que midió.')],
      }),
      P.detalle('nodo-' + q.clave + '-' + abierta, [
        h('div.detalle-cabeza.solo-grande', null, P.botonVolver(c), pasos(q, c)),
        h('div.detalle-cabeza', null, h('div.pestanas', { role: 'group', 'aria-label': 'Qué ver' }, pestanas.map(([p, nombre]) => P.pastilla(nombre, p === abierta, { onclick: () => P.ir({ pestana: p, hora: null }) }))),
          abierta === 'hoy' && h('label.marcar.ayer', null, h('input', { type: 'checkbox', marcado: E.ayer, onchange: e => P.ir({ ayer: e.target.checked }) }), h('i.discontinua', { 'aria-hidden': 'true' }), 'Comparar con ayer')),
      ], abierta === 'hoy' ? hoy(q, c, ayer) : abierta === 'horas' ? tabla(q, c) : abierta === 'otras' ? otras(q) : equipo(q)),
    ];
  };
})();
