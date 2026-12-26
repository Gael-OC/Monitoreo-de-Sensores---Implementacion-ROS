'use strict';
// Historial: hasta cuatro nodos en 7 días, 30 días o las fechas que se elijan. Cuenta lo que pasó en palabras,
// dibuja un cerro por nodo y medida, y baja todo en una sola planilla.
(function () {
  const M = window.Monitor, D = window.Datos, A = window.Dibujos, { h } = M;
  const HORA = 3600000, DIA = 24 * HORA, TROZO = 30 * DIA, LARGO_MAXIMO = 92;
  const OTRAS = [['conductividad', 'Conductividad'], ['salinidad', 'Salinidad'], ['tds', 'Sólidos disueltos'], ['orp', 'Potencial redox'], ['oxigeno', 'Oxígeno disuelto'], ['gravedad_especifica', 'Gravedad específica']];
  const COLOR = { lejos: '#ff9c60', tarde: '#e2c044', ok: '#55be82', sin: '#bdc7c1' };

  // ---------- Fechas: siempre días completos de Chile ----------
  const hoy = () => D.claveDia(Date.now());
  const sumar = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const entre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DIA);
  function periodo() {
    const { E } = window.Panel;
    if (E.periodo === 'fechas') return { a: E.inicio, b: E.fin, n: entre(E.inicio, E.fin) + 1 };
    const n = Number(E.periodo), b = sumar(hoy(), -n * E.atras);
    return { a: sumar(b, 1 - n), b, n };
  }
  const instantes = p => ({ inicio: D.medianoche(p.a), fin: Math.min(D.medianoche(sumar(p.b, 1)), (Math.floor(Date.now() / HORA) + 1) * HORA) });
  const enDia = (dia, f) => f.format(D.medianoche(dia) + 12 * HORA);
  function decirFechas({ a, b }) {
    if (a === b) return 'El ' + enDia(a, D.diaYMes);
    const mismoMes = a.slice(0, 7) === b.slice(0, 7);
    return 'Del ' + (mismoMes ? Number(a.slice(8)) : enDia(a, D.diaYMes)) + ' al ' + enDia(b, D.diaYMes);
  }

  // ---------- Consulta ----------
  // Lo ya traído se guarda por nodo y periodo; un periodo que incluye hoy se renueva cada dos minutos.
  const guardado = new Map();
  let ultimo = null; // Lo último que se alcanzó a mostrar: queda a la vista mientras llega lo nuevo.
  const claveDe = (q, p) => [q.clave, p.a, p.b].join('|');
  async function traer(q, p) {
    const clave = claveDe(q, p), previo = guardado.get(clave), { inicio, fin } = instantes(p);
    guardado.set(clave, { ...previo, pidiendo: true });
    try {
      const partes = [];
      for (let t = inicio; t < fin; t += TROZO) partes.push(...(await D.pedirHistorial(q, t, Math.min(fin, t + TROZO), 'hora')).registros);
      guardado.set(clave, { registros: partes, hasta: p.b === hoy() ? Date.now() + 120000 : Infinity });
    } catch (e) { guardado.set(clave, { registros: previo?.registros, fallo: e instanceof TypeError ? 'No se pudieron traer los datos. Reintentando…' : e.message + '.', hasta: Date.now() + 15000 }); }
    if (guardado.size > 40) guardado.delete(guardado.keys().next().value);
    window.Panel.pintar();
  }
  function pedir(qs, p) { for (const q of qs) { const g = guardado.get(claveDe(q, p)); if (!g || (!g.pidiendo && g.hasta < Date.now())) traer(q, p); } }

  // ---------- De los registros a lo que se cuenta ----------
  // Las horas de una medida. Las pruebas en seco y las calibraciones no cuentan, salvo que sea lo único que hay.
  function horasDe(registros, medida) {
    const filas = new Map(), cultivo = registros.some(r => D.comparable(r.contexto));
    for (const r of registros) {
      const m = r.mediciones?.[medida];
      if (!m || M.esInvalida(m) || m.calidad === 'sospechosa' || (cultivo && !D.comparable(r.contexto))) continue;
      const t = Math.floor(Date.parse(r.timestamp) / HORA) * HORA, n = r.total_muestras || 1, f = filas.get(t) || { t, suma: 0, n: 0 };
      f.suma += m.valor * n;
      f.n += n;
      filas.set(t, f);
    }
    return [...filas.values()].map(f => ({ t: f.t, v: f.suma / f.n, n: f.n })).sort((a, b) => a.t - b.t);
  }
  const fuera = (v, r) => r ? (v > r[1] ? 'alto' : v < r[0] ? 'bajo' : null) : null;
  // Un punto cada tantas horas, según lo largo del periodo. Si en ese rato algo se salió del rango, el punto
  // muestra lo que más se salió: un promedio lo escondería.
  function serieDe(horas, p, r) {
    const { inicio, fin } = instantes(p), paso = p.n <= 3 ? 1 : p.n <= 10 ? 3 : 24, n = Math.max(2, Math.ceil((fin - inicio) / (paso * HORA))), cajas = Array.from({ length: n }, () => []);
    for (const x of horas) cajas[Math.min(n - 1, Math.floor((x.t - inicio) / (paso * HORA)))]?.push(x);
    const lejania = x => Math.max(x.v - r[1], r[0] - x.v);
    return cajas.map(c => {
      if (!c.length) return null;
      const malos = r ? c.filter(x => fuera(x.v, r)) : [];
      if (malos.length) return malos.reduce((a, b) => lejania(b) > lejania(a) ? b : a).v;
      return c.reduce((a, x) => a + x.v * x.n, 0) / c.reduce((a, x) => a + x.n, 0);
    });
  }
  function resumen(horas) {
    if (!horas.length) return null;
    const v = horas.map(x => x.v);
    return { min: Math.min(...v), max: Math.max(...v), media: horas.reduce((a, x) => a + x.v * x.n, 0) / horas.reduce((a, x) => a + x.n, 0) };
  }
  const rato = n => n >= 72 ? Math.round(n / 24) + ' días' : D.contar(n, 'hora', 'horas');

  // En qué días pasó: «hoy desde las 12:00», «el 22 y hoy» o «en 5 días distintos».
  function enQueDias(malas) {
    const dias = [...new Set(malas.map(x => D.claveDia(x.t)))], nombre = d => d === hoy() ? 'hoy' : 'el ' + Number(d.slice(8));
    if (dias.length > 3) return 'en ' + dias.length + ' días distintos';
    if (dias.length === 1) return (dias[0] === hoy() ? 'hoy' : 'el ' + enDia(dias[0], D.diaYMes)) + (malas.length < 24 ? ', desde las ' + D.enPunto(malas[0].t) : '');
    return D.juntar(dias.map(nombre));
  }

  function analizar(q, registros, p) {
    const x = { q, ph: horasDe(registros, 'ph'), temp: horasDe(registros, 'temperatura'), malas: {}, faltan: 0, vacio: !registros.length };
    for (const c of ['ph', 'temp']) for (const como of ['alto', 'bajo']) { const m = x[c].filter(y => fuera(y.v, q.rangos[c]) === como); if (m.length) x.malas[c + como] = { c, como, horas: m }; }
    // Un hueco se cuenta desde su primera medición: antes, quizás el nodo no existía.
    if (registros.length) {
      const con = new Set(registros.map(r => Math.floor(Date.parse(r.timestamp) / HORA))), fin = Math.floor(instantes(p).fin / HORA) - (p.b === hoy() ? 1 : 0);
      x.faltan = Math.max(0, fin - Math.min(...con) - [...con].filter(t => t < fin).length);
    }
    x.sinRango = !q.rangos.ph && !q.rangos.temp;
    x.pruebas = registros.some(r => D.comparable(r.contexto)) ? registros.filter(r => !D.comparable(r.contexto)).length : 0;
    return x;
  }
  function nota(x) {
    const peor = Object.values(x.malas).sort((a, b) => b.horas.length - a.horas.length)[0];
    if (x.vacio) return ['Sin datos', 'sin'];
    if (peor) return [D.alLado(peor.c, peor.como) + ' ' + rato(peor.horas.length), 'lejos'];
    if (!x.ph.length) return ['No midió el pH', 'tarde'];
    if (x.faltan > 2) return ['Sin datos ' + rato(x.faltan), 'sin'];
    return [x.sinRango ? 'Sin rango escrito' : 'En su rango', 'ok'];
  }
  function contar(xs) {
    const notas = [], sanos = [];
    for (const x of xs) {
      const { q } = x, malas = Object.values(x.malas).sort((a, b) => b.horas.length - a.horas.length);
      if (x.vacio) { notas.push(['sin', q.nombre + ' no tiene datos en estas fechas.']); continue; }
      for (const m of malas) {
        const que = (m.c === 'ph' ? 'el pH' : 'la temperatura') + (m.como === 'alto' ? ' sobre ' : ' bajo ') + D.cifra(m.c, q.rangos[m.c][m.como === 'alto' ? 1 : 0]) + D.UNIDAD[m.c], parte = m.horas.length / x[m.c].length;
        notas.push(['lejos', m.horas.length >= 24 && parte > 0.9 ? q.nombre + ' tuvo ' + que + (parte === 1 ? '' : ' casi') + ' todo el tiempo.' : q.nombre + ' pasó ' + rato(m.horas.length) + ' con ' + que + ': ' + enQueDias(m.horas) + '.']);
      }
      if (x.faltan > 2) notas.push(['sin', q.nombre + ' no envió datos durante ' + rato(x.faltan) + '.']);
      if (!malas.length && !x.sinRango) sanos.push(q);
    }
    if (sanos.length) notas.push(['ok', sanos.length === xs.length ? (xs.length === 1 ? sanos[0].nombre + ' estuvo siempre en su rango.' : 'Todos estuvieron siempre en su rango.') : sanos.length === 1 ? sanos[0].nombre + ' estuvo siempre en su rango.' : 'Los demás estuvieron siempre en su rango.']);
    const sinRango = xs.filter(x => x.sinRango && !x.vacio).map(x => x.q), pruebas = xs.reduce((a, x) => a + x.pruebas, 0);
    if (sinRango.length) notas.push(['sin', 'Escribe el rango sano de ' + (sinRango.length === 1 ? sinRango[0].nombre : 'cada cultivo') + ' y aquí verás cuándo se salió. ', sinRango[0]]);
    if (pruebas) notas.push(['sin', 'No cuentan ' + rato(pruebas) + ' de pruebas o calibraciones.']);
    return notas;
  }

  // ---------- Descarga ----------
  let O = null; // Las opciones de la descarga, mientras la ventana está abierta.
  const USOS = [['', 'Todos'], ['cultivo', 'Solo en cultivo'], ['prueba_en_seco', 'Solo prueba en seco'], ['calibracion', 'Solo calibración']];
  function direccion(qs, p, { paso = 'hora', modo = 'resumen', uso = '' } = {}) {
    const { inicio, fin } = instantes(p), q = new URLSearchParams({ nodos: qs.map(x => x.clave).join(','), inicio: new Date(inicio).toISOString(), fin: new Date(fin).toISOString(), resolucion: paso, modo, formato: 'excel' });
    if (uso) q.set('contexto', uso);
    return '/api/v1/exportar.csv?' + q;
  }
  const bajando = () => M.avisar('Bajando la planilla. Se abre con Excel o con cualquier programa parecido.');
  const ventana = h('dialog', { id: 'opciones-descarga', 'aria-labelledby': 'opciones-titulo' });
  document.body.append(ventana);
  ventana.addEventListener('close', () => { O = null; ventana.replaceChildren(); });
  function pintarOpciones() {
    if (!O) return;
    const { pastilla } = window.Panel, { qs, p } = O, poner = c => { Object.assign(O, c); pintarOpciones(); }, corto = p.n <= 8 && Date.parse(p.a) > Date.now() - 8 * DIA;
    const grupo = (id, titulo, clave, valores) => h('div.campo', null, h('span', { id }, titulo), h('div.pastillas', { role: 'group', 'aria-labelledby': id }, valores.map(([v, t]) => pastilla(t, O[clave] === v, { onclick: () => poner({ [clave]: v }) }))));
    M.igualarHijos(ventana, [h('form', { onsubmit: e => e.preventDefault() }, h('h2', { id: 'opciones-titulo' }, 'Qué trae la planilla'),
      h('p', null, D.juntar(qs.map(q => q.nombre)) + '. ' + decirFechas(p) + '.'),
      grupo('o-paso', 'Una fila por', 'paso', [['hora', 'Hora'], ...(corto ? [['minuto', 'Minuto']] : [])]),
      !corto && h('p', null, 'El detalle por minuto se guarda solo los últimos 7 días.'),
      O.paso === 'hora' && grupo('o-modo', 'De cada hora', 'modo', [['resumen', 'El promedio'], ['puntual', 'La primera lectura']]),
      grupo('o-uso', 'Qué datos', 'uso', USOS),
      h('div.pastillas', null, h('button.pastilla', { onclick: () => ventana.close() }, 'Cancelar'), h('a.pastilla.principal', { href: direccion(qs, p, O), download: '', onclick: () => { bajando(); setTimeout(() => ventana.close(), 0); } }, 'Bajar a Excel')))]);
  }
  function abrirOpciones(qs, p) { O = { qs, p, paso: 'hora', modo: 'resumen', uso: '' }; pintarOpciones(); ventana.showModal(); }
  const descarga = (qs, p, clase) => h('div.descarga.' + clase, null, h('a.pastilla.alta.bajar', { href: direccion(qs, p), download: '', onclick: bajando }, qs.length > 1 ? 'Bajar a Excel los ' + qs.length + ' nodos' : 'Bajar a Excel'), h('button.texto', { onclick: () => abrirOpciones(qs, p) }, 'Otras opciones'));

  // ---------- Lo que se ve ----------
  function periodos(p) {
    const P = window.Panel, { E } = P, elegir = periodo => P.ir({ periodo, atras: 0, ...(periodo === 'fechas' && !E.inicio ? { inicio: sumar(hoy(), -6), fin: hoy() } : {}) });
    const mover = paso => {
      if (E.periodo !== 'fechas') { P.ir({ atras: E.atras + paso }); return; }
      const b = sumar(p.b, -paso * p.n), fin = b > hoy() ? hoy() : b;
      P.ir({ fin, inicio: sumar(fin, 1 - p.n) });
    };
    const alCambiar = campo => e => {
      const v = e.target.value;
      if (!v || v > hoy()) return;
      const x = { inicio: E.inicio, fin: E.fin, [campo]: v };
      // Las fechas siempre quedan en orden y dentro de tres meses.
      if (x.inicio > x.fin) x[campo === 'inicio' ? 'fin' : 'inicio'] = v;
      if (entre(x.inicio, x.fin) >= LARGO_MAXIMO) { if (campo === 'inicio') x.fin = sumar(v, LARGO_MAXIMO - 1); else x.inicio = sumar(v, 1 - LARGO_MAXIMO); M.avisar('Se pueden ver hasta 3 meses a la vez.'); }
      P.ir(x);
    };
    const fecha = (texto, campo) => h('label.fecha', null, texto, h('input', { type: 'date', valor: E[campo], required: true, max: hoy(), onchange: alCambiar(campo) }));
    return [h('div.detalle-cabeza.periodos', null, h('div.pastillas.juntas', { role: 'group', 'aria-label': 'Qué fechas ver' }, [['7', '7 días'], ['30', '30 días'], ['fechas', P.chico() ? 'Fechas' : 'Elegir fechas']].map(([v, t]) => P.pastilla(t, E.periodo === v, { onclick: () => elegir(v) }))),
      h('span.pasar', null, P.redondo('‹', 'Las fechas anteriores', { onclick: () => mover(1) }), P.redondo('›', 'Las fechas siguientes', { disabled: p.b >= hoy(), onclick: () => mover(-1) }))),
    E.periodo === 'fechas' && h('div.fechas', null, fecha('Desde', 'inicio'), fecha('Hasta', 'fin'))];
  }

  let grupo = 0; // Qué par de medidas se ve: 0 es pH y temperatura.
  function medidasDe(qs, registros) {
    const hay = OTRAS.filter(([m]) => registros.some(rs => rs.some(r => r.mediciones?.[m] && !M.esInvalida(r.mediciones[m])))), pares = [];
    for (let i = 0; i < hay.length; i += 2) pares.push(hay.slice(i, i + 2));
    return pares;
  }

  window.VistaHistorial = function (c) {
    const P = window.Panel, qs = P.elegidos(c.lista), p = periodo();
    pedir(qs, p);
    const listo = qs.length > 0 && qs.every(q => guardado.get(claveDe(q, p))?.registros), falla = qs.map(q => guardado.get(claveDe(q, p))?.fallo).find(Boolean), otros = !listo && ultimo && ultimo.qs.some(q => qs.some(o => o.clave === q.clave));
    if (listo) ultimo = { qs, p, registros: qs.map(q => guardado.get(claveDe(q, p)).registros) };
    const ver = listo || otros ? { ...ultimo, qs: ultimo.qs.map(q => c.todos.find(o => o.clave === q.clave) || q) } : null;
    const xs = ver ? ver.qs.map((q, i) => analizar(q, ver.registros[i], ver.p)) : [], pares = ver ? medidasDe(ver.qs, ver.registros) : [];
    if (grupo > pares.length) grupo = 0;
    const par = grupo ? pares[grupo - 1].map(([m, nombre]) => ({ m, nombre, serie: ver.registros.map(r => horasDe(r, m)) })) : ['ph', 'temp'].map(k => ({ m: k, nombre: k === 'ph' ? 'pH' : '°C', serie: xs.map(x => x[k]) }));
    const columnas = par.map(({ m, nombre, serie }) => {
      const r = i => grupo ? null : xs[i].q.rangos[m], v = serie.map((s, i) => serieDe(s, ver.p, r(i))), medios = D.ok(v.flat()), minimo = window.Cerro.MINIMO[m] || Math.max(1, Math.abs(D.prom(medios) || 0)) * 0.12;
      const u = grupo ? ver.registros.flat().find(x => x.mediciones?.[m]?.unidad)?.mediciones[m].unidad || '' : '';
      return { m, nombre, u, v, r, minimo, res: serie.map(resumen), cajas: window.Cerro.escalas(v.map((s, i) => [...s, ...(r(i) || [])]), minimo) };
    });
    const muchos = xs.length > 2, d = m => grupo ? M.decimals(m) : null, decir = (m, v) => grupo ? D.num(v, d(m)) : D.cifra(m, v);
    const celda = (k, i) => {
      const res = k.res[i], r = k.r(i), lado = v => fuera(v, r), t = res && { min: lado(res.min), max: lado(res.max) };
      return h('div.hist-medida', null, h('div.hist-numeros', null, h('span.hist-media', null, res ? decir(k.m, res.media) : '—', h('small', null, grupo ? k.u : k.nombre, h('span.solo-chico', null, ' promedio'))),
        res && h('span.hist-margen', null, h('span', { 'data-lejos': !!t.min }, decir(k.m, res.min)), ' a ', h('span', { 'data-lejos': !!t.max }, decir(k.m, res.max)))),
      !res && !xs[i].vacio ? h('p.hist-sin', null, 'Sin datos confiables en estas fechas') : window.Cerro.lona({ v: k.v[i], ...k.cajas[i], tinte: 'ok', mal: 'lejos', sano: r, fs: muchos ? 7 : 8, grosor: 2 }, { etiqueta: xs[i].q.nombre + ', ' + k.nombre + (res ? ': promedio ' + decir(k.m, res.media) + ', de ' + decir(k.m, res.min) + ' a ' + decir(k.m, res.max) : ': sin datos') }));
    };
    const comunes = ['ph', 'temp'].map(m => qs.length ? D.rangoComun(qs, m) : null), pie = grupo ? 'Se ve un par de medidas a la vez.' : comunes.some(Boolean) ? 'Rango sano: ' + ['ph', 'temp'].map((m, i) => comunes[i] && (m === 'ph' ? 'pH de ' : 'de ') + D.decirRango(m, comunes[i])).filter(Boolean).join(' y ') : 'Las líneas de puntos son el rango sano de cada uno';
    const titulo = P.E.periodo === 'fechas' ? (p.n === 1 ? 'Un día' : p.n + ' días') : P.E.atras ? p.n + ' días' : 'Últimos ' + p.n + ' días', notas = contar(xs), dias = [p.a, sumar(p.a, Math.floor((p.n - 1) / 2)), p.b], fechas = [...new Set(dias)].map(x => x === hoy() ? 'Hoy' : enDia(x, D.diaCorto));
    const eje = clase => h('div', { 'aria-hidden': 'true' }, fechas.map((x, i) => h('span' + (i === 1 && fechas.length > 2 ? '.solo-grande' : ''), null, x)));
    const vacio = !c.lista.length ? 'Todavía no hay nodos.' : !qs.length ? 'Elige al menos un nodo para ver su historial.' : falla || 'Buscando los datos…';
    return [
      P.mitad(c, {
        clave: 'historial-' + p.a + p.b, claveArte: 'historial', dibujo: (t, a, b) => A.ESPECIES.espiral(t, a, b, 1, true), titulo, sub: decirFechas(p) + '.' + (xs.length && !P.chico() ? ' El número grande es el promedio.' : ''),
        cuerpo: [notas.length > 0 && h('ul.notas', { 'data-cargando': !listo }, notas.slice(0, P.chico() ? 3 : 5).map(([tono, texto, q]) => h('li', null, h('i', { estilo: { background: COLOR[tono] }, 'aria-hidden': 'true' }), h('span', null, texto, q && h('a', P.enlace({ vista: 'configurar', nodo: q.clave }), 'Escribirlo'))))), qs.length > 0 && descarga(qs, p, 'solo-grande')],
      }),
      P.detalle('historial', [periodos(p), h('div.hist-elegir', null, window.VistaComparar.selector(c, qs, { minimo: 1, nombres: true })), pares.length > 0 && h('div.pestanas', { role: 'group', 'aria-label': 'Qué medidas ver' }, [['pH y temperatura'], ...pares.map(x => [D.juntar(x.map(([, n]) => D.enMinuscula(n)))])].map(([t], i) => P.pastilla(D.enMayuscula(t), i === grupo, { onclick: () => { grupo = i; P.pintar(); } })))],
        ver ? h('div.hist-nodos', { 'data-muchos': muchos, 'data-uno': xs.length === 1, 'data-cargando': !listo }, xs.map((x, i) => { const [t, tono] = nota(x); return h('div.hist-nodo', { 'data-clave': 'hist-' + x.q.clave }, h('a.hist-nombre', P.aNodo(x.q), h('b', null, x.q.nombre), h('span', { 'data-estado': tono }, t)), h('div.par', null, columnas.map(k => celda(k, i)))); })) : h('p.vacio', { role: 'status' }, vacio),
        ver && h('div.eje.par.hist-eje', { 'data-muchos': muchos, 'data-uno': xs.length === 1 }, eje(), xs.length > 1 && eje()),
        ver && h('p.apoyo.solo-grande', null, !grupo && P.punteado(), pie), qs.length > 0 && descarga(qs, p, 'solo-chico')),
    ];
  };
})();
