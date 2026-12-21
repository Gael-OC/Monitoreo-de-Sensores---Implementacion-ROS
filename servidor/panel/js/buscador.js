'use strict';
// Filtro compartido por texto, zona y selección manual de nodos (guardado en navegador).

(function () {
  const CLAVE_SELECCION = 'microalgas_v2.nodosElegidos';

  function leerSeleccion() {
    try {
      const guardado = JSON.parse(localStorage.getItem(CLAVE_SELECCION) || '[]');
      return Array.isArray(guardado) ? new Set(guardado) : new Set();
    } catch {
      return new Set();
    }
  }

  function guardarSeleccion(conjunto) {
    localStorage.setItem(CLAVE_SELECCION, JSON.stringify([...conjunto]));
  }

  function crearFiltro(alCambiar) {
    const input = document.getElementById('buscar-nodo');
    const selectZona = document.getElementById('filtro-ubicacion');
    const btnTodos = document.getElementById('btn-todos');
    const chips = document.getElementById('chips-nodos');
    let seleccionados = leerSeleccion();

    function actualizarZonas(nodos) {
      if (!selectZona) return;
      const previo = selectZona.value;
      const zonas = [...new Set(nodos.map((n) => n.ubicacion || 'Sin zona'))].sort();
      selectZona.replaceChildren(new Option('Todas las zonas', ''));
      for (const z of zonas) selectZona.add(new Option(z, z));
      if (zonas.includes(previo)) selectZona.value = previo;
    }

    function pintarChips(nodos) {
      if (!chips) return;
      chips.replaceChildren();
      for (const nodo of nodos) {
        const activo = seleccionados.size === 0 || seleccionados.has(nodo._id);
        const btn = window.Microalgas.crear('button', `chip${activo ? ' activo' : ''}`, window.Microalgas.nombreNodo(nodo));
        btn.type = 'button';
        btn.addEventListener('click', () => {
          if (seleccionados.has(nodo._id)) seleccionados.delete(nodo._id);
          else seleccionados.add(nodo._id);
          guardarSeleccion(seleccionados);
          alCambiar();
        });
        chips.appendChild(btn);
      }
    }

    function aplicar(nodos) {
      actualizarZonas(nodos);
      pintarChips(nodos);
      const texto = (input ? input.value : '').trim().toLowerCase();
      const zona = selectZona ? selectZona.value : '';
      return nodos.filter((n) => {
        if (seleccionados.size > 0 && !seleccionados.has(n._id)) return false;
        if (zona && (n.ubicacion || 'Sin zona') !== zona) return false;
        if (texto) {
          const bolsa = `${n.alias || ''} ${n.nodo || ''} ${n.ubicacion || ''} ${n.gateway_id || ''}`.toLowerCase();
          if (!bolsa.includes(texto)) return false;
        }
        return true;
      });
    }

    if (input) input.addEventListener('input', alCambiar);
    if (selectZona) selectZona.addEventListener('change', alCambiar);
    if (btnTodos) {
      btnTodos.addEventListener('click', () => {
        seleccionados.clear();
        guardarSeleccion(seleccionados);
        if (input) input.value = '';
        if (selectZona) selectZona.value = '';
        alCambiar();
      });
    }

    return { aplicar };
  }

  window.FiltroNodos = { crearFiltro };
})();
