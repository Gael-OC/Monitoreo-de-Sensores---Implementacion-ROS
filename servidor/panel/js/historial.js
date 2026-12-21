'use strict';
// Pantalla "Historial": gráfico SVG sencillo, tabla de registros y descarga CSV.

(function () {
  const M = window.Microalgas;
  const selNodo = document.getElementById('sel-nodo');
  const selRango = document.getElementById('sel-rango');
  const selRes = document.getElementById('sel-resolucion');
  const selSensor = document.getElementById('sel-sensor');
  const btnConsultar = document.getElementById('btn-consultar');
  const btnCsv = document.getElementById('btn-csv');
  const titulo = document.getElementById('titulo-grafico');
  const grafico = document.getElementById('grafico-svg');
  const cabecera = document.getElementById('tabla-cabecera');
  const cuerpo = document.getElementById('tabla-cuerpo');

  function urlConsulta(base) {
    const [gateway, nodo] = (selNodo.value || ':').split(':');
    const horas = Number(selRango.value || 24);
    const fin = new Date();
    const inicio = new Date(fin.getTime() - horas * 3600 * 1000);
    const q = new URLSearchParams({
      gateway, nodo,
      inicio: inicio.toISOString(),
      fin: fin.toISOString(),
      resolucion: selRes.value,
      modo: 'resumen',
    });
    return `${base}?${q.toString()}`;
  }

  function dibujarGrafico(registros, sensor) {
    grafico.replaceChildren();
    const puntos = registros
      .map((r) => ({ ts: r.timestamp, v: r.mediciones && r.mediciones[sensor] ? r.mediciones[sensor].valor : null }))
      .filter((p) => p.v !== null && p.v !== undefined && Number.isFinite(p.v));
    titulo.textContent = `Evolución de ${M.nombreMetrica(sensor)} (${puntos.length} puntos)`;

    if (puntos.length === 0) {
      const txt = M.svg('text', { x: 450, y: 130, 'text-anchor': 'middle', fill: '#6c7c73', 'font-size': 15 });
      txt.textContent = 'Sin datos para este sensor en el rango seleccionado.';
      grafico.appendChild(txt);
      return;
    }
    const vals = puntos.map((p) => p.v);
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (min === max) { min -= 1; max += 1; }
    const padX = 52;
    const padY = 20;
    const ancho = 900 - padX - 20;
    const alto = 260 - padY * 2;

    const coords = puntos.map((p, i) => {
      const x = padX + (puntos.length === 1 ? ancho / 2 : (i / (puntos.length - 1)) * ancho);
      const y = padY + alto - ((p.v - min) / (max - min)) * alto;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    for (const frac of [0, 0.5, 1]) {
      const y = padY + alto - frac * alto;
      grafico.appendChild(M.svg('line', { x1: padX, y1: y, x2: 880, y2: y, stroke: '#d5e0da', 'stroke-width': 1 }));
      const et = M.svg('text', { x: 6, y: y + 4, fill: '#4c6257', 'font-size': 11 });
      et.textContent = M.formatearNumero(min + frac * (max - min), sensor);
      grafico.appendChild(et);
    }
    grafico.appendChild(M.svg('polyline', { fill: 'none', stroke: '#0e7c5b', 'stroke-width': 2.5, points: coords.join(' ') }));
  }

  function pintarTabla(registros) {
    const sensor = selSensor.value;
    cabecera.replaceChildren();
    const trCab = M.crear('tr');
    for (const t of ['Fecha (Chile)', 'Contexto', M.nombreMetrica(sensor), 'Muestras', 'Calidad']) {
      trCab.appendChild(M.crear('th', '', t));
    }
    cabecera.appendChild(trCab);

    cuerpo.replaceChildren();
    for (const r of [...registros].reverse().slice(0, 200)) {
      const m = (r.mediciones && r.mediciones[sensor]) || {};
      const s = (r.resumen && r.resumen[sensor]) || {};
      const tr = M.crear('tr');
      tr.append(
        M.crear('td', '', M.formatearFecha(r.timestamp)),
        M.crear('td', '', M.textoContexto(r.contexto)),
        M.crear('td', '', `${M.formatearNumero(m.valor, sensor)} ${m.unidad || ''}`.trim()),
        M.crear('td', '', s.conteo ?? r.total_muestras ?? 1),
        M.crear('td', '', M.textoCalidad(m.calidad || s.calidad)),
      );
      cuerpo.appendChild(tr);
    }
  }

  async function consultar() {
    if (!selNodo.value) return;
    try {
      const datos = await M.pedirJson(urlConsulta('/api/v1/historial'));
      M.pintarCabecera(datos);
      dibujarGrafico(datos.registros || [], selSensor.value);
      pintarTabla(datos.registros || []);
    } catch (err) {
      M.pintarErrorConexion(err);
    }
  }

  async function iniciar() {
    try {
      const datos = await M.pedirJson('/api/v1/nodos');
      M.pintarCabecera(datos);
      if (datos.modo_servidor === 'central') {
        selRes.querySelector('option[value="minuto"]').disabled = true;
      }
      selNodo.replaceChildren();
      for (const n of datos.nodos || []) {
        selNodo.add(new Option(`${M.nombreNodo(n)} (${n.gateway_id})`, `${n.gateway_id}:${n.nodo}`));
      }
      await consultar();
    } catch (err) {
      M.pintarErrorConexion(err);
    }
  }

  btnConsultar.addEventListener('click', consultar);
  selNodo.addEventListener('change', consultar);
  selRango.addEventListener('change', consultar);
  selRes.addEventListener('change', consultar);
  selSensor.addEventListener('change', consultar);
  btnCsv.addEventListener('click', () => {
    if (selNodo.value) window.location.href = urlConsulta('/api/v1/exportar.csv');
  });

  iniciar();
})();
