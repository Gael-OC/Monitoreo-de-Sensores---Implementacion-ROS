'use strict';
// De las lecturas a lo que se muestra: edificios, estado de cada nodo en palabras simples,
// las 24 horas de cada uno y las curvas. No dibuja nada.
(function () {
  const M = window.Monitor, HORA = 3600000;
  // Un nodo está «lejos del resto» si su pH se separa más que esto de la mediana de los demás.
  const LEJOS_PH = 0.6, MINIMO_PARA_COMPARAR = 3;
  const horaChile = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  const num = (v, d = 1) => v == null ? '—' : Number(v).toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
  const dos = n => String(n).padStart(2, '0');
  const enMinuscula = s => s.charAt(0).toLowerCase() + s.slice(1).replace(/^h/, 'H');
  const ok = xs => xs.filter(v => v != null);
  const prom = xs => { const v = ok(xs); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const mediana = xs => { const s = ok(xs).sort((a, b) => a - b), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const reloj = (t = Date.now()) => horaChile.format(t);
  const enPunto = t => horaChile.format(t);
  const esDeDia = t => { const h = parseInt(horaChile.format(t), 10); return h >= 7 && h < 20; };
  // Una prueba en seco o una calibración mide cualquier cosa: no se compara con los cultivos.
  const comparable = contexto => contexto !== 'prueba_en_seco' && contexto !== 'calibracion';

  // Una medición «sospechosa» (por ejemplo, un sensor saturado) se muestra con su aviso, pero no entra en los
  // promedios, salvo que sea lo único que hay.
  const CORTAS = { ph: 'ph', temperatura: 'temp' };
  const dudosas = mediciones => Object.keys(CORTAS).filter(k => mediciones?.[k]?.calidad === 'sospechosa' && mediciones[k].valor != null).map(k => CORTAS[k]);
  const media = (qs, c) => { const con = qs.filter(q => q[c] != null), claros = con.filter(q => !q.dudas.includes(c)); return prom((claros.length ? claros : con).map(q => q[c])); };

  // ---------- Nodos ----------
  // Cada nodo queda con: e (ok, tarde, sin, lejos), mal, corto y frase (qué pasa, sin palabras técnicas).
  function leer(devices, pasado) {
    const lista = devices.map(d => {
      const st = M.status(d, pasado), m = d.ultima?.mediciones || {}, valor = k => M.esInvalida(m[k]) ? null : m[k].valor;
      const nombre = d.alias && d.alias !== d.nodo ? d.alias : 'Nodo ' + dos(d.num);
      return { d, id: dos(d.num), clave: d._id, nombre, conNumero: d.numeroPropio || nombre.startsWith('Nodo '), st, edad: st.age, ph: valor('ph'), temp: valor('temperatura'), contexto: d.calibrando ? 'calibracion' : d.ultima?.contexto || d.contexto, falla: ['ph', 'temperatura'].filter(k => m[k] && M.esInvalida(m[k])), dudas: dudosas(m), otraMala: Object.keys(m).some(k => !CORTAS[k] && (m[k]?.calidad === 'sospechosa' || m[k]?.calidad === 'invalida')) };
    });
    const vivos = lista.filter(q => q.st.state === 'ok' || q.st.state === 'late'), comparables = vivos.filter(q => comparable(q.contexto) && q.ph != null && !q.dudas.includes('ph'));
    const hayGrupo = comparables.length >= MINIMO_PARA_COMPARAR, medio = hayGrupo ? mediana(comparables.map(q => q.ph)) : null;
    for (const q of lista) Object.assign(q, estadoDe(q, hayGrupo && comparables.includes(q) ? medio : null));
    return lista;
  }

  function estadoDe(q, medio) {
    const hace = q.edad == null ? '' : M.ageText(q.edad);
    if (q.st.state === 'waiting') return { e: 'sin', mal: true, energia: 0.1, corto: 'Sin señal', frase: 'Todavía no envía su primera medición' };
    if (q.st.state === 'stale') return { e: 'sin', mal: true, energia: 0.1, corto: 'Sin señal', frase: 'No responde hace ' + hace };
    if (q.d.calibrando) return { e: 'ok', mal: false, energia: 1, corto: 'Calibrando', frase: 'Se está calibrando: lo que mide ahora no se guarda' };
    if (q.falla.length) {
      const que = q.falla.length > 1 ? 'el pH ni la temperatura' : q.falla[0] === 'ph' ? 'el pH' : 'la temperatura';
      return { e: 'tarde', mal: true, energia: 0.45, corto: 'No pudo medir ' + que, frase: 'Conviene revisar la sonda' };
    }
    if (q.dudas.length) return { e: 'tarde', mal: true, energia: 0.45, corto: 'Medición dudosa', frase: 'Marca ' + q.dudas.map(c => c === 'ph' ? 'pH ' + num(q.ph) : num(q.temp) + ' °C').join(' y ') + '. Conviene revisar la sonda' };
    if (q.otraMala) return { e: 'tarde', mal: true, energia: 0.45, corto: 'Medición dudosa', frase: 'El pH y la temperatura llegan bien, pero otra medida no es confiable' };
    if (q.st.state === 'late') return { e: 'tarde', mal: true, energia: 0.45, corto: 'Tarda en responder', frase: 'Su última señal fue hace ' + hace };
    if (medio != null && Math.abs(q.ph - medio) > LEJOS_PH) return { e: 'lejos', mal: true, energia: 1, corto: 'pH más ' + (q.ph > medio ? 'alto' : 'bajo') + ' que el resto', frase: 'Está en ' + num(q.ph) + ' y los demás rondan ' + num(medio) };
    return { e: 'ok', mal: false, energia: 1, corto: comparable(q.contexto) ? 'Bien' : M.context(q.contexto), frase: M.context(q.contexto) };
  }

  const PESO = { ok: 0, tarde: 1, sin: 2, lejos: 3 };
  const peor = qs => qs.reduce((a, q) => PESO[q.e] > PESO[a] ? q.e : a, 'ok');
  const conSenal = qs => qs.filter(q => q.e !== 'sin');

  // ---------- Edificios ----------
  // Un edificio es el texto que se escribe en la configuración de cada nodo. Los que no lo tienen
  // van juntos al final. `letra` es su nombre corto: «Edificio A» es A si no se confunde con otro.
  function edificios(lista) {
    const grupos = new Map();
    for (const q of lista) {
      const nombre = (q.d.ubicacion || '').trim().replace(/\s+/g, ' '), clave = nombre.toLowerCase();
      if (!grupos.has(clave)) grupos.set(clave, { clave, nombre, nodos: [] });
      grupos.get(clave).nodos.push(q);
    }
    const orden = [...grupos.values()].sort((a, b) => !a.clave - !b.clave || a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
    const corto = n => /^\S+\s+(\S{1,3})$/.exec(n)?.[1] || n, cortos = orden.map(b => corto(b.nombre));
    orden.forEach((b, i) => {
      b.especie = i;
      b.sinNombre = !b.clave;
      if (b.sinNombre) b.nombre = orden.length > 1 ? 'Sin edificio' : 'Todos los nodos';
      b.letra = !b.sinNombre && cortos.filter(c => c === cortos[i]).length === 1 ? cortos[i] : b.nombre;
      b.peor = peor(b.nodos);
      b.mal = b.nodos.filter(q => q.mal).length;
      for (const q of b.nodos) q.edificio = b;
    });
    return orden;
  }
  const delEdificio = b => b.sinNombre ? 'sin edificio' : (/^(edificio|laboratorio|invernadero|galp[oó]n|pabell[oó]n|sector|taller|piso)\b/i.test(b.nombre) ? 'del ' : /^(sala|zona|bodega|planta|nave|torre)\b/i.test(b.nombre) ? 'de la ' : 'de ') + b.nombre;

  // ---------- Las 24 horas ----------
  // horas(q, dia)[k] es el resumen de la hora que empezó hace k horas (k = 0 es la que va corriendo).
  const guardado = new Map(), VIGENCIA = [120000, 1800000, 1800000];
  const inicioHora = dia => Math.floor(Date.now() / HORA) * HORA - dia * 24 * HORA;

  function horas(q, dia = 0) {
    const g = guardado.get(q.clave + '|' + dia), base = inicioHora(dia);
    return Array.from({ length: 24 }, (_, k) => {
      const t = base - k * HORA, corre = k === 0 && dia === 0, fila = g?.filas?.get(t);
      if (fila) return { ...fila, t, corre };
      // En el modo central la hora en curso aún no llega: se muestra la última lectura.
      const reciente = corre && q.d.ultima?.recibido_en && Date.parse(q.d.ultima.recibido_en) >= t && (q.ph != null || q.temp != null);
      if (reciente) return { t, corre, sin: false, ph: q.ph, phMin: q.ph, phMax: q.ph, temp: q.temp, tempMin: q.temp, tempMax: q.temp, lecturas: null, contexto: q.contexto, dudas: q.dudas };
      return { t, corre, sin: true, ph: null, temp: null, dudas: [] };
    });
  }

  function resumir(registros) {
    const filas = new Map(), total = new Map();
    for (const r of registros) {
      const t = Date.parse(r.timestamp), n = r.total_muestras || 0;
      // Si en una misma hora cambió el contexto hay dos resúmenes: vale el que reunió más lecturas.
      if (filas.has(t) && total.get(t) > n) continue;
      const de = k => { const m = r.mediciones?.[k], s = r.resumen?.[k]; return M.esInvalida(m) ? [null, null, null] : [m.valor, s?.minimo ?? m.valor, s?.maximo ?? m.valor]; };
      const [ph, phMin, phMax] = de('ph'), [temp, tempMin, tempMax] = de('temperatura');
      filas.set(t, { sin: ph == null && temp == null, ph, phMin, phMax, temp, tempMin, tempMax, lecturas: n, contexto: r.contexto, dudas: [...new Set([...dudosas(r.mediciones), ...dudosas(r.puntual)])] });
      total.set(t, n);
    }
    return filas;
  }

  async function traer(q, dia) {
    const clave = q.clave + '|' + dia, previo = guardado.get(clave);
    guardado.set(clave, { ...previo, pidiendo: true });
    const base = inicioHora(dia), fin = dia ? base + HORA : Date.now() + 1000;
    const p = new URLSearchParams({ gateway: q.d.gateway_id, nodo: q.d.nodo, inicio: new Date(base - 23 * HORA).toISOString(), fin: new Date(fin).toISOString(), resolucion: 'hora', modo: 'resumen' });
    try {
      const datos = await M.json('/api/v1/historial?' + p);
      guardado.set(clave, { hasta: Date.now() + VIGENCIA[dia], base, filas: resumir(datos.registros) });
    } catch (e) {
      guardado.set(clave, { hasta: Date.now() + 20000, base, filas: previo?.filas || new Map() });
    }
  }

  // Trae lo que falte, de a pocos nodos a la vez, y avisa cada vez que llega un grupo.
  async function cargarHoras(lista, dia, alLlegar) {
    const faltan = lista.filter(q => { const g = guardado.get(q.clave + '|' + dia); return q.d.ultima && !g?.pidiendo && !(g?.hasta > Date.now() && g.base === inicioHora(dia)); });
    for (let i = 0; i < faltan.length; i += 5) { await Promise.all(faltan.slice(i, i + 5).map(q => traer(q, dia))); alLlegar(); }
  }
  const listas = (lista, dia) => lista.every(q => !q.d.ultima || guardado.get(q.clave + '|' + dia)?.filas);

  // Las horas de todos los nodos, con la mediana de los demás y quién se alejó en cada hora.
  function tabla(lista, dia) {
    const filas = new Map(lista.map(q => [q.clave, horas(q, dia)]));
    const claros = { ph: new Set(), temp: new Set() };
    for (const [clave, f] of filas) for (const c of ['ph', 'temp']) if (f.some(x => x[c] != null && !x.dudas.includes(c))) claros[c].add(clave);
    const claro = (q, c) => claros[c].has(q.clave);
    // `cual` elige el promedio de la hora (nada), su mínimo ('Min') o su máximo ('Max').
    const valores = (qs, k, c, cual = '') => { const hay = qs.some(q => claro(q, c)); return ok(qs.map(q => filas.get(q.clave)[k]).filter(x => !hay || !x.dudas.includes(c)).map(x => x[c + cual])); };
    const margen = (qs, k, c) => { const mins = valores(qs, k, c, 'Min'); return mins.length ? [Math.min(...mins), Math.max(...valores(qs, k, c, 'Max'))] : null; };
    const extremos = (qs, c) => { const m = Array.from({ length: 24 }, (_, k) => margen(qs, k, c)).filter(Boolean); return m.length ? [Math.min(...m.map(x => x[0])), Math.max(...m.map(x => x[1]))] : null; };
    for (let k = 0; k < 24; k++) {
      const juntas = [...filas.values()].map(f => f[k]).filter(x => x.ph != null && comparable(x.contexto) && !x.dudas.includes('ph')), medio = juntas.length >= MINIMO_PARA_COMPARAR ? mediana(juntas.map(x => x.ph)) : null;
      for (const x of juntas) x.lejos = medio != null && Math.abs(x.ph - medio) > LEJOS_PH;
    }
    // El día de un nodo para su curva chica: promedio, mínimo y máximo de cada hora, y los extremos de las 24 horas.
    // Cada curva usa su propia escala, la de esos extremos; `MINIMO_VISIBLE` evita que una variación mínima parezca grande.
    const MINIMO_VISIBLE = { ph: 0.3, temp: 1 };
    const delDia = (q, c) => {
      const f = listas([q], dia) ? reves(filas.get(q.clave)) : [], mins = f.map(x => x[c + 'Min'] ?? null), maxs = f.map(x => x[c + 'Max'] ?? null), hay = ok(mins).length > 0;
      return { c, media: f.map(x => x[c]), mins, maxs, min: hay ? Math.min(...ok(mins)) : null, max: hay ? Math.max(...ok(maxs)) : null, limites: limites([...mins, ...maxs], MINIMO_VISIBLE[c]) };
    };
    return { de: q => filas.get(q.clave), delDia, valores, margen, extremos, promedio: (qs, k, c) => prom(valores(qs, k, c)), demas: (q, k, c) => mediana(valores(lista.filter(o => o !== q), k, c)) };
  }

  // ---------- Curvas (de la hora más antigua a la actual, en un lienzo de 240 × 100) ----------
  const reves = f => [...f].reverse();
  const limites = (valores, minimo) => {
    const v = ok(valores);
    if (!v.length) return [0, 1];
    const lo = Math.min(...v), hi = Math.max(...v), falta = Math.max(0, minimo - (hi - lo)) / 2;
    return [lo - falta, hi + falta];
  };
  const alto = (v, lo, hi) => (100 - (v - lo) / (hi - lo) * 100).toFixed(1);
  // Las horas sin datos cortan la línea; una hora suelta queda como un punto.
  function trazo(valores, lo, hi) {
    let d = '', sigue = false;
    valores.forEach((v, i) => {
      if (v == null) { sigue = false; return; }
      d += (sigue ? 'L' : 'M') + (i * 10 + 5) + ' ' + alto(v, lo, hi);
      if (!sigue && valores[i + 1] == null) d += 'h.01';
      sigue = true;
    });
    return d || 'M0 0';
  }
  function franja(mins, maxs, lo, hi) {
    const partes = [];
    let grupo = [];
    const cerrar = () => {
      if (grupo.length) partes.push('M' + grupo.map(i => (i * 10 + 5) + ' ' + alto(maxs[i], lo, hi)).join('L') + 'L' + reves(grupo).map(i => (i * 10 + 5) + ' ' + alto(mins[i], lo, hi)).join('L') + 'Z');
      grupo = [];
    };
    mins.forEach((v, i) => v == null ? cerrar() : grupo.push(i));
    cerrar();
    return partes.join('') || 'M0 0';
  }

  // Curvas de un grupo en 24 horas: su promedio, la franja donde se mueven (del mínimo al máximo medido en cada hora) y, aparte, los nodos que se alejaron.
  function curvasDia(tab, lista, grupo, c, minimo) {
    const aparte = c === 'ph' ? grupo.filter(q => tab.de(q).some(x => x.lejos)) : [], comunes = grupo.filter(q => !aparte.includes(q)), base = comunes.length ? comunes : grupo, cuales = Array.from({ length: 24 }, (_, j) => 23 - j);
    const margenes = cuales.map(k => tab.margen(base, k, c)), mins = margenes.map(m => m && m[0]), maxs = margenes.map(m => m && m[1]), media = cuales.map(k => tab.promedio(grupo, k, c)), fuera = lista.filter(q => !grupo.includes(q)), otros = fuera.length ? cuales.map(k => tab.promedio(fuera, k, c)) : [];
    const sueltos = comunes.length ? aparte.map(q => reves(tab.de(q)).map(x => x[c])) : [], [lo, hi] = limites([...mins, ...maxs, ...media, ...otros, ...sueltos.flat()], minimo);
    return {
      lo, hi, media, aparte: sueltos.length ? aparte : [], vacio: !ok(media).length, franja: franja(mins, maxs, lo, hi), linea: trazo(media, lo, hi), resto: trazo(otros, lo, hi),
      suelto: sueltos.map(s => trazo(s, lo, hi)).join('') || 'M0 0', altoSuelto: sueltos.length ? alto(sueltos[0][20] ?? hi, lo, hi) + '%' : '0',
      dudosos: grupo.some(q => tab.de(q).some(x => x[c] != null && !x.dudas.includes(c))) ? grupo.filter(q => tab.de(q).some(x => x.dudas.includes(c))) : [],
      rango: k => tab.margen(grupo, k, c),
    };
  }

  // Compara dos nodos en una frase.
  function compararDos([a, b]) {
    if (a.ph == null || b.ph == null || a.temp == null || b.temp == null || a.dudas.length || b.dudas.length) return a.nombre + ' y ' + b.nombre;
    if (b.ph > a.ph) [a, b] = [b, a];
    const dp = a.ph - b.ph, dt = a.temp - b.temp;
    const ph = dp < 0.05 ? 'tiene el mismo pH' : 'tiene el pH ' + (dp < 0.3 ? 'un poco ' : '') + 'más alto';
    const temp = Math.abs(dt) < 0.15 ? 'la misma temperatura' : 'está ' + (Math.abs(dt) < 1 ? 'un poco ' : '') + 'más ' + (dt > 0 ? 'cálido' : 'frío');
    return a.nombre + ' ' + ph + ' y ' + temp + ' que ' + b.nombre;
  }

  window.Datos = { HORA, num, dos, enMinuscula, ok, prom, media, reloj, enPunto, esDeDia, leer, peor, conSenal, edificios, delEdificio, cargarHoras, listas, tabla, reves, limites, trazo, franja, curvasDia, compararDos };
})();
