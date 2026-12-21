'use strict';
// Pantalla principal "En vivo": KPIs globales y tarjetas por cada nodo seleccionado.

(function () {
  const M = window.Microalgas;
  const kpis = document.getElementById('resumen-kpis');
  const grilla = document.getElementById('grilla-vivo');
  let ultimosDatos = null;

  const filtro = window.FiltroNodos.crearFiltro(() => {
    if (ultimosDatos) pintar(ultimosDatos);
  });

  function tarjetaKpi(titulo, valor) {
    const t = M.crear('div', 'kpi');
    t.append(M.crear('div', 'kpi-titulo', titulo), M.crear('div', 'kpi-valor', valor));
    return t;
  }

  function tarjetaNodo(nodo) {
    const est = M.estadoNodo(nodo);
    const card = M.crear('article', 'tarjeta');
    const cab = M.crear('div', 'tarjeta-cab');
    const tit = M.crear('div');
    tit.append(
      M.crear('h3', 'tarjeta-titulo', M.nombreNodo(nodo)),
      M.crear('div', 'tarjeta-sub', `${nodo.ubicacion || 'Sin zona'} · ${nodo.gateway_id} · ${nodo.nodo}`),
    );
    cab.append(tit, M.crear('span', `insignia ${est.clase}`, est.texto));
    card.appendChild(cab);

    const meds = (nodo.ultima && nodo.ultima.mediciones) || {};
    const contM = M.crear('div', 'metricas');
    const claves = Object.keys(meds);
    if (claves.length === 0) {
      card.appendChild(M.crear('div', 'tarjeta-sub', 'Todavía sin lecturas registradas.'));
    } else {
      for (const k of claves) {
        const m = meds[k];
        const caja = M.crear('div', 'metrica');
        caja.appendChild(M.crear('div', 'metrica-nombre', M.nombreMetrica(k)));
        const val = M.crear('div', 'metrica-valor', M.formatearNumero(m.valor, k));
        if (m.unidad) val.appendChild(M.crear('span', 'metrica-unidad', m.unidad));
        caja.appendChild(val);
        if (m.error) {
          caja.appendChild(M.crear('div', 'metrica-nota error', `Error: ${m.error}`));
        } else if (m.calidad && m.calidad !== 'valida') {
          caja.appendChild(M.crear('div', 'metrica-nota', M.textoCalidad(m.calidad)));
        }
        contM.appendChild(caja);
      }
      card.appendChild(contM);
    }

    const pie = M.crear('div', 'meta-pie');
    pie.appendChild(M.crear('span', '', M.textoContexto(nodo.contexto)));
    if (nodo.ultima && nodo.ultima.estado_sonda) {
      pie.appendChild(M.crear('span', '', `Sonda: ${M.textoSonda(nodo.ultima.estado_sonda)}`));
    }
    pie.appendChild(M.crear('span', '', M.textoEdad(nodo.edad_segundos)));
    const diag = (nodo.ultima && nodo.ultima.diagnostico) || {};
    const conn = (nodo.ultima && nodo.ultima.estado_conexion) || {};
    const rssi = conn.rssi_dbm ?? diag.rssi_dbm;
    const cola = conn.cola_pendiente ?? diag.cola_pendiente;
    if (rssi !== undefined && rssi !== null) pie.appendChild(M.crear('span', '', `Wi-Fi ${rssi} dBm`));
    if (cola !== undefined && cola !== null && cola > 0) pie.appendChild(M.crear('span', '', `Cola: ${cola} h`));
    card.appendChild(pie);
    return card;
  }

  function pintar(datos) {
    M.pintarCabecera(datos);
    const visibles = filtro.aplicar(datos.nodos || []);
    const alDia = visibles.filter((n) => M.estadoNodo(n).clase === 'ok').length;
    const sinSenal = visibles.filter((n) => M.estadoNodo(n).clase === 'sin-datos').length;

    kpis.replaceChildren(
      tarjetaKpi('Nodos visibles', `${visibles.length} / ${(datos.nodos || []).length}`),
      tarjetaKpi('Al día', alDia),
      tarjetaKpi('Sin señal / desconectados', sinSenal),
      tarjetaKpi('Horas pendientes Atlas', datos.pendientes_atlas ?? 0),
    );

    grilla.replaceChildren();
    if (visibles.length === 0) {
      grilla.appendChild(M.crear('div', 'vacio', 'No hay nodos que coincidan con el filtro actual.'));
      return;
    }
    for (const nodo of visibles) grilla.appendChild(tarjetaNodo(nodo));
  }

  async function actualizar() {
    try {
      ultimosDatos = await M.pedirJson('/api/v1/nodos');
      pintar(ultimosDatos);
    } catch (err) {
      M.pintarErrorConexion(err);
    }
  }

  actualizar();
  setInterval(actualizar, 10000);
})();
