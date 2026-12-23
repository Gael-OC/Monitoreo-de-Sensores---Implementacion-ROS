# Calibración y limpieza de datos de prueba

Los sensores sin calibrar o en pruebas en seco se registran con `contexto: "prueba_en_seco"` y `calidad: "sin_calibrar"`. Esta guía describe cómo calibrarlos y pasar a mediciones de cultivo.

```mermaid
flowchart LR
    A["1. Revisión eléctrica (multímetro)"] --> B["2. Calibración pH (4,01 / 6,86 / 9,18) y Temp"]
    B --> C["3. Editar firmware/perfiles/*.h y grabar"]
    C --> D["4. Respaldar datos de prueba"]
    D --> E["5. Limpiar pruebas y cambiar contexto a 'cultivo'"]
```

## 1. Calibrar sondas de pH y temperatura (analógicos)
1. Verificar con multímetro que el divisor de tensión nunca supere `3,3 V` en el pin del ESP32 (o del ADS1115).
2. Sumergir la sonda de pH limpia en tres soluciones buffer conocidas (**4,01**, **6,86** y **9,18**), esperando estabilización en cada una.
3. Anotar `diagnostico.ph_mv` (o el voltaje del multímetro) para cada buffer y calcular la recta `pH = pendiente × mV + intercepto` (revisar `R² >= 0,99`).
4. Contrastar temperatura con termómetro de referencia y ajustar `CAL_TEMP_PENDIENTE_C_POR_V` y `CAL_TEMP_OFFSET_C`.
5. Actualizar esos valores en el archivo `.h` del perfil (`firmware/perfiles/`), cambiar `CAL_MARCADA_CALIBRADA` a `1`, actualizar `PERFIL_ID_CALIBRACION` (ej. `ana-2027-01`) y volver a grabar con `./scripts/grabar_esp32.sh`.

## 2. Contraste del multiparámetro (CWT-MS8-S)
- Comparar pH, temperatura, conductividad y ORP en agua/buffers de referencia.
- Recordar que **fuera del agua** el CWT-MS8-S reporta `conductividad = 0`, `salinidad = 0` y `tds = 0`.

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
4. Desde el panel (tocar el nodo → **Configurar**), cambiar **Uso** de cada estanque a **`En cultivo`**.
