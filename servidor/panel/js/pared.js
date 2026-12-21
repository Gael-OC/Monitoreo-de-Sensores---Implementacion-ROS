'use strict';
// Modo pared / kiosko para monitor portátil en Raspberry Pi o pantalla TV.

(function () {
  const M = window.Microalgas;
  const grilla = document.getElementById('grilla-pared');
  const reloj = document.getElementById('reloj-pared');

  function actualizarReloj() {
    reloj.textContent = new Intl.DateTimeFormat('es-CL', {
      timeZone: 'America/Santiago',
      weekday: 'short', day: '2-digit', month: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).format(new Date());
  }

  async function actualizar() {
    try {
      const datos = await M.pedirJson('/api/v1/nodos');
      M.pintarCabecera(datos);
      grilla.replaceChildren();
      const nodos = datos.nodos || [];
      if (nodos.length === 0) {
        grilla.appendChild(M.crear('div', 'vacio', 'Esperando datos de los sensores…'));
        return;
      }
      for (const n of nodos) {
        const est = M.estadoNodo(n);
        const card = M.crear('article', 'tarjeta');
        const cab = M.crear('div', 'tarjeta-cab');
        const tit = M.crear('div');
        tit.append(
          M.crear('h2', 'tarjeta-titulo', M.nombreNodo(n)),
          M.crear('div', 'tarjeta-sub', `${n.ubicacion || n.gateway_id} · ${M.textoEdad(n.edad_segundos)}`),
        );
        cab.append(tit, M.crear('span', `insignia ${est.clase}`, est.texto));
        card.appendChild(cab);

        const meds = (n.ultima && n.ultima.mediciones) || {};
        const cont = M.crear('div', 'metricas');
        for (const k of ['ph', 'temperatura', 'conductividad', 'orp']) {
          if (!meds[k]) continue;
          const m = meds[k];
          const box = M.crear('div', 'metrica');
          box.appendChild(M.crear('div', 'metrica-nombre', M.nombreMetrica(k)));
          const val = M.crear('div', 'metrica-valor', M.formatearNumero(m.valor, k));
          if (m.unidad) val.appendChild(M.crear('span', 'metrica-unidad', m.unidad));
          box.appendChild(val);
          cont.appendChild(box);
        }
        card.appendChild(cont);
        grilla.appendChild(card);
      }
    } catch (err) {
      M.pintarErrorConexion(err);
    }
  }

  actualizarReloj();
  actualizar();
  setInterval(actualizarReloj, 1000);
  setInterval(actualizar, 10000);
})();
