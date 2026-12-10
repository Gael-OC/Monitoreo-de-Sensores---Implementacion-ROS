'use strict';
// Node finder (Ctrl/⌘ K): search the whole network, preview a node's state and
// last 24 h before putting it on screen, and add or remove it without leaving.
// One instance per page; app.js says what "selected" means there (the nodes on
// screen, or the modules compared in Historial) and how many fit.
(function () {
  const M = window.Monitor;
  const ORDER = { stale: 0, late: 1, ok: 2, waiting: 3 };
  const STATE_WORDS = { ok: 'recibiendo al dia', late: 'atrasado atrasados', stale: 'sin datos', waiting: 'esperando señal' };
  const plain = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const isMac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || '');

  function create(options) {
    const $ = id => document.getElementById(id);
    const dialog = $('finder'), input = $('finder-input'), list = $('finder-list'), preview = $('finder-preview');
    let items = [], active = 0, note = '', lastPointer = null;

    function selected() { return options.selected(); }
    function room() { return options.max - selected().length; }

    function stateText(d, st) {
      if (st.state === 'waiting') return 'Esperando la primera señal';
      if (st.state === 'ok') return 'Recibiendo · hace ' + M.ageText(st.age);
      return (st.state === 'late' ? 'Atrasado' : 'Sin datos') + ' · hace ' + M.ageText(st.age);
    }

    function haystack(d, st) {
      return plain([M.name(d), d.device_id, d.location, d.gateway_id, 'nodo ' + d.num, M.context(d.latest?.context || d.context), STATE_WORDS[st.state]].join(' '));
    }

    function matches(d, st, words) {
      const text = haystack(d, st);
      return words.every(w => (w === 'atencion' ? st.state === 'late' || st.state === 'stale' : text.includes(w)));
    }

    // Flat list of options with section headers in between.
    function build() {
      const devices = options.devices(), states = options.states(), on = new Set(selected());
      const query = plain(input.value.trim()), words = query.split(/\s+/).filter(Boolean);
      const byAttention = (a, b) => ORDER[states.get(a._id).state] - ORDER[states.get(b._id).state] || a.num - b.num;
      const out = [];
      const nodeItem = d => ({ kind: 'node', d, st: states.get(d._id), on: on.has(d._id) });
      if (!words.length) {
        const shown = selected().map(id => devices.find(d => d._id === id)).filter(Boolean);
        if (shown.length) out.push({ kind: 'head', text: options.selectedLabel + ' · ' + shown.length }, ...shown.map(nodeItem));
        const rest = devices.filter(d => !on.has(d._id)), places = [...new Set(rest.map(d => d.location || ''))].sort((a, b) => a.localeCompare(b, 'es'));
        for (const place of places) {
          const group = rest.filter(d => (d.location || '') === place).sort(byAttention);
          out.push({ kind: 'head', text: (place || 'Sin ubicación') + ' · ' + group.length }, ...group.map(nodeItem));
        }
      } else {
        const places = [...new Set(devices.map(d => d.location).filter(Boolean))].filter(p => words.every(w => plain(p).includes(w)));
        if (places.length) {
          out.push({ kind: 'head', text: places.length === 1 ? 'Ubicación' : 'Ubicaciones' });
          for (const place of places) out.push({ kind: 'place', place, nodes: devices.filter(d => d.location === place), states, on });
        }
        const found = devices.filter(d => matches(d, states.get(d._id), words)).sort(byAttention);
        out.push({ kind: 'head', text: 'Nodos · ' + (found.length === 1 ? '1 resultado' : found.length + ' resultados') }, ...found.map(nodeItem));
        if (!found.length && !places.length) out.push({ kind: 'empty', text: 'Ningún nodo coincide con «' + input.value.trim() + '».' });
      }
      return { out, words };
    }

    // Wrap the first matching word in <mark>, using the text's own accents.
    function highlight(text, words) {
      const span = M.el('span', 'finder-name');
      const word = words.find(w => w !== 'atencion' && plain(text).includes(w));
      if (!word) { span.textContent = text; return span; }
      const at = plain(text).indexOf(word);
      span.append(text.slice(0, at), M.el('mark', '', text.slice(at, at + word.length)), text.slice(at + word.length));
      return span;
    }

    function dot(state) {
      const node = M.el('span', 'state-dot');
      node.setAttribute('aria-hidden', 'true');
      node.dataset.state = state;
      return node;
    }

    function phOf(d) {
      const m = d.latest?.measurements?.ph;
      return m && m.quality !== 'invalid' ? M.number(m.value, 2) : '—';
    }

    function placeInfo(item) {
      const count = M.counts(item.nodes.map(d => item.states.get(d._id)));
      const inside = item.nodes.filter(d => item.on.has(d._id)).length, missing = item.nodes.length - inside;
      const parts = [item.nodes.length + (item.nodes.length === 1 ? ' nodo' : ' nodos')];
      if (inside) parts.push(inside + ' ya ' + (options.max === M.MAX_SHOWN ? 'en pantalla' : 'en el gráfico'));
      parts.push(count.stale || count.late ? [count.stale && count.stale + ' sin datos', count.late && count.late + (count.late === 1 ? ' atrasado' : ' atrasados')].filter(Boolean).join(' · ') : 'sin alertas');
      const all = !missing, adds = Math.min(missing, room());
      return { text: parts.join(' · '), all, adds, action: all ? 'Quitar ' + (inside === 1 ? 'el nodo' : 'los ' + inside) : adds ? 'Añadir ' + (adds === missing ? (missing === item.nodes.length ? 'los ' + missing : 'los ' + missing + ' restantes') : adds + ' de ' + missing) : 'Sin lugar' };
    }

    function render(reveal) {
      const scroll = list.scrollTop;
      const { out, words } = build();
      items = out;
      const options_ = items.map((it, i) => (it.kind === 'node' || it.kind === 'place') ? i : -1).filter(i => i >= 0);
      if (!options_.includes(active)) active = options_[0] ?? -1;
      const full = room() <= 0;
      list.replaceChildren(...items.map((it, i) => {
        if (it.kind === 'head') return M.el('div', 'finder-head', it.text);
        if (it.kind === 'empty') return M.el('p', 'finder-empty', it.text);
        const row = M.el('div', 'finder-option');
        row.id = 'finder-opt-' + i;
        row.setAttribute('role', 'option');
        row.classList.toggle('active', i === active);
        row.addEventListener('pointermove', e => {
          if (lastPointer === e.clientX + ',' + e.clientY) return;
          lastPointer = e.clientX + ',' + e.clientY;
          if (active !== i) { active = i; paintActive(); }
        });
        row.addEventListener('click', e => { active = i; choose(e.shiftKey); input.focus(); });
        if (it.kind === 'place') {
          const info = placeInfo(it), dots = M.el('span', 'finder-dots');
          dots.setAttribute('aria-hidden', 'true');
          dots.append(...it.nodes.slice(0, 6).map(d => dot(it.states.get(d._id).state)));
          const texts = M.el('span', 'finder-texts');
          texts.append(highlight(it.place, words), M.el('span', 'finder-sub', info.text));
          row.classList.add('place');
          row.setAttribute('aria-selected', String(info.all));
          row.append(dots, texts, M.el('span', 'finder-action', info.action));
          return row;
        }
        const d = it.d, st = it.st, disabled = !it.on && full;
        row.dataset.state = st.state;
        row.setAttribute('aria-selected', String(it.on));
        if (disabled) row.setAttribute('aria-disabled', 'true');
        const num = M.el('span', 'finder-num', String(d.num));
        num.classList.toggle('on', it.on);
        const sub = M.el('span', 'finder-sub');
        sub.append(dot(st.state), M.el('span', 'finder-state', stateText(d, st)), M.el('span', 'finder-id', '· ' + d.device_id));
        const texts = M.el('span', 'finder-texts');
        texts.append(highlight(M.name(d), words), sub);
        const end = M.el('span', 'finder-end');
        if (it.on) end.append(M.el('span', 'finder-on', options.max === M.MAX_SHOWN ? 'En pantalla' : 'En el gráfico'));
        const key = M.el('kbd', 'finder-enter', it.on ? '↵ quitar' : disabled ? 'lleno' : '↵ añadir');
        end.append(key);
        const ph = M.el('span', 'finder-ph');
        ph.append(phOf(d), M.el('small', '', 'pH'));
        row.append(num, texts, end, ph);
        return row;
      }));
      const n = selected().length;
      $('finder-count').textContent = options.countText(n);
      $('finder-count').classList.toggle('full', full);
      list.scrollTop = reveal ? 0 : scroll;
      paintActive(false);
    }

    // `reveal` only when the keyboard moved: a refresh must not undo the user's scrolling.
    function paintActive(reveal) {
      for (const row of list.querySelectorAll('.finder-option')) row.classList.toggle('active', row.id === 'finder-opt-' + active);
      const row = $('finder-opt-' + active);
      if (row) { input.setAttribute('aria-activedescendant', row.id); if (reveal) row.scrollIntoView({ block: 'nearest' }); }
      else input.removeAttribute('aria-activedescendant');
      renderPreview();
    }

    function spark(rows, key) {
      const points = (rows || []).filter(r => r.measurements?.[key]).map(r => ({ t: Date.parse(r.timestamp), v: r.measurements[key].value, lo: r.summary?.[key]?.min, hi: r.summary?.[key]?.max }));
      if (!points.length) return null;
      const end = Date.now(), start = (Math.floor(end / 3600000) - 23) * 3600000;
      const lows = points.map(p => p.lo ?? p.v), highs = points.map(p => p.hi ?? p.v);
      let lo = Math.min(...lows), hi = Math.max(...highs);
      if (hi - lo < 0.02) { lo -= 0.05; hi += 0.05; }
      const W = 300, H = 70, P = 6, X = t => P + (t + 1800000 - start) / (end - start) * (W - 2 * P), Y = v => P + (hi - v) / (hi - lo) * (H - 2 * P);
      let line = '', band = '', top = [], bottom = [], prev = null;
      const flush = () => { if (top.length > 1) band += 'M' + top.join(' L') + ' L' + bottom.reverse().join(' L') + ' Z '; top = []; bottom = []; };
      for (const p of points) {
        const joined = prev !== null && p.t - prev <= 3600000 * 1.1;
        if (!joined) flush();
        line += (joined ? ' L' : ' M') + X(p.t).toFixed(1) + ' ' + Y(p.v).toFixed(1);
        if (p.lo != null) { top.push(X(p.t).toFixed(1) + ' ' + Y(p.hi).toFixed(1)); bottom.push(X(p.t).toFixed(1) + ' ' + Y(p.lo).toFixed(1)); }
        prev = p.t;
      }
      flush();
      const svg = M.svg('svg', { viewBox: '0 0 ' + W + ' ' + H, preserveAspectRatio: 'none', class: 'pv-spark', role: 'img',
        'aria-label': M.label(key) + ' de las últimas 24 horas, entre ' + M.number(Math.min(...lows), M.decimals(key)) + ' y ' + M.number(Math.max(...highs), M.decimals(key)) });
      if (band) svg.append(M.svg('path', { class: 'pv-band', d: band.trim() }));
      svg.append(M.svg('path', { class: 'pv-line', d: line.trim(), 'vector-effect': 'non-scaling-stroke' }));
      return { svg, range: M.number(Math.min(...lows), M.decimals(key)) + ' – ' + M.number(Math.max(...highs), M.decimals(key)) };
    }

    function renderPreview() {
      const it = items[active];
      const parts = [M.el('span', 'eyebrow', 'VISTA PREVIA')];
      if (!it || (it.kind !== 'node' && it.kind !== 'place')) {
        parts.push(M.el('p', 'pv-empty', options.devices().length ? 'Mueve las flechas o pasa el mouse sobre un nodo para revisarlo antes de añadirlo.' : 'Esperando el primer módulo.'));
        preview.replaceChildren(...parts);
        return;
      }
      const left = room();
      if (it.kind === 'place') {
        const info = placeInfo(it), head = M.el('div', 'pv-head'), titles = M.el('div', 'pv-titles');
        titles.append(M.el('h3', '', it.place), M.el('span', 'pv-ids', info.text));
        head.append(titles);
        const rows = M.el('ul', 'pv-list');
        rows.append(...it.nodes.map(d => {
          const li = M.el('li'), st = it.states.get(d._id);
          li.dataset.state = st.state;
          li.append(dot(st.state), M.el('span', 'pv-list-name', M.name(d)), M.el('span', 'pv-list-state', st.state === 'ok' ? 'al día' : M.STATES[st.state].toLowerCase()), M.el('strong', '', phOf(d)));
          return li;
        }));
        parts.push(head, rows, actions(info.all ? 'Quitar de ' + options.where : info.adds ? 'Añadir a ' + options.where : 'No queda lugar', !info.all && !info.adds, left));
        preview.replaceChildren(...parts);
        return;
      }
      const d = it.d, st = it.st, head = M.el('div', 'pv-head'), num = M.el('span', 'pv-num', String(d.num)), titles = M.el('div', 'pv-titles');
      titles.append(M.el('h3', '', M.name(d)), M.el('span', 'pv-ids', d.device_id + (d.location ? ' · ' + d.location : '')));
      head.append(num, titles);
      const tags = M.el('div', 'pv-tags'), pill = M.el('span', 'state-pill');
      pill.dataset.state = st.state;
      pill.append(M.el('span', 'state-dot'), M.el('span', '', st.state === 'ok' ? 'Recibiendo · cada ' + st.interval + ' s' : stateText(d, st)));
      tags.append(pill, M.el('span', 'tag', M.context(d.latest?.context || d.context)));
      const values = M.el('div', 'pv-values');
      const entries = M.readings(d.latest?.measurements).slice(0, 2);
      values.append(...(entries.length ? entries.map(([k, m]) => {
        const box = M.el('div', 'pv-value'), number = M.el('span', 'pv-number');
        if (m.quality === 'invalid') number.append(M.el('span', 'invalid', 'Sin lectura válida'));
        else { number.append(M.el('strong', '', M.number(m.value, M.decimals(k)))); if (m.unit && m.unit !== 'pH') number.append(M.el('span', '', m.unit)); }
        box.append(M.el('span', 'pv-label', M.label(k)), number);
        return box;
      }) : [M.el('p', 'pv-empty', 'Sin mediciones todavía')]));
      if (st.state === 'stale' || st.state === 'waiting') values.classList.add('dim');
      parts.push(head, tags, values);
      const key = d.latest?.measurements?.ph ? 'ph' : entries[0]?.[0];
      if (key) {
        const trend = M.el('div', 'pv-trend'), rows = options.trend(d), drawn = rows && spark(rows, key);
        const top = M.el('div', 'pv-trend-head');
        top.append(M.el('span', '', M.label(key) + ' · últimas 24 h'), M.el('span', '', drawn ? drawn.range : ''));
        trend.append(top, drawn ? drawn.svg : M.el('p', 'pv-wait', rows ? 'Sin datos en las últimas 24 h' : 'Cargando tendencia…'));
        parts.push(trend);
      }
      const label = it.on ? 'Quitar de ' + options.where : left > 0 ? 'Añadir a ' + options.where : 'No queda lugar';
      parts.push(actions(label, !it.on && left <= 0, left, it.on));
      preview.replaceChildren(...parts);
    }

    function actions(label, disabled, left, remove) {
      const box = M.el('div', 'pv-actions'), button = M.el('button', remove ? 'pill-button pv-go' : 'primary pv-go');
      button.type = 'button';
      button.disabled = disabled;
      button.append(label, M.el('kbd', '', '↵'));
      button.onclick = () => { choose(false); input.focus(); };
      const text = note || (left > 0 ? options.roomText(left) : options.fullText);
      const hint = M.el('span', 'pv-note', text);
      hint.setAttribute('aria-live', 'polite');
      hint.classList.toggle('warn', !!note);
      box.append(button, hint);
      return box;
    }

    function choose(only) {
      const it = items[active];
      if (!it) return;
      let ids = selected().slice();
      note = '';
      if (it.kind === 'place') {
        const info = placeInfo(it), inPlace = new Set(it.nodes.map(d => d._id));
        if (info.all) ids = ids.filter(id => !inPlace.has(id));
        else if (info.adds) ids = ids.concat(it.nodes.filter(d => !ids.includes(d._id)).sort((a, b) => a.num - b.num).slice(0, info.adds).map(d => d._id));
        else note = options.fullText;
      } else if (it.kind === 'node') {
        const id = it.d._id;
        if (only) ids = [id];
        else if (ids.includes(id)) ids = ids.filter(x => x !== id);
        else if (ids.length < options.max) ids.push(id);
        else note = options.fullText;
      }
      if (!note) options.onChange(ids);
      render();
    }

    function move(step) {
      const opts = items.map((it, i) => (it.kind === 'node' || it.kind === 'place') ? i : -1).filter(i => i >= 0);
      if (!opts.length) return;
      const at = opts.indexOf(active);
      active = opts[Math.max(0, Math.min(opts.length - 1, (at < 0 ? -1 : at) + step))];
      note = '';
      paintActive(true);
    }

    input.addEventListener('input', () => { active = 0; note = ''; render(true); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'PageDown') { e.preventDefault(); move(5); }
      else if (e.key === 'PageUp') { e.preventDefault(); move(-5); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(e.shiftKey); }
      // A search field would spend the first Esc clearing itself; here Esc always closes.
      else if (e.key === 'Escape') { e.preventDefault(); dialog.close(); }
    });
    $('finder-close').onclick = () => dialog.close();
    // A click on the dimmed backdrop lands on the dialog itself.
    dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });

    const tries = $('finder-try');
    function suggestions() {
      const devices = options.devices(), place = devices.find(d => d.location)?.location, id = devices[0]?.device_id;
      const words = ['atención', place && plain(place).split(' ')[0], id && id.toLowerCase().slice(-6)].filter(Boolean);
      tries.replaceChildren(M.el('span', '', 'Prueba:'), ...words.map(w => {
        const b = M.el('button', 'finder-try-word', w);
        b.type = 'button';
        b.onclick = () => { input.value = w; input.dispatchEvent(new Event('input')); input.focus(); };
        return b;
      }));
    }

    function open(opts) {
      opts = opts || {};
      input.value = opts.query || '';
      note = '';
      active = 0;
      suggestions();
      render(true);
      if (opts.focusId) {
        const at = items.findIndex(it => it.kind === 'node' && it.d._id === opts.focusId);
        if (at >= 0) { active = at; paintActive(true); }
      }
      if (!dialog.open) dialog.showModal();
      input.focus();
      input.select();
    }

    // Shortcut from anywhere on the page: Ctrl/⌘ K, or "/" outside a text field.
    document.addEventListener('keydown', e => {
      if (dialog.open) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); open(); }
      else if (e.key === '/' && !typing && !document.querySelector('dialog[open]')) { e.preventDefault(); open(); }
    });
    for (const key of document.querySelectorAll('#finder-key')) key.textContent = isMac ? '⌘K' : 'Ctrl K';

    return { open, refresh: () => { if (dialog.open) render(); }, isOpen: () => dialog.open };
  }

  window.Finder = { create };
})();
