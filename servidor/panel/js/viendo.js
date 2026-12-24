'use strict';
// «Viendo»: qué edificios y nodos quiere ver cada equipo. Se elige una vez y vale en todas las secciones,
// en el historial y en el modo pared. Queda en una cookie de un año: sin cuentas ni contraseñas.
(function () {
  const M = window.Monitor, D = window.Datos, { h } = M;
  const COOKIE = 'microalgas_equipo', UN_ANO = 31536000;
  let sinCookies = null; // Si el navegador no guarda cookies, se recuerda mientras la página esté abierta.

  // ---------- Lo que recuerda este equipo ----------
  // Un edificio elegido completo se guarda por su nombre: si después suma un nodo, también aparece.
  function recuerdo() {
    const p = new URLSearchParams(sinCookies ?? (new RegExp('(?:^|; )' + COOKIE + '=([^;]*)').exec(document.cookie)?.[1] || ''));
    return { e: p.getAll('e'), n: p.getAll('n'), avisar: p.get('avisar') !== '0', pista: p.get('pista') !== '0' };
  }
  function recordar(cambios) {
    const r = { ...recuerdo(), ...cambios }, p = aTexto(r);
    if (!r.avisar) p.set('avisar', '0');
    if (!r.pista) p.set('pista', '0');
    document.cookie = COOKIE + '=' + p + '; Max-Age=' + UN_ANO + '; Path=/; SameSite=Lax';
    sinCookies = document.cookie.includes(COOKIE + '=' + p) ? null : p.toString();
  }
  function aTexto(r, p = new URLSearchParams()) {
    for (const e of r.e) p.append('e', e);
    for (const n of r.n) p.append('n', n);
    return p;
  }
  const incluye = (r, q) => r.n.includes(q.clave) || r.e.includes(q.edificio.clave);
  // Si nada de lo elegido existe ya, es mejor mostrar todo que una pantalla vacía.
  function visibles(todos) {
    const r = recuerdo(), v = r.e.length || r.n.length ? todos.filter(q => incluye(r, q)) : todos;
    return v.length ? v : todos;
  }
  function comoSeGuarda(qs, eds) {
    const enteros = eds.filter(b => b.nodos.every(q => qs.includes(q)));
    if (enteros.length === eds.length) return { e: [], n: [] };
    return { e: enteros.map(b => b.clave), n: qs.filter(q => !enteros.some(b => b.nodos.includes(q))).map(q => q.clave) };
  }
  // Al cambiar de edificio un nodo que se estaba viendo, este equipo lo sigue viendo.
  function conservar(clave) {
    const r = recuerdo();
    if ((r.e.length || r.n.length) && !r.n.includes(clave)) recordar({ n: [...r.n, clave] });
  }

  // «todo», «Edificio A», «Edificios A y B» o «3 nodos».
  function nombrar(v, todos, eds) {
    if (v.length === todos.length) return 'todo';
    const enteros = eds.filter(b => b.nodos.every(q => v.includes(q)));
    if (enteros.length && enteros.reduce((a, b) => a + b.nodos.length, 0) === v.length) {
      if (enteros.length === 1) return enteros[0].nombre;
      const partes = enteros.map(b => /^(\S+)\s+(\S{1,3})$/.exec(b.nombre)), tipo = partes[0]?.[1];
      if (partes.length <= 4 && partes.every(p => p && p[1].toLowerCase() === tipo.toLowerCase())) return tipo + (/[aeiouáéíóú]$/i.test(tipo) ? 's ' : 'es ') + D.juntar(partes.map(p => p[2]));
    }
    return v.length === 1 ? v[0].nombre : v.length + ' nodos';
  }

  // ---------- Enlace compartido ----------
  // «?ver=1&e=edificio a» deja elegido lo mismo en el equipo que lo abre.
  let recibido = false;
  function recibirEnlace() {
    const url = new URL(location.href), p = url.searchParams;
    if (!p.has('ver')) return;
    const limpio = c => p.getAll(c).slice(0, 150).map(v => v.slice(0, 160));
    recordar({ e: limpio('e').map(v => v.toLowerCase()), n: limpio('n'), pista: false });
    recibido = true;
    for (const c of ['ver', 'e', 'n']) p.delete(c);
    history.replaceState(history.state, '', url.pathname + url.search);
  }
  function contarRecibido(todos, eds) {
    if (!recibido) return;
    recibido = false;
    const v = visibles(todos);
    M.avisar(v.length === todos.length ? 'Este equipo muestra todos los nodos.' : 'Este equipo ahora recuerda: ' + nombrar(v, todos, eds) + '.');
  }
  function enlacePara(qs, eds) {
    const url = new URL(location.href), r = qs.length ? comoSeGuarda(qs, eds) : { e: [], n: [] };
    for (const c of ['ver', 'e', 'n']) url.searchParams.delete(c);
    url.searchParams.set('ver', '1');
    aTexto(r, url.searchParams);
    return url.href;
  }

  // ---------- Botón y ventana ----------
  const flecha = () => h('svg:svg.flecha', { width: 12, height: 8, viewBox: '0 0 12 8', 'aria-hidden': 'true' }, h('svg:path', { d: 'M1 1.5l5 5 5-5' }));
  function boton({ todos, eds, alGuardar }) {
    const v = visibles(todos);
    return h('button.pastilla.viendo' + (v.length < todos.length ? '.activa' : ''), { 'aria-haspopup': 'dialog', title: 'Elegir qué edificios y nodos ver', onclick: () => abrir({ todos, eds, alGuardar }) }, h('span', null, 'Viendo: ' + nombrar(v, todos, eds)), flecha());
  }

  let V = null; // Lo que está pasando en la ventana; null = cerrada.
  const dialogo = h('dialog.elegir-nodos', { id: 'elegir-nodos', 'aria-labelledby': 'elegir-titulo' });
  document.body.append(dialogo);
  dialogo.addEventListener('close', () => { V = null; dialogo.replaceChildren(); });

  function abrir({ todos, eds, alGuardar, ademas = [] }) {
    const v = visibles(todos), elegidos = v.length < todos.length ? v : [];
    V = { todos, eds, alGuardar, puestos: new Set([...elegidos, ...ademas].map(q => q.clave)), busca: '', avisar: recuerdo().avisar, copiado: '' };
    pintar();
    dialogo.showModal();
    dialogo.scrollTop = 0;
  }

  function grupo(b, qs) {
    const claves = qs.map(q => q.clave), entero = claves.every(c => V.puestos.has(c)), alguno = claves.some(c => V.puestos.has(c));
    const poner = (cuales, si) => { for (const c of cuales) V.puestos[si ? 'add' : 'delete'](c); V.copiado = ''; pintar(); };
    return h('div.grupo-nodos', { 'data-clave': 'g-' + b.clave, role: 'group', 'aria-label': b.nombre },
      h('button.grupo-todo', { role: 'checkbox', 'aria-checked': entero ? 'true' : alguno ? 'mixed' : 'false', onclick: () => poner(claves, !entero) },
        h('span.casilla', { 'aria-hidden': 'true' }, h('svg:svg', { width: 14, height: 11, viewBox: '0 0 14 11' }, h('svg:path', { d: entero ? 'M1.5 5.5l4 4 7-8' : alguno ? 'M2 5.5h10' : 'M0 0' }))),
        h('span', null, h('b', null, b.nombre), h('small', null, [b.cultivo, D.contar(qs.length, 'nodo', 'nodos')].filter(Boolean).join(', ')))),
      h('div.grupo-numeros', null, qs.map(q => { const si = V.puestos.has(q.clave); return h('button.elegible' + (q.conNumero ? '' : '.con-nombre'), { 'aria-pressed': String(si), 'aria-label': q.nombre + '. ' + q.corto, title: q.nombre, onclick: () => poner([q.clave], !si) }, q.conNumero ? q.id : q.nombre); })));
  }

  function pintar() {
    if (!V) return;
    const { todos, eds } = V, palabras = D.plano(V.busca).split(' ').filter(Boolean), texto = q => D.plano([q.nombre, q.edificio.nombre, q.cultivo, q.corto, q.d.nodo].join(' '));
    const hallados = todos.filter(q => { const t = texto(q); return palabras.every(p => t.includes(p)); }), grupos = D.soloDe(eds, hallados), puestos = todos.filter(q => V.puestos.has(q.clave)), n = puestos.length;
    M.igualarHijos(dialogo, [
      h('header', null, h('h2', { id: 'elegir-titulo' }, '¿Qué quieres ver en este equipo?'), h('p', null, 'Se mantiene en todas las secciones y al volver a abrir el panel. Cada equipo recuerda lo suyo.')),
      h('label.campo', null, 'Buscar', h('input', { type: 'search', valor: V.busca, placeholder: 'Nombre, edificio o cultivo', autocomplete: 'off', oninput: e => { V.busca = e.target.value; pintar(); } })),
      h('div.grupos', null, grupos.map(b => grupo(b, b.nodos)), !grupos.length && h('p', null, 'Ningún nodo coincide con esa búsqueda.')),
      h('label.marcar', null, h('input', { type: 'checkbox', marcado: V.avisar, onchange: e => { V.avisar = e.target.checked; } }), 'Avisarme también si falla uno que no elegí'),
      h('footer', null,
        h('button.texto', { onclick: async () => { const bien = await M.copiar(enlacePara(puestos, eds)); if (V) { V.copiado = bien ? 'Enlace copiado' : 'No se pudo copiar'; pintar(); } } }, V.copiado || 'Copiar enlace de esta vista'),
        h('span.pastillas', null,
          h('button.pastilla', { onclick: () => dialogo.close() }, 'Cancelar'),
          h('button.pastilla', { onclick: () => { V.puestos = new Set(todos.map(q => q.clave)); V.copiado = ''; pintar(); } }, 'Elegir todo'),
          h('button.pastilla.principal', { disabled: !n, onclick: guardar }, !n ? 'Elige al menos uno' : n === todos.length ? 'Ver todo' : 'Ver ' + D.contar(n, 'nodo', 'nodos')))),
    ]);
  }

  function guardar() {
    const { todos, eds, alGuardar, avisar } = V, puestos = todos.filter(q => V.puestos.has(q.clave));
    recordar({ ...comoSeGuarda(puestos, eds), avisar, pista: false });
    dialogo.close();
    M.avisar(puestos.length === todos.length ? 'Listo. Este equipo vuelve a mostrar todo.' : 'Listo. Este equipo recuerda: ' + nombrar(puestos, todos, eds) + '.');
    alGuardar();
  }

  // Ctrl o ⌘ + K, como en otros programas para buscar.
  document.addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
    const abre = document.querySelector('.pastilla.viendo');
    if (abre) { e.preventDefault(); abre.click(); }
  });

  recibirEnlace();
  window.Viendo = { recuerdo, recordar, visibles, conservar, nombrar, boton, abrir, contarRecibido };
})();
