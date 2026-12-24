'use strict';
// Configurar un nodo: nombre, lugar, cultivo, dibujo, rango sano, cada cuánto mide y uso.
// La mitad de color muestra cómo va a quedar mientras se escribe.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M;
  const NOMBRES = { esfera: 'Esfera', espiral: 'Espiral', diatomea: 'Diatomea', volvox: 'Colonia', cuarteto: 'Cuarteto', nadadora: 'Con flagelos' };
  const USOS = [['cultivo', 'En cultivo'], ['prueba_en_seco', 'Prueba en seco'], ['calibracion', 'Calibración'], ['sin_definir', 'Sin definir']];
  const escribir = v => v == null ? '' : String(v).replace('.', ',');
  const numero = t => { const s = String(t ?? '').trim().replace(',', '.'); return s && Number.isFinite(Number(s)) ? Number(s) : null; };
  const limpio = t => t.trim().replace(/\s+/g, ' ');

  let F = null; // Lo que se está escribiendo; null = no se está configurando.
  const poner = campo => e => { F[campo] = e.target.value; F.aviso = null; window.Panel.pintar(); };

  function abrir(q) {
    const d = q.d, [ph1, ph2] = q.rangos.ph || [], [t1, t2] = q.rangos.temp || [];
    F = { clave: q.clave, nombre: d.alias || d.nodo, lugar: d.ubicacion || '', cultivo: d.cultivo || '', dibujo: d.dibujo || null, ph1: escribir(ph1), ph2: escribir(ph2), t1: escribir(t1), t2: escribir(t2), cada: escribir(d.intervalo_esperado_seg), uso: d.contexto || 'prueba_en_seco', todos: false, aviso: null, guardando: false };
  }

  // Un rango se escribe completo o se deja vacío: sin rango, el nodo se compara con los de su mismo cultivo.
  function rango(a, b) {
    const vacio = !String(a).trim() && !String(b).trim(), par = [numero(a), numero(b)];
    return vacio ? null : par;
  }
  function errorDe(ph, temp) {
    if ([ph, temp].some(r => r && r.some(v => v == null))) return 'Escribe los dos valores del rango, o deja los dos vacíos.';
    if (ph && (ph[0] < 0 || ph[1] > 14)) return 'El pH va de 0 a 14.';
    if (temp && (temp[0] < -10 || temp[1] > 100)) return 'La temperatura va de −10 a 100 °C.';
    if ([ph, temp].some(r => r && r[0] >= r[1])) return 'El primer valor tiene que ser menor que el segundo.';
    if (F.cada.trim() && !(Number.isInteger(numero(F.cada)) && numero(F.cada) >= 1 && numero(F.cada) <= 86400)) return 'Cada cuánto mide va en segundos, sin decimales.';
    return null;
  }

  async function guardar(c, vecinos, ph, temp) {
    const P = window.Panel, q = c.nodo, segundos = numero(F.cada), lugar = limpio(F.lugar), comun = { cultivo: limpio(F.cultivo), rango_ph: ph, rango_temperatura: temp, ...(F.dibujo ? { dibujo: F.dibujo } : {}) };
    const esta = F;
    Object.assign(esta, { guardando: true, aviso: null });
    P.pintar();
    try {
      await P.enviar(P.rutaDe(q), 'PATCH', { alias: limpio(F.nombre), ubicacion: lugar, contexto: F.uso, ...comun, ...(segundos ? { intervalo_esperado_seg: segundos } : {}) });
      // El intervalo también se guarda en el propio nodo, si es de este servidor.
      if (segundos >= 5 && segundos !== q.d.intervalo_esperado_seg && P.propio(q)) await P.enviar(P.rutaDe(q) + '/orden', 'POST', { accion: 'ajustar_intervalo', intervalo_seg: segundos });
      if (esta.todos) for (const v of vecinos) await P.enviar(P.rutaDe(v), 'PATCH', comun);
      if (c.mios.includes(q) && c.mios.length < c.todos.length && lugar !== limpio(q.d.ubicacion || '')) window.Viendo.conservar(q.clave);
      M.avisar('Guardado. ' + (esta.todos && vecinos.length ? 'El cultivo y el rango quedaron en los ' + (vecinos.length + 1) + ' nodos de ' + lugar + '.' : limpio(esta.nombre) + ' ya usa estos datos.'));
      await P.actualizar();
      if (F === esta) P.volver();
    } catch (e) { esta.guardando = false; esta.aviso = 'No se pudo guardar: ' + e.message + '.'; P.pintar(); }
  }

  // La regla deja la mitad del rango a cada lado, para ver qué tan cerca del borde está.
  function regla(v, r, unidad, dudosa) {
    const [a, b] = r || [], ancho = b - a, pos = r && v != null && Math.max(2, Math.min(98, (v - a + ancho / 2) / (ancho * 2) * 100)), u = unidad === 'pH' ? '' : ' ' + unidad;
    return h('div.regla', null,
      h('div', null, h('span.regla-valor', null, D.num(v), h('small', null, unidad)), r && v != null && !dudosa && h('b', null, v > b ? (unidad === 'pH' ? 'Alto' : 'Alta') + ' para este cultivo' : v < a ? (unidad === 'pH' ? 'Bajo' : 'Baja') + ' para este cultivo' : 'En su rango')),
      r && [h('div.regla-barra', { 'aria-hidden': 'true' }, h('i'), v != null && h('span', { estilo: { left: pos.toFixed(1) + '%' } })), h('div', null, h('small', null, 'Sano desde ' + D.num(a) + u), h('small', null, 'hasta ' + D.num(b) + u))]);
  }

  function vista(c) {
    const P = window.Panel, q = c.nodo;
    if (F?.clave !== q.clave) abrir(q);
    const ph = rango(F.ph1, F.ph2), temp = rango(F.t1, F.t2), error = errorDe(ph, temp), fuera = !error && q.e !== 'sin' && [[q.ph, ph, 'ph'], [q.temp, temp, 'temp']].some(([v, r, m]) => v != null && !q.dudas.includes(m) && r && (v < r[0] || v > r[1]));
    const lugar = limpio(F.lugar), vecinos = lugar ? c.todos.filter(o => o !== q && limpio(o.d.ubicacion || '').toLowerCase() === lugar.toLowerCase()) : [], dibujo = F.dibujo || q.dibujo;
    const campo = (etiqueta, clave, atributos) => h('label.campo', null, etiqueta, h('input', { valor: F[clave], oninput: poner(clave), autocomplete: 'off', ...atributos }));
    const par = (titulo, a, b, unidad) => h('fieldset.par', null, h('legend', null, titulo), h('div.campo', null, h('input', { valor: F[a], oninput: poner(a), inputmode: 'decimal', autocomplete: 'off', 'aria-label': titulo + ', desde' }), h('span', null, 'a'), h('input', { valor: F[b], oninput: poner(b), inputmode: 'decimal', autocomplete: 'off', 'aria-label': titulo + ', hasta' }), h('span.unidad', null, unidad)));
    const opciones = (id, valores) => h('datalist', { id }, [...new Set(valores.map(v => limpio(v || '')).filter(Boolean))].map(value => h('option', { value })));
    return [
      P.mitad(null, {
        clave: 'configurar', claveArte: 'configurar-' + dibujo, clase: '.grande', estado: fuera ? 'lejos' : 'ok', dibujo: t => A.ESPECIES[dibujo](t + 3, 88, 44, 1, true),
        arriba: [h('strong.marca', null, 'Microalgas'), P.botonVolver(c)], titulo: limpio(F.nombre) || 'Sin nombre', sub: [lugar, limpio(F.cultivo)].filter(Boolean).join(', ') || 'Sin lugar todavía',
        cuerpo: h('div.reglas', null, regla(q.ph, error ? null : ph, 'pH', q.dudas.includes('ph')), regla(q.temp, error ? null : temp, '°C', q.dudas.includes('temp'))),
      }),
      h('section.detalle.papel.guiado', { 'aria-label': 'Configurar' }, h('div.detalle-cabeza', null, h('p.situacion', null, 'Lo que cambies se ve enseguida, antes de guardar')),
        h('form.detalle-cuerpo.formulario', { 'data-clave': 'configurar-' + q.clave, onsubmit: e => { e.preventDefault(); if (!error && limpio(F.nombre) && !F.guardando) guardar(c, vecinos, ph, temp); } },
          h('section', null, h('h2', null, 'Nombre y lugar'), h('div.par-campos', null, campo('Nombre', 'nombre', { maxlength: 80, required: true }), campo('Edificio o lugar', 'lugar', { maxlength: 160, list: 'lugares', placeholder: 'Los del mismo lugar se ven juntos' }), opciones('lugares', c.todos.map(o => o.d.ubicacion)))),
          h('section', null, h('h2', null, 'Qué cultiva'), campo('Cultivo', 'cultivo', { maxlength: 80, list: 'cultivos', placeholder: 'Especie o cepa' }), opciones('cultivos', c.todos.map(o => o.cultivo)),
            h('div.dibujos', { role: 'group', 'aria-label': 'Dibujo' }, D.DIBUJOS.map(tipo => h('button.dibujo', { 'aria-pressed': String(tipo === dibujo), 'aria-label': 'Dibujo: ' + NOMBRES[tipo], title: NOMBRES[tipo], onclick: () => { F.dibujo = tipo; P.pintar(); } }, A.arte('arte-elegir', t => A.ESPECIES[tipo](t + 3, 24, 12, 1, false)))))),
          h('section', null, h('div', null, h('h2', null, 'Rango sano'), h('p.situacion', null, 'Si el cultivo se sale de aquí, el panel te avisa. Usa los valores de tu cepa, o déjalo vacío para compararlo con los demás.')),
            h('div.par-campos', null, par('pH', 'ph1', 'ph2', ''), par('Temperatura', 't1', 't2', '°C')),
            error && h('p.error', { role: 'alert' }, error),
            vecinos.length > 0 && h('label.marcar', null, h('input', { type: 'checkbox', marcado: F.todos, onchange: e => { F.todos = e.target.checked; P.pintar(); } }), 'Usar este cultivo, su dibujo y su rango en ' + (vecinos.length === 1 ? 'el otro nodo' : 'los otros ' + vecinos.length + ' nodos') + ' de ' + lugar)),
          h('div.formulario-pie', null,
            h('div', null, campo('Mide cada (segundos)', 'cada', { inputmode: 'numeric' }), h('label.campo', null, 'Uso', h('select', { valor: F.uso, onchange: poner('uso') }, USOS.map(([value, t]) => h('option', { value }, t))))),
            h('div.pastillas', null, h('button.pastilla.alta', { onclick: P.volver }, 'Cancelar'), h('button.pastilla.principal.alta', { type: 'submit', disabled: !!error || !limpio(F.nombre) || F.guardando }, F.guardando ? 'Guardando…' : 'Guardar'))),
          F.aviso && h('p.error', { role: 'alert' }, F.aviso))),
    ];
  }

  window.Configurar = { vista, salir: () => { F = null; } };
})();
