'use strict';
// Calibrar un nodo, paso a paso: preparar, una solución a la vez, revisar y guardar en la memoria del ESP32.
// Mientras está abierta, el nodo mide cada 2 segundos y esas muestras no entran al historial.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M;
  const SEGUNDOS_MODO = 180, RENOVAR_MS = 60000, CONSULTAR_MS = 2000, ESPERA_MS = 20000, MAXIMO_PUNTOS = 6;
  const SOLA_MS = 8000;        // Quieta este rato más, se captura sola: da tiempo de ver que está donde corresponde.
  const PAUSA_MS = 15 * 60000; // Olvidada abierta, el nodo no guardaría sus mediciones: se pausa sola.

  // Qué se necesita y qué se hace con cada medida. Los valores se pueden cambiar en pantalla.
  const KITS = [['4,01', '6,86', '9,18'], ['4,00', '7,00', '10,00'], ['6,86', '9,18']];
  const GUIAS = {
    ph: {
      puntos: KITS[0], que: 'solución', etiqueta: 'Valor del envase', columna: 'Solución', saltar: 'No tengo esta solución', nombre: r => 'Solución de pH ' + (r || '—'),
      materiales: 'Ten a mano las soluciones, agua destilada para enjuagar y papel suave. Úsalas a temperatura ambiente y no las devuelvas al envase.',
      instruccion: 'Enjuaga la sonda, sécala sin frotar y sumérgela en esta solución.',
    },
    temperatura: {
      puntos: ['', ''], que: 'temperatura', etiqueta: 'Marca el termómetro', columna: 'Termómetro', saltar: 'Usar una sola temperatura', nombre: (r, i) => ['Agua fría', 'Agua tibia'][i] || 'Otra temperatura',
      materiales: 'Ten a mano un termómetro de confianza, un vaso con agua fría y otro con agua tibia.',
      instruccion: 'Pon la sonda junto al termómetro, espera un momento y escribe lo que marca el termómetro.',
    },
    conductividad: {
      puntos: ['1413', '12880'], que: 'solución', etiqueta: 'Valor del envase', columna: 'Solución', saltar: 'No tengo esta solución', nombre: (r, i, u) => 'Solución de ' + (r || '—') + ' ' + u,
      materiales: 'Ten a mano las soluciones de conductividad conocida, agua destilada para enjuagar y papel suave.',
      instruccion: 'Enjuaga y seca la sonda, y sumérgela en esta solución sin que queden burbujas.',
    },
    orp: {
      puntos: ['256'], que: 'solución', etiqueta: 'Valor del envase', columna: 'Solución', saltar: 'No tengo esta solución', nombre: (r, i, u) => 'Solución de ' + (r || '—') + ' ' + u,
      materiales: 'Ten a mano la solución de potencial redox conocido, agua destilada para enjuagar y papel suave.',
      instruccion: 'Enjuaga la sonda, sécala sin frotar y sumérgela en esta solución.',
    },
  };
  const OTRA = { puntos: [''], que: 'referencia', etiqueta: 'Valor de referencia', columna: 'Referencia', saltar: 'Usar una referencia menos', nombre: (r, i) => 'Referencia ' + (i + 1), materiales: 'Ten a mano algo de valor conocido para comparar: una solución patrón u otro equipo de confianza.', instruccion: 'Pon la sonda en la referencia y escribe su valor.' };
  const guia = m => GUIAS[m] || OTRA;
  const ORDEN = ['ph', 'temperatura', 'conductividad', 'orp', 'salinidad', 'tds', 'gravedad_especifica'];
  const ERRORES = { ADC_SATURADO: 'La señal está al máximo: revisa la sonda y su conexión antes de calibrar', FUERA_DE_RANGO: 'Fuera del rango posible con la calibración actual', ADC_ERROR: 'El sensor no responde' };
  // Diferencia mínima para creer que la sonda cambió de solución.
  const IGUAL = { ph: 0.06, temperatura: 0.4, orp: 6 };

  const decimales = m => m === 'temperatura' ? 1 : M.decimals(m);
  const valor = (v, m) => v == null ? '—' : M.number(v, decimales(m));
  const fecha = iso => new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  // Acepta coma o punto, como lo escriba cada persona.
  const leerNumero = t => { const s = String(t ?? '').trim().replace(',', '.'); return s && Number.isFinite(Number(s)) ? Number(s) : null; };

  let C = null; // Todo lo que está pasando; null = no se está calibrando.
  const repintar = () => window.Panel.pintar();

  function pedir(ruta, cuerpo) {
    return M.json(window.Panel.rutaDe(C.q) + '/calibracion' + ruta, cuerpo && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), keepalive: true });
  }

  // ---------- Pasos: 0 preparar, 1…N soluciones, N+1 revisar, N+2 listo ----------
  const esCaptura = () => C.paso > 0 && C.paso <= C.puntos.length;
  const puntoActual = () => esCaptura() ? C.puntos[C.paso - 1] : null;
  const hacerPuntos = valores => valores.map((referencia, i) => ({ n: i, referencia, crudo: null, marco: null }));

  // El juego que se usó la última vez; si no, el que mejor cubra el rango del cultivo.
  function kitInicial() {
    const ultima = C.datos.historial.find(r => r.metrica === 'ph'), usados = ultima?.puntos.map(p => p.referencia).sort((a, b) => a - b).join();
    const i = KITS.findIndex(k => k.map(leerNumero).join() === usados);
    return i >= 0 ? i : mejorKit();
  }
  // Cuánto del rango sano queda fuera de las soluciones: 0 = lo cubren completo.
  function sinCubrir(kit) {
    const r = C.q.rangos.ph, v = kit.map(leerNumero);
    return r ? Math.max(0, Math.min(...v) - r[0]) + Math.max(0, r[1] - Math.max(...v)) : 0;
  }
  const mejorKit = () => KITS.reduce((mejor, k, i) => sinCubrir(k) < sinCubrir(KITS[mejor]) - 1e-9 ? i : mejor, 0);
  function notaKit() {
    const r = C.q.rangos.ph, mejor = mejorKit(), texto = r && 'el rango de este cultivo, de ' + D.num(r[0]) + ' a ' + D.num(r[1]) + '.';
    if (!r) return 'Elige las que queden por debajo y por encima del pH de tu cultivo. Si alguna es distinta, podrás cambiar su valor.';
    if (!sinCubrir(KITS[C.kit])) return 'Cubren ' + texto;
    if (C.kit === mejor) return 'Son las que más se acercan. No cubren completo ' + texto;
    return 'No cubren ' + texto + ' Si puedes, usa ' + KITS[mejor].join(' · ') + '.';
  }
  function elegir(metrica) {
    const kit = metrica === 'ph' ? kitInicial() : 0;
    Object.assign(C, { metrica, kit, puntos: hacerPuntos(metrica === 'ph' ? KITS[kit] : guia(metrica).puntos), siguiente: 10, paso: 0, recta: null, aviso: null });
    empezarPaso();
  }
  function irAPaso(paso) { C.paso = paso; C.aviso = null; empezarPaso(); repintar(); requestAnimationFrame(() => document.querySelector('.paso[aria-current=step]')?.focus()); }
  function empezarPaso() { Object.assign(C, { movio: false, valorInicio: C.datos.vivo.medidas[C.metrica]?.valor ?? null, quietaDesde: null }); }
  function siguientePaso() {
    const falta = C.puntos.findIndex(p => p.crudo == null);
    irAPaso(falta < 0 ? C.puntos.length + 1 : falta + 1);
    if (falta < 0) calcular();
  }
  function capturar() {
    const p = puntoActual(), l = lectura();
    if (!p || !l.puede) return;
    const a = C.datos.ajustes.calibraciones[C.metrica];
    p.crudo = l.x.promedio_crudo;
    p.marco = a.pendiente * p.crudo + a.intercepto;
    C.recta = null;
    C.tocado = Date.now();
    siguientePaso();
  }

  // Qué está haciendo la sonda ahora, dicho para quien la tiene en la mano.
  function lectura() {
    const v = C.datos.vivo, x = v.activo ? v.medidas[C.metrica] : null, p = puntoActual(), a = C.datos.ajustes.calibraciones[C.metrica];
    if (C.pausado) return { estado: 'esperando', texto: 'En pausa: el nodo volvió a medir como siempre' };
    // Al guardar, la serie parte de nuevo y pasan unos segundos sin muestras: no es que el nodo se haya caído.
    if (C.guardando) return { x, estado: 'moviendo', texto: 'Guardando en el nodo…' };
    if (!x) return Date.now() - C.desde <= ESPERA_MS && C.paso === C.puntos.length + 2 ? { estado: 'quieto', texto: 'El nodo ya usa la nueva calibración' } : { estado: 'esperando', texto: Date.now() - C.desde > ESPERA_MS ? 'El nodo no responde. Revisa que tenga señal' : 'Esperando al nodo…' };
    if (x.crudo == null || x.error === 'ADC_SATURADO') return { x, estado: 'mal', texto: ERRORES[x.error] || 'El sensor no responde: revisa su conexión' };
    if (C.paso === C.puntos.length + 2) return { x, estado: 'quieto', texto: 'El nodo ya usa la nueva calibración' };
    if (!p) return { x, estado: 'quieto', texto: 'El nodo responde bien' };
    if (!x.estable || x.promedio_crudo == null) return { x, estado: 'moviendo', texto: 'Moviéndose. Espera a que se quede quieta' };
    const cerca = IGUAL[C.metrica] ?? Math.max(1, Math.abs(x.valor ?? 0)) * 0.02, igual = C.puntos.find(o => o !== p && o.crudo != null && Math.abs((o.crudo - x.promedio_crudo) * a.pendiente) < cerca);
    if (igual) return { x, estado: 'moviendo', texto: 'Marca lo mismo que antes. Cambia la sonda de ' + guia(C.metrica).que };
    if (leerNumero(p.referencia) == null) return { x, estado: 'quieto', texto: 'Quieta: escribe el valor para capturar' };
    if (C.sola && !C.movio) return { x, puede: true, estado: 'quieto', texto: 'Pon la sonda en su lugar: se captura sola' };
    if (C.sola) return { x, puede: true, cuenta: true, estado: 'quieto', texto: 'Quieta: se captura sola en ' + Math.max(1, Math.ceil((SOLA_MS - (Date.now() - (C.quietaDesde ?? Date.now()))) / 1000)) + ' s' };
    return { x, puede: true, estado: 'quieto', texto: 'Quieta: ya puedes capturar' };
  }

  // Con «Capturar sola»: primero tiene que moverse (se cambió de vaso) y después quedarse quieta un buen rato.
  function vigilar() {
    if (!puntoActual()) return;
    const l = lectura(), v = l.x?.valor;
    if (l.x && (!l.x.estable || (v != null && C.valorInicio != null && Math.abs(v - C.valorInicio) > (IGUAL[C.metrica] ?? Math.abs(v) * 0.02)))) C.movio = true;
    if (!lectura().cuenta) { C.quietaDesde = null; return; }
    C.quietaDesde ??= Date.now();
    if (Date.now() - C.quietaDesde >= SOLA_MS) capturar();
  }

  // ---------- Conversación con el nodo ----------
  async function abrir(q) {
    const esta = C = { q, datos: null, metrica: null, puntos: [], paso: 0, sola: false, recta: null, aviso: null, guardando: null, falla: null, pausado: false, desde: Date.now(), renovado: Date.now(), tocado: Date.now() };
    try {
      const datos = await pedir('');
      if (C !== esta) return;
      C.datos = datos;
      const hay = Object.keys(datos.ajustes.calibraciones).sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)), toca = D.calibracion(q)?.pendientes.map(x => x.m) || [];
      elegir(hay.find(m => toca.includes(m)) || hay[0]);
      await seguir();
    } catch (e) { if (C === esta) { C.falla = e.message; repintar(); } }
  }
  async function seguir() {
    const esta = C;
    Object.assign(esta, { pausado: false, desde: Date.now(), renovado: Date.now(), tocado: Date.now() });
    repintar();
    await pedir('/modo', { segundos: SEGUNDOS_MODO });
    if (C !== esta) return;
    clearInterval(esta.reloj);
    esta.reloj = setInterval(consultar, CONSULTAR_MS);
    // En el teléfono, que la pantalla no se apague mientras se espera a la sonda.
    navigator.wakeLock?.request('screen').then(w => { if (C === esta) esta.pantalla = w; else w.release(); }).catch(() => {});
  }
  function soltar() {
    clearInterval(C.reloj);
    C.pantalla?.release().catch(() => {});
    // Si esto no llega, el nodo sale solo del modo en 3 minutos.
    if (C.datos) pedir('/modo', { segundos: 0 }).catch(() => {});
  }
  function salir() { if (C) { soltar(); C = null; } }
  function pausar() { soltar(); C.pausado = true; repintar(); }

  async function consultar() {
    const esta = C;
    if (!esta || esta.ocupado || esta.pausado) return;
    if (!esta.guardando && Date.now() - esta.tocado > PAUSA_MS) { pausar(); return; }
    esta.ocupado = true;
    try {
      // Nunca mientras se guarda: la respuesta del nodo a esta orden taparía la confirmación.
      if (!esta.guardando && Date.now() - esta.renovado > RENOVAR_MS) { esta.renovado = Date.now(); await pedir('/modo', { segundos: SEGUNDOS_MODO }); }
      const datos = await pedir('');
      if (C !== esta) return;
      esta.datos = datos;
      esta.sinPanel = false;
      // `desde`: la última vez que se supo del nodo.
      if (datos.vivo.activo || esta.guardando) esta.desde = Date.now();
      const g = esta.guardando;
      if (g && g.orden) {
        const r = datos.ajustes.respuesta, vigente = datos.ajustes.calibraciones[g.metrica]?.id;
        if (r.id === g.orden && r.error) { esta.guardando = null; esta.aviso = 'El nodo no pudo guardarla (' + r.error + '). Sigue con la anterior.'; }
        else if (vigente === g.id) { esta.guardando = null; g.alConfirmar(); window.Panel.actualizar(); }
        else if (Date.now() - g.desde > ESPERA_MS) { esta.guardando = null; esta.aviso = 'El nodo no confirmó el cambio. Revisa que tenga señal y vuelve a intentarlo.'; }
      } else if (!g) vigilar();
    } catch (e) { if (C === esta) esta.sinPanel = true; } finally { esta.ocupado = false; }
    if (C === esta) repintar();
  }

  async function calcular() {
    const esta = C, cuerpo = { metrica: esta.metrica, puntos: esta.puntos.map(p => ({ crudo: p.crudo, referencia: leerNumero(p.referencia) })) }, firma = esta.firma = JSON.stringify(cuerpo);
    esta.recta = null;
    try {
      const recta = await pedir('/calcular', cuerpo);
      if (C === esta && esta.firma === firma) esta.recta = { ...recta, cuerpo };
    } catch (e) { if (C === esta && esta.firma === firma) esta.aviso = e.message; }
    if (C === esta) repintar();
  }

  async function mandar(ruta, cuerpo, alConfirmar) {
    const esta = C;
    Object.assign(esta, { aviso: null, tocado: Date.now(), guardando: { metrica: cuerpo.metrica, desde: Date.now(), orden: null, alConfirmar } });
    repintar();
    try {
      const r = await pedir(ruta, cuerpo);
      if (C === esta) Object.assign(esta.guardando, { id: r.id, orden: r.id_orden || r.id, desde: Date.now() });
    } catch (e) { if (C === esta) { esta.guardando = null; esta.aviso = e.message; repintar(); } }
  }
  const guardar = () => mandar('/guardar', C.recta.cuerpo, () => irAPaso(C.puntos.length + 2));
  const restaurar = id => mandar('/restaurar', { metrica: C.metrica, ...(id ? { id } : {}) }, () => { elegir(C.metrica); M.avisar(id ? 'Listo. El nodo volvió a esa calibración.' : 'Listo. El nodo volvió a los valores de fábrica.'); });

  async function recordar(dias) {
    const { q, metrica } = C;
    C.plazos = { ...C.plazos, [metrica]: dias };
    repintar();
    try { await window.Panel.enviar(window.Panel.rutaDe(q), 'PATCH', { recordar_calibracion: { [metrica]: dias } }); window.Panel.actualizar(); } catch (e) { if (C) { delete C.plazos[metrica]; C.aviso = e.message; repintar(); } }
  }

  // ---------- Lo que se ve ----------
  function curva(serie) {
    const v = serie.filter(x => x != null);
    if (v.length < 2) return h('svg:svg.vivo-curva', { viewBox: '0 0 240 100', 'aria-hidden': 'true' });
    const medio = (Math.max(...v) + Math.min(...v)) / 2, alto = Math.max(Math.max(...v) - Math.min(...v), C.metrica === 'ph' ? 0.3 : C.metrica === 'temperatura' ? 1 : Math.abs(medio) * 0.02 || 1) * 0.65, puntos = [...Array(24).fill(null), ...serie].slice(-24);
    return h('svg:svg.vivo-curva', { viewBox: '0 0 240 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, h('svg:path', { d: D.trazo(puntos, medio - alto, medio + alto), 'vector-effect': 'non-scaling-stroke' }));
  }

  function izquierda(c) {
    const P = window.Panel, q = c.nodo, listo = C.metrica && !C.falla, l = listo ? lectura() : null, a = listo && C.datos.ajustes.calibraciones[C.metrica];
    return P.mitad(null, {
      clave: 'calibrar', claveArte: 'calibrar-' + q.dibujo, clase: '.calibrando', estado: l?.estado === 'mal' ? 'lejos' : l?.estado === 'esperando' ? 'sin' : 'ok', dibujo: t => A.ESPECIES[q.dibujo](t + 3, 88, 44, l?.estado === 'esperando' ? 0.4 : 1, true),
      arriba: [h('strong.marca', null, 'Microalgas'), P.botonVolver(c)], titulo: 'Calibrar ' + q.nombre, sub: (q.donde ? q.donde + '. ' : '') + 'Lo que mide mientras calibras no entra al historial.',
      cuerpo: listo && h('div.vivo', { 'data-lectura': l.estado, role: 'group', 'aria-label': 'Medición en vivo' },
        h('div.vivo-valor', null, h('span', null, 'Marca ahora'), h('b', null, l.x ? valor(l.x.valor, C.metrica) : '—', h('small', null, C.metrica === 'ph' ? 'pH' : a.unidad)), l.x && a.unidad_cruda !== a.unidad && l.x.crudo != null && h('small.senal', null, 'Señal: ' + M.number(l.x.crudo, 0) + ' ' + a.unidad_cruda)),
        curva(l.x ? l.x.serie : []),
        h('p.lectura', null, h('span', { role: 'status' }, C.sinPanel ? 'Sin conexión con el panel. Reintentando…' : l.texto))),
    });
  }

  function preparar() {
    const g = guia(C.metrica);
    return h('div.paso-cuerpo', null, h('p', null, g.materiales),
      C.metrica === 'ph' && h('div.pregunta', null, h('b', { id: 'kit' }, '¿Qué soluciones tienes?'),
        h('div.pastillas', { role: 'group', 'aria-labelledby': 'kit' }, KITS.map((k, i) => h('button.pastilla.alta', { 'aria-pressed': String(i === C.kit), onclick: () => { C.kit = i; C.puntos = hacerPuntos(k); repintar(); } }, k.join(' · ')))),
        h('small', null, notaKit())),
      h('div', null, h('button.pastilla.principal.alta', { onclick: () => { C.puntos.forEach(p => { p.crudo = null; }); irAPaso(1); } }, 'Empezar')));
  }

  function capturarPunto(p, l) {
    const g = guia(C.metrica), u = C.metrica === 'ph' ? '' : ' (' + C.datos.ajustes.calibraciones[C.metrica].unidad + ')';
    return h('form.paso-cuerpo', { onsubmit: e => { e.preventDefault(); capturar(); } }, h('p', null, g.instruccion),
      h('div.captura', null,
        h('label.campo', null, g.etiqueta + u, h('input', { valor: p.referencia, oninput: e => { p.referencia = e.target.value; C.quietaDesde = null; repintar(); }, inputmode: 'decimal', autocomplete: 'off', placeholder: 'Escribe el valor' })),
        h('button.pastilla.principal.alta', { type: 'submit', disabled: !l.puede }, leerNumero(p.referencia) == null ? 'Escribe el valor' : l.puede ? 'Capturar' : l.estado === 'moviendo' ? 'Esperando a la sonda…' : 'Esperando…')),
      h('div.captura-pie', null,
        h('label.marcar', null, h('input', { type: 'checkbox', marcado: C.sola, onchange: e => { C.sola = e.target.checked; C.quietaDesde = null; repintar(); } }), 'Capturar sola cuando se quede quieta'),
        C.puntos.length > 1 && h('button.texto', { onclick: () => { C.puntos = C.puntos.filter(o => o !== p); siguientePaso(); } }, g.saltar)));
  }

  function revisar() {
    const r = C.recta, m = C.metrica, g = guia(m), a = C.datos.ajustes.calibraciones[m], u = m === 'ph' ? '' : ' ' + a.unidad, ojo = r && (!r.valida || r.advertencias.length > 0);
    const corrida = r && Math.max(...C.puntos.map(p => Math.abs(p.marco - leerNumero(p.referencia))));
    return h('div.paso-cuerpo', null,
      r && h('table.comparacion', null, h('thead', null, h('tr', null, [g.columna, 'Marcaba', 'Va a marcar'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', null, r.puntos.map((p, i) => h('tr', null, h('th', { scope: 'row' }, valor(p.referencia, m) + u), h('td', null, valor(C.puntos[i]?.marco, m) + u), h('td', null, valor(p.valor, m) + u))))),
      r ? h('p.veredicto', { 'data-tono': ojo ? 'aviso' : 'bien' }, ojo ? (r.advertencias.join('. ') || 'Los puntos no quedan bien alineados') + '.' : 'Todo calza: la mayor diferencia es de ' + valor(r.peor_diferencia, m) + u + '.' + (a.id ? ' La sonda se había corrido hasta ' + valor(corrida, m) + u + ' desde la vez anterior.' : ''))
        : !C.aviso && h('p', null, 'Haciendo la cuenta…'),
      h('div.pastillas', null,
        h('button.pastilla.principal.alta', { disabled: !r || !!C.guardando || C.pausado, onclick: guardar }, C.guardando ? 'Guardando en el nodo…' : ojo ? 'Guardar igual' : 'Guardar en el nodo'),
        C.puntos.length < MAXIMO_PUNTOS && !C.guardando && h('button.texto', { onclick: () => { C.puntos.push({ n: C.siguiente++, referencia: '', crudo: null, marco: null }); siguientePaso(); } }, 'Agregar otra ' + g.que)));
  }

  function listo(metricas) {
    const P = window.Panel, m = C.metrica, plazo = C.plazos?.[m] ?? C.q.d.recordar_calibracion?.[m] ?? 30, otra = metricas.find(x => x !== m && D.PRINCIPALES.includes(x)) || metricas.find(x => x !== m);
    return h('div.paso-cuerpo', null, h('p', null, 'El nodo confirmó el cambio y lo recuerda aunque se apague. Enjuaga la sonda y devuélvela al cultivo antes de terminar.'),
      h('div.pregunta', null, h('b', { id: 'recordar' }, '¿Cuándo te recordamos volver a calibrar?'),
        h('div.pastillas', { role: 'group', 'aria-labelledby': 'recordar' }, [[15, 'En 15 días'], [30, 'En 30 días'], [60, 'En 60 días'], [0, 'No recordar']].map(([z, t]) => h('button.pastilla', { 'aria-pressed': String(z === plazo), onclick: () => recordar(z) }, t)))),
      h('div.pastillas', null, h('button.pastilla.principal.alta', { onclick: P.volver }, 'Terminar'), otra && h('button.pastilla.alta', { onclick: () => { elegir(otra); repintar(); } }, 'Calibrar ' + P.medida(otra)[0])));
  }

  function pasos(metricas) {
    const N = C.puntos.length, fin = C.paso === N + 2, l = lectura(), u = C.datos.ajustes.calibraciones[C.metrica].unidad, g = guia(C.metrica), sinTocar = !fin && !C.guardando;
    const paso = (i, clave, titulo, resumen, accion, cuerpo) => {
      const hecho = i < C.paso || fin, ahora = i === C.paso;
      return h('li.paso', { 'data-clave': C.metrica + '-' + clave, 'data-fase': ahora ? 'ahora' : hecho ? 'hecho' : 'despues', 'aria-current': ahora ? 'step' : null, tabindex: ahora ? '-1' : null },
        h('span.paso-numero', { 'aria-hidden': 'true' }, hecho ? '✓' : i + 1),
        h('div', null, h('div.paso-cabeza', null, h('h2', null, titulo), hecho && !ahora && h('span', null, resumen, sinTocar && accion)), ahora && cuerpo()));
    };
    return h('ol.pasos', { 'data-revisa': C.paso > N }, [
      paso(0, 'preparar', 'Prepara', C.metrica === 'ph' ? D.contar(N, 'solución', 'soluciones') : 'Listo', h('button.texto', { onclick: () => irAPaso(0) }, 'Empezar de nuevo'), preparar),
      ...C.puntos.map((p, i) => paso(i + 1, 'punto-' + p.n, g.nombre(p.referencia, p.n < 10 ? p.n : i, u), p.marco == null ? '' : 'Marcó ' + valor(p.marco, C.metrica) + (C.metrica === 'ph' ? '' : ' ' + u), h('button.texto', { onclick: () => { p.crudo = null; C.recta = null; irAPaso(i + 1); } }, 'Repetir'), () => capturarPunto(p, l))),
      paso(N + 1, 'revisar', 'Revisa y guarda', 'Guardada en el nodo', null, revisar),
      fin && paso(N + 2, 'listo', C.metrica === 'ph' ? 'pH calibrado' : window.Panel.medida(C.metrica)[1], '', null, () => listo(metricas)),
    ]);
  }

  function anteriores() {
    const m = C.metrica, lista = C.datos.historial.filter(r => r.metrica === m), a = C.datos.ajustes.calibraciones[m];
    if (!lista.length && !a.id) return null;
    const volver = id => h('button.texto', { disabled: !!C.guardando || C.pausado, onclick: () => restaurar(id) }, 'Volver a esta'), enUso = () => h('span.en-uso', null, 'En uso');
    return h('details.anteriores', { 'data-clave': 'anteriores-' + m }, h('summary', null, 'Calibraciones anteriores'),
      h('ul', null,
        lista.slice(0, 8).map(r => h('li', null, h('span', null, h('b', null, fecha(r.guardada_en)), h('small', null, r.puntos.map(p => valor(p.referencia, m)).join(' · ') + (r.valida ? '' : ' · sin validar'))), r.vigente ? enUso() : volver(r.id))),
        h('li', null, h('span', null, h('b', null, 'De fábrica'), h('small', null, 'Sin calibrar')), a.id ? volver(null) : enUso())));
  }

  function derecha() {
    const P = window.Panel, cabeza = medidas => h('div.detalle-cabeza', null, h('div.pastillas', { role: 'group', 'aria-label': 'Qué medida calibrar' }, medidas), h('a.todas', P.enlace({ vista: 'calibraciones' }), 'Todas las calibraciones'));
    const seccion = (medidas, clave, ...cuerpo) => h('section.detalle.papel.guiado', { 'aria-label': 'Pasos' }, cabeza(medidas), h('div.detalle-cuerpo', { 'data-clave': clave }, cuerpo));
    if (C.falla) return seccion(null, 'falla', h('p.error', { role: 'alert' }, C.falla + '.'), h('div', null, h('button.pastilla.principal.alta', { onclick: P.volver }, 'Volver')));
    if (!C.metrica) return seccion(null, 'hablando', h('p.situacion', null, 'Hablando con el nodo…'));
    const metricas = Object.keys(C.datos.ajustes.calibraciones).sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)), N = C.puntos.length, fin = C.paso === N + 2, info = D.calibracion(C.q)?.de(C.metrica), sujeto = P.medida(C.metrica)[0];
    return seccion(metricas.map(m => P.pastilla(M.label(m), m === C.metrica, { disabled: !!C.guardando, onclick: () => { if (m !== C.metrica) { elegir(m); repintar(); } } })), 'calibrar-' + C.metrica,
      h('p.situacion', null, h('b.cuenta', null, fin ? 'Todo listo. ' : 'Paso ' + (C.paso + 1) + ' de ' + (N + 2) + '. '), h('span', null, fin ? 'Calibración guardada recién.' : sujeto.charAt(0).toUpperCase() + sujeto.slice(1) + (!info || info.nunca ? ' todavía no se ha calibrado.' : ' se calibró ' + (info.dias == null ? 'antes' : D.haceDias(info.dias).toLowerCase()) + '.') + ' Puedes parar cuando quieras: nada cambia hasta que guardes.')),
      C.pausado && h('div.tarjeta', { 'data-tono': 'aviso' }, h('div', null, h('b', null, 'Quedó en pausa'), h('span', null, 'Nadie tocó nada en 15 minutos y el nodo volvió a guardar sus mediciones. Lo que ya capturaste sigue aquí.')), h('button.pastilla.principal', { onclick: () => seguir().catch(e => { if (C) { C.aviso = e.message; repintar(); } }) }, 'Seguir')),
      C.aviso && h('p.veredicto', { role: 'alert', 'data-tono': 'aviso' }, C.aviso),
      pasos(metricas), anteriores());
  }

  function vista(c) {
    if (C?.q.clave !== c.nodo.clave) { salir(); abrir(c.nodo); }
    C.q = c.nodo;
    return [izquierda(c), derecha()];
  }

  for (const evento of ['pointerdown', 'keydown']) window.addEventListener(evento, () => { if (C) C.tocado = Date.now(); }, { passive: true });
  window.addEventListener('pagehide', salir);
  window.Calibrar = { vista, salir };
})();
