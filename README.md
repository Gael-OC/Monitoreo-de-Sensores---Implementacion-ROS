# Monitoreo de Microalgas (v2 — sin ROS)

Plataforma simple, modular y **100 % en español** para monitorear estanques de microalgas con nodos **ESP32** (clásico v1 y ESP32-S3), sensores analógicos (temperatura y pH; listo para **ADS1115 I2C**) y sensores multiparámetro (**CWT-MS8-S por RS485/Modbus**).

> **Estado actual:** en construcción sobre la rama `arquitectura-v2`. El código anterior con ROS 2 quedó respaldado intacto en la rama y etiqueta git **`legado-ros`**. Para retomar el trabajo paso a paso, abre [`docs/PLAN_REDESIGN_V2.md`](docs/PLAN_REDESIGN_V2.md).

## Cómo funciona (en una mirada)

```text
ESP32 (sensores + cola 14 días en flash)
   │  Wi-Fi local + MQTT (Mosquitto) + JSON en español
   ▼
PC laboratorio o Raspberry Pi (por ubicación)
   ├── recolector.py     → valida, guarda en SQLite y envía acuse al ESP
   ├── SQLite local      → guarda horas (siempre) y minutos (7 días rotativos)
   ├── servidor.py       → API + panel web local (funciona sin Internet)
   └── sincronizador.py  → sube a MongoDB Atlas solo horas cerradas + última lectura
   ▼
MongoDB Atlas (base central)
   └── servidor.py (modo central) → panel global para ver todos los puntos o filtrar
```

- **En MongoDB Atlas no se suben minutos:** solo `equipos`, `ultima_lectura` (1 documento sobrescrito por nodo) y `horas` (24 documentos al día por nodo).
- **Si se corta el Wi-Fi:** cada ESP32 sigue midiendo y guarda hasta **14 días (336 horas)** en su flash; borra cada hora recién cuando el servidor confirma que quedó guardada en SQLite.
- **Si se corta Internet:** cada Raspberry Pi sigue guardando y mostrando el panel en vivo localmente, y sube las horas pendientes apenas vuelve la conexión.

## Mapa de carpetas

| Carpeta | Qué contiene |
| --- | --- |
| [`config/`](config/) | Archivos de ejemplo de entorno (`ejemplo.env`), estanques y Mosquitto |
| [`firmware/`](firmware/) | Código ESP-IDF (C) para ESP32 v1 y S3, drivers de sensores, cola de 14 días y perfiles |
| [`servidor/`](servidor/) | Backend Python (MQTT, SQLite, sincronización Atlas, API FastAPI) y panel web en español |
| [`scripts/`](scripts/) | Scripts para instalar, actualizar, respaldar, grabar ESP32 y abrir modo kiosko |
| [`servicios/`](servicios/) | Plantillas `systemd` para mantener los servicios corriendo en PC o Raspberry Pi |
| [`pruebas/`](pruebas/) | Pruebas automáticas sin hardware ni Internet |
| [`docs/`](docs/) | Plan maestro paso a paso ([`PLAN_REDESIGN_V2.md`](docs/PLAN_REDESIGN_V2.md)) y auditoría técnica ([`AUDITORIA_TECNICA.md`](docs/AUDITORIA_TECNICA.md)) |

## Cómo retomar desde una sesión nueva

1. Lee [`docs/PLAN_REDESIGN_V2.md`](docs/PLAN_REDESIGN_V2.md), sección **«Punto de reanudación actual»**.
2. Ejecuta los pasos marcados con `[ ]` en la **Fase activa**.
3. Al terminar cada bloque, actualiza el checklist y añade un resumen en la **Bitácora de ejecución**.

## Reglas de seguridad

- **Nunca** subir a Git archivos `.env`, `config/local.env`, contraseñas de Mosquitto, `.bin` de flash ni respaldos de `datos/` o `respaldos/`.
- Para consultar o restaurar la versión anterior con ROS 2: `git switch legado-ros` (o `git show legado-ros:<ruta>`).
