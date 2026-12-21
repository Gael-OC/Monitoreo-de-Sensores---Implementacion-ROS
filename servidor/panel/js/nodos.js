'use strict';
// Pantalla "Nodos": edición de alias, zona, contexto, intervalo y órdenes de sonda.

(function () {
  const M = window.Microalgas;
  const lista = document.getElementById('lista-nodos');
  let datosActuales = null;
  let editando = false;

  const filtro = window.FiltroNodos.crearFiltro(() => {
    if (datosActuales && !editando) pintar(datosActuales);
  });

  function crearCampo(texto, control) {
    const label = M.crear('label', '', texto);
    label.appendChild(control);
    return label;
  }

  function tarjetaConfig(nodo, modoServidor, gatewayLocal) {
    const est = M.estadoNodo(nodo);
    const card = M.crear('article', 'tarjeta');
    const cab = M.crear('div', 'tarjeta-cab');
    const tit = M.crear('div');
    tit.append(
      M.crear('h3', 'tarjeta-titulo', M.nombreNodo(nodo)),
      M.crear('div', 'tarjeta-sub', `${nodo.gateway_id} · ${nodo.nodo} · ${nodo.tipo || 'analogico'}`),
    );
    cab.append(tit, M.crear('span', `insignia ${est.clase}`, est.texto));
    card.appendChild(cab);

    const form = M.crear('div', 'formulario-nodo');
    const inAlias = M.crear('input', 'campo');
    inAlias.value = nodo.alias || nodo.nodo;
    const inZona = M.crear('input', 'campo');
    inZona.value = nodo.ubicacion || '';
    const selCtx = M.crear('select', 'campo');
    for (const [k, v] of [['cultivo', 'En cultivo'], ['prueba_en_seco', 'Prueba en seco'], ['calibracion', 'Calibración'], ['sin_definir', 'Sin definir']]) {
      selCtx.add(new Option(v, k));
    }
    selCtx.value = nodo.contexto || 'prueba_en_seco';
    const inInt = M.crear('input', 'campo');
    inInt.type = 'number';
    inInt.min = '5';
    inInt.max = '86400';
    inInt.value = String(nodo.intervalo_esperado_seg || 60);

    for (const el of [inAlias, inZona, selCtx, inInt]) {
      el.addEventListener('focus', () => { editando = true; });
      el.addEventListener('blur', () => { editando = false; });
    }

    form.append(
      crearCampo('Nombre / Estanque', inAlias),
      crearCampo('Ubicación / Zona', inZona),
      crearCampo('Contexto', selCtx),
      crearCampo('Intervalo esperado (s)', inInt),
    );
    card.appendChild(form);

    const nota = M.crear('div', 'tarjeta-sub', '');
    const acciones = M.crear('div', 'acciones-nodo');
    const btnGuardar = M.crear('button', 'primario', 'Guardar');
    btnGuardar.type = 'button';
    btnGuardar.addEventListener('click', async () => {
      try {
        await M.pedirJson(`/api/v1/nodos/${encodeURIComponent(nodo.gateway_id)}/${encodeURIComponent(nodo.nodo)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            alias: inAlias.value.trim(),
            ubicacion: inZona.value.trim(),
            contexto: selCtx.value,
            intervalo_esperado_seg: Number(inInt.value) || 60,
          }),
        });
        nota.textContent = 'Cambios guardados.';
        editando = false;
        cargar();
      } catch (err) {
        nota.textContent = err.message;
      }
    });
    acciones.appendChild(btnGuardar);

    if (modoServidor === 'gateway' && nodo.gateway_id === gatewayLocal) {
      for (const [accion, etiqueta] of [['medir_ahora', 'Medir ahora'], ['subir_sonda', 'Subir sonda'], ['pausar', 'Pausar']]) {
        const b = M.crear('button', '', etiqueta);
        b.type = 'button';
        b.addEventListener('click', async () => {
          try {
            await M.pedirJson(`/api/v1/nodos/${encodeURIComponent(nodo.gateway_id)}/${encodeURIComponent(nodo.nodo)}/orden`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ accion }),
            });
            nota.textContent = `Orden "${etiqueta}" enviada.`;
          } catch (err) {
            nota.textContent = err.message;
          }
        });
        acciones.appendChild(b);
      }
    }

    card.append(acciones, nota);
    return card;
  }

  function pintar(datos) {
    M.pintarCabecera(datos);
    const visibles = filtro.aplicar(datos.nodos || []);
    lista.replaceChildren();
    if (visibles.length === 0) {
      lista.appendChild(M.crear('div', 'vacio', 'Sin nodos registrados para el filtro actual.'));
      return;
    }
    for (const nodo of visibles) {
      lista.appendChild(tarjetaConfig(nodo, datos.modo_servidor, datos.gateway_id));
    }
  }

  async function cargar() {
    try {
      datosActuales = await M.pedirJson('/api/v1/nodos');
      if (!editando) pintar(datosActuales);
    } catch (err) {
      M.pintarErrorConexion(err);
    }
  }

  cargar();
  setInterval(cargar, 15000);
})();
