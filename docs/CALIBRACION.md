# Calibración y limpieza de datos de prueba

Los sensores sin calibrar o en pruebas en seco se registran con `contexto: "prueba_en_seco"` y `calidad: "sin_calibrar"`. Esta guía describe cómo calibrarlos y pasar a mediciones de cultivo.

```mermaid
flowchart LR
    A["1. Revisión eléctrica (multímetro)"] --> B["2. Panel: Calibrar, paso a paso"]
    B --> C["3. El ESP32 guarda la calibración"]
    C --> D["4. Respaldar datos de prueba"]
    D --> E["5. Limpiar pruebas y cambiar Uso a 'En cultivo'"]
```

## 1. Calibrar desde el panel

La calibración vive en la memoria de cada ESP32 (NVS), no en el firmware: **no hay que editar código ni grabar nada**. Sobrevive a cortes de luz y a las actualizaciones. Necesita firmware 2.2.0 o posterior.

1. Antes de la primera vez, comprobar con multímetro que el divisor de tensión nunca supere `3,3 V` en el pin del ESP32 (o del ADS1115).
2. En el panel: **Calibrar** (arriba) muestra a qué nodos les toca y qué llevar. Tocar **Calibrar** en el que corresponde. Los que dicen **Qué revisar** no tienen señal o su sonda falla: primero hay que arreglar eso. También se llega desde la pestaña **Equipo** de cada nodo.
3. **Tus soluciones:** elegir las que hay a mano, por ejemplo `4,01 · 6,86 · 9,18`. Si el envase dice otro valor, se corrige en **Mi envase dice otro valor**.
4. **Cada solución:** enjuagar la sonda, sumergirla y esperar a que diga **Ya está quieta**. Tocar **Capturar**. Se puede empezar por cualquier vaso. Si lo que marca la sonda no se parece a ese vaso, el panel avisa **Todavía no parece…** y no captura hasta que se confirme. Con **Capturar sola cuando se quede quieta** no hace falta volver a tocar la pantalla entre una solución y otra.
5. **Revisa y guarda:** comparar lo que marcaba con lo que va a marcar y tocar **Guardar en el nodo**. Dice **calibrado** solo cuando el propio ESP32 confirma que la guardó.
6. Enjuagar la sonda y devolverla al cultivo. **Seguir con…** lleva al próximo nodo que toca calibrar.

Se puede hacer desde el teléfono, junto al estanque: lo que marca la sonda queda siempre a la vista. Mientras se calibra, el nodo mide cada 2 segundos y esas muestras **no entran al historial**. Si se cierra el navegador o se corta la red, el nodo vuelve solo a medir normal en 3 minutos. Los vasos ya medidos quedan guardados 12 horas en ese navegador: al volver se sigue donde se quedó.

| Medida | Referencias recomendadas | Con una sola |
| --- | --- | --- |
| pH | 4,01 · 6,86 · 9,18 (mínimo dos) | Corrige la diferencia, pero queda «sin calibrar» |
| Temperatura | Termómetro de confianza; mejor en frío y en tibio | Corrige la diferencia |
| Conductividad | 1413 y 12 880 µS/cm | Corrige la escala |
| ORP y otras | Una solución conocida | Corrige la diferencia |

Si las capturas no calzan entre sí (soluciones vencidas, vasos cambiados, sonda sucia), el panel dice qué vaso medir de nuevo y **no deja guardar**: el nodo sigue con la calibración que tenía.

**Volver atrás:** en **Calibraciones anteriores** están las últimas de ese nodo y los valores de fábrica, cada una con **Volver a esta**.

**Cuándo toca:** en **Calibrar** se elige cada cuántos días avisar (15, 30 o 60; se aplica a los nodos que se están viendo). Un nodo aparece en «Toca calibrar» cuando el pH o la temperatura no se han calibrado o ya pasó el plazo.

## 2. Cómo se guarda

Cada medida usa una recta: `valor = pendiente × señal + intercepto`. La señal son milivoltios en los nodos analógicos y el valor que entrega la sonda en el multiparámetro CWT-MS8-S (que **fuera del agua** reporta conductividad, salinidad y TDS en 0).

Los valores de fábrica (`CAL_*` en `firmware/perfiles/`) solo se usan mientras no haya una calibración guardada. El nodo publica lo que tiene en uso en `microalgas/<gateway>/<MAC>/ajustes`, y el panel conserva las capturas de cada calibración en la base de datos.

## 3. Estados de calidad en el sistema

| Calidad | Significado | ¿Entra al promedio horario? |
| --- | --- | --- |
| `valida` | Sonda calibrada y dentro de rango eléctrico | Sí |
| `sin_calibrar` | Señal normal pero sin calibración verificada | Sí (solo en `prueba_en_seco` / visible en panel) |
| `sospechosa` | Ej. `ADC_SATURADO` (`>= 3100 mV` en Tótem 1) | Sí, marcada para revisión eléctrica. El panel la muestra como «Medición dudosa» y no la cuenta en los promedios |
| `invalida` | Error de lectura (`MODBUS_SIN_RESPUESTA`, `MODBUS_CRC`, etc.) | **No** (se cuenta en `errores`) |

## 4. Respaldar y limpiar datos de prueba

Para dejar la base de datos únicamente con muestras calibradas:

1. **Respaldar todo (SQLite + `.env` + SHA-256):**
   ```bash
   ./scripts/respaldar.sh
   ```
2. **Limpiar SQLite local conservando los alias/equipos (crea otro respaldo obligatorio antes de borrar):**
   ```bash
   .venv/bin/python -m servidor.mantenimiento reiniciar-pruebas --confirmar
   ```
3. **Limpiar colecciones de prueba en MongoDB Atlas** (previa exportación JSON): vaciar `horas`, `horas_sin_fecha` y reiniciar `ultima_lectura`, conservando `lugares` y `equipos`.
4. Desde el panel (tocar el nodo → **Equipo** → **Cambiar nombre, lugar o rango**), dejar **Para qué se usa** en **`En cultivo`** en cada estanque.
