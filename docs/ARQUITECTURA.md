# Arquitectura del sistema

Este documento describe cómo se conectan los componentes, qué hace cada archivo del código y cómo se organiza la base de datos para escalar hasta **20 lugares × 20 nodos (400 ESP32)**.

## 1. Vista general de los procesos en el PC o Raspberry Pi

```mermaid
flowchart TD
    subgraph ESP["Cada módulo ESP32"]
        TM["tarea_muestreo (cada 60 s)"]
        TR["tarea_red (Wi-Fi + MQTT)"]
        COLA[("cola_horas (NVS 384 KiB, 336 h)")]
        TM -->|"Guarda muestra"| COLA
        TM -->|"Envía lectura viva"| TR
        COLA -->|"Reenvía horas pendientes"| TR
    end

    subgraph GW["PC del laboratorio o Raspberry Pi"]
        MOSQ["Mosquitto (127.0.0.1 y 10.42.0.1, puerto 1883)"]
        REC["servidor/recolector.py"]
        MOD["servidor/modelo.py (validación JSON)"]
        ALM["servidor/almacen.py (SQLite WAL)"]
        SQL[("datos/microalgas.sqlite3")]
        SYNC["servidor/sincronizador.py (hilo cada 10 s)"]
        API["servidor/servidor.py (FastAPI)"]
        UI["servidor/panel/ (HTML, CSS, JS)"]

        TR <-->|"MQTT con usuario/clave"| MOSQ
        MOSQ <--> REC
        REC --> MOD
        MOD --> ALM
        ALM --> SQL
        SYNC --> SQL
        API --> SQL
        UI <--> API
    end

    subgraph NUBE["MongoDB Atlas (Microalgas-lab)"]
        LUG[("lugares")]
        EQ[("equipos")]
        ULT[("ultima_lectura")]
        HOR[("horas (Time Series)")]
        HSF[("horas_sin_fecha")]
    end

    SYNC -->|"Cada 5 min"| LUG
    SYNC -->|"Al crear o editar"| EQ
    SYNC -->|"Regulado cada 120 s"| ULT
    SYNC -->|"Solo horas cerradas"| HOR
    SYNC -->|"Si faltaba reloj UTC"| HSF
```

## 2. Qué hace cada archivo del servidor (`servidor/`)

| Archivo | Responsabilidad |
| --- | --- |
| `configuracion.py` | Lee `config/local.env` (o variables de entorno). Define si corre en modo **`gateway`** (PC/RPi con SQLite y MQTT) o **`central`** (solo lee Atlas). |
| `modelo.py` | Valida el formato de las lecturas y resúmenes horarios en español (`temperatura`, `ph`, `conductividad`, `tds`, `salinidad`, `orp`, `gravedad_especifica`). Excluye `ph` cuando la sonda está fuera del agua en `cultivo`. |
| `almacen.py` | Administra SQLite en modo WAL. Guarda `equipos`, `ultima_lectura`, `horas` (indefinido), `horas_sin_fecha` y `minutos` (solo local por 7 días). Podado seguro: un minuto local solo se borra si su hora existe y Atlas ya la confirmó. |
| `recolector.py` | Escucha Mosquitto, valida con `modelo.py`, guarda en SQLite y recién después del `commit` publica el acuse en `.../acuse`. También publica `microalgas/sistema/hora_utc` cada 15 s y escribe el latido de salud. |
| `sincronizador.py` | Se conecta a MongoDB Atlas solo cuando hay red (si se cae Internet, el sistema local sigue funcionando). Crea la colección nativa **Time Series `horas`**, traduce filtros/lecturas entre la API y Time Series, y actualiza `lugares`, `equipos` y `ultima_lectura`. |
| `servidor.py` | API REST FastAPI + archivos del panel web. Rutas: `/`, `/nodos`, `/historial`, `/pared`, `/salud`, `/api/v1/nodos`, `PATCH /api/v1/nodos/{gw}/{nodo}`, `POST .../orden`, `.../calibracion` (ver, modo, calcular, guardar, restaurar), `/api/v1/historial`, `/api/v1/exportar.csv`. |
| `mantenimiento.py` | Herramientas por terminal: `respaldar`, `verificar` y `reiniciar-pruebas --confirmar` (respalda siempre antes de borrar). |
| `simulador.py` | Genera hasta 20 nodos simulados (analógicos y multiparámetro) en una SQLite de prueba sin necesitar hardware. |

### Panel web (`servidor/panel/`)

| Archivo | Qué muestra |
| --- | --- |
| `index.html` + `js/app.js` | Una sola página con cinco secciones: **Ahora**, **Por hora**, **Comparar**, **Historial** y **Calibrar** (arriba en el computador, abajo en el teléfono). La pantalla va partida en dos: a la izquierda lo que se mira (dibujo ASCII y resumen) y a la derecha el detalle. `app.js` guarda en la dirección lo que se está viendo, y **Volver** deja la página donde estaba. `/nodos` y `/historial` abren la misma página. |
| `js/ahora.js` | **Ahora** (`/`, y `/?edificio=`): qué nodos hay que revisar, por qué y desde cuándo. Con pocos nodos, uno por renglón; con muchos, cinco por renglón y agrupados por edificio. |
| `js/nodo.js` | **Un nodo** (`/?nodo=`): su día con el rango sano, hora por hora, comparación con ayer, datos del equipo y `Medir ahora`. |
| `js/hora.js` | **Por hora** (`/?vista=hora`): se toca o arrastra para ver cualquier hora de los últimos cuatro días. |
| `js/comparar.js` | **Comparar** (`/?vista=comparar`): hasta 4 nodos lado a lado. También dibuja los botones para elegir nodos. |
| `js/historial.js` | **Historial** (`/historial`): hasta 4 nodos en 7 días, 30 días o fechas a elección (92 días como máximo), con lo que pasó dicho en palabras y descarga para Excel. |
| `js/calibraciones.js` | **Calibrar** (`/?vista=calibraciones`): a qué nodos les toca, cuáles hay que revisar antes y cada cuántos días avisar. |
| `js/calibrar.js` | Calibración paso a paso de un nodo (`/?vista=calibrar&nodo=`). Lo medido se guarda en el navegador 12 horas. Ver [CALIBRACION.md](CALIBRACION.md). |
| `js/configurar.js` | **Configurar** (`/?vista=configurar&nodo=`): nombre, edificio, cultivo, dibujo, cada cuánto mide, rango sano y uso. Al guardar ofrece copiar cultivo y rango a otros nodos del mismo edificio. |
| `js/viendo.js` | Filtro **Viendo**: qué edificios y nodos muestra este equipo. |
| `pared.html` + `js/pared.js` | **Modo pared:** recorre solo General, cada edificio y las últimas 24 horas, con los nodos elegidos en **Viendo**. |
| `js/cerro.js` | Los gráficos, dibujados en `canvas`: una curva rellena de letras. Verde siempre; naranjo solo el tramo fuera de su rango sano; amarillo si la medición es dudosa. Un hueco sin datos queda como hueco. |
| `js/datos.js` | Estado de cada nodo, agrupación por edificio, resúmenes por hora y desde cuándo pasa algo. Las mediciones `sospechosa` se muestran con aviso y no entran en los promedios. |
| `js/dibujos.js` | Dibujos ASCII animados. Baja el ritmo solo si el equipo es lento y se detiene con la pestaña oculta. |
| `js/comun.js` | Funciones compartidas: construcción de la página, frescura de las señales, avisos breves y paso automático al modo pared. |
| `js/buscador.js` | Buscador anterior del Historial. Ninguna página lo carga: lo reemplazó **Viendo** (`Ctrl K` / `⌘K`). |
| `style.css`, `panel.css`, `calibrar.css`, `pared.css`, `calendario.svg`, `chevron.svg` | Estilos locales sin CDN ni nada en línea (compatible con CSP estricto). `style.css` tiene los colores y medidas comunes. El diseño de teléfono empieza en 900 px de ancho. |
| `letra/inter.woff2` | Letra Inter 6.0.0, incluida para que la tele, Android, Windows y Mac se vean igual sin Internet. Licencia SIL OFL en `letra/LICENCIA-INTER.txt`. |

**Edificio** es el campo `ubicacion` de cada nodo: los que tienen el mismo texto se muestran juntos.

**Viendo:** lo elegido se guarda en la cookie `microalgas_equipo` del navegador, sin cuentas ni datos personales, y vale para todas las secciones. Dura un año y se renueva al abrir el panel. Cada equipo tiene la suya. Los avisos de los nodos no elegidos se siguen mostrando como «Fuera de lo que elegiste». **Copiar enlace de esta vista** deja la misma selección en otro equipo; `/pared?nodos=` fija la de una pantalla sin tocar su cookie.

**Rango sano:** es opcional y se define por nodo en **Configurar**. Con rango, el nodo se marca por estar fuera de él; si además hay avisos por Telegram, también se envía.

**pH lejos del resto:** en los nodos sin rango, el panel marca un nodo cuando su pH se aparta más de 0,6 de la mediana de los que tienen su mismo cultivo (`LEJOS_PH` en `js/datos.js`) y hay al menos 3 nodos comparables. Es una ayuda visual: no envía avisos.

**Modo pared:** se abre desde el enlace o solo, tras 3 minutos sin tocar nada (`MINUTOS_REPOSO` en `js/comun.js`; no en pantallas de menos de 820 px). Cambia de escena cada 14 s. Al mover el mouse vuelve a General y se queda quieto; se puede elegir una escena abajo o con las flechas, y el recorrido sigue tras 1 minuto sin movimiento. `Esc` o **Volver al panel** regresan al panel.

## 3. Cómo funciona el firmware (`firmware/`)

```mermaid
flowchart TD
    MAIN["principal/main.c"] --> PERF["perfiles/perfil_activo.h"]
    PERF --> P1["esp32_clasico_multiparam.h"]
    PERF --> P2["esp32_clasico_analogico.h"]
    PERF --> P3["esp32_s3_analogico.h"]

    MAIN --> SENS["sensores/sensor.h"]
    SENS --> RS["multiparametro_rs485.c (CWT-MS8-S)"]
    SENS --> AI["adc_interno.c (ESP32 actual)"]
    SENS --> AE["adc_externo.c (ADS1115 I2C futuro)"]
    RS --> CAL["calibracion.c"]
    AI --> CAL
    AE --> CAL

    MAIN --> COM["comun/"]
    COM --> WIFI["red_wifi.c (802.11b/g, sin loguear clave)"]
    COM --> REL["reloj.c (UTC desde MQTT)"]
    COM --> Q["cola_horas.c (336 ranuras en NVS)"]
    COM --> JSON["mensaje_json.c"]
    COM --> MQTT["cliente_mqtt.c (Last Will, acuse, orden)"]
```

- **Para calibrar o cambiar cada cuánto mide:** se hace en el panel (nodo → **Calibrar** o **Configurar**) y queda guardado en el ESP32. Ver [CALIBRACION.md](CALIBRACION.md).
- **Para cambiar un pin:** edita únicamente el archivo `.h` del perfil correspondiente en `firmware/perfiles/`.
- **Cola en flash (`cola_horas.c`):** 336 ranuras (~224 bytes cada una en una partición NVS de 384 KiB en `0x110000`), con punto de guardado cada 5 muestras. Si se reinicia a mitad de hora, sella el segmento parcial y lo envía al reconectar. Si el reloj UTC aún no está listo, el bloque se envía como `hora_utc: null` y termina en `horas_sin_fecha`.
- **Resiliencia:** el ESP32 nunca borra un segmento horario de su flash por «haberlo enviado»; solo lo borra cuando recibe `.../acuse` con el ID exacto `<MAC>:<ARRANQUE>:<SECUENCIA>` tras el `commit` en SQLite.

## 4. Tópicos MQTT

| Tópico | Dirección | Frecuencia / uso |
| --- | --- | --- |
| `microalgas/<punto>/<nodo>/lectura` | ESP → gateway | Cada 60 s (o al recibir `medir_ahora`) |
| `microalgas/<punto>/<nodo>/hora` | ESP → gateway | Al cerrar cada hora o al vaciar la cola tras un corte |
| `microalgas/<punto>/<nodo>/estado` | ESP → gateway | Al conectar / desconectar (`Last Will`), incluye RSSI y cola |
| `microalgas/<punto>/<nodo>/acuse` | gateway → ESP | Confirma `commit` en SQLite y libera la hora en flash |
| `microalgas/<punto>/<nodo>/orden` | gateway → ESP | `medir_ahora`, `pausar`, `reanudar`, `ajustar_intervalo`, `subir_sonda` |
| `microalgas/sistema/hora_utc` | gateway → ESP | Retenido; se actualiza cada 15 s para sincronizar el reloj |

## 5. Organización de MongoDB Atlas (escala 20 lugares × 20 nodos)

No se crea una colección por lugar ni por nodo (400 colecciones es un anti-patrón en MongoDB y el plan M0 limita a 500). En una sola base de datos (`Microalgas-lab`) viven siempre **5 colecciones fijas**:

```mermaid
erDiagram
    lugares ||--o{ equipos : "agrupa por gateway_id"
    equipos ||--|| ultima_lectura : "estado actual (1 doc)"
    equipos ||--o{ horas : "historico Time Series"
    equipos ||--o{ horas_sin_fecha : "respaldo sin reloj"

    lugares {
        string _id "gateway_id (ej. lab-pc)"
        string gateway_id
        int nodos_registrados
        string hora_local
        string ultima_actualizacion
        string zona_horaria
    }
    equipos {
        string _id "gateway_id:nodo"
        string gateway_id
        string nodo
        string alias
        string ubicacion
        string tipo
        string contexto
        string firmware
    }
    ultima_lectura {
        string _id "gateway_id:nodo"
        string alias
        string hora_local
        float temperatura
        float ph
        bool conectado
        int rssi_dbm
    }
    horas {
        date timestamp "UTC (timeField)"
        object meta "gateway_id, nodo, contexto (metaField)"
        string alias
        string hora_local
        float temperatura
        float ph
        int muestras
        object resumen
    }
    horas_sin_fecha {
        string _id "gateway:nodo:arranque:seq"
        string alias
        object resumen
        int total_muestras
    }
```

### Política de retención entre capas

| Capa | Qué guarda | Cuánto tiempo | Regla de borrado |
| --- | --- | --- | --- |
| **ESP32 (flash)** | Resúmenes horarios cerrados | **14 días (336 h)** | Solo tras recibir `.../acuse` post-`commit` en SQLite |
| **PC / Raspberry Pi (SQLite)** | `horas` + `minutos` | `horas`: **indefinido**<br/>`minutos`: **7 días** | Un minuto se borra solo si existe su hora **y** Atlas ya la confirmó. Con `<5 GiB` libres baja a 2 días (alerta); con `<2 GiB` libres protege siempre `horas` |
| **MongoDB Atlas** | `lugares`, `equipos`, `ultima_lectura`, `horas` (Time Series) | Permanente | **0 minutos subidos nunca** |
