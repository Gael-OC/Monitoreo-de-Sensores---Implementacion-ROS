'use strict';
// Configurar un nodo: nombre, lugar, cultivo, dibujo, rango sano, cada cuánto mide y uso.
// La mitad de color muestra cómo va a quedar mientras se escribe. Se envía solo lo que cambió: así dos personas
// configurando a la vez no se pisan. Lo escrito se conserva si se sale sin guardar.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M;
  const NOMBRES = { esfera: 'Esfera', espiral: 'Espiral', diatomea: 'Diatomea', volvox: 'Colonia', cuarteto: 'Cuarteto', nadadora: 'Con flagelos' };
  const USOS = [['cultivo', 'En cultivo'], ['prueba_en_seco', 'Prueba en seco'], ['calibracion', 'Calibración']], CADA = [60, 300, 600];
  // Un valor se muestra con los decimales de siempre, o con más si los tiene.
  const escribir = (v, d) => v == null ? '' : (String(v).split('.')[1]?.length > d ? String(v) : v.toFixed(d)).replace('.', ','), limpio = t => t.trim().replace(/\s+/g, ' '), mismo = (a, b) => limpio(a || '').toLowerCase() === limpio(b || '').toLowerCase();
  const decirCada = s => s % 60 ? s + ' s' : s / 60 + ' min';

  let F = null; // Lo que se está escribiendo; null = no se está configurando.
  const poner = campo => e => { F[campo] = e.target.value; F.aviso = null; window.Panel.pintar(); };
  const elegir = (campo, v) => { F[campo] = v; F.aviso = null; window.Panel.pintar(); };

  function abrir(q) {
    const d = q.d, [ph1, ph2] = q.rangos.ph || [], [t1, t2] = q.rangos.temp || [], uso = d.contexto && d.contexto !== 'sin_definir' ? d.contexto : null;
    const de = { nombre: d.alias || d.nodo, lugar: d.ubicacion || '', cultivo: d.cultivo || '', dibujo: d.dibujo || null, ph1: escribir(ph1, 2), ph2: escribir(ph2, 2), t1: escribir(t1, 1), t2: escribir(t2, 1), cada: d.intervalo_esperado_seg || 60, uso };
    F = { ...de, clave: q.clave, de, otros: null, aviso: null, guardando: false };
  }
  const hayCambios = () => Object.keys(F.de).some(k => F[k] !== F.de[k]);

  // Un rango se escribe completo o se deja vacío: sin rango, el nodo se compara con los de su mismo cultivo.
  const rango = (a, b) => !String(a).trim() && !String(b).trim() ? null : [M.leerNumero(a), M.leerNumero(b)];
  function errorDe(ph, temp) {
    if (!limpio(F.nombre)) return 'Falta el nombre.';
    if ([ph, temp].some(r => r && r.some(v => v == null))) return 'Escribe los dos valores del rango, o deja los dos vacíos.';
    if (ph && (ph[0] < 0 || ph[1] > 14)) return 'El pH va de 0 a 14.';
    if (temp && (temp[0] < -10 || temp[1] > 100)) return 'La temperatura va de −10 a 100 °C.';
    if ([ph, temp].some(r => r && r[0] >= r[1])) return 'El primer valor tiene que ser menor que el segundo.';
    return null;
  }

  async function guardar(c, ph, temp) {
    const P = window.Panel, q = c.nodo, esta = F, cambio = k => esta[k] !== esta.de[k], cambios = {};
    if (cambio('nombre')) cambios.alias = limpio(esta.nombre);
    if (cambio('lugar')) cambios.ubicacion = limpio(esta.lugar);
    if (cambio('cultivo')) cambios.cultivo = limpio(esta.cultivo);
    if (cambio('dibujo') && esta.dibujo) cambios.dibujo = esta.dibujo;
    if (cambio('ph1') || cambio('ph2')) cambios.rango_ph = ph;
    if (cambio('t1') || cambio('t2')) cambios.rango_temperatura = temp;
    if (cambio('uso') && esta.uso) cambios.contexto = esta.uso;
    if (cambio('cada')) cambios.intervalo_esperado_seg = esta.cada;
    Object.assign(esta, { guardando: true, aviso: null });
    P.pintar();
    try {
      // Primero el nodo: si no recibe el nuevo ritmo, el panel no debe esperarlo.
      if (cambio('cada') && P.propio(q)) await P.enviar(P.rutaDe(q) + '/orden', 'POST', { accion: 'ajustar_intervalo', intervalo_seg: esta.cada });
      if (Object.keys(cambios).length) await P.enviar(P.rutaDe(q), 'PATCH', cambios);
      const lugar = limpio(esta.lugar), comunes = ['cultivo', 'rango_ph', 'rango_temperatura'].some(k => k in cambios);
      if (c.mios.includes(q) && c.mios.length < c.todos.length && !mismo(lugar, q.d.ubicacion)) window.Viendo.conservar(q.clave);
      await P.actualizar();
      if (F !== esta) return;
      // Los vecinos que aún no tienen lo mismo: se pregunta, con sus nombres, antes de cambiarlos.
      const igual = o => mismo(o.d.cultivo, esta.cultivo) && JSON.stringify(o.d.rango_ph || null) === JSON.stringify(ph) && JSON.stringify(o.d.rango_temperatura || null) === JSON.stringify(temp), vecinos = lugar && comunes ? D.leer(c.todos.map(o => o.d), 0).filter(o => o.clave !== q.clave && mismo(o.d.ubicacion, lugar) && !igual(o)) : [];
      if (vecinos.length) { Object.assign(esta, { guardando: false, otros: { lugar, quienes: vecinos.map(o => ({ clave: o.clave, nombre: o.nombre, si: mismo(o.cultivo, esta.cultivo) || !o.cultivo })), cambios: { cultivo: limpio(esta.cultivo), rango_ph: ph, rango_temperatura: temp } } }); P.pintar(); return; }
      F = null;
      M.avisar('Guardado. ' + limpio(esta.nombre) + ' ya usa estos datos.');
      P.volver();
    } catch (e) { esta.guardando = false; esta.aviso = 'No se pudo guardar: ' + (e instanceof TypeError ? 'falta conexión con el panel' : e.message) + '.'; P.pintar(); }
  }
  async function aplicar(c, quienes) {
    const P = window.Panel, esta = F;
    Object.assign(esta, { guardando: true, aviso: null });
    P.pintar();
    try {
      for (const x of quienes) { await P.enviar(P.rutaDe(c.todos.find(q => q.clave === x.clave)), 'PATCH', esta.otros.cambios); x.hecho = true; }
      F = null;
      M.avisar('Listo. El cultivo y el rango quedaron en ' + D.contar(quienes.length + 1, 'nodo', 'nodos') + '.');
      await P.actualizar();
      P.volver();
    } catch (e) { esta.guardando = false; esta.aviso = 'No se pudo cambiar todos: ' + e.message + '.'; P.pintar(); }
  }
  const terminar = () => { F = null; window.Panel.volver(); };

  // La regla deja la mitad del rango a cada lado, para ver qué tan cerca del borde está.
  function regla(m, v, r, dudosa) {
    const [a, b] = r || [], ancho = b - a, pos = r && v != null && Math.max(2, Math.min(98, (v - a + ancho / 2) / (ancho * 2) * 100)), como = v > b ? (m === 'ph' ? 'Alto' : 'Alta') : v < a ? (m === 'ph' ? 'Bajo' : 'Baja') : 'En su rango';
    return h('div.regla', null, h('div', null, h('span.regla-valor', null, D.cifra(m, v), h('small', null, m === 'ph' ? 'pH ahora' : '°C ahora')), r && v != null && !dudosa && h('b', null, como)),
      r && h('div.regla-barra', { 'aria-hidden': 'true' }, h('i'), v != null && h('span', { estilo: { left: pos.toFixed(1) + '%' } })), r && h('div.regla-limites', null, h('small', null, 'Sano desde ' + D.cifra(m, a)), h('small', null, 'hasta ' + D.cifra(m, b))));
  }

  let avisado = null; // El formulario por el que ya se avisó que quedó sin guardar.
  function preguntar(c) {
    const P = window.Panel, { lugar, quienes } = F.otros, si = quienes.filter(x => x.si);
    return h('div.guardada', { 'data-clave': 'otros' }, h('div', null, h('h2', null, 'Guardado. ¿Usar el mismo cultivo y rango en otros de ' + lugar + '?'), h('p', null, 'Toca los que quieras cambiar. Sus nombres no cambian.')),
      h('div.pastillas', { role: 'group', 'aria-label': 'Nodos que van a cambiar' }, quienes.map(x => h('button.pastilla.suave-si', { 'aria-pressed': String(x.si), disabled: F.guardando, onclick: () => { x.si = !x.si; P.pintar(); } }, (x.si ? '✓ ' : '') + x.nombre))),
      F.aviso && h('p.nota-estado', { role: 'alert', 'data-tono': 'error' }, F.aviso),
      h('div.pastillas', null, h('button.pastilla.principal.alta', { disabled: !si.length || F.guardando, onclick: () => aplicar(c, si) }, F.guardando ? 'Guardando…' : si.length ? 'Usar también en ' + D.contar(si.length, 'nodo', 'nodos') : 'Elige al menos uno'), h('button.pastilla.alta', { disabled: F.guardando, onclick: terminar }, 'Solo en este')));
  }

  function vista(c) {
    // De vuelta en lo que quedó sin guardar: el aviso ya cumplió, y volverá a salir si se deja otra vez.
    if (F && avisado === F) { avisado = null; M.avisar(''); }
    const P = window.Panel, q = c.nodo;
    if (F?.clave !== q.clave) abrir(q);
    const ph = rango(F.ph1, F.ph2), temp = rango(F.t1, F.t2), error = errorDe(ph, temp), fuera = !error && q.e !== 'sin' && [[q.ph, ph, 'ph'], [q.temp, temp, 'temp']].some(([v, r, m]) => v != null && !q.dudas.includes(m) && r && (v < r[0] || v > r[1])), cambios = hayCambios();
    const lugar = limpio(F.lugar), dibujo = F.dibujo || q.dibujo, avisa = !F.uso || F.uso === 'cultivo', hayRango = ph || temp;
    const campo = (etiqueta, clave, atributos) => h('label.campo', null, etiqueta, h('input', { valor: F[clave], oninput: poner(clave), autocomplete: 'off', ...atributos }));
    const par = (titulo, a, b, u) => h('fieldset.rango-par', null, h('legend', null, titulo), h('div.campo', null, h('input', { valor: F[a], oninput: poner(a), inputmode: 'decimal', autocomplete: 'off', 'aria-label': titulo + ', desde' }), h('span', null, 'a'), h('input', { valor: F[b], oninput: poner(b), inputmode: 'decimal', autocomplete: 'off', 'aria-label': titulo + ', hasta' }), u && h('span', null, u)));
    const opciones = (id, valores) => h('datalist', { id }, [...new Set(valores.map(v => limpio(v || '')).filter(Boolean))].map(value => h('option', { value })));
    const grupo = (id, titulo, valores, clave) => h('div.campo', null, h('span', { id }, titulo), h('div.pastillas.juntas', { role: 'group', 'aria-labelledby': id }, valores.map(([v, t]) => P.pastilla(t, F[clave] === v, { onclick: () => elegir(clave, v) }))));
    const nota = F.aviso ? ['error', F.aviso] : error ? ['error', error] : !hayRango ? ['calma', 'Sin rango no hay aviso propio: se compara con los de su mismo cultivo.'] : avisa ? ['bien', 'Te avisamos cuando se salga de estos rangos.'] : ['aviso', 'Solo te avisamos en «En cultivo». Ahora este rango no avisa.'];
    const cadas = [...new Set([...CADA, F.de.cada])].sort((a, b) => a - b).map(s => [s, decirCada(s)]);
    return [
      P.mitad(c, {
        clave: 'configurar', claveArte: 'configurar-' + dibujo, clase: '.configurando', estado: fuera && avisa ? 'lejos' : 'ok', arriba: [P.botonVolver(c), cambios && !F.otros && h('span.apoyo', null, 'Sin guardar')], dibujo: (t, a, b) => A.ESPECIES[dibujo](t + 3, a, b, 1, true),
        titulo: limpio(F.nombre) || 'Sin nombre', sub: [lugar, limpio(F.cultivo)].filter(Boolean).join(', ') || 'Sin lugar todavía',
        cuerpo: q.e !== 'sin' && h('div.reglas', null, regla('ph', q.ph, error ? null : ph, q.dudas.includes('ph')), regla('temp', q.temp, error ? null : temp, q.dudas.includes('temp'))),
      }),
      P.detalle('configurar-' + q.clave + !!F.otros, h('div.detalle-cabeza.solo-grande', null, P.botonVolver(c), cambios && !F.otros && h('span.apoyo', { role: 'status' }, 'Hay cambios sin guardar')),
        F.otros ? preguntar(c) : h('form.formulario', { 'data-clave': 'formulario', onsubmit: e => { e.preventDefault(); if (!error && !F.guardando) { if (cambios) guardar(c, ph, temp); else terminar(); } } },
          h('div.dos-campos', null, campo('Nombre', 'nombre', { maxlength: 80, required: true }), h('div', null, campo('Edificio o lugar', 'lugar', { maxlength: 160, list: 'lugares', placeholder: 'Los del mismo lugar se ven juntos' }), opciones('lugares', c.todos.map(o => o.d.ubicacion)))),
          h('div.dos-campos', null, h('div', null, campo('Qué cultiva', 'cultivo', { maxlength: 80, list: 'cultivos', placeholder: 'Especie o cepa' }), opciones('cultivos', c.todos.map(o => o.cultivo))), grupo('c-cada', 'Mide cada', cadas, 'cada')),
          h('div.dibujos', { role: 'group', 'aria-label': 'Dibujo' }, D.DIBUJOS.map(tipo => h('button.dibujo', { 'aria-pressed': String(tipo === dibujo), 'aria-label': 'Dibujo: ' + NOMBRES[tipo], title: NOMBRES[tipo], onclick: () => elegir('dibujo', tipo) }, A.arte('arte-elegir', t => A.ESPECIES[tipo](t + 3, 24, 12, 1, false))))),
          h('div.dos-campos.los-rangos', null, par('Rango sano de pH', 'ph1', 'ph2', ''), par('Rango sano de temperatura', 't1', 't2', '°C')),
          grupo('c-uso', 'Para qué se usa', USOS, 'uso'),
          h('div.formulario-pie', null, h('p.nota-estado', { role: 'status', 'data-tono': nota[0] }, nota[1]), h('button.pastilla.principal.alta', { type: 'submit', disabled: !!error || F.guardando || !cambios }, F.guardando ? 'Guardando…' : 'Guardar')))),
    ];
  }

  // Al ir a otra parte sin guardar, lo escrito queda para cuando se vuelva a este mismo nodo.
  function salir() {
    if (!F) return;
    if (F.otros || !hayCambios()) { F = null; return; }
    if (avisado !== F) { avisado = F; M.avisar('No guardaste los cambios de ' + (limpio(F.nombre) || 'este nodo') + '. Siguen escritos si vuelves.'); }
  }
  window.Configurar = { vista, salir };
})();
