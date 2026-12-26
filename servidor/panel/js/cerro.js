'use strict';
// El cerro: una curva suave rellena de letras que se apagan hacia abajo, el mismo lenguaje de los dibujos.
// Se dibuja en un lienzo una sola vez; al mover la hora solo se recompone, para que corra liviano en una Raspberry Pi.
(function () {
  const M = window.Monitor;
  // l: tonos de las letras, de suave a fuerte; r: la línea. Con O, para fondos oscuros.
  const TINTES = {
    ok: { l: ['#d3ebdb', '#93cfab', '#4dab76'], r: '#0e6b3f' }, lejos: { l: ['#ffdfcd', '#ffb793', '#ff8049'], r: '#d9480f' },
    tarde: { l: ['#f6ebc6', '#e9d185', '#d9ae38'], r: '#8f6a00' }, sin: { l: ['#e4e9e5', '#c6cec8', '#9fada3'], r: '#7d8980' },
    okO: { l: ['#1f6547', '#3b9468', '#6fcf97'], r: '#c2f7cf' }, lejosO: { l: ['#9c4418', '#d77638', '#ffa66f'], r: '#ffe3cc' },
    tardeO: { l: ['#7a6114', '#b7982e', '#e2c044'], r: '#fbeeb8' }, sinO: { l: ['#56645c', '#7d8a82', '#a7b3ab'], r: '#d3dbd6' },
    // Sobre la noche del modo pared, lo que se sale conserva el naranjo.
    lejosN: { l: ['#7d3511', '#d2601f', '#ff9c60'], r: '#ffb58a' },
    // Sobre el día del modo pared, de color lima.
    okL: { l: ['#b4da55', '#84b436', '#4e8b1c'], r: '#1b4710' }, lejosL: { l: ['#ecc069', '#e08a3c', '#cf5a1c'], r: '#b93a08' },
    tardeL: { l: ['#dcd860', '#b7a52c', '#8a7209'], r: '#5c4600' }, sinL: { l: ['#c3d583', '#9aa97a', '#76846a'], r: '#55635a' },
  };
  const RAMPA = ' .,:;-=+*ox%#@', MARGEN = 7, BORDE = 0.3, DURACION = 200;
  const azar = (i, j) => { let k = Math.imul(i + 71, 374761393) ^ Math.imul(j + 13, 668265263); k = Math.imul(k ^ k >>> 13, 1274126177); return ((k ^ k >>> 16) >>> 0) / 4294967296; };

  // Los tramos seguidos de datos. Un hueco es un hueco: la curva se corta y vuelve a empezar.
  function tramosDe(v) {
    const tramos = [];
    let desde = -1;
    v.forEach((x, i) => {
      if (x == null) { desde = -1; return; }
      if (desde < 0) { desde = i; tramos.push([i, i]); } else tramos[tramos.length - 1][1] = i;
    });
    return tramos;
  }
  // La curva suave que pasa por los datos; null donde no hay.
  function curvaDe(v) {
    const n = v.length - 1, tramos = tramosDe(v), pend = v.map((x, i) => {
      if (x == null) return 0;
      const a = v[i - 1], b = v[i + 1];
      return a == null ? (b == null ? 0 : b - x) : b == null ? x - a : (b - a) * 0.45;
    });
    const en = q => {
      const t = tramos.find(([a, b]) => q >= a - BORDE - 1e-6 && q <= b + BORDE + 1e-6);
      if (!t) return null;
      const x = Math.max(t[0], Math.min(t[1], q)), i = Math.min(Math.floor(x), t[1] - 1);
      if (t[0] === t[1]) return v[t[0]];
      const u = x - i, a = u * u, b = a * u;
      return v[i] * (2 * b - 3 * a + 1) + pend[i] * (b - 2 * a + u) + v[i + 1] * (3 * a - 2 * b) + pend[i + 1] * (b - a);
    };
    return { en: f => en(f * Math.max(1, n)), tramos: tramos.map(([a, b]) => [Math.max(0, a - BORDE) / Math.max(1, n), Math.min(n, b + BORDE) / Math.max(1, n)]) };
  }

  function dibujar(el, d, m) {
    const { W, H, e } = m, Y = z => H - MARGEN - (z - d.lo) / (d.hi - d.lo) * (H - 2 * MARGEN);
    const firma = [W, H, e, d.lo, d.hi, d.tinte, d.mal, d.fs, d.grosor, d.sano, d.v].join('|');
    if (el.firma !== firma) { el.firma = firma; el.curva = curvaDe(d.v); el.width = Math.round(W * e); el.height = Math.round(H * e); el.capa = capaDe(el, d, m, Y); }
    const g = el.getContext('2d'), { en } = el.curva, n = Math.max(1, d.v.length - 1), x = el.x / n * W, tinte = TINTES[d.tinte], malo = TINTES[d.mal || d.tinte];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, el.width, el.height);
    // Lo que viene después de la hora elegida queda apagado.
    const corte = d.corte == null || el.x > n - 0.02 ? el.width : Math.round(x * e);
    if (corte > 0) g.drawImage(el.capa, 0, 0, corte, el.height, 0, 0, corte, el.height);
    if (corte < el.width) { g.globalAlpha = 0.26; g.drawImage(el.capa, corte, 0, el.width - corte, el.height, corte, 0, el.width - corte, el.height); g.globalAlpha = 1; }
    g.scale(e, e);
    g.lineCap = 'round';
    const raya = (y, guion, ancho, color) => { g.setLineDash(guion); g.lineWidth = ancho; g.strokeStyle = color; g.beginPath(); g.moveTo(1, y); g.lineTo(W, y); g.stroke(); g.setLineDash([]); };
    if (d.sano && !d.callado) for (const z of d.sano) { const y = Y(z); if (y > 2 && y < H - 2) raya(y, [0.1, 5], 1.6, d.punto || '#7d8980'); }
    if (d.meta != null) { const y = Y(d.meta); if (y > 0 && y < H) raya(y, [5, 6], 2, '#55635a'); }
    if (d.ayer && el.a > 0.01) {
      const c = curvaDe(d.ayer);
      g.globalAlpha = el.a; g.setLineDash([5, 6]); g.lineWidth = 2; g.strokeStyle = '#55635a';
      trazar(g, c, W, Y); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    }
    if (d.corte != null) {
      const z = en(el.x / n), q = Math.max(6, Math.min(W - 6, x)), y = z == null ? H : Y(z), c = (z != null && d.sano && (z > d.sano[1] || z < d.sano[0]) ? malo : tinte).r;
      g.strokeStyle = c; g.lineWidth = 1.5; g.globalAlpha = 0.5; g.beginPath(); g.moveTo(q, z == null ? MARGEN : y + 8); g.lineTo(q, H); g.stroke(); g.globalAlpha = 1;
      if (z != null) for (const [r, color] of [[7, d.fondo || '#ffffff'], [4.5, c]]) { g.beginPath(); g.arc(q, y, r, 0, 6.3); g.fillStyle = color; g.fill(); }
    }
  }
  function trazar(g, { en, tramos }, W, Y) {
    g.beginPath();
    for (const [a, b] of tramos) {
      const x0 = a * W, x1 = Math.max(x0 + 1.5, b * W);
      g.moveTo(x0, Y(en(a)));
      for (let x = x0 + 1.5; x < x1; x += 1.5) g.lineTo(x, Y(en(x / W) ?? en(b)));
      g.lineTo(x1, Y(en(b)));
    }
  }

  // Las letras y la línea, en una capa aparte. Fuera del rango sano cambia el tinte.
  function capaDe(el, d, { W, H, e }, Y) {
    const T = TINTES[d.tinte], F = TINTES[d.mal || d.tinte], fs = d.fs || 8, cw = fs * 0.6, ch = fs * 1.12, { en, tramos } = el.curva;
    const techo = d.sano ? Math.max(-9, Y(d.sano[1])) : -9, piso = d.sano ? Math.min(H + 9, Y(d.sano[0])) : H + 9, hondo = Math.max(5, Math.min(H / ch * 0.95, 17));
    const capa = document.createElement('canvas'), g = capa.getContext('2d'), lotes = {};
    capa.width = el.width; capa.height = el.height;
    if (!tramos.length) return capa;
    g.scale(e, e);
    g.font = '600 ' + fs + 'px ' + (getComputedStyle(document.documentElement).getPropertyValue('--mono') || 'monospace');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.save();
    g.beginPath();
    for (const [a, b] of tramos) {
      const x0 = a * W, x1 = Math.max(x0 + 1.5, b * W);
      g.moveTo(x0, H);
      for (let x = x0; x < x1; x += 1.5) g.lineTo(x, Y(en(x / W) ?? en(b)));
      g.lineTo(x1, Y(en(b)));
      g.lineTo(x1, H);
      g.closePath();
    }
    g.clip();
    for (let i = 0; i < W / cw; i++) {
      const x = (i + 0.5) * cw, z0 = en(x / W);
      if (z0 == null) continue;
      const y0 = Y(z0), bajo = y0 > piso;
      for (let j = 0; j < H / ch; j++) {
        const y = H - (j + 0.5) * ch, q = Math.max(0, (y - y0) / ch);
        if (y < y0 - ch) break;
        const z = 0.95 - 0.95 * Math.pow(q / hondo, 0.8) + 0.06 * Math.sin(i * 0.35 + j) + 0.13 * (azar(i, j) - 0.5);
        if (z < 0.08) continue;
        const c = (y < techo || bajo ? F : T).l[z > 0.68 ? 2 : z > 0.36 ? 1 : 0];
        (lotes[c] = lotes[c] || []).push(RAMPA.charAt(Math.round(Math.min(1, z) * 13)), x, y);
      }
    }
    for (const c in lotes) { g.fillStyle = c; const l = lotes[c]; for (let i = 0; i < l.length; i += 3) g.fillText(l[i], l[i + 1], l[i + 2]); }
    g.restore();
    g.lineWidth = d.grosor || 2.25;
    g.lineJoin = g.lineCap = 'round';
    for (const [y0, y1, c] of [[techo, piso, T.r], [-9, techo, F.r], [piso, H + 9, F.r]]) if (y1 > y0) {
      g.save(); g.beginPath(); g.rect(-3, y0, W + 6, y1 - y0); g.clip();
      trazar(g, el.curva, W, Y); g.strokeStyle = c; g.stroke(); g.restore();
    }
    return capa;
  }

  // ---------- Ponerlos en pantalla ----------
  // `d`: v (los datos, null donde faltan), lo y hi (la escala), tinte, mal (el tinte fuera de lo sano), sano,
  // corte (la hora elegida), ayer (otra serie, punteada), meta (una línea fija), fs (tamaño de letra), grosor.
  // El lienzo va suelto dentro de su caja: así toma el tamaño de ella y nunca la empuja.
  const lona = (d, { etiqueta, arrastrar } = {}) => M.h('span.cerro-caja' + (arrastrar ? '.arrastrable' : ''), arrastrar ? { onpointerdown: arrastrar, onpointermove: arrastrar } : null,
    M.h('canvas.cerro', { cerro: d, role: etiqueta ? 'img' : null, 'aria-label': etiqueta || null, 'aria-hidden': etiqueta ? null : 'true', 'data-vacio': !d.v.some(x => x != null) }));
  const ojo = new ResizeObserver(() => pintar()), vistos = new WeakSet();
  let turno = 0;
  function pintar() {
    cancelAnimationFrame(turno);
    // Primero se mide todo y después se dibuja: así el navegador acomoda la página una sola vez.
    const todos = [...document.querySelectorAll('canvas.cerro')];
    for (const el of todos) if (!vistos.has(el)) { vistos.add(el); ojo.observe(el); }
    const lista = todos.map(el => ({ el, d: el.cerro, W: el.clientWidth, H: el.clientHeight, caja: el.getBoundingClientRect().width })).filter(m => m.d && m.W && m.H);
    for (const m of lista) {
      const { el, d } = m;
      m.e = Math.min(3, m.caja / m.W * devicePixelRatio) || 1;
      m.x1 = d.corte ?? d.v.length - 1;
      m.a1 = d.ayer && !d.sinAyer ? 1 : 0;
      m.x0 = el.x ?? m.x1;
      m.a0 = el.a ?? m.a1;
    }
    const inicio = performance.now(), quieto = M.reducedMotion();
    const cuadro = t => {
      const z = quieto ? 1 : Math.max(0, Math.min(1, (t - inicio) / DURACION)), s = 1 - Math.pow(1 - z, 3);
      let falta = false;
      for (const m of lista) {
        const mueve = m.x0 !== m.x1 || m.a0 !== m.a1;
        if (t !== inicio && !mueve) continue;
        m.el.x = m.x0 + (m.x1 - m.x0) * s;
        m.el.a = m.a0 + (m.a1 - m.a0) * s;
        if (mueve && z < 1) falta = true;
        // Si nada cambió desde la última vez, el lienzo ya está listo.
        const hecho = [m.W, m.H, m.e, m.el.x, m.el.a, JSON.stringify(m.d)].join('|');
        if (hecho === m.el.hecho) continue;
        m.el.hecho = hecho;
        dibujar(m.el, m.d, m);
      }
      if (falta) turno = requestAnimationFrame(cuadro);
    };
    cuadro(inicio);
  }

  // La escala de un cerro: el dato ocupa la parte de arriba y deja cuerpo abajo. `minimo` evita que una
  // variación mínima parezca grande.
  const hay = v => v.filter(x => x != null);
  function escala(valores, minimo, hondo = 0.95) {
    const v = hay(valores);
    if (!v.length) return { lo: 0, hi: 1 };
    const lo = Math.min(...v), hi = Math.max(...v), h = Math.max(minimo, hi - lo), c = (lo + hi) / 2;
    return { lo: c - h * hondo, hi: c + h * 0.56 };
  }
  // Varias series a la vez: cada una con su propio piso, pero la misma altura por unidad. Así se comparan sus formas.
  function escalas(series, minimo, hondo) {
    const alto = Math.max(minimo, ...series.map(hay).filter(v => v.length).map(v => Math.max(...v) - Math.min(...v)));
    return series.map(v => escala(v, alto, hondo));
  }
  // Dónde cae un valor dentro del cerro, para poner su número al lado.
  const altura = (z, { lo, hi }) => 'calc(' + MARGEN + 'px + (100% - ' + 2 * MARGEN + 'px) * ' + (1 - (z - lo) / (hi - lo)).toFixed(4) + ')';
  const MINIMO = { ph: 0.5, temp: 5 };

  window.Cerro = { lona, pintar, escala, escalas, altura, MINIMO };
})();
