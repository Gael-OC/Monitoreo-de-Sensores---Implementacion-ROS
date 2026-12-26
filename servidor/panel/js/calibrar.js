'use strict';
// Calibrar un nodo, un vaso a la vez: medir, revisar que calcen y guardar en la memoria del ESP32.
// Mientras está abierta, el nodo mide cada 2 segundos y esas muestras no entran al historial. Lo medido se
// recuerda en este equipo: se puede salir y seguir después.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M;
  const SEGUNDOS_MODO = 180, RENOVAR_MS = 60000, CONSULTAR_MS = 2000, ESPERA_MS = 20000, MAXIMO_VASOS = 4;
  const SOLA_MS = 8000;           // Quieta este rato más, se captura sola: da tiempo de ver que está donde corresponde.
  const PAUSA_MS = 15 * 60000;    // Olvidada abierta, el nodo no guardaría sus mediciones: se pausa sola.
  const AVANCE_MS = 12 * 3600000; // Lo medido sirve por un rato: las soluciones y la sonda cambian con las horas.

  // Qué se necesita y qué se hace con cada medida.
  const KITS = [['4,01', '6,86', '9,18'], ['4,00', '7,00', '10,00'], ['6,86', '9,18']];
  const GUIAS = {
    ph: { vasos: KITS[0], nombre: r => 'pH ' + (r || '—'), poner: r => 'Pon la sonda en el vaso de pH ' + r, pasos: ['Enjuágala con agua destilada', 'Sécala con papel, sin frotar', 'Sumérgela y espera'], corto: 'Enjuágala con agua destilada, sécala sin frotar y sumérgela.', campo: 'El envase dice', saltar: 'No lo tengo' },
    temperatura: { vasos: ['', ''], nombre: (r, i) => ['Agua fría', 'Agua tibia'][i] || 'Otra agua', poner: (r, n) => 'Pon la sonda y el termómetro en ' + n.toLowerCase(), pasos: ['Usa un termómetro de confianza', 'Ponlo junto a la sonda y espera', 'Escribe lo que marca el termómetro'], corto: 'Pon el termómetro junto a la sonda, espera y escribe lo que marca.', campo: 'El termómetro marca', saltar: 'Usar solo una' },
    conductividad: { vasos: ['1.413', '12.880'], nombre: (r, i, u) => (r || '—') + ' ' + u, poner: (r, n) => 'Pon la sonda en la solución de ' + n, pasos: ['Enjuágala con agua destilada y sécala', 'Sumérgela sin que queden burbujas', 'Espera a que se quede quieta'], corto: 'Enjuágala, sécala y sumérgela sin que queden burbujas.', campo: 'El envase dice', saltar: 'No la tengo' },
    orp: { vasos: ['256'], nombre: (r, i, u) => (r || '—') + ' ' + u, poner: (r, n) => 'Pon la sonda en la solución de ' + n, pasos: ['Enjuágala con agua destilada', 'Sécala con papel, sin frotar', 'Sumérgela y espera'], corto: 'Enjuágala con agua destilada, sécala sin frotar y sumérgela.', campo: 'El envase dice', saltar: 'No la tengo' },
  };
  const OTRA = { vasos: [''], nombre: (r, i) => 'Referencia ' + (i + 1), poner: () => 'Pon la sonda en algo de valor conocido', pasos: ['Usa una solución patrón u otro equipo de confianza', 'Sumerge la sonda y espera', 'Escribe el valor conocido'], corto: 'Usa una solución patrón u otro equipo de confianza y escribe su valor.', campo: 'El valor conocido es', saltar: 'No la tengo' };
  const guia = m => GUIAS[m] || OTRA;
  const ORDEN = ['ph', 'temperatura', 'conductividad', 'orp', 'salinidad', 'tds', 'gravedad_especifica'];
  const MILES = ['conductividad', 'tds'];
  const ERRORES = { ADC_SATURADO: 'La señal está al máximo', FUERA_DE_RANGO: 'Marca algo imposible', ADC_ERROR: 'El sensor no responde' };
  // Diferencia mínima para creer que la sonda cambió de vaso, y desde cuándo se nota que no es el vaso que toca.
  const IGUAL = { ph: 0.06, temperatura: 0.4, orp: 6 }, LEJOS = { ph: 0.6, temperatura: 3, orp: 40 };
  const igual = v => IGUAL[C.metrica] ?? Math.max(1, Math.abs(v ?? 0)) * 0.02, lejos = v => LEJOS[C.metrica] ?? Math.max(1, Math.abs(v)) * 0.25;

  const decimales = m => m === 'temperatura' ? 1 : M.decimals(m);
  const valor = (v, m = C.metrica) => v == null ? '—' : D.num(v, decimales(m));
  const leerNumero = t => M.leerNumero(t, MILES.includes(C?.metrica));
  const fecha = iso => new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

  let C = null; // Todo lo que está pasando; null = no se está calibrando.
  const repintar = () => window.Panel.pintar();
  const vigente = () => C.datos.ajustes.calibraciones[C.metrica], unidad = () => C.metrica === 'ph' ? '' : ' ' + vigente().unidad;
  const nombreDe = p => guia(C.metrica).nombre(p.referencia, C.vasos.indexOf(p), vigente().unidad), ref = p => leerNumero(p.referencia);
  const medidos = () => C.vasos.filter(p => p.crudo != null), actual = () => C.fase === 'medir' ? C.vasos[C.v] : null;
  const nuevos = valores => valores.map((referencia, i) => ({ n: i, referencia, crudo: null, marco: null }));

  function pedir(ruta, cuerpo) {
    return M.json(window.Panel.rutaDe(C.q) + '/calibracion' + ruta, cuerpo && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), keepalive: true });
  }

  // ---------- Lo medido se recuerda al salir ----------
  const llave = () => 'microalgas.calibrar|' + C.q.clave + '|' + C.metrica;
  function recordarAvance() {
    try {
      if (C.fase !== 'listo' && medidos().length) localStorage.setItem(llave(), JSON.stringify({ t: Date.now(), kit: C.kit, base: vigente().id || '', vasos: C.vasos }));
      else localStorage.removeItem(llave());
    } catch (e) { /* Modo privado */ }
  }
  function leerAvance() {
    try {
      const a = JSON.parse(localStorage.getItem(llave()) || 'null');
      // Si entre medio se guardó otra calibración, lo anterior ya no sirve de base.
      if (a && Date.now() - a.t < AVANCE_MS && a.base === (vigente().id || '') && a.vasos?.some(p => p.crudo != null)) return a;
      localStorage.removeItem(llave());
    } catch (e) { /* Modo privado */ }
    return null;
  }

  // ---------- Vasos ----------
  // El juego que se usó la última vez; si no, el que mejor cubra el rango del cultivo.
  function kitInicial() {
    const ultima = C.datos.historial.find(r => r.metrica === 'ph'), usados = ultima?.puntos.map(p => p.referencia).sort((a, b) => a - b).join(), i = KITS.findIndex(k => k.map(leerNumero).join() === usados);
    return i >= 0 ? i : KITS.reduce((mejor, k, j) => sinCubrir(k) < sinCubrir(KITS[mejor]) - 1e-9 ? j : mejor, 0);
  }
  // Cuánto del rango sano queda fuera de las soluciones: 0 = lo cubren completo.
  function sinCubrir(kit) {
    const r = C.q.rangos.ph, v = kit.map(leerNumero);
    return r ? Math.max(0, Math.min(...v) - r[0]) + Math.max(0, r[1] - Math.max(...v)) : 0;
  }
  function elegir(metrica) {
    Object.assign(C, { metrica, kit: 0, v: 0, fase: 'medir', recta: null, aviso: null, siguiente: 10 });
    const avance = leerAvance();
    if (metrica === 'ph') C.kit = avance ? avance.kit : kitInicial();
    C.vasos = avance ? avance.vasos : nuevos(metrica === 'ph' ? KITS[C.kit] : guia(metrica).vasos);
    C.siguiente = 10 + C.vasos.length;
    seguirCon();
    if (avance) M.avisar('Seguimos donde quedaste: ' + D.contar(medidos().length, 'vaso medido', 'vasos medidos') + '.');
  }
  // Al vaso que falta; si no falta ninguno, a revisar.
  function seguirCon(i = C.vasos.findIndex(p => p.crudo == null)) {
    Object.assign(C, { forzado: null, escribe: false, movio: false, quietaDesde: null, valorInicio: C.datos.vivo.medidas[C.metrica]?.valor ?? null, aviso: null });
    if (i < 0) { C.fase = 'revisar'; calcular(); } else { C.fase = 'medir'; C.v = i; }
    recordarAvance();
  }
  function medirDeNuevo(ps) { for (const p of ps) { p.crudo = null; p.marco = null; } C.recta = null; seguirCon(C.vasos.indexOf(ps[0])); repintar(); }
  function capturar() {
    const p = actual(), l = lectura();
    if (!p || !l.puede) return;
    p.crudo = l.x.promedio_crudo;
    p.marco = vigente().pendiente * p.crudo + vigente().intercepto;
    Object.assign(C, { recta: null, tocado: Date.now() });
    seguirCon();
    repintar();
  }

  // Qué está haciendo la sonda ahora, dicho para quien la tiene en la mano.
  function lectura() {
    const v = C.datos.vivo, x = v.activo ? v.medidas[C.metrica] : null, p = actual(), a = vigente(), r = p && ref(p), con = (estado, titulo, detalle, mas) => ({ x, estado, titulo, detalle, ...mas });
    if (C.sinPanel) return con('espera', 'Sin conexión con el panel', 'Se vuelve a intentar solo. Lo medido no se pierde.');
    if (C.pausado) return con('pausa', 'Quedó en pausa', 'Nadie tocó nada en 15 minutos y el nodo volvió a guardar sus mediciones.');
    if (!x) return Date.now() - C.desde > ESPERA_MS ? con('aviso', 'El nodo no responde', 'Revisa que esté enchufado y cerca del Wi-Fi.') : con('espera', 'Hablando con el nodo…', 'Tarda unos segundos en empezar a medir seguido.');
    if (x.crudo == null || x.error === 'ADC_SATURADO') return con('aviso', ERRORES[x.error] || 'El sensor no responde', 'Revisa la sonda y su conexión antes de calibrar.');
    if (!p) return con('quieta', '', '');
    const marca = valor(x.valor) + unidad(), quieta = x.estable && x.promedio_crudo != null, repetido = C.vasos.find(o => o !== p && o.crudo != null && Math.abs((o.crudo - x.promedio_crudo) * a.pendiente) < igual(x.valor));
    if (quieta && repetido) return con('aviso', 'Marca lo mismo que en ' + nombreDe(repetido), 'Cambia la sonda de vaso.');
    // «Sí, es ese vaso» vale para lo que marcaba al decirlo: si la sonda cambia de vaso, se vuelve a preguntar.
    const forzado = C.forzado != null && x.valor != null && Math.abs(x.valor - C.forzado) < igual(x.valor);
    // Con una calibración anterior buena, una lectura lejos del valor es casi siempre otro vaso o agua de enjuague.
    if (a.valida && r != null && x.valor != null && Math.abs(x.valor - r) > lejos(r) && !forzado) return con('aviso', 'Todavía no parece ' + (C.metrica === 'ph' ? 'el vaso de ' : '') + nombreDe(p), 'Marca ' + marca + '. ' + (C.metrica === 'temperatura' ? 'Espera un poco o revisa lo que escribiste.' : 'Enjuaga la sonda y cámbiala de vaso.'), { duda: quieta });
    if (!quieta) return con('espera', 'Se está moviendo, espera un poco', 'La captura se activa cuando se quede quieta.');
    if (r == null) return con('espera', 'Ya está quieta', 'Escribe el valor para poder capturar.');
    if (forzado) return con('aviso', 'Vas a usar ' + marca + ' para ' + nombreDe(p), 'Toca «Capturar». Al final se revisa si calza con los otros.', { puede: true });
    const seg = Math.floor((Date.now() - (C.quietaDesde ?? Date.now())) / 1000);
    if (C.sola && !C.movio) return con('quieta', 'Lista para el siguiente vaso', 'Pon la sonda en su lugar y se captura sola.', { puede: true });
    if (C.sola) return con('quieta', 'Quieta. Se captura sola en ' + D.contar(Math.max(1, Math.ceil(SOLA_MS / 1000 - seg)), 'segundo', 'segundos'), 'Deja la sonda donde está.', { puede: true, cuenta: true });
    return con('quieta', seg < 3 ? 'Ya está quieta' : 'Quieta hace ' + seg + ' segundos', 'Ya puedes capturar.', { puede: true });
  }

  // Con «Capturar sola»: primero tiene que moverse (se cambió de vaso) y después quedarse quieta un buen rato.
  // Si marca lejos de lo esperado no captura: pregunta.
  function vigilar() {
    if (!actual()) return;
    const x = lectura().x, v = x?.valor;
    if (x && (!x.estable || (v != null && C.valorInicio != null && Math.abs(v - C.valorInicio) > igual(v)))) C.movio = true;
    const l = lectura();
    if (!l.puede) { C.quietaDesde = null; return; }
    C.quietaDesde ??= Date.now();
    if (l.cuenta && Date.now() - C.quietaDesde >= SOLA_MS) capturar();
  }

  // ---------- Conversación con el nodo ----------
  const MIO = 'microalgas.calibro'; // Cuándo este mismo equipo dejó de calibrar cada nodo.
  async function abrir(q, metrica) {
    let mio = 0;
    try { mio = Number(sessionStorage.getItem(MIO + q.clave)) || 0; } catch (e) { /* Modo privado */ }
    const esta = C = { q, pedida: metrica, datos: null, metrica: null, vasos: [], v: 0, fase: 'medir', sola: false, recta: null, aviso: null, guardando: null, falla: null, pausado: false, desde: Date.now(), renovado: Date.now(), tocado: Date.now(), alguien: q.d.calibrando && Date.now() - mio > 120000 };
    try {
      const datos = await pedir('');
      if (C !== esta) return;
      C.datos = datos;
      const hay = metricas(), toca = D.calibracion(q)?.pendientes.map(x => x.m) || [];
      elegir(hay.includes(metrica) ? metrica : hay.find(m => toca.includes(m)) || hay[0]);
      await seguir();
    } catch (e) { if (C === esta) { C.falla = e instanceof TypeError ? 'No se pudo hablar con el panel' : e.message; repintar(); } }
  }
  const metricas = () => Object.keys(C.datos.ajustes.calibraciones).sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b));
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
    try { sessionStorage.setItem(MIO + C.q.clave, Date.now()); } catch (e) { /* Modo privado */ }
    // Si esto no llega, el nodo sale solo del modo en 3 minutos.
    if (C.datos) pedir('/modo', { segundos: 0 }).catch(() => {});
  }
  function salir() { if (C) { soltar(); C = null; if (ventana.open) ventana.close(); } }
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
      // `desde`: la última vez que se supo del nodo. Al guardar, la serie parte de nuevo y tarda unos segundos.
      if (datos.vivo.activo || esta.guardando) esta.desde = Date.now();
      const g = esta.guardando;
      if (g && g.orden) {
        const r = datos.ajustes.respuesta, ahora = datos.ajustes.calibraciones[g.metrica]?.id;
        if (r.id === g.orden && r.error) { esta.guardando = null; esta.aviso = 'El nodo no pudo guardarla (' + r.error + '). Sigue con la anterior.'; }
        else if (ahora === g.id) { esta.guardando = null; g.alConfirmar(); window.Panel.actualizar(); }
        else if (Date.now() - g.desde > ESPERA_MS) { esta.guardando = null; esta.aviso = 'El nodo no confirmó el cambio. Revisa que tenga señal y vuelve a intentarlo.'; }
      } else if (!g) vigilar();
    } catch (e) { if (C === esta) esta.sinPanel = true; } finally { esta.ocupado = false; }
    if (C === esta) repintar();
  }

  async function calcular() {
    const esta = C, cuerpo = { metrica: esta.metrica, puntos: esta.vasos.map(p => ({ crudo: p.crudo, referencia: ref(p) })) }, firma = esta.firma = JSON.stringify(cuerpo);
    esta.recta = null;
    try {
      const recta = await pedir('/calcular', cuerpo);
      if (C === esta && esta.firma === firma) esta.recta = { ...recta, cuerpo };
    } catch (e) { if (C === esta && esta.firma === firma) esta.recta = { error: e instanceof TypeError ? 'No se pudo hacer la cuenta: falta conexión con el panel' : e.message }; }
    if (C === esta) repintar();
  }

  async function mandar(ruta, cuerpo, alConfirmar) {
    const esta = C;
    Object.assign(esta, { aviso: null, tocado: Date.now(), guardando: { metrica: cuerpo.metrica, desde: Date.now(), orden: null, alConfirmar } });
    repintar();
    try {
      const r = await pedir(ruta, cuerpo);
      if (C === esta && esta.guardando) Object.assign(esta.guardando, { id: r.id, orden: r.id_orden || r.id, desde: Date.now() });
    } catch (e) { if (C === esta) { esta.guardando = null; esta.aviso = e.message + '.'; repintar(); } }
  }
  const guardar = () => { C.antes = vigente().id || ''; mandar('/guardar', C.recta.cuerpo, () => { C.fase = 'listo'; recordarAvance(); }); };
  const restaurar = (id, alConfirmar) => mandar('/restaurar', { metrica: C.metrica, ...(id ? { id } : {}) }, alConfirmar || (() => { C.vasos = []; recordarAvance(); elegir(C.metrica); M.avisar(id ? 'Listo. El nodo volvió a esa calibración.' : 'Listo. El nodo volvió a los valores de fábrica.'); }));

  // ---------- Calibraciones anteriores ----------
  const ventana = h('dialog.anteriores', { id: 'anteriores', 'aria-labelledby': 'anteriores-titulo' });
  document.body.append(ventana);
  ventana.addEventListener('close', () => ventana.replaceChildren());
  function verAnteriores() {
    const m = C.metrica, lista = C.datos.historial.filter(r => r.metrica === m).slice(0, 6), enUso = () => h('span.en-uso', null, 'En uso'), volver = id => h('button.texto', { onclick: () => { ventana.close(); restaurar(id); } }, 'Volver a esta');
    ventana.replaceChildren(h('h2', { id: 'anteriores-titulo' }, 'Calibraciones anteriores'), h('ul', null,
      lista.map(r => h('li', null, h('span', null, h('b', null, fecha(r.guardada_en)), h('small', null, 'Con ' + D.juntar(r.puntos.map(p => valor(p.referencia, m) + unidad())))), r.vigente ? enUso() : volver(r.id))),
      h('li', null, h('span', null, h('b', null, 'De fábrica'), h('small', null, 'Como venía el nodo, sin calibrar')), vigente().id ? volver(null) : enUso())),
    h('div.pastillas', null, h('button.pastilla', { onclick: () => ventana.close() }, 'Cerrar')));
    ventana.showModal();
  }

  // ---------- Lo que se ve ----------
  const principal = (texto, atributos) => h('button.pastilla.principal.mayor', atributos, texto);
  const caja = (tono, titulo, detalle, boton) => h('div.estado-sonda', { role: 'status', 'data-tono': tono }, h('span', null, h('b', null, titulo), h('span', null, detalle)), boton);
  const TONO = { quieta: 'bien', aviso: 'aviso', pausa: 'aviso', espera: 'calma' };

  function tarjetas() {
    const g = guia(C.metrica), malos = C.fase === 'revisar' && C.recta?.revisar?.vasos || [], ocupado = !!C.guardando;
    return h('ol.vasos', { 'aria-label': 'Vasos', 'data-cuantos': C.vasos.length }, C.vasos.map((p, i) => {
      const ahora = C.fase === 'medir' && i === C.v, hecho = p.crudo != null, mal = malos.includes(i) && malos.length < C.vasos.length, que = ahora ? 'Ahora' : mal ? (window.Panel.chico() ? 'No calza: ' : 'No calza, marcó ') + valor(p.marco) : hecho ? (window.Panel.chico() ? 'Marcó ' : 'Listo, marcó ') + valor(p.marco) : 'Falta';
      const puede = !ahora && !ocupado && C.fase !== 'listo';
      return h('li.vaso', { 'data-clave': 'vaso-' + p.n, 'data-fase': ahora ? 'ahora' : mal ? 'mal' : hecho ? 'hecho' : 'falta', 'aria-current': ahora ? 'step' : null }, h('span', null, que), h('b', null, nombreDe(p)),
        hecho && puede && h('button', { 'aria-label': 'Medir de nuevo ' + nombreDe(p), onclick: () => medirDeNuevo([p]) }, window.Panel.chico() ? 'Repetir' : 'Medir de nuevo'), !hecho && puede && h('button', { 'aria-label': 'Empezar por ' + nombreDe(p), onclick: () => { seguirCon(i); repintar(); } }, window.Panel.chico() ? 'Medir este' : 'Empezar por este'),
        ahora && C.vasos.length > 1 && h('button', { onclick: () => { C.vasos = C.vasos.filter(o => o !== p); seguirCon(); repintar(); } }, g.saltar));
    }));
  }

  function midiendo(l) {
    const p = actual(), g = guia(C.metrica), r = ref(p), escribe = C.escribe || C.metrica !== 'ph', serie = (l.x?.serie || []).slice(-20), v = [...Array(Math.max(0, 20 - serie.length)).fill(null), ...serie], llega = v.some(x => x != null), minimo = { ph: 0.5, temperatura: 1.5 }[C.metrica] || Math.max(1, Math.abs(l.x?.valor || 0)) * 0.05;
    const escala = window.Cerro.escala([...v, ...(r != null && llega ? [r] : [])], minimo), largo = valor(l.x?.valor).length;
    return h('form.midiendo', { 'data-clave': 'medir', onsubmit: e => { e.preventDefault(); capturar(); } },
      h('div.sonda', null, h('div', null, h('span', null, 'La sonda marca'), h('div.sonda-numero', { 'data-largo': largo > 5 ? 'mucho' : null }, l.x ? valor(l.x.valor) : '—', C.metrica !== 'ph' && h('small', null, vigente().unidad))),
        escribe ? h('label.campo.sonda-valor', null, g.campo + (unidad() ? ' (' + vigente().unidad + ')' : ''), h('input', { valor: p.referencia, oninput: e => { p.referencia = e.target.value; Object.assign(C, { quietaDesde: null, forzado: null }); repintar(); }, inputmode: 'decimal', autocomplete: 'off', placeholder: 'Valor' }))
          : h('div.sonda-meta', null, h('span', null, 'Debería dar cerca de'), h('b', null, p.referencia), h('button.texto', { onclick: () => { C.escribe = true; repintar(); } }, 'Mi envase dice otro valor'))),
      h('div.sonda-cerro', null, window.Cerro.lona({ v, ...escala, meta: r, tinte: l.estado === 'aviso' ? 'tarde' : l.estado === 'quieta' ? 'ok' : 'sin', fs: 8 }, { etiqueta: 'Lectura de los últimos 40 segundos' })),
      caja(TONO[l.estado], l.titulo, l.detalle, l.duda ? h('button.pastilla', { onclick: () => { C.forzado = l.x.valor; repintar(); } }, C.metrica === 'temperatura' ? 'Sí, está bien' : 'Sí, es ese vaso') : l.estado === 'pausa' && h('button.pastilla', { onclick: () => seguir().catch(e => { if (C) { C.aviso = e.message; repintar(); } }) }, 'Seguir')),
      h('div.capturar', null, principal(l.puede ? 'Capturar' : l.estado === 'aviso' ? 'Todavía no' : 'Esperando', { type: 'submit', disabled: !l.puede }), h('label.marcar', null, h('input', { type: 'checkbox', marcado: C.sola, onchange: e => { C.sola = e.target.checked; C.quietaDesde = null; repintar(); } }), 'Capturar sola cuando se quede quieta')));
  }

  const NUMEROS = ['', 'El', 'Los dos', 'Los tres', 'Los cuatro'];
  function revisando() {
    const r = C.recta, u = unidad(), n = C.vasos.length;
    if (!r) return h('div.revisando', { 'data-clave': 'revisar' }, h('p.vacio', { role: 'status' }, 'Haciendo la cuenta…'));
    if (r.error) return h('div.revisando', { 'data-clave': 'revisar' }, caja('aviso', 'No se puede calibrar así', r.error + '.'), h('div.capturar', null, principal('Medir todo de nuevo', { onclick: () => medirDeNuevo(C.vasos) }), h('button.texto', { onclick: () => { calcular(); repintar(); } }, 'Hacer la cuenta otra vez')));
    const revisar = r.revisar, malos = (revisar?.vasos || []).map(i => C.vasos[i]).filter(Boolean), todos = malos.length === n, ojo = !revisar && (!r.valida || r.advertencias.length > 0), grande = revisar?.motivo === 'cambio_grande';
    const corrida = Math.max(...C.vasos.map(p => Math.abs(p.marco - ref(p))));
    const veredicto = revisar ? caja('aviso', revisar.texto.split(':')[0], (revisar.texto.split(': ')[1] ? D.enMayuscula(revisar.texto.split(': ')[1]) + '. ' : '') + 'Mientras tanto, el nodo sigue con la calibración de antes.')
      : ojo ? caja('aviso', 'Se puede guardar, pero ojo', r.advertencias.join('. ') + '.')
        : caja('bien', n > 1 ? NUMEROS[n] + ' vasos calzan' : 'Lista para guardar', vigente().valida ? (corrida < igual(ref(C.vasos[0])) * 2 ? 'Casi no cambió desde la vez anterior: la sonda está sana.' : 'La sonda se había corrido hasta ' + valor(corrida) + u + ' desde la vez anterior.') : 'Con esto el nodo queda calibrado.');
    return h('div.revisando', { 'data-clave': 'revisar' },
      h('table.comparacion', null, h('thead', null, h('tr', null, [C.metrica === 'ph' ? 'Vaso' : 'Valor real', 'Marcaba', 'Ahora marca', 'Diferencia'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', null, r.puntos.map((p, i) => h('tr', { 'data-mal': !!revisar && !todos && malos.includes(C.vasos[i]) }, h('th', { scope: 'row' }, C.metrica === 'ph' ? 'pH ' + valor(p.referencia) : valor(p.referencia) + u), h('td', null, valor(C.vasos[i]?.marco)), h('td', null, valor(p.valor)), h('td', null, valor(Math.abs(p.diferencia))))))),
      veredicto, C.aviso && caja('aviso', 'No se guardó', C.aviso),
      h('div.capturar', null, revisar ? principal(todos ? 'Medir todo de nuevo' : malos.length > 1 ? 'Medir los dos de nuevo' : 'Medir ' + (C.metrica === 'ph' ? 'el vaso de ' : '') + nombreDe(malos[0]), { onclick: () => medirDeNuevo(malos), disabled: !!C.guardando })
        : principal(C.guardando ? 'Guardando en el nodo…' : ojo ? 'Guardar igual' : 'Guardar en el nodo', { onclick: guardar, disabled: !!C.guardando || C.pausado }),
      // Una sonda nueva responde distinto con razón: se parte de cero y se vuelve a comparar.
      grande ? h('button.texto', { disabled: !!C.guardando, onclick: () => restaurar(null, () => { seguirCon(); }) }, C.guardando ? 'Un momento…' : 'Cambié la sonda por otra')
        : !revisar && n < MAXIMO_VASOS && !C.guardando && h('button.texto', { onclick: () => { const p = { n: C.siguiente++, referencia: '', crudo: null, marco: null }; C.vasos.push(p); seguirCon(C.vasos.length - 1); C.escribe = true; repintar(); } }, 'Agregar otro vaso')));
  }

  function listo(c) {
    const P = window.Panel, q = c.nodo, m = C.metrica, plazo = q.d.recordar_calibracion?.[m] ?? 30, cal = D.calibracion(q), otra = metricas().find(x => x !== m && cal?.pendientes.some(y => y.m === x));
    // El siguiente que toca, de los que tienen señal: así se recorren todos sin volver a la lista.
    const otro = !otra && c.lista.find(o => o !== q && P.propio(o) && o.e !== 'sin' && o.causa !== 'falla' && o.causa !== 'duda' && D.calibracion(o)?.pendientes.length), previa = C.antes !== undefined && C.antes !== vigente().id && (!C.antes || C.datos.historial.some(r => r.id === C.antes));
    return h('div.guardada', { 'data-clave': 'listo' }, h('div', null, h('h2', null, 'Guardado en el nodo'), h('p', null, q.nombre + ' ya mide con la calibración nueva, y la recuerda aunque se apague.' + (plazo ? ' Te avisamos el ' + D.diaYMes.format(Date.now() + plazo * 86400000) + ', cuando toque otra vez.' : ''))),
      C.aviso && caja('aviso', 'No se pudo', C.aviso),
      h('div.pastillas', null, otra ? h('button.pastilla.principal.alta', { onclick: () => { elegir(otra); repintar(); } }, 'Calibrar ' + P.medida(otra)) : otro ? h('a.pastilla.principal.alta', P.enlace({ vista: 'calibrar', nodo: otro.clave, medida: null }, { reemplazar: true }), 'Seguir con ' + otro.nombre) : h('button.pastilla.principal.alta', { onclick: P.volver }, 'Terminar'),
        previa && h('button.pastilla.alta', { disabled: !!C.guardando, onclick: () => restaurar(C.antes) }, C.guardando ? 'Un momento…' : 'Volver a la calibración anterior')));
  }

  function encabezado(c) {
    const P = window.Panel, volver = P.botonVolver(c, C.fase === 'listo' || C.falla || !C.metrica ? null : 'Seguir después');
    if (!C.metrica || C.falla) return h('div.detalle-cabeza.solo-grande', null, volver);
    const ms = metricas(), n = medidos().length, libre = C.fase === 'medir' && !n;
    const anteriores = (clase, texto) => h('button.texto.' + clase, { disabled: !!C.guardando, onclick: verAnteriores }, texto);
    return [h('div.detalle-cabeza', null, h('span.solo-grande', null, volver), ms.length > 1 && h('div.pastillas.juntas', { role: 'group', 'aria-label': 'Qué medida calibrar' }, ms.map(m => P.pastilla(M.label(m), m === C.metrica, { disabled: !!C.guardando, onclick: () => { if (m !== C.metrica) { elegir(m); repintar(); } } }))), C.fase !== 'listo' && anteriores('solo-chico', 'Anteriores')),
      C.alguien && C.fase === 'medir' && h('p.estado-sonda', { 'data-tono': 'aviso' }, h('span', null, h('b', null, 'Alguien más está calibrando este nodo'), h('span', null, 'Pónganse de acuerdo: vale lo último que se guarde.')), h('button.pastilla', { onclick: () => { C.alguien = false; repintar(); } }, 'Entendido')),
      C.fase !== 'listo' && h('div.antes-de-medir' + (libre && C.metrica !== 'ph' ? '.solo-grande' : ''), null, libre && C.metrica === 'ph' ? h('div.kits', null, h('span', { id: 'kit' }, 'Tus soluciones'), h('div.pastillas.juntas', { role: 'group', 'aria-labelledby': 'kit' }, KITS.map((k, i) => P.pastilla(k.join(' · '), i === C.kit, { onclick: () => { C.kit = i; C.vasos = nuevos(k); seguirCon(); repintar(); } }))))
        : h('span' + (n ? '' : '.solo-grande'), null, n ? D.contar(n, 'vaso medido', 'vasos medidos') + ', no se pierde si sales' : 'Nada cambia en el nodo hasta que guardes'), anteriores('solo-grande', 'Calibraciones anteriores'))];
  }

  function vista(c) {
    const P = window.Panel, q = c.nodo;
    if (C?.q.clave !== q.clave) { salir(); abrir(q, P.E.medida); }
    C.q = q;
    const l = C.metrica && !C.falla ? lectura() : null, g = guia(C.metrica), p = l && actual(), revisar = C.recta?.revisar || C.recta?.error, lista = C.fase === 'listo';
    const titulo = C.falla ? 'No se puede calibrar ahora' : !l ? 'Hablando con el nodo…' : lista ? D.enMayuscula(P.medida(C.metrica).replace(/^(el|la|los) /, '')) + (/^la /.test(P.medida(C.metrica)) ? ' calibrada' : ' calibrado') : p ? g.poner(p.referencia, nombreDe(p)) : revisar ? 'Falta medir algo de nuevo' : 'Revisa antes de guardar';
    const pasos = !l ? [] : lista ? ['Enjuaga la sonda', 'Devuélvela al cultivo'] : p ? g.pasos : ['Mira que las diferencias sean chicas', 'Si un vaso no calza, mídelo de nuevo'], corto = !l ? '' : lista ? 'Enjuaga la sonda y devuélvela al cultivo.' : p ? g.corto : 'Si un vaso no calza, mídelo de nuevo.';
    return [
      P.mitad(c, {
        clave: 'calibrar-' + titulo, claveArte: 'calibrar-' + q.dibujo, clase: '.calibrando', arriba: [P.botonVolver(c, lista ? null : 'Seguir después'), h('span.apoyo', null, q.nombre)], dibujo: (t, a, b) => A.ESPECIES[q.dibujo](t + 3, a, b, l && l.estado !== 'espera' ? 1 : 0.5, true),
        titulo, sub: h('span', null, h('span.solo-chico', null, corto), h('span.solo-grande', null, [q.nombre, q.donde].filter(Boolean).join(', '))), cuerpo: pasos.length > 0 && h('ol.instrucciones.solo-grande', null, pasos.map(x => h('li', null, x))),
      }),
      P.detalle('calibrar-' + (C.metrica || '') + C.fase, encabezado(c), C.falla ? h('div.guardada', null, h('div', null, h('p', { role: 'alert' }, C.falla + '.')), h('div.pastillas', null, h('button.pastilla.principal.alta', { onclick: () => { C = null; repintar(); } }, 'Volver a intentar')))
        : !l ? h('p.vacio', { role: 'status' }, 'Tarda unos segundos…') : [C.fase !== 'listo' && tarjetas(), lista ? listo(c) : p ? midiendo(l) : revisando()]),
    ];
  }

  for (const evento of ['pointerdown', 'keydown']) window.addEventListener(evento, () => { if (C) C.tocado = Date.now(); }, { passive: true });
  window.addEventListener('pagehide', salir);
  window.Calibrar = { vista, salir };
})();
