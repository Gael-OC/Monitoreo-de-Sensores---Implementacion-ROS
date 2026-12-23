'use strict';
// Modo de calibración: guía paso a paso y guarda el resultado en la memoria del propio ESP32.
// Mientras está abierto, el nodo mide cada 2 segundos y esas muestras no entran al historial.
(function () {
  const M = window.Monitor, D = window.Datos, { h } = M;
  const $ = id => document.getElementById(id);
  const SEGUNDOS_MODO = 180, RENOVAR_MS = 60000, CONSULTAR_MS = 2000, ESPERA_MS = 20000, MAXIMO_PUNTOS = 6;

  // Soluciones habituales de cada medida: se pueden cambiar en pantalla.
  const GUIAS = {
    ph: { puntos: [4.01, 6.86, 9.18], que: 'solución', ayuda: 'Usa al menos dos soluciones de pH conocido. Enjuaga la sonda entre una y otra.' },
    temperatura: { puntos: [null], que: 'temperatura', ayuda: 'Pon la sonda junto a un termómetro de confianza y escribe lo que marca. Con una alcanza; con dos (fría y tibia) queda mejor.' },
    conductividad: { puntos: [1413, 12880], que: 'solución', ayuda: 'Usa soluciones de conductividad conocida. Enjuaga y seca la sonda entre una y otra.' },
    orp: { puntos: [256], que: 'solución', ayuda: 'Usa una solución de ORP conocido.' },
  };
  const guia = m => GUIAS[m] || { puntos: [null], que: 'referencia', ayuda: 'Compara con un valor de referencia conocido.' };
  const ORDEN = ['ph', 'temperatura', 'conductividad', 'orp', 'salinidad', 'tds', 'gravedad_especifica'];
  const ERRORES = { ADC_SATURADO: 'La señal está al máximo: revisa la sonda y su conexión antes de calibrar', FUERA_DE_RANGO: 'Fuera del rango posible con la calibración actual', ADC_ERROR: 'El sensor no responde' };
  const decimales = m => m === 'temperatura' ? 1 : M.decimals(m);
  const valor = (v, m) => v == null ? '—' : M.number(v, decimales(m));
  const fecha = iso => new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  // Acepta coma o punto, como lo escriba cada persona.
  const leerNumero = t => { const s = String(t ?? '').trim().replace(',', '.'); return s && Number.isFinite(Number(s)) ? Number(s) : null; };

  let C = null; // Todo lo que está pasando en la ventana; null = cerrada.

  function pedir(ruta, cuerpo) {
    const base = '/api/v1/nodos/' + encodeURIComponent(C.q.d.gateway_id) + '/' + encodeURIComponent(C.q.d.nodo) + '/calibracion';
    return M.json(base + ruta, cuerpo && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  }

  function elegir(metrica) {
    Object.assign(C, { metrica, puntos: guia(metrica).puntos.map((r, i) => ({ n: i, referencia: r == null ? '' : M.number(r, r < 100 ? 2 : 0).replace(/\./g, ''), crudo: null })), siguiente: 10, recta: null, aviso: null, listo: null });
    pintar();
  }

  async function abrir(q) {
    const esta = C = { q, datos: null, metrica: null, puntos: [], recta: null, aviso: null, listo: null, guardando: null, falla: null, desde: Date.now(), renovado: Date.now() };
    pintar();
    $('calibrador').showModal();
    try {
      C.datos = await pedir('');
      if (C !== esta) return;
      elegir(ORDEN.find(m => C.datos.ajustes.calibraciones[m]) || Object.keys(C.datos.ajustes.calibraciones)[0]);
      await pedir('/modo', { segundos: SEGUNDOS_MODO });
      C.reloj = setInterval(consultar, CONSULTAR_MS);
    } catch (e) { if (C === esta) { C.falla = e.message; pintar(); } }
  }

  function cerrar() {
    if (!C) return;
    clearInterval(C.reloj);
    // Si esto no llega, el nodo sale solo del modo en 3 minutos.
    if (C.datos) pedir('/modo', { segundos: 0 }).catch(() => {});
    C = null;
  }

  async function consultar() {
    const esta = C;
    if (!esta || esta.ocupado) return;
    esta.ocupado = true;
    try {
      // Nunca mientras se guarda: la respuesta del nodo a esta orden taparía la confirmación.
      if (!esta.guardando && Date.now() - esta.renovado > RENOVAR_MS) { esta.renovado = Date.now(); await pedir('/modo', { segundos: SEGUNDOS_MODO }); }
      const datos = await pedir('');
      if (C !== esta) return;
      esta.datos = datos;
      esta.sinPanel = false;
      const g = esta.guardando;
      if (g && g.orden) {
        const r = datos.ajustes.respuesta, vigente = datos.ajustes.calibraciones[g.metrica]?.id;
        if (r.id === g.orden && r.error) { esta.guardando = null; esta.aviso = 'El nodo no pudo guardarla (' + r.error + '). Sigue con la anterior.'; }
        else if (vigente === g.id) { esta.guardando = null; if (g.metrica === esta.metrica) { esta.puntos.forEach(p => { p.crudo = null; }); esta.recta = null; } esta.listo = g.texto; }
        else if (Date.now() - g.desde > ESPERA_MS) { esta.guardando = null; esta.aviso = 'El nodo no confirmó el cambio. Revisa que tenga señal y vuelve a intentarlo.'; }
      }
    } catch (e) { if (C === esta) esta.sinPanel = true; } finally { esta.ocupado = false; }
    if (C === esta) pintar();
  }

  async function calcular() {
    const esta = C, usados = esta.puntos.filter(p => p.crudo != null && leerNumero(p.referencia) != null);
    esta.recta = null;
    esta.aviso = null;
    if (!usados.length) { pintar(); return; }
    const cuerpo = { metrica: esta.metrica, puntos: usados.map(p => ({ crudo: p.crudo, referencia: leerNumero(p.referencia) })) }, firma = esta.firma = JSON.stringify(cuerpo);
    try {
      const recta = await pedir('/calcular', cuerpo);
      if (C === esta && esta.firma === firma) esta.recta = { ...recta, cuerpo };
    } catch (e) { if (C === esta && esta.firma === firma) esta.aviso = e.message; }
    if (C === esta) pintar();
  }

  async function mandar(ruta, cuerpo, texto) {
    const esta = C;
    Object.assign(esta, { aviso: null, listo: null, guardando: { metrica: cuerpo.metrica, desde: Date.now(), orden: null } });
    pintar();
    try {
      const r = await pedir(ruta, cuerpo);
      if (C === esta) Object.assign(esta.guardando, { id: r.id, orden: r.id_orden || r.id, texto, desde: Date.now() });
    } catch (e) { if (C === esta) { esta.guardando = null; esta.aviso = e.message; pintar(); } }
  }

  // ---------- Lo que se ve ----------
  function curva(serie) {
    const v = serie.filter(x => x != null);
    if (v.length < 2) return h('svg:svg.vivo-curva', { viewBox: '0 0 240 100', 'aria-hidden': 'true' });
    const medio = (Math.max(...v) + Math.min(...v)) / 2, alto = Math.max(Math.max(...v) - Math.min(...v), C.metrica === 'ph' ? 0.3 : Math.abs(medio) * 0.02 || 1) * 0.65, puntos = [...Array(24).fill(null), ...serie].slice(-24);
    return h('svg:svg.vivo-curva', { viewBox: '0 0 240 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, h('svg:path', { d: D.trazo(puntos, medio - alto, medio + alto), 'vector-effect': 'non-scaling-stroke' }));
  }

  function enVivo(m) {
    const v = C.datos.vivo, x = v.medidas[C.metrica], esperando = !v.activo || !x, a = C.datos.ajustes.calibraciones[C.metrica];
    const mal = !esperando && (x.crudo == null || x.error === 'ADC_SATURADO'), estado = esperando ? 'esperando' : mal ? 'mal' : x.estable ? 'quieto' : 'moviendo';
    const tarda = esperando && Date.now() - C.desde > ESPERA_MS;
    return h('section.vivo', { 'data-lectura': estado, 'aria-label': 'Medición en vivo' },
      h('div', null, h('small', null, 'Marca ahora'), h('b', null, esperando ? '—' : valor(x.valor, C.metrica), h('small', null, ' ' + (C.metrica === 'ph' ? '' : a.unidad))),
        !esperando && a.unidad_cruda !== a.unidad && x.crudo != null && h('small', null, 'Señal del sensor: ' + M.number(x.crudo, 0) + ' ' + a.unidad_cruda)),
      curva(esperando ? [] : x.serie),
      h('p.lectura', { role: 'status' }, esperando ? (tarda ? 'El nodo no responde. Revisa que tenga señal.' : 'Esperando al nodo…') : mal ? ERRORES[x.error] || 'El sensor no responde: revisa su conexión' : x.estable ? 'Quieto: ya puedes capturar' : 'Moviéndose… espera a que se quede quieto'));
  }

  function punto(p, i) {
    const v = C.datos.vivo, x = v.activo && v.medidas[C.metrica], puede = x && x.estable && x.promedio_crudo != null && x.error !== 'ADC_SATURADO' && leerNumero(p.referencia) != null && !C.guardando, a = C.datos.ajustes.calibraciones[C.metrica], g = guia(C.metrica);
    const quedo = C.recta?.puntos[C.puntos.filter(o => o.crudo != null && leerNumero(o.referencia) != null).indexOf(p)];
    return h('li.punto', { 'data-clave': C.metrica + '-' + p.n, 'data-capturado': p.crudo != null },
      h('span.paso', { 'aria-hidden': 'true' }, p.crudo != null ? '✓' : i + 1),
      h('label', null, h('small', null, 'Valor de la ' + g.que + (a.unidad && C.metrica !== 'ph' ? ' (' + a.unidad + ')' : '')), h('input', { 'data-punto': p.n, value: p.referencia, inputmode: 'decimal', autocomplete: 'off', placeholder: 'Escribe el valor', 'aria-label': 'Valor de la ' + g.que + ' ' + (i + 1) })),
      h('span.quedo', null, p.crudo != null && [h('small', null, 'El sensor marcó'), h('b', null, M.number(p.crudo, a.unidad_cruda === 'mV' ? 0 : decimales(C.metrica)) + ' ' + a.unidad_cruda), quedo && h('small', null, 'Quedará en ' + valor(quedo.valor, C.metrica))]),
      h('span.acciones', null,
        h('button.pastilla' + (p.crudo == null ? '.principal' : ''), { disabled: !puede, onclick: () => { p.crudo = C.datos.vivo.medidas[C.metrica].promedio_crudo; C.listo = null; calcular(); } }, p.crudo == null ? 'Capturar' : 'Repetir'),
        C.puntos.length > 1 && h('button.quitar', { 'aria-label': 'Quitar ' + g.que + ' ' + (i + 1), title: 'Quitar', onclick: () => { C.puntos = C.puntos.filter(o => o !== p); calcular(); } }, '×')));
  }

  function resultado() {
    const r = C.recta;
    return h('section.resultado', null,
      C.aviso && h('p.error', { role: 'alert' }, C.aviso),
      C.listo && h('p.bien', { role: 'status' }, C.listo),
      r && r.advertencias.map(t => h('p.ojo', null, t)),
      r && h('p', null, r.valida ? 'Todo calza: la mayor diferencia es de ' + M.number(r.peor_diferencia, C.metrica === 'ph' ? 2 : 1) + '.' : 'Puedes guardarla, pero la medida seguirá como «sin calibrar».'),
      h('div.pastillas', null, h('button.pastilla.principal', { disabled: !r || !!C.guardando, onclick: () => mandar('/guardar', r.cuerpo, 'Listo: el nodo ya usa esta calibración y la recuerda aunque se apague.') }, C.guardando ? 'Guardando en el nodo…' : 'Guardar en el nodo')));
  }

  function anteriores() {
    const lista = C.datos.historial.filter(r => r.metrica === C.metrica), a = C.datos.ajustes.calibraciones[C.metrica], n = lista.length;
    if (!n && !a.id) return null;
    return h('details', { 'data-clave': 'anteriores-' + C.metrica }, h('summary', null, 'Calibraciones anteriores'),
      h('ul.anteriores', null,
        lista.slice(0, 8).map(r => h('li', null, h('span', null, h('b', null, fecha(r.guardada_en)), h('small', null, r.puntos.map(p => valor(p.referencia, C.metrica)).join(' · ') + (r.valida ? '' : ' · sin validar'))), r.vigente ? h('span.en-uso', null, 'En uso') : h('button.texto', { disabled: !!C.guardando, onclick: () => mandar('/restaurar', { metrica: C.metrica, id: r.id }, 'Listo: el nodo volvió a esa calibración.') }, 'Volver a esta'))),
        h('li', null, h('span', null, h('b', null, 'De fábrica'), h('small', null, 'Sin calibrar')), a.id ? h('button.texto', { disabled: !!C.guardando, onclick: () => mandar('/restaurar', { metrica: C.metrica }, 'Listo: el nodo volvió a los valores de fábrica.') }, 'Volver a esta') : h('span.en-uso', null, 'En uso'))));
  }

  function pintar() {
    if (!C) return;
    const cuerpo = [h('header', null, h('div', null, h('h2', { id: 'calibrador-titulo' }, 'Calibrar ' + C.q.nombre), h('p', null, 'Mientras calibras, sus mediciones no se guardan en el historial')), h('button.pastilla', { onclick: () => $('calibrador').close() }, 'Terminar'))];
    if (C.falla) cuerpo.push(h('p.error', { role: 'alert' }, C.falla));
    else if (!C.metrica) cuerpo.push(h('p', null, 'Hablando con el nodo…'));
    else {
      const cal = C.datos.ajustes.calibraciones, metricas = Object.keys(cal).sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)), a = cal[C.metrica], ultima = C.datos.historial.find(r => r.metrica === C.metrica && r.vigente);
      cuerpo.push(
        metricas.length > 1 && h('div.pastillas.medidas', { role: 'group', 'aria-label': 'Qué medida calibrar' }, metricas.map(m => h('button.pastilla', { 'aria-pressed': m === C.metrica ? 'true' : 'false', disabled: !!C.guardando, onclick: () => m !== C.metrica && elegir(m) }, M.label(m)))),
        h('p.situacion', null, !a.id ? 'Todavía no está calibrada: usa los valores de fábrica.' : (a.valida ? 'Calibrada' : 'Ajustada, sin validar') + (ultima ? ': ' + fecha(ultima.guardada_en) : '.')),
        enVivo(),
        C.sinPanel && h('p.error', { role: 'alert' }, 'Sin conexión con el panel. Reintentando…'),
        h('section.pasos', { 'data-clave': 'pasos-' + C.metrica }, h('p', null, guia(C.metrica).ayuda), h('ol', null, C.puntos.map(punto)),
          C.puntos.length < MAXIMO_PUNTOS && h('button.texto', { onclick: () => { C.puntos.push({ n: C.siguiente++, referencia: '', crudo: null }); pintar(); } }, '+ Agregar otra ' + guia(C.metrica).que)),
        resultado(), anteriores());
    }
    M.igualarHijos($('calibrador-cuerpo'), cuerpo.filter(Boolean));
  }

  $('calibrador').addEventListener('close', cerrar);
  $('calibrador').addEventListener('input', e => {
    const p = C?.puntos.find(o => String(o.n) === e.target.dataset.punto);
    if (!p) return;
    p.referencia = e.target.value;
    if (p.crudo != null) calcular();
    else pintar();
  });
  window.addEventListener('pagehide', () => { if ($('calibrador').open) cerrar(); });
  window.Calibrador = { abrir };
})();
