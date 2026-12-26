# Monitoreo de Microalgas

Plataforma modular para monitorear estanques de microalgas con nodos **ESP32** (clásico y ESP32-S3), sensores analógicos (temperatura y pH, con soporte para **ADS1115 I2C**) y sensores multiparámetro (**CWT-MS8-S por RS485/Modbus**).

- **Dashboard en producción (Raspberry Pi `microalgas-pi`, vía Tailscale):** `https://microalgas-pi.tail44b08c.ts.net`
- **Cómo conectarse y qué cuidar (personas y agentes):** [`AGENTS.md`](AGENTS.md)
- **Hoja de ruta y avances:** [`docs/PLAN_REDESIGN_V2.md`](docs/PLAN_REDESIGN_V2.md)
- **Respaldo del código antiguo con ROS 2:** rama y etiqueta git **`legado-ros`**

## Cómo funciona el sistema

```mermaid
flowchart LR
    subgraph Nodos["Nodos ESP32 (v1 y S3)"]
        S1["Sensores analógicos (T / pH)"]
        S2["Multiparámetro CWT-MS8-S (RS485)"]
        Q["Cola flash NVS (14 días / 336 h)"]
        S1 --> Q
        S2 --> Q
    end

    subgraph Sitio["PC laboratorio o Raspberry Pi (por ubicación)"]
        B["Mosquitto (MQTT autenticado)"]
        R["recolector.py (valida y guarda)"]
        DB[("SQLite local (horas + 7 días minutos)")]
        W["servidor.py (API + Panel web)"]
        SYNC["sincronizador.py (subida horaria)"]
        B <-->|"JSON + acuse tras commit"| R
        R --> DB
        DB --> W
        DB --> SYNC
    end

    subgraph Nube["Base central y acceso remoto"]
        ATLAS[("MongoDB Atlas (Time Series)")]
        CENTRAL["servidor.py (modo central)"]
        ATLAS --> CENTRAL
    end

    Q <-->|"Wi-Fi 2,4 GHz (b/g)"| B
    SYNC -->|"Solo horas cerradas + última lectura"| ATLAS
```

### Garantías clave
- **En MongoDB Atlas nunca se suben minutos:** solo `lugares`, `equipos`, `ultima_lectura` (1 documento sobrescrito por nodo) y `horas` (colección nativa **Time Series**, comprimida por bloques de 30 días), más `horas_sin_fecha` si un ESP arrancó sin reloj UTC.
- **Si se corta el Wi-Fi o se apaga el PC/Raspberry Pi:** cada ESP32 sigue midiendo y guarda hasta **14 días (336 horas)** en su memoria flash (`cola_horas`). Cada hora se borra del ESP32 recién cuando el servidor confirma por MQTT (`.../acuse`) que quedó guardada en SQLite.
- **Si se corta Internet:** cada ubicación sigue midiendo, guardando y mostrando el panel en vivo localmente; cuando vuelve Internet, `sincronizador.py` sube las horas pendientes automáticamente.

## Recorrido de una lectura y recuperación tras corte

```mermaid
sequenceDiagram
    participant ESP as "ESP32 (sensor + flash)"
    participant MQTT as "Mosquitto (broker local)"
    participant REC as "recolector.py"
    participant SQL as "SQLite local"
    participant ATL as "MongoDB Atlas"

    ESP->>MQTT: "Publica .../lectura (cada 60 s)"
    MQTT->>REC: "Entrega lectura"
    REC->>SQL: "Guarda ultima_lectura, minuto (local) y hora abierta"
    Note over ESP,SQL: "Si no hay Wi-Fi o broker, el ESP guarda la hora en cola flash (336 h)"
    ESP->>MQTT: "Al cerrar la hora o reconectar, publica .../hora"
    MQTT->>REC: "Entrega resumen horario"
    REC->>SQL: "Valida y hace commit durable"
    REC->>MQTT: "Publica .../acuse con ID exacto"
    MQTT->>ESP: "Entrega acuse"
    ESP->>ESP: "Libera esa hora de la flash"
    SQL->>ATL: "Sube hora cerrada a colección Time Series 'horas'"
```

## Arranque rápido en 5 pasos

1. **Instalar el servidor en PC Ubuntu o Raspberry Pi:**
   ```bash
   sudo ./scripts/instalar_gateway.sh
   ```
2. **Completar configuración privada (`config/local.env`):** definir `ID_GATEWAY`, credenciales de Mosquitto y `MONGO_URI` (dejar `PREFIJO_COLECCIONES=` vacío).
3. **Crear usuarios MQTT (recolector + uno por cada ESP32):**
   ```bash
   sudo mosquitto_passwd -c /etc/mosquitto/usuarios_microalgas.pwd recolector
   sudo mosquitto_passwd    /etc/mosquitto/usuarios_microalgas.pwd nodo_ejemplo
   ```
4. **Arrancar los servicios:**
   ```bash
   sudo systemctl restart mosquitto microalgas-recolector microalgas-panel
   ```
5. **Grabar un ESP32 (respaldo automático + verificación SHA-256):**
   ```bash
   cp firmware/credenciales_ejemplo.h firmware/credenciales_local.h
   source ~/esp/v5.5.2/esp-idf/export.sh
   ./scripts/grabar_esp32.sh esp32_clasico_analogico /dev/serial/by-path/<ruta_usb> <MAC>
   ```

## Mapa de carpetas

| Carpeta | Qué contiene |
| --- | --- |
| [`config/`](config/) | Plantillas `ejemplo.env`, `estanques.ejemplo.json` y `mosquitto/microalgas.conf` |
| [`firmware/`](firmware/) | Código ESP-IDF (C) para ESP32 v1 y S3, drivers, cola de 14 días y perfiles ([`firmware/README.md`](firmware/README.md)) |
| [`servidor/`](servidor/) | Backend Python (MQTT, SQLite, Atlas Time Series, FastAPI) y panel web |
| [`scripts/`](scripts/) | `instalar_gateway.sh`, `actualizar.sh`, `autoactualizar.sh`, `instalar_autoactualizacion.sh`, `respaldar.sh`, `grabar_esp32.sh` y `modo_kiosko.sh` |
| [`servicios/`](servicios/) | Unidades `systemd` para `microalgas-recolector` y `microalgas-panel` |
| [`pruebas/`](pruebas/) | Pruebas unitarias e integración sin hardware ni Internet (`58/58 OK`) |
| [`docs/`](docs/) | Todas las guías técnicas y el plan maestro vivo |

## Documentación

- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) — Qué hace cada archivo, flujos Mermaid y esquema de MongoDB Atlas para 20×20 nodos.
- [`docs/HARDWARE_Y_CABLEADO.md`](docs/HARDWARE_Y_CABLEADO.md) — Pines, placas actuales, RS485 (`5–12 V`), divisores y futuro ADS1115.
- [`docs/INSTALACION_RASPBERRY_PI.md`](docs/INSTALACION_RASPBERRY_PI.md) — Cómo desplegar una nueva ubicación con Raspberry Pi + monitor portátil.
- [`docs/CALIBRACION.md`](docs/CALIBRACION.md) — Calibración con buffers (`4,01 / 6,86 / 9,18`) y limpieza segura de datos de prueba.
- [`docs/OPERACION_Y_FALLAS.md`](docs/OPERACION_Y_FALLAS.md) — Diagnóstico rápido, respaldos, reversión y solución de fallas.
- [`docs/PLAN_REDESIGN_V2.md`](docs/PLAN_REDESIGN_V2.md) — Hoja de ruta técnica y registro de avances.
- [`docs/AUDITORIA_TECNICA.md`](docs/AUDITORIA_TECNICA.md) — Auditoría histórica del sistema anterior.

## Pruebas automáticas

```bash
.venv/bin/python -m unittest discover -s pruebas -p "probar_*.py"
```

## Reglas de seguridad

- **Nunca** subir a Git archivos `.env`, `config/local.env`, `firmware/credenciales_local.h`, `usuarios_microalgas.pwd`, volcados `.bin` de flash ni carpetas `datos/` o `respaldos/`.
- El código anterior con ROS 2 permanece intacto para consulta en `git switch legado-ros`.
