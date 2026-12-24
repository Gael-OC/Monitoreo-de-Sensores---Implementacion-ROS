'use strict';
// De las lecturas a lo que se muestra: edificios, estado de cada nodo en palabras simples,
// su cultivo y su calibración, las 24 horas de cada uno y las curvas. No dibuja nada.
(function () {
  const M = window.Monitor, HORA = 3600000;
  // Sin un rango escrito, un nodo está «lejos del resto» si su pH se separa más que esto de la mediana de los
  // que tienen su mismo cultivo.
  const LEJOS_PH = 0.6, MINIMO_PARA_COMPARAR = 3;
  const horaChile = new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

  const num = (v, d = 1) => v == null ? '—' : Number(v).toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
  const dos = n => String(n).padStart(2, '0');
  const enMinuscula = s => s.charAt(0).toLowerCase() + s.slice(1).replace(/^h/, 'H');
  const ok = xs => xs.filter(v => v != null);
  const contar = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
  const juntar = xs => xs.join(', ').replace(/, ([^,]+)$/, ' y $1');
  const plano = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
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

  // ---------- Rango sano ----------
  // Lo escribe cada persona para su cepa, al configurar el nodo. Sin rango, se compara con el resto.
  const RANGOS = { ph: 'rango_ph', temp: 'rango_temperatura' }, UNIDAD = { ph: '', temp: ' °C' };
  const rangosDe = d => Object.fromEntries(Object.entries(RANGOS).map(([c, campo]) => [c, d[campo]?.length === 2 ? d[campo] : null]));
  const fueraDe = (x, rangos) => Object.fromEntries(['ph', 'temp'].map(c => [c, rangos[c] && x[c] != null && !x.dudas.includes(c) ? (x[c] > rangos[c][1] ? 'alto' : x[c] < rangos[c][0] ? 'bajo' : null) : null]));
  const rangoComun = (qs, c) => qs.length && qs.every(q => q.rangos[c] && q.rangos[c].join() === qs[0].rangos[c]?.join()) ? qs[0].rangos[c] : null;
  const alLado = (c, como) => c === 'ph' ? 'pH ' + como : 'Temperatura ' + (como === 'alto' ? 'alta' : 'baja');
  // Con un decimal, 8,44 y 8,4 se leen igual: ahí se muestran dos.
  const junto = (v, limite) => num(v) === num(limite) ? num(v, 2) : num(v);
  function fraseRango(q, fuera) {
    const cs = ['ph', 'temp'].filter(c => fuera[c]);
    if (cs.length === 2) return { corto: 'pH y temperatura fuera de su rango', frase: 'Marca pH ' + num(q.ph) + ' (sano de ' + num(q.rangos.ph[0]) + ' a ' + num(q.rangos.ph[1]) + ') y ' + num(q.temp) + ' °C (sano de ' + num(q.rangos.temp[0]) + ' a ' + num(q.rangos.temp[1]) + ')' };
    const c = cs[0], alta = fuera[c] === 'alto', limite = q.rangos[c][alta ? 1 : 0];
    return { corto: alLado(c, fuera[c]) + ' para su cultivo', frase: 'Está en ' + junto(q[c], limite) + UNIDAD[c] + ' y su rango ' + (alta ? 'llega a ' : 'parte en ') + num(limite) + UNIDAD[c] };
  }

  // ---------- Nodos ----------
  // Cada nodo queda con: e (ok, tarde, sin, lejos), mal, corto y frase (qué pasa, sin palabras técnicas),
  // y fuera (qué medida se salió y hacia dónde).
  function leer(devices, pasado) {
    const lista = devices.map(d => {
      const st = M.status(d, pasado), m = d.ultima?.mediciones || {}, valor = k => M.esInvalida(m[k]) ? null : m[k].valor;
      const nombre = d.alias && d.alias !== d.nodo ? d.alias : 'Nodo ' + dos(d.num);
      return { d, id: dos(d.num), clave: d._id, nombre, conNumero: d.numeroPropio || nombre.startsWith('Nodo '), st, edad: st.age, ph: valor('ph'), temp: valor('temperatura'), cultivo: (d.cultivo || '').trim(), grupo: plano(d.cultivo), rangos: rangosDe(d), contexto: d.calibrando ? 'calibracion' : d.ultima?.contexto || d.contexto, falla: ['ph', 'temperatura'].filter(k => m[k] && M.esInvalida(m[k])), dudas: dudosas(m), otraMala: Object.keys(m).some(k => !CORTAS[k] && (m[k]?.calidad === 'sospechosa' || m[k]?.calidad === 'invalida')) };
    });
    const vivos = lista.filter(q => q.st.state === 'ok' || q.st.state === 'late'), comparables = vivos.filter(q => comparable(q.contexto) && q.ph != null && !q.dudas.includes('ph'));
    const medios = mediosDe(comparables.map(q => [q.grupo, q.ph]));
    for (const q of lista) Object.assign(q, { fuera: {} }, estadoDe(q, comparables.includes(q) && !q.rangos.ph ? medios.get(q.grupo) ?? null : null));
    return lista;
  }

  // La mediana del pH de cada cultivo, si tiene suficientes nodos para comparar.
  function mediosDe(pares) {
    const grupos = new Map();
    for (const [grupo, ph] of pares) grupos.set(grupo, [...(grupos.get(grupo) || []), ph]);
    return new Map([...grupos].filter(([, v]) => v.length >= MINIMO_PARA_COMPARAR).map(([grupo, v]) => [grupo, mediana(v)]));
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
    const fuera = comparable(q.contexto) ? fueraDe(q, q.rangos) : {};
    if (fuera.ph || fuera.temp) return { e: 'lejos', mal: true, energia: 1, fuera, ...fraseRango(q, fuera) };
    if (q.otraMala) return { e: 'tarde', mal: true, energia: 0.45, corto: 'Medición dudosa', frase: 'El pH y la temperatura llegan bien, pero otra medida no es confiable' };
    if (q.st.state === 'late') return { e: 'tarde', mal: true, energia: 0.45, corto: 'Tarda en responder', frase: 'Su última señal fue hace ' + hace };
    if (medio != null && Math.abs(q.ph - medio) > LEJOS_PH) return { e: 'lejos', mal: true, energia: 1, fuera: { ph: q.ph > medio ? 'alto' : 'bajo' }, corto: 'pH más ' + (q.ph > medio ? 'alto' : 'bajo') + ' que el resto', frase: 'Está en ' + num(q.ph) + ' y los demás rondan ' + num(medio) };
    if (comparable(q.contexto) && (q.rangos.ph || q.rangos.temp)) return { e: 'ok', mal: false, energia: 1, corto: 'En su rango', frase: 'Está dentro del rango de su cultivo' };
    return { e: 'ok', mal: false, energia: 1, corto: comparable(q.contexto) ? 'Bien' : M.context(q.contexto), frase: M.context(q.contexto) };
  }

  // El tono de una sola medida: si lo que se salió es el pH, la temperatura no se pinta de naranja.
  const estadoMedida = (q, c) => q.e === 'lejos' ? (q.fuera[c] ? 'lejos' : 'ok') : q.e === 'tarde' ? (q.dudas.includes(c) || q.falla.some(k => CORTAS[k] === c) ? 'tarde' : 'ok') : q.e;

  const PESO = { ok: 0, tarde: 1, sin: 2, lejos: 3 };
  const peor = qs => qs.reduce((a, q) => PESO[q.e] > PESO[a] ? q.e : a, 'ok');
  const conSenal = qs => qs.filter(q => q.e !== 'sin');

  // ---------- Edificios ----------
  // Un edificio es el texto que se escribe en la configuración de cada nodo. Los que no lo tienen
  // van juntos al final. `letra` es su nombre corto: «Edificio A» es A si no se confunde con otro.
  // Su dibujo es el que más usan sus nodos; si nadie eligió uno, le toca el siguiente de la lista.
  const DIBUJOS = ['esfera', 'espiral', 'diatomea', 'volvox', 'cuarteto', 'nadadora'];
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
      const suyos = b.nodos.map(q => q.d.dibujo).filter(x => DIBUJOS.includes(x)), veces = x => suyos.filter(y => y === x).length;
      b.dibujo = suyos.sort((x, y) => veces(y) - veces(x))[0] || DIBUJOS[i % DIBUJOS.length];
      b.sinNombre = !b.clave;
      if (b.sinNombre) b.nombre = orden.length > 1 ? 'Sin edificio' : 'Todos los nodos';
      b.letra = !b.sinNombre && cortos.filter(c => c === cortos[i]).length === 1 ? cortos[i] : b.nombre;
      for (const q of b.nodos) { q.edificio = b; q.dibujo = DIBUJOS.includes(q.d.dibujo) ? q.d.dibujo : b.dibujo; q.donde = [!b.sinNombre && b.nombre, q.cultivo].filter(Boolean).join(', '); }
      resumirEdificio(b);
    });
    return orden;
  }
  function resumirEdificio(b) {
    const cultivos = new Map(b.nodos.filter(q => q.cultivo).map(q => [q.grupo, q.cultivo]));
    return Object.assign(b, { peor: peor(b.nodos), mal: b.nodos.filter(q => q.mal).length, cultivo: cultivos.size > 1 ? 'Varios cultivos' : [...cultivos.values()][0] || '' });
  }
  // Los mismos edificios, solo con los nodos de `lista`.
  const soloDe = (eds, lista) => eds.map(b => resumirEdificio({ ...b, nodos: b.nodos.filter(q => lista.includes(q)) })).filter(b => b.nodos.length);
  const delEdificio = b => b.sinNombre ? 'sin edificio' : (/^(edificio|laboratorio|invernadero|galp[oó]n|pabell[oó]n|sector|taller|piso)\b/i.test(b.nombre) ? 'del ' : /^(sala|zona|bodega|planta|nave|torre)\b/i.test(b.nombre) ? 'de la ' : 'de ') + b.nombre;

  // ---------- Calibración ----------
  // De cada medida: hace cuántos días se calibró, y si ya toca repetirla.
  const PLAZO = 30, PRINCIPALES = ['ph', 'temperatura'], diaChile = new Intl.DateTimeFormat('en-CA', { timeZone: M.TZ });
  const diasDesde = iso => Math.max(0, Math.round((Date.parse(diaChile.format(Date.now())) - Date.parse(diaChile.format(Date.parse(iso)))) / 86400000));
  const haceDias = n => n === 0 ? 'Hoy' : n === 1 ? 'Ayer' : 'Hace ' + n + ' días';
  function calibracion(q) {
    if (!q.d.calibraciones) return null;
    const medidas = Object.entries(q.d.calibraciones).map(([m, c]) => {
      const dias = c.fecha ? diasDesde(c.fecha) : null, plazo = q.d.recordar_calibracion?.[m] ?? PLAZO, vencida = plazo > 0 && dias != null && dias >= plazo, dudosa = !c.calibrada || !c.valida;
      return { m, dias, plazo, nunca: !c.calibrada, vencida, toca: vencida || (dudosa && PRINCIPALES.includes(m)), texto: !c.calibrada ? 'Sin calibrar' : !c.valida ? 'Sin validar' : dias == null ? 'Calibrada' : haceDias(dias) };
    });
    return { medidas, de: m => medidas.find(x => x.m === m), pendientes: medidas.filter(x => x.toca) };
  }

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
      return { t, corre, sin: true, ph: null, temp: null, dudas: [], fuera: {} };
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

  // Las horas de los nodos de `lista`, con la mediana de los demás y quién se salió en cada hora. Para juzgar
  // a los que no tienen rango se comparan con `todos`, se estén viendo o no.
  function tabla(lista, dia, todos = lista) {
    const filas = new Map([...new Set([...todos, ...lista])].map(q => [q.clave, horas(q, dia)])), nodos = new Map([...todos, ...lista].map(q => [q.clave, q]));
    const claros = { ph: new Set(), temp: new Set() };
    for (const [clave, f] of filas) for (const c of ['ph', 'temp']) if (f.some(x => x[c] != null && !x.dudas.includes(c))) claros[c].add(clave);
    const claro = (q, c) => claros[c].has(q.clave);
    // `cual` elige el promedio de la hora (nada), su mínimo ('Min') o su máximo ('Max').
    const valores = (qs, k, c, cual = '') => { const hay = qs.some(q => claro(q, c)); return ok(qs.map(q => filas.get(q.clave)[k]).filter(x => !hay || !x.dudas.includes(c)).map(x => x[c + cual])); };
    const margen = (qs, k, c) => { const mins = valores(qs, k, c, 'Min'); return mins.length ? [Math.min(...mins), Math.max(...valores(qs, k, c, 'Max'))] : null; };
    const extremos = (qs, c) => { const m = Array.from({ length: 24 }, (_, k) => margen(qs, k, c)).filter(Boolean); return m.length ? [Math.min(...m.map(x => x[0])), Math.max(...m.map(x => x[1]))] : null; };
    for (let k = 0; k < 24; k++) {
      const juntas = [...filas].map(([clave, f]) => [nodos.get(clave), f[k]]).filter(([, x]) => !x.sin && comparable(x.contexto)), claras = juntas.filter(([, x]) => x.ph != null && !x.dudas.includes('ph')), medios = mediosDe(claras.map(([q, x]) => [q.grupo, x.ph]));
      for (const [q, x] of juntas) {
        const medio = medios.get(q.grupo);
        x.fuera = fueraDe(x, q.rangos);
        if (!q.rangos.ph && medio != null && x.ph != null && !x.dudas.includes('ph') && Math.abs(x.ph - medio) > LEJOS_PH) x.fuera.ph = x.ph > medio ? 'alto' : 'bajo';
        x.lejos = !!(x.fuera.ph || x.fuera.temp);
      }
      for (const f of filas.values()) f[k].fuera ??= {};
    }
    // El día de un nodo para su curva chica: promedio, mínimo y máximo de cada hora, y los extremos de las 24 horas.
    // Cada curva usa su propia escala, la de esos extremos; `MINIMO_VISIBLE` evita que una variación mínima parezca grande.
    const MINIMO_VISIBLE = { ph: 0.3, temp: 1 };
    const delDia = (q, c) => {
      const f = listas([q], dia) ? reves(filas.get(q.clave)) : [], mins = f.map(x => x[c + 'Min'] ?? null), maxs = f.map(x => x[c + 'Max'] ?? null), hay = ok(mins).length > 0;
      return { c, media: f.map(x => x[c]), mins, maxs, min: hay ? Math.min(...ok(mins)) : null, max: hay ? Math.max(...ok(maxs)) : null, limites: limites([...mins, ...maxs], MINIMO_VISIBLE[c]) };
    };
    return { de: q => filas.get(q.clave), delDia, valores, margen, extremos, promedio: (qs, k, c) => prom(valores(qs, k, c)), demas: (q, k, c) => mediana(valores([...nodos.values()].filter(o => o !== q && o.grupo === q.grupo), k, c)) };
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

  // Dónde cae el rango sano dentro del gráfico, si lo hay.
  const banda = (rango, lo, hi) => rango && { y: alto(rango[1], lo, hi), alto: ((rango[1] - rango[0]) / (hi - lo) * 100).toFixed(1) };

  // Curvas de un grupo en 24 horas: su promedio, la franja donde se mueven (del mínimo al máximo medido en cada hora) y, aparte, los nodos que se salieron.
  function curvasDia(tab, lista, grupo, c, minimo, conRango = true) {
    const aparte = grupo.filter(q => tab.de(q).some(x => x.fuera[c])), sano = conRango ? rangoComun(grupo, c) : null, comunes = grupo.filter(q => !aparte.includes(q)), base = comunes.length ? comunes : grupo, cuales = Array.from({ length: 24 }, (_, j) => 23 - j);
    const margenes = cuales.map(k => tab.margen(base, k, c)), mins = margenes.map(m => m && m[0]), maxs = margenes.map(m => m && m[1]), media = cuales.map(k => tab.promedio(grupo, k, c)), fuera = lista.filter(q => !grupo.includes(q)), otros = fuera.length ? cuales.map(k => tab.promedio(fuera, k, c)) : [];
    const sueltos = comunes.length ? aparte.map(q => reves(tab.de(q)).map(x => x[c])) : [], [lo, hi] = limites([...mins, ...maxs, ...media, ...otros, ...sueltos.flat(), ...(sano || [])], minimo);
    return {
      lo, hi, media, sano, banda: banda(sano, lo, hi), aparte: sueltos.length ? aparte : [], vacio: !ok(media).length, franja: franja(mins, maxs, lo, hi), linea: trazo(media, lo, hi), resto: trazo(otros, lo, hi),
      suelto: sueltos.map(s => trazo(s, lo, hi)).join('') || 'M0 0', altoSuelto: sueltos.length ? alto(sueltos[0][20] ?? hi, lo, hi) + '%' : '0',
      dudosos: grupo.some(q => tab.de(q).some(x => x[c] != null && !x.dudas.includes(c))) ? grupo.filter(q => tab.de(q).some(x => x.dudas.includes(c))) : [],
      rango: k => tab.margen(grupo, k, c),
    };
  }

  // Con cultivos distintos un promedio de todos no dice nada: una línea por edificio, con su letra, y aparte los
  // nodos que se salieron de su rango. Las etiquetas se separan para que no se tapen.
  const SEPARACION = 13;
  function curvasEdificios(tab, eds, lista, c, minimo) {
    const cuales = Array.from({ length: 24 }, (_, j) => 23 - j), aparte = lista.filter(q => tab.de(q).some(x => x.fuera[c]));
    const series = [...eds.map(b => ({ texto: b.letra, v: cuales.map(k => tab.promedio(b.nodos.filter(q => !aparte.includes(q)), k, c)) })), ...aparte.map(q => ({ texto: q.conNumero ? q.id : q.nombre, suelta: true, v: reves(tab.de(q)).map(x => x[c]) }))].filter(s => ok(s.v).length);
    const [lo, hi] = limites(series.flatMap(s => s.v), minimo), linea = suelta => series.filter(s => !s.suelta === !suelta).map(s => trazo(s.v, lo, hi)).filter(d => d !== 'M0 0').join('') || 'M0 0';
    const etiquetas = series.map(s => ({ texto: s.texto, suelta: !!s.suelta, y: +alto(ok(reves(s.v))[0], lo, hi) })).sort((a, b) => a.y - b.y);
    etiquetas.forEach((x, i) => { if (i) x.y = Math.max(x.y, etiquetas[i - 1].y + SEPARACION); });
    for (let i = etiquetas.length - 1, tope = 100; i >= 0; i--, tope -= SEPARACION) etiquetas[i].y = Math.min(etiquetas[i].y, tope);
    return { lo, hi, aparte, vacio: !series.length, franja: 'M0 0', resto: 'M0 0', linea: linea(false), suelto: linea(true), etiquetas };
  }
  const variosCultivos = eds => eds.length > 1 && new Set(eds.map(b => b.cultivo ? plano(b.cultivo) : JSON.stringify([rangoComun(b.nodos, 'ph'), rangoComun(b.nodos, 'temp')]))).size > 1;

  // Compara dos nodos en una frase.
  function compararDos([a, b]) {
    if (a.grupo !== b.grupo && a.cultivo && b.cultivo) return a.nombre + ' y ' + b.nombre + ' son de cultivos distintos: compara cada uno con su rango';
    if (a.ph == null || b.ph == null || a.temp == null || b.temp == null || a.dudas.length || b.dudas.length) return a.nombre + ' y ' + b.nombre;
    if (b.ph > a.ph) [a, b] = [b, a];
    const dp = a.ph - b.ph, dt = a.temp - b.temp;
    const ph = dp < 0.05 ? 'tiene el mismo pH' : 'tiene el pH ' + (dp < 0.3 ? 'un poco ' : '') + 'más alto';
    const temp = Math.abs(dt) < 0.15 ? 'la misma temperatura' : 'está ' + (Math.abs(dt) < 1 ? 'un poco ' : '') + 'más ' + (dt > 0 ? 'cálido' : 'frío');
    return a.nombre + ' ' + ph + ' y ' + temp + ' que ' + b.nombre;
  }

  window.Datos = {
    DIBUJOS, PRINCIPALES, UNIDAD, estadoMedida, contar, juntar, plano, alLado, rangoComun, banda, soloDe, variosCultivos, curvasEdificios, calibracion, diasDesde, haceDias, inicioHora,
    HORA, num, dos, enMinuscula, ok, prom, media, reloj, enPunto, esDeDia, leer, peor, conSenal, edificios, delEdificio, cargarHoras, listas, tabla, reves, limites, trazo, franja, curvasDia, compararDos,
  };
})();
