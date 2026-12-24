'use strict';
// Dibujos ASCII animados. Cada edificio tiene su microalga, cada momento del día su cielo, y todas
// las especies juntas forman la gota de agua de la vista General.
// Cada función recibe (t, columnas, filas, energia, oscuro) y devuelve texto; `energia` baja cuando
// el nodo deja de enviar datos y el dibujo se va desarmando.
(function () {
  const VUELTA = Math.PI * 2, RAMPA = ' .,:;-=+*ox%#@';
  // Math.hypot y el seno son lentos: estas versiones dejan los dibujos livianos para una Raspberry Pi.
  const dist = (x, y) => Math.sqrt(x * x + y * y);
  const azar = (a, b, c) => { let n = Math.imul(a + 71, 374761393) ^ Math.imul(b + 13, 668265263) ^ Math.imul(c + 37, 1274126177); n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 4294967296; };
  const letra = d => RAMPA.charAt(Math.round(Math.max(0, Math.min(1, d)) * 13));
  const sombra = (luz, oscuro) => oscuro ? 0.27 + 0.73 * luz : 0.98 - 0.74 * luz;
  // Luz sobre una esfera de radio r, o -1 si el punto queda afuera.
  const luzDe = (x, y, r) => { const q = (x * x + y * y) / (r * r); return q >= 1 ? -1 : Math.max(0, (-0.45 * x - 0.6 * y) / r + 0.66 * Math.sqrt(1 - q)); };

  function lienzo(t, cols, rows, energia, densidad) {
    const cx = cols / 2, cy = rows / 2, salida = [];
    for (let j = 0; j < rows; j++) {
      let fila = '';
      for (let i = 0; i < cols; i++) {
        let d = densidad((i + 0.5 - cx) * 0.5 / cy, (j + 0.5 - cy) / cy, i, j);
        if (d > 0 && energia < 0.2 && azar(i, j, Math.floor(t * 3)) < 0.55) d *= 0.15;
        fila += d > 0 ? letra(d) : ' ';
      }
      salida.push(fila);
    }
    return salida.join('\n');
  }

  // Chlorella: una esfera que gira y respira.
  function esfera(t, cols, rows, e, oscuro) {
    const tt = t * (0.25 + 0.75 * e), radio = 0.9 * (1 + 0.03 * e * Math.sin(tt * 1.6)), giro = tt * 0.45, co = Math.cos(giro), si = Math.sin(giro);
    return lienzo(t, cols, rows, 1, (u, v, i, j) => {
      const a = Math.atan2(v, u);
      let r = radio * (1 + 0.035 * e * Math.sin(5 * a + tt * 2.2) + 0.02 * Math.sin(3 * a - tt * 1.4));
      if (e < 0.2) r *= 1 + 0.12 * (azar(i, j, 1) - 0.5);
      if (dist(u, v) >= r) return 0;
      const nx = u / r, ny = v / r, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), px = nx * co + nz * si, pz = nz * co - nx * si;
      const luz = Math.max(0, -0.45 * nx - 0.6 * ny + 0.66 * nz), borde = Math.pow(1 - nz, 2.2);
      const clorofila = (px * 0.55 + ny * 0.35 + pz * 0.75 > 0.05 ? 1 : 0.22) * (0.4 + 0.6 * e), pirenoide = dist(dist(px - 0.15, ny + 0.25), pz - 0.55) < 0.3 ? 1 : 0;
      const grano = azar(Math.floor(px * 7), Math.floor(ny * 7), Math.floor(pz * 7)) > 0.86 ? 0.3 * e : 0;
      const d = oscuro ? 0.12 + 0.45 * luz + 0.35 * clorofila + 0.4 * borde + grano + 0.35 * pirenoide + 0.6 * Math.pow(luz, 10)
        : 0.2 + 0.22 * (1 - luz) + 0.36 * clorofila + 0.42 * borde + grano + 0.4 * pirenoide - Math.pow(luz, 28);
      return e < 0.2 && azar(i, j, Math.floor(t * 3)) < 0.55 ? d * 0.15 : d;
    });
  }

  // Espirulina: un tubo en espiral que gira sobre su eje.
  function espiral(t, cols, rows, e, oscuro) {
    const cx = cols / 2, cy = rows / 2, mini = rows < 18, prof = new Float32Array(cols * rows).fill(-9), luz = new Float32Array(cols * rows), atras = new Uint8Array(cols * rows);
    const R = mini ? 0.44 : 0.4, ancho = mini ? 0.115 : 0.15, k = (mini ? 2.2 : 3) * Math.PI, ca = Math.cos(mini ? -0.35 : -0.6), sa = Math.sin(mini ? -0.35 : -0.6);
    const pasos = rows * 14, lados = Math.max(10, Math.round(rows * 0.8)), caras = Array.from({ length: lados }, (_, b) => [Math.cos(b / lados * VUELTA), Math.sin(b / lados * VUELTA)]), giro = t * (0.25 + 0.75 * e) * 0.9;
    for (let s = 0; s <= pasos; s++) {
      const q = s / pasos * 2 - 1, a = q * k + giro, co = Math.cos(a), si = Math.sin(a), g = Math.sqrt(0.81 + R * k * R * k), tx = 0.9 / g, ty = -R * k * si / g, tz = R * k * co / g;
      const grosor = ancho * (1 - 0.6 * Math.pow(q, 10)), bx = ty * si - tz * co, by = -tx * si, bz = tx * co;
      for (const [c, d] of caras) {
        const nx = bx * d, ny = co * c + by * d, nz = si * c + bz * d;
        const x = q * 0.9 + grosor * nx, y = R * co + grosor * ny, z = R * si + grosor * nz, i = Math.floor((x * ca - y * sa) * 2 * cy + cx), j = Math.floor((x * sa + y * ca) * cy + cy), n = j * cols + i;
        if (i < 0 || j < 0 || i >= cols || j >= rows || z <= prof[n]) continue;
        prof[n] = z;
        luz[n] = Math.max(0, -0.45 * (nx * ca - ny * sa) - 0.6 * (nx * sa + ny * ca) + 0.66 * nz) * (0.55 + 0.6 * (z + R));
        atras[n] = z < -0.1 ? 1 : 0;
      }
    }
    return lienzo(t, cols, rows, e, (u, v, i, j) => {
      const n = j * cols + i;
      if (prof[n] <= -9) return 0;
      return atras[n] ? (mini ? 0.44 : oscuro ? 0.2 : 0.3) : Math.max(mini ? 0.72 : 0, sombra(Math.min(1, luz[n] * 1.15), oscuro));
    });
  }

  // Diatomea: una concha de vidrio redonda, con costillas, anillos y una roseta al centro.
  function diatomea(t, cols, rows, e) {
    const mini = rows < 18, n = mini ? 8 : rows < 34 ? 14 : rows < 56 ? 20 : 28, giro = t * 0.12 * (0.25 + 0.75 * e);
    return lienzo(t, cols, rows, e, (u, v) => {
      const d = dist(u, v);
      if (d > 0.93) return 0;
      const a = Math.atan2(v, u) + giro, onda = 0.84 + 0.16 * Math.sin(d * 11 - t * 1.4 * e), sol = 0.9 - 0.16 * (u + v), costilla = Math.cos(a * n);
      const petalo = 0.17 + 0.2 * Math.pow(0.5 + 0.5 * Math.cos(a * 7), 0.8);
      let s = 0.12;
      if (mini) s = d > 0.72 ? 0.95 : d > 0.4 ? (costilla > 0 ? 0.62 : 0.1) : d > 0.3 ? 0.1 : 0.85;
      else if (d > 0.85) s = 0.98;
      else if (d > 0.79) s = 0.12;
      else if (d > 0.52) s = costilla > 0.1 ? 0.5 + 0.34 * costilla : 0.12;
      else if (d > 0.45) s = 0.92;
      else if (d < 0.09) s = 0.12;
      else if (d < petalo) s = 0.62 + 0.3 * (petalo - d) / 0.2;
      return Math.max(0.1, s * onda * sol);
    });
  }

  // Volvox: una colonia transparente con sus hijas girando dentro.
  const HIJAS = [[0.4, 0.16, 0.2, 0.25], [-0.42, -0.06, 0.24, 0.23], [0.04, -0.46, -0.24, 0.2], [-0.16, 0.44, -0.2, 0.21], [0.3, -0.24, -0.46, 0.17]];
  function volvox(t, cols, rows, e, oscuro) {
    const mini = rows < 18, cx = cols / 2, cy = rows / 2, giro = t * 0.4 * (0.25 + 0.75 * e), co = Math.cos(giro), si = Math.sin(giro), N = mini ? 44 : Math.min(620, rows * 9), puntos = new Int8Array(cols * rows);
    for (let k = 0; k < N; k++) {
      const y = 1 - 2 * (k + 0.5) / N, r = Math.sqrt(1 - y * y), a = k * 2.39996, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const i = Math.floor((x * co + z * si) * 0.88 * 2 * cy + cx), j = Math.floor(y * 0.88 * cy + cy), n = j * cols + i;
      if (i >= 0 && j >= 0 && i < cols && j < rows && puntos[n] < 1) puntos[n] = z * co - x * si > 0 ? 2 : -1;
    }
    const hijas = HIJAS.map(([x, y, z, r]) => [x * co + z * si, y, z * co - x * si, mini ? r * 1.15 : r]).sort((a, b) => b[2] - a[2]);
    return lienzo(t, cols, rows, e, (u, v, i, j) => {
      const p = puntos[j * cols + i], d = dist(u, v);
      if (d > 0.95) return 0;
      for (const [x, y, z, r] of hijas) { const luz = luzDe(u - x, v - y, r); if (luz >= 0) return sombra(luz, oscuro) * (z > -0.1 ? 1 : 0.7); }
      if (d > (mini ? 0.78 : 0.87)) return (mini ? 0.55 : 0.42) + 0.3 * Math.max(0, oscuro ? -u - v : u + v);
      return p === 2 ? 0.62 : p === -1 ? 0.12 : 0;
    });
  }

  // Scenedesmus: cuatro células tomadas de la mano, con sus espinas.
  function cuarteto(t, cols, rows, e, oscuro) {
    const ang = 0.16 * Math.sin(t * 0.6 * e) - 0.12, c = Math.cos(ang), s = Math.sin(ang);
    return lienzo(t, cols, rows, e, (u0, v0) => {
      const u = u0 * c + v0 * s, v = v0 * c - u0 * s;
      for (let k = 0; k < 4; k++) {
        const x = (k - 1.5) * 0.33, alto = (k % 3 ? 0.56 : 0.47) * (1 + 0.03 * Math.sin(t * 1.5 * e + k)), y = k % 2 ? 0.05 : -0.05, luz = luzDe((u - x) / 0.175, (v - y) / alto, 1);
        if (luz >= 0) return sombra(luz, oscuro) * (dist((u - x) * 2, v - y - 0.12) < 0.13 ? 0.55 : 1);
      }
      const q = Math.abs(u) - 0.6, w = Math.abs(v) - 0.36;
      return q > 0 && w > 0 && q < 0.3 && Math.abs(w - 1.7 * q * (0.7 + q)) < (rows < 18 ? 0.09 : 0.035) ? 0.5 : 0;
    });
  }

  // Chlamydomonas: nada con sus dos flagelos.
  function nadadora(t, cols, rows, e, oscuro) {
    const mini = rows < 18, y0 = 0.24 + 0.03 * Math.sin(t * 2 * e);
    return lienzo(t, cols, rows, e, (u, v) => {
      const luz = luzDe(u / 0.46, (v - y0) / 0.58, 1);
      if (luz >= 0) {
        if (dist(u - 0.24, v - y0 + 0.16) < 0.07) return 1;
        return (oscuro ? 0.3 + 0.7 * luz : 0.98 - 0.72 * luz) * (0.4 + 0.6 * (v - y0 > -0.08 + 0.5 * u * u ? 1 : 0.55));
      }
      const largo = (y0 - 0.54 - v) / 0.62;
      if (largo < 0 || largo > 1) return 0;
      const x = 0.05 + 0.62 * Math.pow(largo, 0.8) + 0.09 * Math.sin(largo * 7 - t * 5 * e) * largo;
      return Math.abs(Math.abs(u) - x) < (mini ? 0.07 : 0.028) ? 0.7 - 0.35 * largo : 0;
    });
  }

  function sol(t, cols, rows, e, oscuro) {
    return lienzo(t, cols, rows, 1, (u, v) => {
      const d = dist(u, v), a = Math.atan2(v, u) + t * 0.04;
      if (d < 0.52) return Math.max(0.3, Math.min(1, (oscuro ? 1.02 - 0.75 * d : 0.42 + 0.9 * d) + 0.17 * Math.sin(u * 10 + t * 0.7 + 2 * Math.sin(v * 7 - t * 0.5)) * Math.cos(v * 11 - t * 0.6)));
      const p = a / VUELTA * 12, k = Math.round(p), largo = (((k % 2) + 2) % 2 ? 0.8 : 0.95) + 0.03 * Math.sin(t * 1.4 + k * 2), q = (d - 0.6) / (largo - 0.6);
      return q > 0 && q < 1 && Math.abs(p - k) * d * 0.52 < 0.095 * (1 - 0.75 * q) ? 0.92 - 0.5 * q : 0;
    });
  }

  const CRATERES = [[-0.3, -0.25, 0.17], [-0.1, 0.32, 0.2], [-0.52, 0.16, 0.1], [0.12, -0.05, 0.12], [-0.22, 0.02, 0.08], [0.2, 0.46, 0.09], [-0.02, -0.55, 0.12]];
  function luna(t, cols, rows) {
    return lienzo(t, cols, rows, 1, (u, v, i, j) => {
      const d = dist(u, v) / 0.78;
      if (d >= 1) return azar(i, j, 5) > 0.988 ? 0.12 + 0.5 * Math.pow(0.5 + 0.5 * Math.sin(t * 1.3 + azar(i, j, 6) * 40), 3) : 0;
      let luz = Math.max(0, -u + 0.36 * Math.sqrt(1 - d * d) - 0.12 * v);
      for (const [x, y, r] of CRATERES) { const q = dist(u - x - 0.02 * Math.sin(t * 0.2), v - y) / r; if (q < 1) luz *= q > 0.72 ? 1.18 : 0.62; }
      return luz < 0.03 ? (d > 0.965 ? 0.1 : 0) : 0.12 + 0.95 * luz + 0.08 * (azar(i, j, 2) - 0.5);
    });
  }

  // Una gota de agua al microscopio: todas las especies juntas, dando vueltas despacio.
  function gota(t, cols, rows, e, oscuro) {
    const hoja = Array.from({ length: rows }, () => new Array(cols).fill(' ')), filas = q => Math.round(rows * q);
    const pegar = (texto, u, v) => {
      const f = texto.split('\n'), i0 = Math.round(cols / 2 + u * rows - f[0].length / 2), j0 = Math.round(rows / 2 + v * rows / 2 - f.length / 2);
      f.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] !== ' ' && hoja[j0 + j] && i0 + i >= 0 && i0 + i < cols) hoja[j0 + j][i0 + i] = r[i]; });
    };
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const u = (i + 0.5 - cols / 2) / rows, v = (j + 0.5 - rows / 2) * 2 / rows, d = dist(u, v);
      if (d > 0.945 && d < 0.99) hoja[j][i] = letra(0.3 + 0.32 * Math.sin(2 * Math.atan2(v, u) - t * 0.5));
      else if (d < 0.9 && azar(i, j, Math.floor(t * 0.35 + azar(i, j, 8))) > 0.989) hoja[j][i] = '.';
    }
    [[espiral, 0.3], [diatomea, 0.26], [cuarteto, 0.27], [esfera, 0.25], [nadadora, 0.28]].forEach(([f, q], k) => {
      const a = k / 5 * VUELTA + t * 0.05, r = 0.625 + 0.015 * Math.sin(t * 0.7 + k * 2);
      pegar(f(t + k * 4, filas(q) * 2, filas(q), e, oscuro), r * Math.cos(a), r * Math.sin(a));
    });
    pegar(volvox(t, filas(0.27) * 2, filas(0.27), e, oscuro), 0.02 * Math.sin(t * 0.5), 0.02 * Math.cos(t * 0.4));
    return hoja.map(f => f.join('')).join('\n');
  }

  // Un cerro de caracteres con la forma de las últimas 24 horas; las horas sin datos quedan vacías.
  function relieve(valores, t, cols, rows) {
    const ok = valores.filter(v => v != null), lo = Math.min(...ok), alto = Math.max(...ok) - lo || 1, cerro = [], salida = [];
    for (let i = 0; i < cols; i++) {
      const p = i / (cols - 1) * (valores.length - 1), a = Math.floor(p), b = Math.min(valores.length - 1, a + 1), m = (1 - Math.cos((p - a) * Math.PI)) / 2;
      cerro.push(valores[a] == null || valores[b] == null ? 0 : (0.16 + 0.8 * (valores[a] * (1 - m) + valores[b] * m - lo) / alto) * rows);
    }
    for (let j = 0; j < rows; j++) salida.push(cerro.map((h, i) => { const q = h - (rows - 1 - j); return q <= 0 ? ' ' : q < 1 && h > 0 ? '@' : letra(0.86 - 0.1 * q + 0.07 * Math.sin(i * 0.35 + j - t * 0.9)); }).join(''));
    return salida.join('\n');
  }

  // Con el mismo nombre que guarda cada nodo en su configuración.
  const ESPECIES = { esfera, espiral, diatomea, volvox, cuarteto, nadadora };

  // ---------- Ponerlos en pantalla ----------
  // Cada dibujo son tres capas de texto, una por tono: así la microalga tiene volumen de verdad.
  const { h } = window.Monitor;
  const CAPAS = [/[^ .,:;\-\n]/g, /[^=+*o\n]/g, /[^x%#@\n]/g];

  function arte(clase, pintor) {
    return h('span.arte.' + clase, { 'aria-hidden': 'true', dibujo: pintor }, h('span'), h('span'), h('span'));
  }

  function pintar(nodo, t) {
    const texto = nodo.dibujo(t);
    CAPAS.forEach((otras, k) => { nodo.children[k].textContent = texto.replace(otras, ' '); });
    nodo.pintado = true;
  }

  // Un solo reloj mueve todos los dibujos visibles. Mide lo que tarda la pantalla completa (cálculo y
  // pintado) y baja el ritmo si el equipo es lento, para dejarle aire a una Raspberry Pi.
  const quieto = window.Monitor.reducedMotion(), RITMO = 140, RITMO_LENTO = 700;
  function cuadro() {
    const t = quieto ? 1.7 : performance.now() / 1000;
    // Primero se mide todo y después se escribe: así el navegador acomoda la página una sola vez.
    const visibles = [...document.querySelectorAll('.arte')].filter(nodo => {
      if (!nodo.pintado || quieto) return !nodo.pintado;
      const caja = nodo.getBoundingClientRect();
      return caja.bottom > 0 && caja.top < window.innerHeight;
    });
    for (const nodo of visibles) pintar(nodo, t);
  }
  // requestAnimationFrame se detiene solo cuando la pestaña no se ve.
  function animar() {
    requestAnimationFrame(() => {
      const inicio = performance.now();
      cuadro();
      setTimeout(() => setTimeout(animar, Math.min(RITMO_LENTO, Math.max(RITMO, (performance.now() - inicio) * 3))));
    });
  }
  // Los recién creados se dibujan enseguida, para que no aparezcan vacíos.
  function estrenar() { const t = quieto ? 1.7 : performance.now() / 1000; for (const nodo of document.querySelectorAll('.arte')) if (!nodo.pintado || quieto) pintar(nodo, t); }

  window.Dibujos = { ESPECIES, esfera, cuarteto, gota, sol, luna, relieve, arte, animar, estrenar };
})();
