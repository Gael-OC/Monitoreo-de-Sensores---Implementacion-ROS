'use strict';
// Utilidades compartidas por el panel y el modo pared.
// Todo es solo presentación conectada a la API v2 en español (/api/v1/nodos, /api/v1/historial).
(function () {
  const TZ = 'America/Santiago';
  const POLL_SECONDS = 10;
  const DEFAULT_INTERVAL = 60;
  const NAMES = {
    temperatura: 'Temperatura',
    ph: 'pH',
    conductividad: 'Conductividad',
    tds: 'TDS',
    salinidad: 'Salinidad',
    orp: 'ORP',
    gravedad_especifica: 'Gravedad específica',
    oxigeno: 'Oxígeno disuelto',
  };
  const SHORT = {
    temperatura: 'temp',
    ph: 'ph',
    conductividad: 'ec',
    tds: 'tds',
    salinidad: 'sal',
    orp: 'orp',
    gravedad_especifica: 'sg',
    oxigeno: 'o2',
  };
  const CONTEXTOS = {
    prueba_en_seco: 'Prueba en seco',
    cultivo: 'En cultivo',
    calibracion: 'Calibración',
    sin_definir: 'Sin definir',
  };
  const STATES = { ok: 'Recibiendo', late: 'Atrasado', stale: 'Sin datos recientes', waiting: 'Esperando señal' };
  const SHOWN = ['temperatura', 'ph', 'conductividad', 'salinidad', 'orp'];
  const DECIMALS = { ph: 2, gravedad_especifica: 3, conductividad: 0, tds: 0, orp: 0 };

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svg(tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    return node;
  }

  // Cuando se instala una versión nueva, las pantallas abiertas se recargan solas. Se espera a verla dos
  // veces seguidas para no recargar a mitad del cambio.
  let versionInicial = null, versionVista = null, versionNueva = false;
  function revisarVersion(version) {
    if (!version) return;
    versionInicial = versionInicial || version;
    versionNueva = version !== versionInicial && version === versionVista;
    versionVista = version;
  }
  function recargarSiCambio(puede) { if (versionNueva && puede()) location.reload(); }

  async function json(url, options) {
    const response = await fetch(url, options);
    revisarVersion(response.headers.get('X-Version-Panel'));
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw Error(typeof detail.detail === 'string' ? detail.detail : 'No se pudo completar la solicitud');
    }
    return response.json();
  }

  function number(value, digits) {
    return Number(value).toLocaleString('es-CL', { minimumFractionDigits: digits ?? 0, maximumFractionDigits: digits ?? 2 });
  }

  function decimals(key) { return DECIMALS[key] ?? 1; }
  function label(key) { return NAMES[key] || key; }
  function short(key) { return SHORT[key] || key; }
  function esInvalida(m) { return !m || m.calidad === 'invalida' || m.valor == null; }
  function readings(mediciones) {
    return Object.entries(mediciones || {})
      .filter(([k]) => SHOWN.includes(k))
      .sort((a, b) => SHOWN.indexOf(a[0]) - SHOWN.indexOf(b[0]));
  }
  function context(value) { return CONTEXTOS[value] || value || 'Sin contexto'; }
  function name(device) { return device.alias || device.nodo; }

  function ageText(seconds) {
    if (seconds < 90) return Math.max(0, Math.floor(seconds)) + ' s';
    if (seconds < 5400) return Math.floor(seconds / 60) + ' min';
    if (seconds < 172800) return Math.floor(seconds / 3600) + ' h';
    return Math.floor(seconds / 86400) + ' días';
  }

  function status(device, elapsed) {
    const interval = device.intervalo_esperado_seg || DEFAULT_INTERVAL;
    const limit = Math.max(30, 3 * interval);
    if (!device.ultima || device.edad_segundos == null) return { state: 'waiting', age: null, interval, limit };
    const age = device.edad_segundos + elapsed;
    let state = 'ok';
    if (age > limit) state = 'stale';
    else if (age > interval * 1.5 + POLL_SECONDS + 2) state = 'late';
    return { state, age, interval, limit };
  }

  function counts(list) {
    const result = { ok: 0, late: 0, stale: 0, waiting: 0 };
    for (const item of list) result[item.state]++;
    return result;
  }

  function central(data) {
    if (data.modo_servidor === 'central') {
      return data.atlas_disponible
        ? { state: 'online', text: 'Modo central · MongoDB Atlas', title: 'Consultando resúmenes horarios y última lectura desde Atlas' }
        : { state: 'local', text: 'Atlas sin conexión temporalmente', title: 'Reintentando lectura desde MongoDB Atlas' };
    }
    const pending = data.pendientes_atlas || 0;
    if (!data.atlas_disponible) {
      return { state: 'local', text: 'Central sin conexión · copia local', title: pending + ' envíos pendientes hacia Atlas' };
    }
    if (pending > 0) {
      return { state: 'online', text: 'Central en línea · ' + pending + ' en curso', title: pending + ' horas abiertas o pendientes por subir' };
    }
    return { state: 'online', text: 'Central al día', title: 'Sin envíos pendientes hacia Atlas' };
  }

  function reducedMotion() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  // ---------- Construir y actualizar la pantalla ----------
  // h('button.pastilla', { onclick }, 'Texto') crea un elemento; con prefijo «svg:» lo crea en SVG.
  // Los estilos calculados van por CSSOM: la CSP del servidor no permite atributos style.
  // `valor` y `marcado` son lo que contiene un campo ahora mismo, no su valor inicial.
  // `dibujo` y `cerro` los pintan dibujos.js y cerro.js; el ancho y el alto de un lienzo son suyos.
  const PROPIAS = ['onclick', 'oninput', 'onchange', 'onsubmit', 'onpointerdown', 'onpointermove', 'onpointerleave', 'dibujo', 'cerro', 'valor', 'marcado'];
  function llenar(nodo, nuevo) {
    if (nuevo.valor !== undefined && nodo.value !== nuevo.valor) nodo.value = nuevo.valor;
    if (nuevo.marcado !== undefined) nodo.checked = nuevo.marcado;
  }
  function h(tipo, atributos, ...hijos) {
    const enSvg = tipo.startsWith('svg:'), [etiqueta, ...clases] = (enSvg ? tipo.slice(4) : tipo).split('.');
    const nodo = enSvg ? document.createElementNS('http://www.w3.org/2000/svg', etiqueta) : document.createElement(etiqueta);
    if (clases.length) nodo.setAttribute('class', clases.join(' '));
    if (etiqueta === 'button') nodo.type = 'button';
    for (const [clave, valor] of Object.entries(atributos || {})) {
      if (PROPIAS.includes(clave)) { nodo[clave] = valor; continue; }
      if (valor == null || valor === false) continue;
      if (clave === 'estilo') for (const [k, v] of Object.entries(valor)) nodo.style.setProperty(k, v);
      else nodo.setAttribute(clave, valor === true ? '' : valor);
    }
    nodo.append(...hijos.flat(Infinity).filter(x => x != null && x !== false));
    llenar(nodo, nodo);
    return nodo;
  }

  // Deja `viejo` igual a `nuevo` tocando solo lo que cambió: no se pierden el foco ni la animación.
  function igualar(viejo, nuevo) {
    if (viejo.nodeName !== nuevo.nodeName || !viejo.dibujo !== !nuevo.dibujo || (viejo.dataset?.clave || '') !== (nuevo.dataset?.clave || '')) { viejo.replaceWith(nuevo); return; }
    if (viejo.nodeType === Node.TEXT_NODE) { if (viejo.data !== nuevo.data) viejo.data = nuevo.data; return; }
    for (const { name, value } of [...nuevo.attributes]) if (name !== 'style' && viejo.getAttribute(name) !== value) viejo.setAttribute(name, value);
    for (const { name } of [...viejo.attributes]) if (name !== 'style' && name !== 'open' && !(viejo.cerro && (name === 'width' || name === 'height')) && !nuevo.hasAttribute(name)) viejo.removeAttribute(name);
    if (viejo.style.cssText !== nuevo.style.cssText) viejo.style.cssText = nuevo.style.cssText;
    for (const propia of PROPIAS) viejo[propia] = nuevo[propia];
    if (nuevo.dibujo) return;
    igualarHijos(viejo, [...nuevo.childNodes]);
    llenar(viejo, nuevo);
  }

  // Los hijos con data-clave se reconocen por ella: al quitar uno, los demás no se vuelven a animar.
  function igualarHijos(caja, nuevos) {
    const claveDe = n => n?.dataset?.clave, buscadas = new Set(nuevos.map(claveDe).filter(Boolean));
    nuevos.forEach((n, i) => {
      let v = caja.childNodes[i];
      while (v && claveDe(v) && !buscadas.has(claveDe(v))) { v.remove(); v = caja.childNodes[i]; }
      const clave = claveDe(n);
      if (clave && claveDe(v) !== clave) {
        const mismo = [...caja.childNodes].slice(i).find(x => claveDe(x) === clave);
        if (mismo || v) caja.insertBefore(mismo || n, v);
        else caja.append(n);
        if (mismo) igualar(mismo, n);
      } else if (v) igualar(v, n);
      else caja.append(n);
    });
    while (caja.childNodes.length > nuevos.length) caja.lastChild.remove();
  }

  // Número corto y estable de cada nodo: el que ya trae su nombre («Tótem 02» es 02) o el primero libre.
  function numerar(devices) {
    const propio = d => Number(/\d+/.exec(d.alias && d.alias !== d.nodo ? d.alias : '')?.[0]) || 0, usados = new Map();
    for (const d of devices) { const n = propio(d); if (n > 0 && n < 100) usados.set(n, (usados.get(n) || 0) + 1); }
    const ocupados = new Set();
    for (const d of devices) { const n = propio(d); d.num = usados.get(n) === 1 ? n : 0; d.numeroPropio = d.num > 0; if (d.num) ocupados.add(d.num); }
    let libre = 1;
    for (const d of devices) if (!d.num) { while (ocupados.has(libre)) libre++; d.num = libre; ocupados.add(libre); }
    return devices.sort((a, b) => a.num - b.num);
  }

  // Lo que escribe una persona, con coma o con punto. En las medidas de números grandes (`miles`), «1.413» es
  // mil cuatrocientos trece y no uno coma cuatro.
  function leerNumero(texto, miles) {
    let t = String(texto ?? '').trim().replace(/\s/g, '').replace('−', '-');
    if (miles && /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
    t = t.replace(',', '.');
    return t && Number.isFinite(Number(t)) ? Number(t) : null;
  }

  // Un aviso breve abajo, que se va solo o con «Entendido». Sin texto, solo quita el que haya.
  let cierre = null;
  function avisar(texto) {
    document.getElementById('aviso')?.remove();
    clearTimeout(cierre);
    if (!texto) return;
    const cerrar = () => document.getElementById('aviso')?.remove();
    document.body.append(h('p.aviso-breve', { id: 'aviso', role: 'status' }, h('span', null, texto), h('button', { onclick: cerrar }, 'Entendido')));
    cierre = setTimeout(cerrar, 9000);
  }

  // Copia un texto. Sin HTTPS el navegador no ofrece el portapapeles: se usa el camino antiguo.
  async function copiar(texto) {
    try { await navigator.clipboard.writeText(texto); return true; } catch (e) { /* Se intenta abajo */ }
    const caja = h('textarea.solo-lector', { readonly: true });
    caja.value = texto;
    (document.querySelector('dialog[open]') || document.body).append(caja);
    caja.select();
    let bien = false;
    try { bien = document.execCommand('copy'); } catch (e) { /* No se puede */ }
    caja.remove();
    return bien;
  }

  // Salvapantallas: si nadie toca nada por un rato, el panel pasa solo al modo pared.
  const MINUTOS_REPOSO = 3;
  function reposo(puede) {
    let ultimo = Date.now();
    const vivo = () => { ultimo = Date.now(); };
    for (const evento of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']) window.addEventListener(evento, vivo, { passive: true, capture: true });
    document.addEventListener('visibilitychange', vivo);
    setInterval(() => {
      const quieto = Date.now() - ultimo >= MINUTOS_REPOSO * 60000;
      if (quieto && !document.hidden && window.innerWidth >= 820 && !document.querySelector('dialog[open]') && puede()) location.href = '/pared';
    }, 5000);
  }

  window.Monitor = {
    TZ, POLL_SECONDS, STATES, el, svg, json, number, decimals, label, short, esInvalida, readings, context, name,
    ageText, status, counts, reducedMotion, central, h, igualar, igualarHijos, numerar, leerNumero, avisar, copiar, reposo, recargarSiCambio,
  };
})();
