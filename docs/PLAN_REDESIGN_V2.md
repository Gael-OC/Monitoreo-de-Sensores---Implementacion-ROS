# Plan maestro paso a paso — Rediseño v2 (Monitoreo de Microalgas sin ROS)

> **Propósito de este archivo:** es la **única fuente de verdad viva** del rediseño. Está escrito en español simple y estructurado por pasos marcables (`[ ]` pendiente, `[~]` en progreso, `[x]` completado) para que **cualquier persona o agente en una sesión nueva** pueda retomar exactamente desde donde quedó, sin perder contexto.

---

## Punto de reanudación actual (actualizar al terminar cada paso)

- **Última actualización:** `2026-12-25`. **La Raspberry Pi 400 `microalgas-pi` reemplazó a `lab-pc`.** Accesos, cuidados y estado de los nodos: [`AGENTS.md`](../AGENTS.md).
- **Próximo paso:**
  0. Instalar en `microalgas-pi` el panel rehecho el 2026-12-25: `git pull` y `sudo ./scripts/actualizar.sh`.
  1. Calibrar desde el panel la temperatura de Tótem 02 Lab y el Multiparámetro.
  2. Revisar la sonda de temperatura de Tótem 1 (`3137 mV`) y después calibrarlo.
  3. Pasar cada nodo calibrado a «En cultivo» y decidir qué hacer con los datos de prueba (`7.2` y `7.3`).
  4. Escribir el cultivo y el rango sano de cada nodo en **Configurar**.
  5. Pendiente de hardware: `CC7B5CF1E3CC` (`4.6`) y los **ADS1115** (`4.7`).

### Estado anterior en `lab-pc` (histórico, 2026-12-21)

- **Resumen:** (MongoDB Atlas limpio sin prefijos `v1`/`v2`, colección nativa **Time Series `horas`** + `lugares`, servicios v1 deshabilitados con respaldo completo, y panel principal en `https://lab-pc.tail44b08c.ts.net`).
- **Estado que tenía `lab-pc`:**
  - Wi-Fi estable con `disable_lps_deep=y`: **0 errores `rtw88`** desde `2026-12-21 14:36:00 -03`. `usb-hotspot.service` corregido sin reinicio doble.
  - **Servicios activos:** `mosquitto`, `microalgas-recolector`, `microalgas-panel` (`:8002`).
  - **Servicios antiguos deshabilitados y respaldados:** `smart-agent`, `monitoring-collector` y `monitoring-web` (`disabled`/`inactive`), puerto `8888/udp` cerrado en UFW. Respaldo total en `~/microalgas-backups/retiro-final-v1-20261221T220955Z/` (SQLite v1 59 MB, SQLite v2, `.env`, unidades systemd y las 8 colecciones antiguas de Atlas, `SHA256SUMS` verificado).
  - **Dashboard único por Tailscale:** `https://lab-pc.tail44b08c.ts.net` (diseño original restaurado, sin etiquetas `v2`, conectado a los 3 nodos migrados).
  - **MongoDB Atlas (`Microalgas-lab`, sin prefijo):**
    - `lugares` (**1 doc**): `lab-pc` (`nodos_registrados: 3`).
    - `equipos` (**3 docs**): `Multiparámetro`, `Tótem 02 Lab`, `Tótem 1`.
    - `ultima_lectura` (**3 docs** sobrescritos): `alias`, `hora_local`, `temperatura`, `ph`, `conectado`, `rssi_dbm`, `cola_pendiente: 0`.
    - `horas` (**Time Series nativa**, `granularity: "hours"`, `bucketMaxSpanSeconds: 2592000`, `timeField: timestamp` `Date` UTC, `metaField: meta`): **4 docs** cerrados (`Multiparámetro` `17:00`/`18:00`, `Tótem 02 Lab` `18:00`, `Tótem 1` `18:00`).
    - `horas_sin_fecha` (**4 docs** del piloto).
  - **Nodos ESP32:** `A842E3484AC0`, `08D1F9261810` y `14C19F28A928` (`ADC_SATURADO` en `3137 mV`) activos por MQTT; `240AC460C8E0` retirado; `CC7B5CF1E3CC` pendiente de conectar por USB.
- **Fase de ese momento:** **En espera de hardware / intervención física** (`CC7B5CF1E3CC` por USB, revisión eléctrica de Tótem 1, conversores **ADS1115**, Raspberry Pi).
- **Pasos previstos entonces:**
  1. Cuando se pueda conectar `CC7B5CF1E3CC` por USB → respaldar y migrar a MQTT (tarea `4.6`).
  2. Revisar eléctricamente los `3137 mV` de Tótem 1 (`14C19F28A928`).
  3. Al llegar los **ADS1115** → validar `adc_externo.c` (tarea `4.7`). Al llegar la **Raspberry Pi** → Fase 5.
### Cómo debe trabajar el próximo agente o sesión

  1. Leer [`AGENTS.md`](../AGENTS.md), esta sección y la última entrada de la **§ Bitácora de ejecución**.
  2. Ejecutar **un paso o un bloque chico por vez**, probarlo, marcar `[x]` aquí y actualizar **Punto de reanudación actual**.
  3. Añadir una entrada breve al final en **§ Bitácora de ejecución** (fecha, qué se hizo, archivos tocados, pruebas corridas, hash/commit y siguiente paso).
  4. **Nunca** imprimir, copiar ni subir a git contraseñas, `.env` ni binarios de flash con credenciales.

---

## Decisiones técnicas cerradas (2026-12-21)

Estas decisiones ya fueron tomadas pensando en **escalabilidad a largo plazo (~20+ puntos con Raspberry Pi + monitor portátil + teclado), facilidad de lectura en español y automatización futura de muestras de pH**:

| Tema | Decisión cerrada | Por qué |
| --- | --- | --- |
| **ROS / micro-ROS** | **Se retira y archiva** en la rama/etiqueta git `legado-ros`. | Agrega mucha complejidad (Jazzy, `micro_ros_agent`, repo externo) sin resolver persistencia, seguridad ni automatización lenta de pH. |
| **Transporte ESP ↔ Gateway** | **MQTT local (Mosquitto)** con usuario/clave por nodo + **contrato JSON en español** + **acuse explícito (`.../acuse`) tras `commit` en SQLite**. | Pesa ~5 MB RAM, deja listas las órdenes inmediatas para subir/bajar la sonda de pH, entrega estado `conectado/desconectado` instantáneo (`Last Will`), y permite que varios procesos escuchen en la Raspberry Pi sin acoplarse. |
| **Lenguaje y framework del ESP32** | **ESP-IDF (C)** escondido tras archivos simples en `firmware/perfiles/*.h` y un único script `scripts/grabar_esp32.sh`. | Ya está instalado en `lab-pc` (`v5.5.2`), soporta nativamente ESP32 clásico v1 y ESP32-S3, ofrece FreeRTOS + `esp_mqtt_client` + NVS multi-partición estable para la cola de 336 horas, sin romperse por cambios de librerías Arduino. Para editar un pin o calibración solo se toca un `.h` corto y comentado en español. |
| **Conversor ADC externo (próximo hardware)** | **ADS1115 por I2C** (16 bits, 4 canales) como driver de referencia en `firmware/sensores/adc_externo.c`, conservando `adc_interno.c` para las placas actuales. | Estándar, barato, mucho menos ruido que el ADC interno del ESP32, idéntico en v1 y S3 (solo `SDA`/`SCL`). Gracias a la interfaz común `sensor_leer()`, si llega otro modelo de ADC solo se cambia un archivo. |
| **Dashboard global multi-punto** | **El mismo `servidor.py` sirve dos modos:**<br>• **Modo gateway** (PC lab o cada Raspberry Pi): lee en vivo desde SQLite local (funciona sin Internet) y consulta Atlas para otros puntos.<br>• **Modo central** (servidor web global opcional): lee **solo MongoDB Atlas**, así cualquier persona desde cualquier lugar puede ver todos los nodos o filtrar solo los suyos. | Reutiliza una sola base de código y permite escalar de 1 a 20+ ubicaciones sin instalar ROS ni duplicar frontends. |
| **Retención y operación sin Internet** | Ver **§ Estrategia de retención y cortes de red** (abajo). | Mejora la solución temporal de 24 h: **nunca** sube minutos a Atlas, conserva **14 días en el ESP32**, **7 días de minutos locales en SQLite** (borrándolos solo si su hora ya fue confirmada por Atlas) y **horas indefinidas**. |
| **Idioma y legibilidad** | **100 % español claro** en carpetas, módulos, funciones, variables, comentarios, logs, pruebas, UI y docs. | Solo se conservan siglas estándar de la industria (`MQTT`, `HTTP`, `JSON`, `SQLite`, `MongoDB`, `GPIO`, `I2C`, `RS485`, `Modbus`, `ESP32`, `UTC`, `pH`, `mV`, `ORP`, `TDS`, `EC`). |
| **Red Wi-Fi** | Seguir con el dongle USB `rtw88_8821au` hoy en `lab-pc` (con `disable_lps_deep=y`). Al escalar a muchos nodos en un mismo sitio, usar AP dedicado o la Wi-Fi de cada Raspberry Pi (mantener modo `802.11b/g` por compatibilidad Broadcom). | Pragmático hoy, escalable mañana. |

---

## Estrategia de retención y cortes de red (revisión del límite de 24 h)

Tu idea original (mostrar cada 1 minuto en vivo y guardar **solo 24 resúmenes horarios/día** en MongoDB) es **excelente**. Lo único que había que mejorar era la regla de limpieza de 24 h en el PC/Raspberry Pi:

### Qué vive en cada capa

| Capa | Qué guarda | Cuánto tiempo | Qué pasa si se corta Internet o Wi-Fi |
| --- | --- | --- | --- |
| **1. ESP32 (flash NVS `cola_horas`, 384 KiB)** | Resúmenes horarios cerrados (1 segmento por hora) + punto de guardado de la hora en curso cada 5 muestras. | **14 días (336 horas)** *(doble de la semana pedida)*. Si se llena, conserva los antiguos, registra `horas_descartadas` y sigue midiendo. | Sigue midiendo cada minuto y acumula en flash. Al volver el enlace con la Raspberry Pi, reenvía en orden y **borra cada hora recién al recibir `.../acuse` post-`commit` en SQLite**. |
| **2. Raspberry Pi / PC (SQLite WAL local)** | • `horas`: 24 registros/día por nodo.<br>• `minutos`: 1 muestra/minuto (para diagnóstico, gráficos de hoy y recalcular horas ante llegadas tardías).<br>• `ultima_lectura` y `equipos`. | • `horas`: **indefinido** (~15 MB/año por nodo).<br>• `minutos`: **7 días rotativos** *(mejor que 24 h; si el espacio libre baja de 5 GiB, baja automáticamente a 48 h con alerta)*. | El panel local sigue funcionando al 100 % sin Internet. Un minuto local **solo se borra** si: (1) superó su ventana (7 días), **Y** (2) existe su fila en `horas`, **Y** (3) **esa hora ya fue confirmada por MongoDB Atlas** (`pendiente_subida = 0`). Nunca se borran `horas` ni pendientes silenciosamente. |
| **3. MongoDB Atlas (BD central compartida)** | • `equipos`: metadatos, alias, ubicación, calibración (**1 doc por nodo**).<br>• `ultima_lectura`: último estado/lectura (**1 doc sobrescrito por nodo**; se actualiza cada 1–5 min o al cambiar de estado).<br>• `horas`: resúmenes horarios cerrados (**24 docs/día por nodo**).<br>• **`minutos`: 0 docs (NO se suben nunca).** | • `equipos`: permanente.<br>• `ultima_lectura`: permanente (siempre 1 doc/nodo).<br>• `horas`: permanente. | Cuando vuelve Internet, `sincronizador.py` sube en lotes las `horas` pendientes (ordenadas, idempotentes por `_id`) y actualiza `ultima_lectura`. Gracias a `ultima_lectura` (solo 20 docs totales para 20 nodos), el **dashboard global en cualquier parte** muestra el estado actual sin subir miles de minutos. |

### Tamaño real proyectado (para confirmar que no se satura)
- **MongoDB Atlas con 20 nodos activos (1 año):**
  - `horas`: `20 × 24 × 365 = 175.200` documentos → **~85–150 MB** sin comprimir (~25–50 MB con compresión WiredTiger).
  - `equipos` + `ultima_lectura`: **40 documentos** totales (<100 KB).
  - `minutos`: **0 documentos**.
  - *Conclusión:* **caben varios años de 20 nodos incluso en el plan gratuito M0 (512 MB) de Atlas.**
- **SQLite en Raspberry Pi con 20 nodos (estado estacionario):**
  - 7 días de `minutos`: **~210 MB**.
  - 1 año de `horas`: **~300 MB**.
  - *Conclusión:* **~510 MB después de 1 año** en una microSD de 32–64 GB (holgadísimo).
- **Nota sobre cortes extremos de Internet (>1 mes sin conexión):**
  - En ese caso extremo, `horas` pendientes crecen apenas ~25 MB/mes para 20 nodos. Si la microSD/disco cae bajo 2 GiB libres, se emite alerta visible en el panel y se prioriza conservar siempre `horas` y pendientes antes de tocar el detalle antiguo de `minutos` (nunca se pierde el histórico horario).

---

## Arquitectura final y contrato de mensajes

```mermaid
flowchart LR
    subgraph Nodos["Módulos ESP32 (v1 / S3)"]
        A["Analógico<br/>(ADC interno o ADS1115 I2C)"]
        M["Multiparámetro<br/>CWT-MS8-S (RS485)"]
        Q["Cola en flash<br/>(336 h / 14 días)"]
        A --> Q
        M --> Q
    end

    subgraph Gateway["PC lab o Raspberry Pi (por ubicación)"]
        B["Mosquitto (MQTT local)<br/>+ usuario/clave por nodo"]
        R["recolector.py<br/>valida y guarda"]
        S[("SQLite local<br/>(horas + 7 d minutos)")]
        P["servidor.py (FastAPI)<br/>API + Panel web en español"]
        W["sincronizador.py<br/>sube horas + ultima_lectura"]
        K["Monitor portátil<br/>(navegador en kiosko)"]
        B <-->|"JSON + acuse tras commit"| R
        R --> S
        S --> P
        S --> W
        P --> K
    end

    subgraph Nube["Acceso global desde cualquier lugar"]
        C[("MongoDB Atlas<br/>equipos + ultima_lectura + horas")]
        G["servidor.py (modo central)<br/>todos los nodos o filtro"]
        C --> G
    end

    A <-->|"Wi-Fi 2,4 GHz (b/g)"| B
    M <-->|"Wi-Fi 2,4 GHz (b/g)"| B
    W -->|"Internet (cuando haya)"| C
    P -.->|"Ver otros puntos"| C
```

### Tópicos MQTT (en español, simples y consistentes)
```text
microalgas/<punto>/<nodo>/lectura      (ESP → gateway)  Lectura cada 60 s
microalgas/<punto>/<nodo>/hora         (ESP → gateway)  Resumen horario cerrado desde cola NVS
microalgas/<punto>/<nodo>/estado       (ESP → gateway)  conectado/desconectado (Last Will), RSSI, firmware, cola
microalgas/<punto>/<nodo>/acuse        (gateway → ESP)  Confirma guardado en SQLite (libera la cola)
microalgas/<punto>/<nodo>/orden        (gateway → ESP)  medir_ahora | pausar | subir_sonda | ajustar_intervalo
microalgas/sistema/hora_utc            (gateway → ESP)  Hora UTC actual cada 15 s (retenido)
```

### Estructura objetivo del repositorio
```text
Monitoreo-Microalgas/
├── README.md                          # Qué es, diagrama y arranque rápido en 5 pasos
├── config/
│   ├── ejemplo.env                    # Variables documentadas en español
│   ├── estanques.ejemplo.json         # Mapa punto → nodo → alias → calibración
│   └── mosquitto/                     # Config mínima y segura de MQTT local
├── firmware/
│   ├── README.md                      # Compilar y grabar en 3 comandos
│   ├── comun/                         # red_wifi, cliente_mqtt, cola_horas, reloj, mensaje_json
│   ├── sensores/                      # adc_interno, adc_externo (ADS1115), multiparametro_rs485, calibracion
│   ├── actuadores/                    # ciclo_muestra (futuro: sonda pH con topes y timeout)
│   ├── perfiles/                      # esp32_clasico_analogico.h, esp32_s3_analogico.h, esp32_clasico_multiparam.h, pines_y_placas.md
│   └── principal/main.c               # Flujo legible: iniciar → muestrear → guardar → enviar
├── servidor/
│   ├── requisitos.txt
│   ├── configuracion.py               # Carga .env (modo gateway o modo central)
│   ├── modelo.py                      # Contrato JSON v2 en español y validaciones
│   ├── almacen.py                     # SQLite WAL, mezcla de horas, retención 7 d condicionada a Atlas
│   ├── sincronizador.py               # Sube equipos, ultima_lectura (throttled) y horas cerradas
│   ├── recolector.py                  # Cliente MQTT → valida → SQLite → publica acuse
│   ├── simulador.py                   # Simula 20 nodos (analógicos y multiparámetro) sin hardware
│   ├── mantenimiento.py               # CLI: respaldar, verificar, reiniciar-pruebas
│   ├── servidor.py                    # FastAPI (modo gateway o modo central) + panel web
│   └── panel/                         # UI en español reutilizada y partida en JS chicos (<300 líneas)
│       ├── index.html, nodos.html, historial.html, pared.html
│       ├── estilos.css
│       └── js/ (comun.js, buscador.js, vivo.js, nodos.js, historial.js, pared.js)
├── scripts/
│   ├── instalar_gateway.sh            # PC o Raspberry Pi desde cero (venv + Mosquitto + systemd)
│   ├── actualizar.sh                  # Actualización atómica con respaldo y verificación
│   ├── respaldar.sh                   # Copia SQLite + config + SHA-256
│   ├── grabar_esp32.sh                # Verifica MAC + respalda flash + compila + graba + verifica hash
│   └── modo_kiosko.sh                 # Abre el panel a pantalla completa en la Raspberry Pi
├── servicios/                         # Única carpeta de unidades systemd (sin duplicar)
│   ├── microalgas-recolector.service
│   └── microalgas-panel.service
├── pruebas/                           # Pruebas unitarias e integración sin hardware ni Internet
│   ├── probar_modelo.py
│   ├── probar_almacen.py
│   ├── probar_cola_horas.py
│   ├── probar_recolector_mqtt.py
│   └── probar_api.py
└── docs/
    ├── PLAN_REDESIGN_V2.md            # ESTE archivo (hoja de ruta viva)
    ├── ARQUITECTURA.md                # Guía clara para humanos del recorrido completo
    ├── INSTALACION_RASPBERRY_PI.md    # Paso a paso para cada ubicación nueva
    ├── HARDWARE_Y_CABLEADO.md         # Pines, divisores, CWT-MS8-S (5–12 V!), ADS1115
    ├── CALIBRACION.md                 # Buffers 4,01/6,86/9,18 + limpieza segura de BD
    └── OPERACION_Y_FALLAS.md          # Checklist de diagnóstico y reversión
```

---

## Fases y checklist ejecutable

### Fase 0 — Estabilización inmediata de `lab-pc` (completada)
- [x] `0.1` Diagnosticar fallo Wi-Fi de `A842E3484AC0` (handshake WPA2 motivo 204/205 correlacionado con `rtw88_8821au: failed to get tx report from firmware`).
- [x] `0.2` Reiniciar conexión `Hotspot` (`e5fc02e1-bc89-4d4d-b3fe-0701eefcac6e`) y comprobar que los 4 ESP completaron `EAPOL-4WAY-HS-COMPLETED` y obtuvieron IP.
- [x] `0.3` Validar reconexión individual (reset RTS de `A842E3484AC0` → reconectó en 2 s con 0 errores `rtw88`) y verificar lecturas nuevas en SQLite.
- [x] `0.4` Aplicar mitigación persistente y en vivo `/etc/modprobe.d/rtw88.conf` (`options rtw88_core disable_lps_deep=y`).
- [x] `0.5` Verificar sincronización horaria `16:00Z` en Atlas y confirmar que no suben minutos nuevos (`MONITOR_HOURLY_ONLY=1`).
- [ ] `0.6` *(Observación pasiva)* Revisar después del `2026-12-22 15:40 UTC` el primer ciclo real de poda de `local_only=1` en el colector actual y confirmar que `rtw88` siga con 0 errores.

---

### Fase 1 — Archivar ROS y preparar la base limpia del repositorio (completada)
> **Criterio de término:** todo el código antiguo quedó guardado de forma recuperable en la rama/etiqueta `legado-ros`, y la rama de trabajo tiene el esqueleto v2 limpio en español, sin secretos.

- [x] `1.1` Revisar `git status` y `git diff`, asegurándose de **no** commitear `.env`, `.monitoring/`, `.local/` ni binarios de flash.
- [x] `1.2` Crear rama de respaldo y etiqueta git `legado-ros` (commit `fc101f9` con auditoría y cambios edge previos; cero secretos).
- [x] `1.3` Crear rama de trabajo `arquitectura-v2` y establecer el esqueleto de carpetas (`config/`, `firmware/`, `servidor/`, `scripts/`, `servicios/`, `pruebas/`, `docs/`).
- [x] `1.4` Retirar del árbol activo (preservados en `legado-ros`): `legacy/`, `database/`, `systemd/`, `services/`, `monitoring/`, `microros-esp/`, `scripts/`, `tests/`, `install.sh`, `menu.sh`, `.env.example` y docs antiguos (`docs/AUDITORIA_TECNICA.md` se conservó como referencia).
- [x] `1.5` Crear `config/ejemplo.env`, `config/estanques.ejemplo.json`, `config/mosquitto/microalgas.conf` y `.gitignore` actualizado en español.
- [x] `1.6` Escribir `README.md` inicial y `firmware/README.md` en español (qué es el proyecto, mapa de carpetas y cómo retomar este plan).

---

### Fase 2 — Nuevo servidor en español (SQLite + MQTT + Atlas + Dashboard dual) (completada)
> **Criterio de término:** todas las pruebas automáticas pasan, una simulación de 20 nodos corre en paralelo sin hardware ni ROS, y el modo central lee solo de Atlas.

- [x] `2.1` `servidor/requisitos.txt`, `servidor/requisitos-pruebas.txt` y `servidor/configuracion.py`.
- [x] `2.2` `servidor/modelo.py`: contrato JSON v2 en español, validaciones estrictas, exclusión de pH fuera del agua en `cultivo` y mezcla de horas sin solapes.
- [x] `2.3` `servidor/almacen.py`: SQLite WAL (`minutos` siempre locales con `pendiente=0`, `ultima_lectura` monotónica + regulador remoto, retención 7 días condicionada a confirmación de Atlas, modo alerta/crítico por espacio libre).
- [x] `2.4` `servidor/sincronizador.py`: conexión diferida a MongoDB Atlas, `equipos`, upsert regulado de `ultima_lectura` y subida por lotes de `horas` cerradas (`0` minutos a Atlas).
- [x] `2.5` `servidor/recolector.py`: cliente `paho-mqtt`, acuse en `.../acuse` **solo después del `commit` en SQLite**, publicación periódica de `microalgas/sistema/hora_utc` y latido atómico `.recolector.json`.
- [x] `2.6` `servidor/servidor.py`: FastAPI en modo `gateway` y modo `central`, `/salud`, `/api/v1/nodos`, `PATCH`, `POST .../orden`, `/api/v1/historial`, `/api/v1/exportar.csv` (neutralizando fórmulas) y cabeceras CSP.
- [x] `2.7` `servidor/mantenimiento.py`: CLI `respaldar`, `verificar`, `reiniciar-pruebas --confirmar` (respaldo obligatorio previo).
- [x] `2.8` `servidor/simulador.py`: simulación de 20 nodos (analógicos y multiparámetro) sobre SQLite aislada.
- [x] `2.9` `servidor/panel/`: HTML/CSS/JS limpios en español (`comun.js`, `buscador.js`, `vivo.js`, `nodos.js`, `historial.js`, `pared.js`, todos entre 63 y 144 líneas), con filtro por texto/zona/chips y estado de sonda, calidad, error, RSSI y cola.
- [x] `2.10` Suite `pruebas/` (`probar_modelo.py`, `probar_almacen.py`, `probar_cola_horas.py`, `probar_recolector_mqtt.py`, `probar_api.py`): **23/23 OK** + `node --check` OK en los 6 archivos JS.

---

### Fase 3 — Nuevo firmware ESP32 en español (piloto en 1 solo nodo) (completada)
> **Criterio de término:** un solo ESP32 (`A842E3484AC0`) respaldado previamente corre el nuevo firmware con MQTT, sigue midiendo durante un corte real de Wi-Fi/broker, sobrevive a un reinicio con cola pendiente, sincroniza reloj, vacía la cola tras acuse post-`commit` y no imprime contraseñas por consola.

- [x] `3.1` `firmware/CMakeLists.txt`, `firmware/partitions_microalgas.csv` (`cola_horas` de 384 KiB en `0x110000`, compatible con offsets actuales) y `firmware/sdkconfig.defaults`.
- [x] `3.2` `firmware/comun/red_wifi.c/.h`: modo `802.11b/g`, reconexión suave sin reiniciar el ESP32, RSSI y **cero contraseñas en consola**.
- [x] `3.3` `firmware/comun/reloj.c/.h`: sincronización UTC desde `microalgas/sistema/hora_utc`.
- [x] `3.4` `firmware/comun/cola_horas.c/.h`: 336 ranuras en NVS (`sizeof(segmento_hora_t)=224` bytes → ~73,5 KiB crudos en 384 KiB), checkpoint cada 5 muestras, `descartadas`, horas sin reloj (`hora_utc: null`) y liberación solo con acuse exacto (`<MAC>:<ARRANQUE>:<SECUENCIA>`). Validada en C nativo (338 h → 336 guardadas + 1 descarte + acuse).
- [x] `3.5` `firmware/comun/mensaje_json.c/.h` (validado C ↔ Python byte-a-byte con máscara de 60 bits y `null` en inválidas) y `firmware/comun/cliente_mqtt.c/.h` (`Last Will`, `hora_utc`, `acuse`, `orden`).
- [x] `3.6` `firmware/sensores/calibracion.c/.h` y `firmware/sensores/multiparametro_rs485.c/.h` (errores explícitos `MODBUS_SIN_RESPUESTA`, `MODBUS_CRC`, `MODBUS_EXCEPCION`, `MODBUS_RESPUESTA_INVALIDA`).
- [x] `3.7` `firmware/sensores/adc_interno.c/.h` y `firmware/sensores/adc_externo.c/.h` (driver ADS1115 I2C 16-bit listo para cuando lleguen los conversores).
- [x] `3.8` `firmware/perfiles/` (`perfil_activo.h`, `esp32_clasico_multiparam.h`, `esp32_clasico_analogico.h`, `esp32_s3_analogico.h`, `pines_y_placas.md`) y `firmware/credenciales_ejemplo.h`.
- [x] `3.9` `firmware/principal/main.c` y `firmware/principal/CMakeLists.txt` (2 tareas limpias: muestreo y red).
- [x] `3.10` `scripts/grabar_esp32.sh` (verificación MAC, respaldo 4 MB + SHA-256, `sdkconfig` aislado por perfil, grabado tabla+app y `verify_flash`).
- [x] `3.11` Los 3 perfiles compilaron en **ESP-IDF 5.5.2** en `lab-pc`: `esp32_clasico_multiparam` (`0xe0170`, 12 % libre), `esp32_clasico_analogico` (`0xdc680`, 14 % libre), `esp32_s3_analogico` (`0xdc300`, 14 % libre).
- [x] `3.12` **Piloto físico en `A842E3484AC0`:** respaldo verificado, grabado solo `0x8000` y `0x10000`, digests OK, conexión Wi-Fi/MQTT sin filtrar clave, reloj UTC sincronizado, 7 mediciones CWT-MS8-S guardadas en `piloto.sqlite3` y orden en vivo `medir_ahora` confirmada (<4 s).
- [x] `3.13` **Pruebas reales de corte y reinicio en `A842E3484AC0`:** Mosquitto detenido + reinicio RTS → `Cola lista: 1/336 horas pendientes` → reconexión automática → vaciado tras acuse post-commit (`hora: recibidos=2, guardados=2, rechazados=0`), preservación de `horas_sin_fecha` y **corrección de bug real** (aceptar segmentos parciales de la hora en curso por reinicio sin bloquear la FIFO, manteniendo Atlas solo con horas cerradas). *Nota: desborde de 336 h y duplicados/manipulación fueron probados en tests nativos C y Python; MongoDB estuvo desconectado (`MONGO_URI=""`) en todo el piloto sombra.*

---

### Fase 4 — Despliegue en `lab-pc`, migración de los otros ESP y ADC externo
> **Criterio de término:** los 4 ESP de `lab-pc` publican por MQTT v2 de forma estable, `smart-agent` ya no se necesita en el laboratorio, y `adc_externo.c` (ADS1115) queda validado apenas llegue el hardware.

- [x] `4.1` Crear `scripts/instalar_gateway.sh`, `scripts/actualizar.sh`, `scripts/respaldar.sh` y plantillas únicas en `servicios/`.
- [x] `4.2` Instalar Mosquitto en `lab-pc` (escuchando en `10.42.0.1` y `127.0.0.1`, autenticación por usuario/clave; sin afectar `smart-agent` mientras conviven).
- [x] `4.3` Desplegar `microalgas-recolector` + `microalgas-panel` (`:8002`, Tailscale `:8443`) en `lab-pc` con MongoDB Atlas (`microalgas_v2_`), esquema plano legible (`temperatura`, `ph` arriba) y primer cierre horario `20:00Z` verificado en Atlas. *(Observación continua de ≥24 h en curso.)*
- [x] `4.4` Migrar `08D1F9261810` (Tótem 02 Lab): respaldo 4 MB con fallback `115200` (por timeout reproducible en `0x47000` a `460800`/`230400`), regiones verificadas OK salvo `nvs`, grabado `0x8000`+`0x10000`, `verify_flash` OK, lectura y Atlas confirmados.
- [x] `4.5` Migrar `14C19F28A928` (Tótem 1, ESP32-S3 16 MB): respaldo `0x0..0x200000` verificado bit-a-bit, grabado `0x8000`+`0x10000` preservando bootloader `0x0` (`16MB/80MHz/DIO`), `verify_flash` OK; **confirmado `ADC_SATURADO` en ambos canales (`3137 mV` → `T=74,4 °C`, `pH=12,50`)**. *(Pendiente revisión eléctrica física en banco.)*
- [ ] `4.6` Identificar físicamente y confirmar puerto USB de `CC7B5CF1E3CC` antes de respaldar y migrar (revisar ubicación/RSSI por el 12 % de `rx_duplicates`).
- [ ] `4.7` Cuando lleguen los **ADS1115**: completar `adc_externo.c`, probar en banco con multímetro y buffers, y activar `USAR_ADC_EXTERNO = 1` en un perfil piloto.
- [x] `4.8` Corregir arranque doble de `usb-hotspot.service` en `lab-pc` (comprueba UUID activo antes de ejecutar `nmcli connection up`; respaldo en `~/microalgas-backups/usb-hotspot.service.antes-v2`) y confirmar estabilidad de `rtw88_8821au` (`0` errores desde `14:36 -03`).
- [x] `4.9` *(Pulido menor Mosquitto)* `chown mosquitto:mosquitto` + `chmod 600` en `/etc/mosquitto/usuarios_microalgas.pwd` y reemplazo de `message_size_limit` por `max_packet_size 16384`.
- [x] `4.10` *(Diseño del panel)* Restaurado el diseño visual original de `legado-ros:monitoring/static/` (microalga ASCII, topología SVG, escala de pH, señales en vivo, `Nodos` con botón `Medir`, `Historial` y `Modo pared`) conectado a la API v2 `/api/v1/nodos`, `/api/v1/historial` y `/api/v1/exportar.csv` (verificado visualmente: 0 errores de consola y 0/44 fallos de red).

---

### Fase 5 — Raspberry Pi portátil (monitor + teclado) y acceso global al dashboard
> **Criterio de término:** una Raspberry Pi recién instalada muestra sus nodos en vivo en el monitor portátil, los sube a MongoDB Atlas y el dashboard central muestra todos los puntos a la vez con filtro por usuario/estanque.

- [x] `5.1` Servidor v2 funcionando en una Raspberry Pi 400 (RPi OS 64-bit). Conserva `ID_GATEWAY=lab-pc` porque reemplaza a ese equipo.
- [x] `5.2` `scripts/modo_kiosko.sh` muestra `/pared` en la tele y se abre solo al encender la Pi (comprobado el 2026-12-23).
- [x] `5.3` Los tres ESP32 conectados al Wi-Fi propio de la Raspberry Pi (`wlan0`).
- [ ] `5.4` Documentar y probar el despliegue del **modo central** de `servidor.py` (con control de acceso si sale fuera de Tailscale) leyendo solo MongoDB Atlas (`equipos`, `ultima_lectura`, `horas`), verificando selección de subconjuntos de hasta 20+ nodos o todos.
- [ ] `5.5` Validar en terreno `docs/INSTALACION_RASPBERRY_PI.md` (guía ya redactada; falta cronometrarla en una Raspberry Pi real en <30 minutos).

---

### Fase 6 — Automatización segura de inmersión / estanque de muestra de pH
> **Criterio de término:** el ciclo funciona de manera autónoma en el ESP32 incluso sin Wi-Fi, respeta finales de carrera y timeouts, y jamás mezcla lecturas fuera del agua con el promedio horario de cultivo.

- [ ] `6.1` Definir hardware exacto (elevador/brazo vs bomba/válvula de estanque, pines, finales de carrera / sensores de nivel).
- [ ] `6.2` Implementar `firmware/actuadores/ciclo_muestra.c/.h` con estados `REPOSO → BAJANDO/LLENANDO → ESTABILIZANDO → MIDIENDO → SUBIENDO/VACIANDO → ENJUAGUE → REPOSO`, timeout de seguridad y retorno a estado seguro sin red.
- [ ] `6.3` Conectar órdenes MQTT (`iniciar_ciclo`, `pausar_calibracion`, `subir_sonda`, `ajustar_intervalo`) y botones simples en `/nodos`.
- [ ] `6.4` Asegurar en `almacen.py` que el promedio horario de `ph` solo agregue muestras con `estado_sonda == "en_agua"` (guardando el conteo separado de muestras descartadas).
- [ ] `6.5` Probar ciclo completo en seco, luego con corte Wi-Fi/energía, y finalmente en agua.

---

### Fase 7 — Calibración final, limpieza de pruebas, retiro de ROS y documentación final
> **Criterio de término:** datos de prueba respaldados y archivados, base de datos limpia con solo mediciones calibradas en `contexto: "cultivo"`, `smart-agent` retirado y documentación completa en español.

- [ ] `7.1` Calibrar sondas de temperatura y pH (buffers 4,01 / 6,86 / 9,18) y contrastar CWT-MS8-S con referencias; actualizar `calibracion` en cada nodo.
- [ ] `7.2` Ejecutar `python -m servidor.mantenimiento respaldar` (copia verificada de SQLite + exportación JSON de colecciones actuales de Atlas).
- [ ] `7.3` Ejecutar `python -m servidor.mantenimiento reiniciar-pruebas --confirmar` (conservando alias/configuración de nodos si se desea) y comprobar que las nuevas lecturas entren con `contexto: "cultivo"` y `calidad: "valida"`.
- [x] `7.4` Deshabilitar `smart-agent.service`, `monitoring-collector.service` y `monitoring-web.service` en `lab-pc` (respaldo completo verificado en `~/microalgas-backups/retiro-final-v1-20261221T220955Z/`; puerto `8888/udp` cerrado; `~/microalgas-monitor` conservado en disco como archivo).
- [ ] `7.5` Revisar con usuario/profesor la legibilidad de `docs/ARQUITECTURA.md`, `docs/HARDWARE_Y_CABLEADO.md`, `docs/CALIBRACION.md`, `docs/OPERACION_Y_FALLAS.md` y `docs/INSTALACION_RASPBERRY_PI.md` (las 5 guías + diagramas Mermaid ya están creadas y publicadas).

---

## Guía rápida para retomar en una nueva sesión

Si abres un chat nuevo, basta con pegar algo como:
> *"Lee `docs/PLAN_REDESIGN_V2.md` y continúa desde el próximo paso exacto indicado en «Punto de reanudación actual». Mantén actualizado el checklist y agrega tu resumen en la bitácora al terminar."*

---

## Bitácora de ejecución

### 2026-12-21 — Recuperación Wi-Fi, diagnóstico y creación de este plan
- **Diagnóstico y recuperación (`lab-pc`, `16:19–17:39 UTC`):**
  - Se confirmó que el fallo de `A842E3484AC0` (`motivo=204/205`) no era ROS ni el firmware: coincidía al segundo con `rtw88_8821au 1-4:1.0: failed to get tx report from firmware` en el handshake WPA2 de 4 vías. Los otros 3 ESP solo seguían conectados por conservar su sesión del `19-dic`.
  - Se reinició `Hotspot` (`e5fc02e1-bc89-4d4d-b3fe-0701eefcac6e`): los 4 ESP completaron `EAPOL-4WAY-HS-COMPLETED` entre `14:36:02` y `14:36:08 -03`.
  - Se hizo reset RTS individual de `A842E3484AC0` (`14:37:54 -03`): reconectó en 2 s (`14:37:56`), reestableció micro-ROS (`14:37:58`) y registró nuevas lecturas Modbus coherentes (`T=33,40 °C`, `pH=7,51`, `ORP=589–590 mV`, `EC=0 µS/cm`, `received=2, stored=2`).
  - Se creó `/etc/modprobe.d/rtw88.conf` (`options rtw88_core disable_lps_deep=y`) y se activó en vivo (`Y`). 0 errores `rtw88` desde `14:36:00 -03`.
  - Se verificó MongoDB Atlas: las 3 horas cerradas de `16:00Z` se sincronizaron (60 muestras c/u) y el minuto más reciente en Atlas permanece en `2026-12-21T15:39:00Z` (0 minutos nuevos enviados).
  - Respaldo privado de flash `~/microalgas-backups/edge-A842E3484AC0-20261221T154245Z/` verificado (`sha256sum -c SHA256SUMS` → todo `OK`).
  - Logs de diagnóstico guardados en `~/.local/state/microalgas-audit/diag-A842E3484AC0-20261221T162208Z/` (`0700`).
- **Planificación:**
  - Se evaluó ROS vs HTTP vs MQTT y se cerraron decisiones: retirar/archivar ROS (`legado-ros`), usar **MQTT local (Mosquitto) + JSON en español + acuse post-commit SQLite**, mantener **ESP-IDF (C)** detrás de perfiles `.h` simples, usar **ADS1115 (I2C)** como driver de referencia para el futuro ADC externo, mantener **14 días en ESP32**, **7 días de minutos locales en SQLite condicionados a confirmación de Atlas**, **`horas` indefinidas** y **1 doc sobrescrito `ultima_lectura` por nodo en Atlas** para el dashboard global.
- **Archivos creados:** `docs/PLAN_REDESIGN_V2.md`.
- **Siguiente paso exacto:** Fase 1, tarea `1.1` (revisar git local y crear respaldo `legado-ros`).

### 2026-12-21 — Fase 1 completada: respaldo `legado-ros` y estructura v2 en español
- **Respaldo creado:** rama y etiqueta anotada `legado-ros` en commit `fc101f9` (incluye todo el sistema anterior con ROS 2, `legacy/`, `docs/AUDITORIA_TECNICA.md` y cambios `edge`; verificado que no entraron `.env`, `.local/`, `.monitoring/` ni binarios).
- **Rama `arquitectura-v2`:** se retiraron los directorios y docs antiguos del árbol activo (conservando `docs/AUDITORIA_TECNICA.md` y dejando intacto en disco el archivo ignorado `monitoring/.env`).
- **Estructura y plantillas creadas:** `config/ejemplo.env`, `config/estanques.ejemplo.json`, `config/mosquitto/microalgas.conf`, `.gitignore` v2, `README.md`, `firmware/README.md`, `servidor/__init__.py` y esqueleto `firmware/`, `servidor/panel/js/`, `scripts/`, `servicios/`, `pruebas/`.
- **Nota:** `lab-pc` no se tocó en esta fase; sigue operando normalmente con los 4 ESP en línea.
- **Siguiente paso exacto:** Fase 2, tarea `2.1` (`servidor/requisitos.txt` y `servidor/configuracion.py`).

### 2026-12-21 — Fase 2 completada: servidor v2, panel modular en español y 23/23 pruebas OK
- **Backend creado (`servidor/`):** `requisitos.txt`, `requisitos-pruebas.txt`, `configuracion.py`, `modelo.py`, `almacen.py`, `sincronizador.py`, `recolector.py`, `servidor.py`, `mantenimiento.py`, `simulador.py`.
- **Panel web creado (`servidor/panel/`):** `estilos.css`, `index.html`, `nodos.html`, `historial.html`, `pared.html` y 6 módulos JS cortos en español (`comun.js`, `buscador.js`, `vivo.js`, `nodos.js`, `historial.js`, `pared.js`).
- **Corrección preventiva durante implementación:** se unificaron todas las claves internas de `minutos` al español (`valor`, `unidad`, `calidad`, `error`) para evitar desajuste con `excluir_de_promedio()`. Se agregó `carpeta_base` opcional a `mantenimiento.reiniciar_pruebas()` para mantener limpias las pruebas.
- **Pruebas ejecutadas:** `paho-mqtt==2.2.0` instalado en `.venv` (via `uv`). `unittest discover -s pruebas -p "probar_*.py"` → **23/23 OK** (incluye 20 nodos simulados, cola de 336 h, retención de 7 d condicionada a Atlas, modo alerta/crítico de disco, acuse post-commit SQLite, modo central sin minutos/órdenes directas). `node --check` → OK en los 6 JS.
- **Nota:** falta probar la integración real contra un daemon `mosquitto` en la Fase 4 y revisar el CSV/panel en navegador si se desea ajustar estilos antes de desplegar.
- **Siguiente paso exacto:** Fase 3, tarea `3.1` (estructura ESP-IDF v2 en `firmware/`, `CMakeLists.txt`, tabla de particiones con `cola_horas` y `sdkconfig.defaults`).

### 2026-12-21 — Fase 3 completada: firmware v2, compilación de 3 perfiles y piloto MQTT real en `A842E3484AC0`
- **Firmware creado (`firmware/`):** `CMakeLists.txt`, `partitions_microalgas.csv`, `sdkconfig.defaults`, `credenciales_ejemplo.h`, `comun/` (`tipos.h`, `reloj`, `cola_horas`, `mensaje_json`, `red_wifi`, `cliente_mqtt`), `sensores/` (`sensor.h`, `calibracion`, `multiparametro_rs485`, `adc_interno`, `adc_externo` ADS1115 I2C), `perfiles/` (`esp32_clasico_multiparam.h`, `esp32_clasico_analogico.h`, `esp32_s3_analogico.h`, `pines_y_placas.md`), `principal/main.c` y `scripts/grabar_esp32.sh`.
- **Compilación ESP-IDF 5.5.2 en `lab-pc`:** los 3 perfiles compilaron OK (`multiparam` 12 % libre, `analogico` v1 14 % libre, `s3` 14 % libre). Se corrigieron `-Werror=format-truncation` en `reloj.c` y aislamiento de `sdkconfig` por build (`-DSDKCONFIG=<build>/sdkconfig`).
- **Mosquitto y piloto sombra en `lab-pc`:** instalado `mosquitto` (2.0.18), corregido `config/mosquitto/microalgas.conf` (duplicado de `persistence_location` en Ubuntu), regla UFW acotada `1883/tcp` solo en `wlx7820516a295a` (`10.42.0.0/24`), venv aislado `~/.local/state/microalgas-v2-pilot/.venv`, claves privadas en `credenciales_local.h` y `config/local.env` (`0600`).
- **Piloto físico `A842E3484AC0`:** respaldo verificado (`edge-A842E3484AC0-20261221T154245Z`, SHA-256 OK), grabado solo `0x8000` y `0x10000`, `verify_flash` OK, consola limpia sin clave, Wi-Fi `rssi -50 dBm`, reloj UTC sincronizado, 7 mediciones Modbus en SQLite sombra y orden en vivo `medir_ahora` respondida en <4 s.
- **2 bugs reales detectados y corregidos en el piloto:**
  1. `servidor/modelo.py`: los segmentos parciales de la hora en curso sellados tras un reinicio a mitad de hora eran rechazados (`No se acepta un resumen cuya hora aún no termina`) y bloqueaban la cabeza de la cola FIFO hasta el fin de la hora. Ahora se aceptan en SQLite (solo se rechazan horas futuras), mientras Atlas sigue esperando al cierre horario.
  2. `servidor/almacen.py`: si `estado` llegaba antes que la primera `lectura`, `equipos.tipo` quedaba como `analogico`. Ahora se actualiza automáticamente al llegar la primera lectura mientras no exista edición manual (`actualizado_en`).
- **Verificación tras arreglos:** suite local `pruebas/` → **24/24 OK**; en vivo `A842E3484AC0` vació la cola (`hora: recibidos=2, guardados=2, rechazados=0`, `cola_pendiente=0`, `descartadas=0`, `equipos.tipo=multiparametro`), `horas_sin_fecha` preservada, los otros 3 ESP siguieron activos y `rtw88` mantuvo **0 errores** desde las `14:36 -03`.
- **Feedback de UI registrado:** restaurar diseño visual original (`legado-ros:monitoring/static/`) al final (tarea `4.10`).
- **Siguiente paso exacto:** Fase 4, tarea `4.1` (`scripts/instalar_gateway.sh`, `actualizar.sh`, `respaldar.sh` y plantillas `servicios/`).

### 2026-12-21 — Fase 4 desplegada en `lab-pc`: Atlas legible, 3 ESP32 migrados, `usb-hotspot` y Mosquitto pulidos
- **Despliegue v2 y Atlas simplificado:**
  - Creados `servicios/microalgas-{recolector,panel}.service` y `scripts/{instalar_gateway,actualizar,respaldar}.sh`.
  - Actualizado `servidor/sincronizador.py` (`preparar_para_atlas`) para exponer `temperatura`, `ph` y métricas redondeadas en la raíz de `horas` y `ultima_lectura` en Atlas (sin perder el detalle en `resumen`/`mediciones`). Prueba nueva en `pruebas/probar_almacen.py` → suite **25/25 OK**.
  - Desplegado en `/home/lab-ros/microalgas-v2` con `PREFIJO_COLECCIONES=microalgas_v2_`, panel en `:8002` expuesto por Tailscale en `https://lab-pc.tail44b08c.ts.net:8443` (v1 sigue intacto en `:443` para `CC7B5CF1E3CC`).
  - Primer cierre horario real `20:00Z` de `A842E3484AC0` confirmado en MongoDB Atlas (`microalgas_v2_horas`: `temperatura: 33.1`, `ph: 7.41`, `orp: 588`, `muestras: 26`, 0 minutos subidos).
- **Migración de `08D1F9261810` (Tótem 02 Lab, ESP32-D0WD-V3, 4 MB):**
  - Hallazgo serial CP210x: el sector `0x47000` hace timeout de lectura a `460800`/`230400` pero lee idéntico (mismo SHA-256 con stub y `--no-stub`) a `115200`. Respaldo de 4 MB hecho en bloques de 256 KiB con fallback `115200` (`~/microalgas-backups/v2-08D1F9261810-20261221T204857Z/`, `boot`/`phy`/`app`/`rest` verificados OK; solo `nvs` cambió por los reinicios entre bloques; `0x110000..0x170000` vacío).
  - Bug real detectado y corregido en `scripts/grabar_esp32.sh`: `__has_include` no invalida `main.c.obj` si `credenciales_local.h` se añade después de una compilación previa; además `grep -q` causaba SIGPIPE con `set -o pipefail`. Corregido (recompila `main.c.obj` y valida strings mediante archivo temporal).
  - Credencial propia `nodo_08d1` en Mosquitto, grabado `0x8000`+`0x10000` a `115200`, `verify_flash` OK, en línea (`10.42.0.46`, `rssi -69 dBm`, `T=31,6 °C`, `pH=8,92`, `1725 / 2207 mV`) y sincronizado a Atlas.
- **Migración de `14C19F28A928` (Tótem 1, ESP32-S3, 16 MB flash / 8 MB PSRAM):**
  - Respaldo `0x0..0x200000` verificado bit-a-bit (`~/microalgas-backups/v2-14C19F28A928-20261221T210525Z/`, `0x110000..0x200000` vacío).
  - Credencial propia `nodo_14c1`, grabado `0x8000`+`0x10000` con `--flash_mode keep --flash_size keep --flash_freq keep` (preserva bootloader `0x0` `16MB/80MHz/DIO`), `verify_flash` OK, en línea (`10.42.0.138`, `rssi -45 dBm`).
  - **Validación real de calidad:** reportó `calidad: "sospechosa"`, `error: "ADC_SATURADO"` en ambos canales (`3137 mV` → `T=74,4 °C`, `pH=12,50`).
- **Higiene y red:** `usb-hotspot.service` actualizado (sin reinicio doble, backup previo), Mosquitto (`chown mosquitto:mosquitto`, `chmod 600`, `max_packet_size 16384`), copia temporal `credenciales_local.h` eliminada (quedan `creds/<MAC>.h` en `0600`), alias asignados (`Multiparámetro`, `Tótem 02 Lab`, `Tótem 1`). `CC7B5CF1E3CC` sigue intacto en v1; `rtw88` mantiene `0` errores desde `14:36 -03`.
- **Pendientes:** identificar USB de `CC7B5CF1E3CC` (`4.6`), revisión eléctrica de Tótem 1 (`3137 mV`), ciclo v1 de retención 24 h (`0.6`, después del `2026-12-22 15:40Z`), ADS1115 (`4.7`), restaurar diseño visual original (`4.10`) y Fases 5–7.

### 2026-12-21 — Diseño original restaurado, `240AC460C8E0` retirado y `alias` + `hora_local` en Atlas
- **Retiro de `240AC460C8E0`:** respaldadas `1.238` filas de SQLite v1 y `monitoring/.env` en `~/microalgas-backups/retiro-240AC460C8E0-20261221T215716Z/` (`0600`, SHA-256). Eliminado de SQLite v1 (`0` restantes), de `MONITOR_DEVICE_IDS` en `.env` (`monitoring-collector` y `monitoring-web` reiniciados, `smart-agent` intacto) y de MongoDB Atlas (`monitor_v1_devices`: 1, `monitor_v1_latest`: 1, `monitor_v1_hours`: 127, `monitor_v1_minutes`: 973; verificado `0` restantes en las 4 colecciones).
- **Atlas más legible (`servidor/sincronizador.py`):** agregados `alias` y `hora_local` (`America/Santiago`) al principio de `horas`, `ultima_lectura` y `horas_sin_fecha` (`alias`). Verificado en vivo tras cierre `22:00Z` (**4 docs en `microalgas_v2_horas`**: `Multiparámetro` `17:00` y `18:00`, `Tótem 02 Lab` `18:00`, `Tótem 1` `18:00`). Suite local **25/25 OK**.
- **Diseño original restaurado (`servidor/panel/`):** portados `style.css`, `calendario.svg`, `chevron.svg`, `index.html`, `nodos.html`, `historial.html`, `pared.html` y `js/{comun,buscador,app,pared}.js` desde `refs/tags/legado-ros:monitoring/static/` hacia la API v2 en español (CSP limpio, botón `Medir` en `/nodos`, aviso `ADC_SATURADO`, `node --check` OK en los 4 JS, cero referencias antiguas). Desplegado en `lab-pc` y verificado visualmente en `https://lab-pc.tail44b08c.ts.net:8443/` (0 errores de consola, 0/44 peticiones fallidas).
- **Revisión de escala 20 lugares × 20 nodos (400 nodos):** se documenta la recomendación de **no** dividir por colección/lugar/nodo; mantener 1 sola BD con `lugares` (20 docs), `equipos` (400 docs), `ultima_lectura` (400 docs) y evaluar migrar `horas` a **bucket diario (`dias`, 1 doc/nodo/día → 146.000 docs/año vs 3,5 M)** o **Time Series nativa** cuando se apruebe escalar.
- **Pendientes por falta de hardware o ventana:** `CC7B5CF1E3CC` (sin acceso USB), Tótem 1 (revisión eléctrica `3137 mV`), ADS1115 (`4.7`), Raspberry Pi (Fase 5) y retiro final de `monitor_v1_*` / `smart-agent` (Fase 7).

### 2026-12-21 — Limpieza total de `v1`/`v2`, retiro de servicios antiguos y Time Series `horas` en Atlas
- **Respaldo total previo (`lab-pc`):** `~/microalgas-backups/retiro-final-v1-20261221T220955Z/` (`0700`/`0600`, `15` archivos con `SHA256SUMS`): snapshots SQLite (`v1_gateway.sqlite3` 59 MB `ok`, `v2_microalgas.sqlite3` 460 KB `ok`), `.env`, unidades systemd y JSON completo de las 8 colecciones antiguas (`monitor_v1_*` incl. `35.358` minutos y `microalgas_v2_*`).
- **Limpieza de Atlas y nombres definitivos (sin `v1`/`v2`):** eliminadas las 8 colecciones antiguas; `PREFIJO_COLECCIONES=` vacío por defecto en `configuracion.py`, `config/ejemplo.env` y `config/local.env`. Creadas **`lugares`** (1 doc), **`equipos`** (3 docs), **`ultima_lectura`** (3 docs), **`horas`** (**Time Series nativa** `granularity: "hours"`, `bucketMaxSpanSeconds: 2592000`, `timeField: timestamp` `Date` UTC, `metaField: meta`) y **`horas_sin_fecha`** (4 docs).
- **Bug real detectado y corregido en lectura Time Series:** PyMongo devuelve `datetime` sin zona (`naive UTC`); corregido en `normalizar_hora_ts()` (`replace(tzinfo=timezone.utc)`) con prueba unitaria específica en `pruebas/probar_almacen.py`.
- **Servicios y Tailscale:** deshabilitados `smart-agent`, `monitoring-collector` y `monitoring-web`; cerrada regla UFW `8888/udp` (v4/v6); etiquetas `v2 MQTT` quitadas del panel; URL principal **`https://lab-pc.tail44b08c.ts.net`** promovida a `:8002` (`:8443` apagado).

### 2026-12-21 — Documentación completa con diagramas Mermaid y publicación en GitHub
- **Guías creadas/actualizadas (100 % en español, Mermaid compatible con GitHub):**
  - `README.md` (flujo general + diagrama de secuencia de lectura y acuse post-commit).
  - `firmware/README.md` y `firmware/perfiles/pines_y_placas.md` (flujo `main.c` → `cola_horas` → `cliente_mqtt` e inventario real).
  - `docs/ARQUITECTURA.md` (procesos, mapa archivo por archivo, tópicos MQTT y `erDiagram` de las 5 colecciones Atlas para 20×20 nodos).
  - `docs/INSTALACION_RASPBERRY_PI.md`, `docs/HARDWARE_Y_CABLEADO.md`, `docs/CALIBRACION.md` y `docs/OPERACION_Y_FALLAS.md`.
- **Publicación:** verificado cero secretos en el historial; publicadas en `origin` la rama `arquitectura-v2`, la rama `legado-ros` y la etiqueta `legado-ros`.

### 2026-12-21 — Auditoría de arranque y reconexión ESP32-antes-que-PC
- **2 riesgos reales detectados y corregidos en `lab-pc` (sin reiniciar el Hotspot ni cortar nodos):**
  1. `mosquitto.service` solo tenía `After=network.target` y `Restart=on-failure` (con `ip_nonlocal_bind=0`), por lo que en un reinicio habría fallado al bindear `10.42.0.1:1883` antes de `usb-hotspot.service`. Se creó `/etc/systemd/system/mosquitto.service.d/esperar-hotspot.conf` (`After=network-online.target usb-hotspot.service`, `StartLimitIntervalSec=0`, `Restart=always`, `RestartSec=5`) y se agregó el mismo drop-in en `scripts/instalar_gateway.sh` para futuras Raspberry Pi.
  2. El perfil `Hotspot` (`e5fc02e1-bc89-4d4d-b3fe-0701eefcac6e`) tenía `802-11-wireless.band: --` (auto en dongle dual-band 2,4/5 GHz). Se fijó `802-11-wireless.band bg` para garantizar siempre 2,4 GHz.
- **Verificado:** `red_wifi.c` reintenta cada 15 s indefinidamente sin `esp_restart()`, `cliente_mqtt.c` reconecta cada 5 s y `recolector.py` reconecta indefinidamente. Los 3 ESP siguen en línea (`62/62` lecturas, `0` fallos, `0` errores `rtw88` desde `14:36 -03`). Pendiente prueba física de reinicio completo del PC cuando haya ventana.

### 2026-12-23 — La Raspberry Pi 400 reemplaza a `lab-pc`
- **Servidor:** Mosquitto, recolector, panel, avisos y respaldo diario en `microalgas-pi`; Wi-Fi de los nodos en `wlan0` e Internet por cable. Panel en `https://microalgas-pi.tail44b08c.ts.net`.
- **Firmware 2.2.0 en los tres ESP32:** calibración desde el panel guardada en cada placa y actualización por Wi-Fi. Tótem 02 Lab quedó con el pH calibrado.
- **Tele:** modo pared a pantalla completa con `scripts/modo_kiosko.sh`.
- **`lab-pc`:** fuera de servicio; se conserva para compilar firmware y por sus respaldos.
- **Siguiente paso:** ver «Punto de reanudación actual».

### 2026-12-23 — Panel para que cualquier persona lo use sola
- **Viendo:** cada equipo recuerda qué edificios y nodos mostrar, en todas las secciones y en el modo pared. **Volver** regresa al lugar exacto de donde se vino.
- **Calibrar:** lista de a qué nodos les toca y guía paso a paso, también desde el teléfono. Avisos de calibración vencida y de cultivo fuera de su rango.
- **Configurar:** cultivo, dibujo y rango sano de cada nodo. **Historial:** fechas a elección, rango sano, lo que destaca y descarga para Excel.
- **Tele:** `scripts/modo_kiosko.sh` usa un perfil propio para recordar lo elegido.
- **Instalado en `microalgas-pi`** ese mismo día, con reinicio: servicios activos, los tres nodos enviando y la tele en modo pared con el perfil nuevo. *(Falta comprobar que recuerde lo elegido en «Viendo» tras otro reinicio.)*

### 2026-12-25 — Panel rehecho completo, en computador y teléfono
- **Una sola página** con Ahora, Por hora, Comparar, Historial y Calibrar. Cada pantalla cabe sin bajar en el computador; en el teléfono las secciones quedan abajo, al alcance del pulgar.
- **Gráficos nuevos (`js/cerro.js`)** con el mismo lenguaje de los dibujos: un nodo por gráfico, naranjo solo lo que se salió de su rango.
- **Calibrar:** detecta vasos cambiados y no deja guardar una calibración que no calza (también lo rechaza el servidor); se puede salir y seguir después.
- **Historial:** fechas a elección de hasta 92 días. Para eso la API acepta 93 días por hora; por minuto sigue en 31.
- **Modo pared:** cada nodo con su número y su día, sin promedios que escondan al que está mal, y con el pH siempre con dos decimales.
- **Probado** con datos inventados (1, 3, 8 y 20 nodos, y sin nodos) en siete tamaños de pantalla. *(Falta instalarlo en `microalgas-pi`: cambia `servidor/`, así que pide `git pull` y `sudo ./scripts/actualizar.sh`.)*
