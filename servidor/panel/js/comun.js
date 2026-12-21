'use strict';
// Utilidades compartidas entre todas las pantallas del panel Microalgas v2.

(function () {
  const ZONA_HORARIA = 'America/Santiago';
  const NOMBRES_METRICA = {
    temperatura: 'Temperatura',
    ph: 'pH',
    conductividad: 'Conductividad',
    tds: 'TDS',
    salinidad: 'Salinidad',
    orp: 'ORP',
    gravedad_especifica: 'Gravedad específica',
    oxigeno_disuelto: 'Oxígeno disuelto',
  };
  const CONTEXTOS = {
    cultivo: 'En cultivo',
    prueba_en_seco: 'Prueba en seco',
    calibracion: 'Calibración',
    sin_definir: 'Sin definir',
  };
  const ESTADOS_SONDA = {
    en_agua: 'En agua',
    fuera_del_agua: 'Fuera del agua',
    enjuague: 'Enjuague',
    reposo: 'En reposo',
    error: 'Error sonda',
    sin_definir: 'Sin estado',
  };
  const CALIDADES = {
    valida: 'Válida',
    sin_calibrar: 'Sin calibrar',
    sospechosa: 'Sospechosa',
    invalida: 'Inválida',
  };
  const DECIMALES = { ph: 2, gravedad_especifica: 3, conductividad: 0, tds: 0, orp: 0 };

  function crear(etiqueta, clase, texto) {
    const el = document.createElement(etiqueta);
    if (clase) el.className = clase;
    if (texto !== undefined && texto !== null) el.textContent = String(texto);
    return el;
  }

  function svg(etiqueta, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', etiqueta);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    return el;
  }

  async function pedirJson(url, opciones) {
    const resp = await fetch(url, opciones);
    if (!resp.ok) {
      const cuerpo = await resp.json().catch(() => ({}));
      throw new Error(typeof cuerpo.detail === 'string' ? cuerpo.detail : 'Error en la solicitud');
    }
    return resp.json();
  }

  function formatearNumero(valor, metrica) {
    if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return '—';
    const dec = DECIMALES[metrica] ?? 1;
    return Number(valor).toLocaleString('es-CL', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  function formatearFecha(isoTexto) {
    if (!isoTexto) return '—';
    const f = new Date(isoTexto);
    return new Intl.DateTimeFormat('es-CL', {
      timeZone: ZONA_HORARIA,
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    }).format(f);
  }

  function textoEdad(seg) {
    if (seg === null || seg === undefined) return 'Sin lecturas';
    if (seg < 90) return `hace ${Math.max(0, Math.floor(seg))} s`;
    if (seg < 5400) return `hace ${Math.floor(seg / 60)} min`;
    if (seg < 172800) return `hace ${Math.floor(seg / 3600)} h`;
    return `hace ${Math.floor(seg / 86400)} d`;
  }

  function estadoNodo(nodo) {
    const intervalo = nodo.intervalo_esperado_seg || 60;
    const limite = Math.max(30, 3 * intervalo);
    const conn = nodo.ultima && nodo.ultima.estado_conexion;
    if (conn && conn.conectado === false) return { clase: 'sin-datos', texto: 'Desconectado' };
    if (!nodo.ultima || nodo.edad_segundos === null || nodo.edad_segundos === undefined) {
      return { clase: '', texto: 'Esperando señal' };
    }
    if (nodo.edad_segundos > limite) return { clase: 'sin-datos', texto: 'Sin datos' };
    if (nodo.edad_segundos > intervalo * 1.5 + 12) return { clase: 'atrasado', texto: 'Atrasado' };
    return { clase: 'ok', texto: 'Al día' };
  }

  function pintarCabecera(datos) {
    const punto = document.getElementById('punto-conexion');
    const texto = document.getElementById('texto-conexion');
    const sub = document.getElementById('subtitulo-modo');
    const aviso = document.getElementById('aviso-sistema');

    if (punto && texto) {
      punto.className = 'punto ok';
      const modo = datos.modo_servidor === 'central' ? 'Central (Atlas)' : `Gateway ${datos.gateway_id}`;
      const atlasTxt = datos.atlas_disponible ? 'Atlas OK' : 'Sin Atlas (local)';
      texto.textContent = `${modo} · ${atlasTxt}`;
    }
    if (sub && datos.modo_servidor === 'central') {
      sub.textContent = 'Vista global (todos los puntos en MongoDB Atlas)';
    }
    if (aviso) {
      const mensajes = [];
      if (datos.disco && datos.disco.nivel_disco && datos.disco.nivel_disco !== 'normal') {
        mensajes.push(`Disco en nivel ${datos.disco.nivel_disco} (${datos.disco.espacio_libre_gib} GiB libres). Retención local ajustada a ${datos.disco.dias_retencion_aplicados} días.`);
        aviso.className = datos.disco.nivel_disco === 'critico' ? 'aviso critico' : 'aviso';
      } else {
        aviso.className = 'aviso';
      }
      if (datos.modo_servidor === 'gateway' && datos.recolector && datos.recolector.estado === 'detenido') {
        mensajes.push('El recolector MQTT no reporta latido reciente. Revisar servicio microalgas-recolector.');
      }
      aviso.hidden = mensajes.length === 0;
      aviso.textContent = mensajes.join(' · ');
    }
  }

  function pintarErrorConexion(err) {
    const punto = document.getElementById('punto-conexion');
    const texto = document.getElementById('texto-conexion');
    if (punto) punto.className = 'punto sin-datos';
    if (texto) texto.textContent = err ? err.message : 'Sin conexión con la API';
  }

  window.Microalgas = {
    crear, svg, pedirJson, formatearNumero, formatearFecha, textoEdad,
    estadoNodo, pintarCabecera, pintarErrorConexion,
    nombreMetrica: (k) => NOMBRES_METRICA[k] || k,
    textoContexto: (k) => CONTEXTOS[k] || k || 'Sin definir',
    textoSonda: (k) => ESTADOS_SONDA[k] || k || 'Sin estado',
    textoCalidad: (k) => CALIDADES[k] || k || 'Sin calibrar',
    nombreNodo: (n) => n.alias || n.nodo || n._id,
  };
})();
