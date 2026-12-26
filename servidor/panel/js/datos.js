'use strict';
// De las lecturas a lo que se muestra: edificios, estado de cada nodo en palabras simples, desde cuándo está así,
// su cultivo y su calibración, y las horas de cada uno. No dibuja nada.
(function () {
  const M = window.Monitor, HORA = 3600000, MINUTO = 60000;
  // Sin un rango escrito, un nodo está «lejos del resto» si su pH se separa más que esto de la mediana de los
  // que tienen su mismo cultivo.
  const LEJOS_PH = 0.6, MINIMO_PARA_COMPARAR = 3;
  const formato = opciones => new Intl.DateTimeFormat('es-CL', { timeZone: M.TZ, ...opciones });
  const horaChile = formato({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), diaYMes = formato({ day: 'numeric', month: 'long' }), diaCorto = formato({ day: 'numeric', month: 'short' }), semana = formato({ weekday: 'long', day: 'numeric' });

  const num = (v, d = 1) => v == null ? '—' : Number(v).toLocaleString('es-CL', { minimumFractionDigits: d, maximumFractionDigits: d });
  // El pH siempre con dos decimales y la temperatura con uno, en todas las pantallas.
  const DECIMALES = { ph: 2, temp: 1 }, UNIDAD = { ph: '', temp: ' °C' };
  const cifra = (c, v) => num(v, DECIMALES[c]);
  const dos = n => String(n).padStart(2, '0');
  const enMinuscula = s => s.charAt(0).toLowerCase() + s.slice(1).replace(/^h/, 'H');
  const enMayuscula = s => s.startsWith('pH') ? s : s.charAt(0).toUpperCase() + s.slice(1);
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

  // ---------- Fechas ----------
  const fechaChile = new Intl.DateTimeFormat('en-CA', { timeZone: M.TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const claveDia = t => fechaChile.format(t);
  const diasAtras = t => Math.round((Date.parse(claveDia(Date.now())) - Date.parse(claveDia(t))) / 86400000);
  const desdeTexto = t => { const n = diasAtras(t); return 'desde ' + (n === 0 ? 'las ' + enPunto(t) : n === 1 ? 'ayer a las ' + enPunto(t) : 'el ' + diaYMes.format(t)); };
  const haceTexto = t => 'hace ' + M.ageText(Math.max(60, (Date.now() - t) / 1000));
  // El instante en que empieza un día en Chile, con o sin horario de verano.
  function medianoche(dia) {
    const [y, m, d] = dia.split('-').map(Number), partes = new Intl.DateTimeFormat('en-GB', { timeZone: M.TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    let t = Date.UTC(y, m - 1, d);
    for (let i = 0; i < 3; i++) { const p = Object.fromEntries(partes.formatToParts(new Date(t)).map(x => [x.type, x.value])); t += Date.UTC(y, m - 1, d) - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second); }
    return t;
  }

  // Una medición «sospechosa» (por ejemplo, un sensor saturado) se muestra con su aviso, pero no entra en los
  // promedios, salvo que sea lo único que hay.
  const CORTAS = { ph: 'ph', temperatura: 'temp' }, LARGAS = { ph: 'ph', temp: 'temperatura' };
  const dudosas = mediciones => Object.keys(CORTAS).filter(k => mediciones?.[k]?.calidad === 'sospechosa' && mediciones[k].valor != null).map(k => CORTAS[k]);
  // Un promedio cuenta solo los que están en cultivo: una prueba o una calibración lo movería sin razón.
  const enCultivo = qs => { const si = qs.filter(q => comparable(q.contexto)); return si.length ? si : qs; };
  const media = (qs, c) => { const con = enCultivo(qs).filter(q => q[c] != null), claros = con.filter(q => !q.dudas.includes(c)); return prom((claros.length ? claros : con).map(q => q[c])); };

  // ---------- Rango sano ----------
  // Lo escribe cada persona para su cepa, al configurar el nodo. Sin rango, se compara con el resto.
  const RANGOS = { ph: 'rango_ph', temp: 'rango_temperatura' };
  const rangosDe = d => Object.fromEntries(Object.entries(RANGOS).map(([c, campo]) => [c, d[campo]?.length === 2 ? d[campo] : null]));
  const fueraDe = (x, rangos) => Object.fromEntries(['ph', 'temp'].map(c => [c, rangos[c] && x[c] != null && !x.dudas.includes(c) ? (x[c] > rangos[c][1] ? 'alto' : x[c] < rangos[c][0] ? 'bajo' : null) : null]));
  const rangoComun = (qs, c) => qs.length && qs.every(q => q.rangos[c] && q.rangos[c].join() === qs[0].rangos[c]?.join()) ? qs[0].rangos[c] : null;
  const decirRango = (c, r) => cifra(c, r[0]) + ' a ' + cifra(c, r[1]) + UNIDAD[c];
  const alLado = (c, como) => c === 'ph' ? 'pH ' + como : 'Temperatura ' + (como === 'alto' ? 'alta' : 'baja');
  const conArticulo = (c, como) => c === 'ph' ? 'el pH ' + como : 'la temperatura ' + (como === 'alto' ? 'alta' : 'baja');
  function decirFuera(q, fuera) {
    const cs = ['ph', 'temp'].filter(c => fuera[c]);
    if (cs.length === 2) return { medida: 'ph', corto: 'pH y temperatura fuera de su rango', titulo: 'tiene el pH y la temperatura fuera de su rango', frase: 'El pH está en ' + cifra('ph', q.ph) + ' y lo sano es de ' + decirRango('ph', q.rangos.ph) + '. La temperatura está en ' + cifra('temp', q.temp) + ' y lo sano es de ' + decirRango('temp', q.rangos.temp) };
    const c = cs[0], alta = fuera[c] === 'alto';
    return { medida: c, corto: alLado(c, fuera[c]), titulo: 'tiene ' + conArticulo(c, fuera[c]), frase: 'Está en ' + cifra(c, q[c]) + UNIDAD[c] + ' y su rango ' + (alta ? 'llega a ' : 'parte en ') + cifra(c, q.rangos[c][alta ? 1 : 0]) };
  }

  // ---------- Nodos ----------
  // Cada nodo queda con: e (ok, tarde, sin, lejos), mal, causa y medida (qué lo dejó así), corto («pH alto»),
  // titulo («tiene el pH alto», para poner después del nombre), frase (el detalle) y fuera (hacia dónde se salió).
  function leer(devices, pasado) {
    const lista = devices.map(d => {
      const st = M.status(d, pasado), m = d.ultima?.mediciones || {}, valor = k => M.esInvalida(m[k]) ? null : m[k].valor, rangos = rangosDe(d);
      const nombre = d.alias && d.alias !== d.nodo ? d.alias : 'Nodo ' + dos(d.num);
      // Lo que debería medir y no mide: porque falló, o porque no llegó y tiene rango o calibración.
      const falla = d.ultima ? ['ph', 'temperatura'].filter(k => M.esInvalida(m[k]) && (m[k] || rangos[CORTAS[k]] || d.calibraciones?.[k])) : [];
      return { d, id: dos(d.num), clave: d._id, nombre, conNumero: d.numeroPropio || nombre.startsWith('Nodo '), st, edad: st.age, ph: valor('ph'), temp: valor('temperatura'), cultivo: (d.cultivo || '').trim(), grupo: plano(d.cultivo), rangos, contexto: d.calibrando ? 'calibracion' : d.ultima?.contexto || d.contexto, falla, dudas: dudosas(m), otraMala: Object.keys(m).some(k => !CORTAS[k] && (m[k]?.calidad === 'sospechosa' || m[k]?.calidad === 'invalida')) };
    });
    const vivos = lista.filter(q => q.st.state === 'ok' || q.st.state === 'late'), comparables = vivos.filter(q => comparable(q.contexto) && q.ph != null && !q.dudas.includes('ph'));
    const medios = mediosDe(comparables.map(q => [q.grupo, q.ph]));
    for (const q of lista) { Object.assign(q, { fuera: {}, causa: null, medida: null }, estadoDe(q, comparables.includes(q) && !q.rangos.ph ? medios.get(q.grupo) ?? null : null)); q.breve = abreviar(q); }
    return lista;
  }
  // Lo mismo en dos palabras, para los espacios chicos.
  function abreviar(q) {
    const ph = q.medida === 'ph', como = q.fuera[q.medida];
    return { senal: 'Sin señal', falla: ph ? 'Sin pH' : 'Sin °C', duda: ph ? 'pH dudoso' : '°C dudosos', rango: q.fuera.ph && q.fuera.temp ? 'Fuera de rango' : ph ? 'pH ' + como : (como === 'alto' ? 'Muy cálido' : 'Muy frío'), resto: 'pH distinto', otra: 'Otra medida', tarda: 'Atrasado' }[q.causa] || q.corto;
  }

  // La mediana del pH de cada cultivo, si tiene suficientes nodos para comparar.
  function mediosDe(pares) {
    const grupos = new Map();
    for (const [grupo, ph] of pares) grupos.set(grupo, [...(grupos.get(grupo) || []), ph]);
    return new Map([...grupos].filter(([, v]) => v.length >= MINIMO_PARA_COMPARAR).map(([grupo, v]) => [grupo, mediana(v)]));
  }

  const NOMBRE = { ph: 'el pH', temperatura: 'la temperatura' };
  function estadoDe(q, medio) {
    const mal = { mal: true, energia: 0.45, e: 'tarde' }, sin = { mal: true, energia: 0.1, e: 'sin', causa: 'senal' }, sonda = 'Conviene revisar la sonda';
    if (q.st.state === 'waiting') return { ...sin, corto: 'Sin señal', titulo: 'todavía no envía datos', frase: 'Revisa que esté enchufado y cerca del Wi‑Fi' };
    if (q.st.state === 'stale') return { ...sin, corto: 'Sin señal', titulo: 'no tiene señal', frase: 'Revisa que esté enchufado y cerca del Wi‑Fi' };
    if (q.d.calibrando) return { e: 'ok', mal: false, energia: 1, corto: 'Calibrando', titulo: 'se está calibrando', frase: 'Lo que mide ahora no se guarda' };
    if (q.falla.length) { const que = q.falla.map(k => NOMBRE[k]).join(' ni '); return { ...mal, causa: 'falla', medida: CORTAS[q.falla[0]], corto: 'No mide ' + que, titulo: 'no mide ' + que, frase: sonda }; }
    if (q.dudas.length) { const c = q.dudas[0]; return { ...mal, causa: 'duda', medida: c, corto: q.dudas.length > 1 ? 'Mediciones dudosas' : c === 'ph' ? 'pH dudoso' : 'Temperatura dudosa', titulo: q.dudas.length > 1 ? 'da mediciones dudosas' : c === 'ph' ? 'da un pH dudoso' : 'da una temperatura dudosa', frase: 'Marca ' + q.dudas.map(x => cifra(x, q[x]) + (UNIDAD[x] || ' de pH')).join(' y ') + '. ' + sonda }; }
    const fuera = comparable(q.contexto) ? fueraDe(q, q.rangos) : {};
    if (fuera.ph || fuera.temp) return { e: 'lejos', mal: true, energia: 1, causa: 'rango', fuera, ...decirFuera(q, fuera) };
    if (q.otraMala) return { ...mal, causa: 'otra', corto: 'Otra medida dudosa', titulo: 'tiene una medida dudosa', frase: 'El pH y la temperatura llegan bien, pero otra medida no es confiable' };
    if (q.st.state === 'late') return { ...mal, causa: 'tarda', corto: 'Tarda en responder', titulo: 'tarda en responder', frase: 'Su última lectura fue hace ' + M.ageText(q.edad) };
    if (medio != null && Math.abs(q.ph - medio) > LEJOS_PH) { const como = 'pH más ' + (q.ph > medio ? 'alto' : 'bajo') + ' que el resto'; return { e: 'lejos', mal: true, energia: 1, causa: 'resto', medida: 'ph', fuera: { ph: q.ph > medio ? 'alto' : 'bajo' }, corto: como, titulo: 'tiene el ' + como, frase: 'Está en ' + cifra('ph', q.ph) + ' y los demás rondan ' + cifra('ph', medio) }; }
    if (!comparable(q.contexto)) return { e: 'ok', mal: false, energia: 1, corto: M.context(q.contexto), titulo: q.contexto === 'calibracion' ? 'está en calibración' : 'está en prueba', frase: 'No cuenta para los avisos ni los promedios' };
    if (q.rangos.ph || q.rangos.temp) return { e: 'ok', mal: false, energia: 1, corto: 'En su rango', titulo: 'está en su rango', frase: '' };
    return { e: 'ok', mal: false, energia: 1, corto: 'Bien', titulo: 'está bien', frase: '' };
  }

  // El tono de una sola medida: si lo que se salió es el pH, la temperatura no se pinta de naranja.
  const estadoMedida = (q, c) => q.e === 'lejos' ? (q.fuera[c] ? 'lejos' : 'ok') : q.e === 'tarde' ? (q.dudas.includes(c) || q.falla.some(k => CORTAS[k] === c) ? 'tarde' : 'ok') : q.e;

  const PESO = { ok: 0, tarde: 1, sin: 2, lejos: 3 };
  const peor = qs => qs.reduce((a, q) => PESO[q.e] > PESO[a] ? q.e : a, 'ok');
  const conSenal = qs => qs.filter(q => q.e !== 'sin');
  const cuantosBien = (n, de) => n === de ? (de === 1 ? 'El nodo está bien' : 'Los ' + de + ' nodos están bien') : n === 0 ? (de === 1 ? 'El nodo necesita revisión' : 'Hay que revisar los ' + de + ' nodos') : n + ' de ' + de + ' nodos ' + (n === 1 ? 'está bien' : 'están bien');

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

  // ---------- Calibración ----------
  // De cada medida: hace cuántos días se calibró, y si ya toca repetirla.
  const PLAZO = 30, PRINCIPALES = ['ph', 'temperatura'];
  const diasDesde = iso => Math.max(0, diasAtras(Date.parse(iso)));
  const haceDias = n => n === 0 ? 'Hoy' : n === 1 ? 'Ayer' : 'Hace ' + n + ' días';
  function calibracion(q) {
    if (!q.d.calibraciones) return null;
    const medidas = Object.entries(q.d.calibraciones).map(([m, c]) => {
      const dias = c.fecha ? diasDesde(c.fecha) : null, plazo = q.d.recordar_calibracion?.[m] ?? PLAZO, vencida = plazo > 0 && dias != null && dias >= plazo, dudosa = !c.calibrada || !c.valida;
      return { m, dias, plazo, fecha: c.fecha ? Date.parse(c.fecha) : null, nunca: !c.calibrada, valida: !!c.valida, vencida, toca: vencida || (dudosa && PRINCIPALES.includes(m)) };
    });
    return { medidas, de: m => medidas.find(x => x.m === m), pendientes: medidas.filter(x => x.toca) };
  }

  // ---------- Las horas ----------
  // horas(q, dia)[k] es el resumen de la hora que empezó hace k horas (k = 0 es la que va corriendo).
  // `dia` es 0 (las últimas 24 horas), 1 (las mismas horas de ayer) o 'c1'…'c3': un día completo, de 0 a 24 h.
  const DIAS = 4, guardado = new Map(), vigencia = dia => dia ? 1800000 : 120000;
  const ultimaDelDia = n => { const d = new Date(medianoche(claveDia(Date.now())) + 12 * HORA - (n - 1) * 24 * HORA); return medianoche(claveDia(d)) - HORA; };
  const inicioHora = dia => typeof dia === 'string' ? ultimaDelDia(Number(dia.slice(1))) : Math.floor(Date.now() / HORA) * HORA - dia * 24 * HORA;

  function horas(q, dia = 0) {
    const g = guardado.get(q.clave + '|' + dia), base = inicioHora(dia);
    return Array.from({ length: 24 }, (_, k) => {
      const t = base - k * HORA, corre = k === 0 && dia === 0, fila = g?.filas?.get(t);
      if (fila) return { ...fila, t, corre };
      // En el modo central la hora en curso aún no llega: se muestra la última lectura.
      const reciente = corre && q.d.ultima?.recibido_en && Date.parse(q.d.ultima.recibido_en) >= t && (q.ph != null || q.temp != null);
      if (reciente) return { t, corre, sin: false, ph: q.ph, temp: q.temp, lecturas: null, contexto: q.contexto, dudas: q.dudas };
      return { t, corre, sin: true, ph: null, temp: null, dudas: [], fuera: {} };
    });
  }

  function resumir(registros) {
    const filas = new Map(), total = new Map();
    for (const r of registros) {
      const t = Date.parse(r.timestamp), n = r.total_muestras || 0;
      // Si en una misma hora cambió el contexto hay dos resúmenes: vale el que reunió más lecturas.
      if (filas.has(t) && total.get(t) > n) continue;
      const de = k => M.esInvalida(r.mediciones?.[k]) ? null : r.mediciones[k].valor, ph = de('ph'), temp = de('temperatura');
      filas.set(t, { sin: ph == null && temp == null, ph, temp, lecturas: n, contexto: r.contexto, dudas: [...new Set([...dudosas(r.mediciones), ...dudosas(r.puntual)])] });
      total.set(t, n);
    }
    return filas;
  }

  const pedirHistorial = (q, inicio, fin, resolucion, señal) => M.json('/api/v1/historial?' + new URLSearchParams({ gateway: q.d.gateway_id, nodo: q.d.nodo, inicio: new Date(inicio).toISOString(), fin: new Date(fin).toISOString(), resolucion, modo: 'resumen' }), señal && { signal: señal });
  async function traer(q, dia) {
    const clave = q.clave + '|' + dia, previo = guardado.get(clave), base = inicioHora(dia);
    guardado.set(clave, { ...previo, pidiendo: true });
    try {
      const datos = await pedirHistorial(q, base - 23 * HORA, dia ? base + HORA : Date.now() + 1000, 'hora');
      guardado.set(clave, { hasta: Date.now() + vigencia(dia), base, filas: resumir(datos.registros) });
    } catch (e) {
      // Sin respuesta no se inventa un «sin datos»: queda lo que había y se vuelve a pedir pronto.
      guardado.set(clave, { hasta: Date.now() + 15000, base: previo?.base ?? base, filas: previo?.filas, fallo: true });
    }
  }

  // Trae lo que falte, de a pocos nodos a la vez, y avisa cada vez que llega un grupo.
  async function cargarHoras(lista, dia, alLlegar) {
    const faltan = [...new Set(lista)].filter(q => { const g = guardado.get(q.clave + '|' + dia); return q.d.ultima && !g?.pidiendo && !(g?.hasta > Date.now() && (g.fallo || g.base === inicioHora(dia))); });
    for (let i = 0; i < faltan.length; i += 5) { await Promise.all(faltan.slice(i, i + 5).map(q => traer(q, dia))); alLlegar(); }
  }
  const listas = (lista, dia) => lista.every(q => !q.d.ultima || guardado.get(q.clave + '|' + dia)?.filas);
  const fallaron = (lista, dia) => lista.some(q => { const g = guardado.get(q.clave + '|' + dia); return g?.fallo && !g.filas; });

  // Las horas de los nodos de `lista` y quién se salió en cada una. Los que no tienen rango se juzgan contra
  // `todos` los de su mismo cultivo, se estén viendo o no.
  function tabla(lista, dia, todos = lista) {
    const nodos = new Map([...todos, ...lista].map(q => [q.clave, q])), filas = new Map([...nodos].map(([clave, q]) => [clave, horas(q, dia)]));
    for (let k = 0; k < 24; k++) {
      const juntas = [...filas].map(([clave, f]) => [nodos.get(clave), f[k]]).filter(([, x]) => !x.sin && comparable(x.contexto)), medios = mediosDe(juntas.filter(([, x]) => x.ph != null && !x.dudas.includes('ph')).map(([q, x]) => [q.grupo, x.ph]));
      for (const [q, x] of juntas) {
        const medio = medios.get(q.grupo);
        x.fuera = fueraDe(x, q.rangos);
        if (!q.rangos.ph && medio != null && x.ph != null && !x.dudas.includes('ph') && Math.abs(x.ph - medio) > LEJOS_PH) x.fuera.ph = x.ph > medio ? 'alto' : 'bajo';
        x.lejos = !!(x.fuera.ph || x.fuera.temp);
      }
      for (const f of filas.values()) f[k].fuera ??= {};
    }
    // `serie`: las 24 horas de una medida, de la más antigua a la actual; null donde no hubo datos.
    // La última de hoy es la lectura de ahora: así el cerro termina en el mismo número que se lee al lado.
    const serie = (q, c) => { const v = reves(filas.get(q.clave)).map(x => x[c]); if (dia === 0 && q.e !== 'sin' && q[c] != null) v[23] = q[c]; return v; };
    return { dia, de: q => filas.get(q.clave), serie };
  }
  const reves = f => [...f].reverse();

  // ---------- Desde cuándo ----------
  // Las horas dicen más o menos cuándo empezó; con el detalle por minuto de esas dos horas se sabe el minuto.
  // Un respiro de menos de 10 minutos no corta la racha.
  const RESPIRO = 10, inicios = new Map();
  function desde(q, tab, alLlegar) {
    if (q.causa === 'senal') { const u = q.d.ultima?.recibido_en || q.d.ultima?.timestamp; return u ? { t: Date.parse(u) } : null; }
    if (!['rango', 'resto', 'falla', 'duda'].includes(q.causa) || tab.dia || !listas([q], 0)) return null;
    const c = q.medida, f = tab.de(q), k0 = LARGAS[c];
    const mala = x => q.causa === 'falla' ? x.lecturas != null && x[c] == null : q.causa === 'duda' ? x.dudas.includes(c) : x.fuera[c] === q.fuera[c];
    let k = 0;
    while (k < 24 && mala(f[k])) k++;
    if (k >= 24) return { t: f[23].t, mas: true };
    const cerca = f[Math.max(0, k - 1)].t;
    if (q.causa === 'resto') return { t: cerca };
    const clave = [q.clave, c, q.causa, cerca].join('|'), previo = inicios.get(clave);
    if (!previo || previo.hasta < Date.now()) {
      inicios.set(clave, { ...previo, hasta: Date.now() + 600000 });
      const malo = r => { const m = r.mediciones?.[k0], r1 = q.rangos[c]; return q.causa === 'falla' ? M.esInvalida(m) : q.causa === 'duda' ? m?.calidad === 'sospechosa' : m?.valor != null && r1 && (q.fuera[c] === 'alto' ? m.valor > r1[1] : m.valor < r1[0]); };
      pedirHistorial(q, f[k].t, Math.min(Date.now() + 1000, cerca + HORA), 'minuto').then(({ registros }) => {
        let t = null, bien = 0;
        for (const r of reves(registros)) { if (malo(r)) { t = Date.parse(r.timestamp); bien = 0; } else if (++bien >= RESPIRO && t != null) break; }
        inicios.set(clave, { hasta: Date.now() + 600000, t: t ?? cerca });
      }).catch(() => inicios.set(clave, { hasta: Date.now() + 600000, t: cerca })).finally(alLlegar);
    }
    return previo?.t ? { t: previo.t } : null;
  }
  // «desde las 12:35» y «hace 7 h». Con más de un día no se sabe la hora exacta.
  const decirDesde = x => !x ? '' : x.mas ? 'hace más de un día' : desdeTexto(x.t);
  const decirHace = x => !x ? '' : x.mas ? 'hace más de un día' : haceTexto(x.t);

  // ---------- Comparar ----------
  // Una frase con la diferencia que importa. Solo cuentan los que están midiendo ahora.
  function comparar(qs) {
    if (!qs.length) return 'Toca los nodos de abajo para compararlos';
    if (qs.length === 1) return qs[0].nombre + '. Elige otro para compararlo';
    const con = qs.filter(q => q.e !== 'sin' && q.ph != null && !q.dudas.includes('ph')).sort((a, b) => b.ph - a.ph);
    if (con.length < 2) { const sin = qs.filter(q => !con.includes(q)); return sin.length === 1 ? sin[0].nombre + ' ' + sin[0].titulo : 'Falta el pH para poder comparar'; }
    const alto = con[0], bajo = con[con.length - 1], dp = alto.ph - bajo.ph;
    if (new Set(con.map(q => q.grupo)).size > 1) return (con.length === 2 ? alto.nombre + ' y ' + bajo.nombre + ' son' : 'Son') + ' de cultivos distintos: compara cada uno con su rango';
    if (dp >= 0.1) return alto.nombre + ' tiene ' + num(dp, 2) + ' más de pH que ' + bajo.nombre;
    const temps = con.filter(q => q.temp != null && !q.dudas.includes('temp')).sort((a, b) => b.temp - a.temp), dt = temps.length > 1 ? temps[0].temp - temps[temps.length - 1].temp : 0;
    if (dt >= 1) return 'Tienen el mismo pH, pero ' + temps[0].nombre + ' está ' + num(dt) + ' °C más cálido';
    return con.length === 2 ? 'Los dos van parejos' : 'Los ' + con.length + ' van parejos';
  }

  window.Datos = {
    HORA, MINUTO, DIAS, DIBUJOS, PRINCIPALES, UNIDAD, CORTAS, LARGAS, diaYMes, diaCorto, semana, num, cifra, dos, enMinuscula, enMayuscula, ok, contar, juntar, plano, prom, media, enCultivo, comparable,
    reloj, enPunto, esDeDia, claveDia, diasAtras, medianoche, desdeTexto, haceTexto, leer, estadoMedida, peor, conSenal, cuantosBien, rangoComun, decirRango, alLado, conArticulo, edificios, soloDe,
    calibracion, haceDias, inicioHora, pedirHistorial, cargarHoras, listas, fallaron, tabla, reves, desde, decirDesde, decirHace, comparar,
  };
})();
