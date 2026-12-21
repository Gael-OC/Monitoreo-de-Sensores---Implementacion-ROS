# Auditoría técnica del monitoreo de microalgas

Inspección del 20 al 21 de diciembre de 2026, hora de Santiago, en el repositorio local y el PC `lab-pc`. Las horas del incidente y de las lecturas se indican en UTC. Los valores del panel se reproducen como evidencia del sistema y requieren validación física para interpretarlos como mediciones de cultivo.

## Resumen ejecutivo

**Conservar ROS/micro-ROS durante la estabilización y corregir el colector y la persistencia en el gateway.** El panel, la separación de contextos, la agregación horaria y la escritura local ya resuelven requisitos reales. Una reescritura completa elevaría el riesgo de migración y dejaría abiertas las causas del incidente y de la señal analógica sospechosa. Mantener un adaptador ROS y un contrato independiente permite evaluar otro transporte después con los mismos datos y pruebas.

- Cuatro ESP respondieron por Wi-Fi y publicaron lecturas que el colector guardó. Tres tenían USB enumerado. Un quinto ID conserva historia y lleva días sin datos.
- Los cuatro flujos activos perdieron entre cinco y siete minutos de registros alrededor del `SIGKILL` del colector. Los datos volvieron tras el relanzamiento. La causa del bloqueo anterior a la señal sigue indeterminada. Una contención de SQLite y un fallo de DNS al arrancar sí se reprodujeron en aislamiento.
- MongoDB agotó el tiempo de conexión desde el laboratorio. SQLite estaba íntegra y acumulaba 36.298 registros pendientes, incluidos 35.687 minutos. El margen de disco permite estabilizar el sistema antes de acordar cambios de retención.
- El tótem 1 sostuvo 3.137 mV y pH 12,4955 en las 1.434 muestras del último día. La temperatura sí varió. Ambos canales llegaron a un valor compatible con el mismo techo de conversión. Se necesita revisar el acondicionamiento analógico y contrastar sondas con referencias.

## Arquitectura observada

```mermaid
flowchart LR
    A["Tótems ADC1 · pH y temperatura"] -->|"/sensor_data · 5 floats"| R["micro-ROS Agent · UDP 8888"]
    M["CWT-MS8-S · UART RS485 / Modbus"] -->|"/sensor_multiparam · 9 floats"| R
    R -->|"ROS 2 Jazzy · DDS local"| C["monitoring-collector · adaptadores"]
    C -->|"transacción · última, minuto y hora"| S[("SQLite WAL del laboratorio")]
    S -->|"pendientes · worker MongoDB"| B[("MongoDB central")]
    S --> W["FastAPI · 127.0.0.1:8000"]
    B -->|"otros gateways"| W
    W -->|"Tailscale Serve · HTTPS"| P["Panel, nodos, historial, CSV y pared"]
    R -. "suscripciones /motor_commands, sin emisor observado" .-> A
```

En el ESP, el valor ya convertido y dos mitades de MAC de 24 bits viajan por Wi-Fi y UDP hasta el Agent. En ROS, la observación mostró publicadores fiables y el colector suscrito a ambos tópicos. `monitoring/model.py` reconstruye la MAC, verifica la trama y asigna unidades a cada posición. `monitoring/collector.py` aplica la lista de IDs admitidos. `Store.ingest()` agrupa por minuto UTC de recepción, dispositivo y contexto, actualiza la última lectura y recalcula el resumen de la hora dentro de una transacción. El worker de `monitoring/mongo.py` replica filas por ID y confirma la versión local enviada. La API sirve la SQLite para el historial de su gateway y usa MongoDB para otros. La ruta de escritura de configuración aplica primero en el gateway propietario o envía el cambio a MongoDB para su sincronización.

La lectura del multiparámetro a las `02:44:11.293` y las tres analógicas de `02:44:43.926`, `02:44:44.316` y `02:44:46.064` coincidieron en ID, valores e instante de recepción con SQLite. La API expuso las cuatro como recientes esa misma ventana, con central indisponible. Las marcas de dos suscriptores del gateway comparan recepción, sin medir tiempo desde el sensor ni confirmación en MongoDB.

## Inventario de producción y diferencias

| ESP / MAC | USB observado y evidencia | IP y publicación | Calidad / alcance |
| --- | --- | --- | --- |
| Tótem 1 `14C19F28A928` | ESP32-S3 nativo `303a:1001`, serie USB igual a MAC, ruta física `usb-0:9:1.0`, `/dev/ttyACM0` en esta visita | `10.42.0.138`, ICMP 2/2 y `/sensor_data` | pH fijo, diagnóstico analógico pendiente. Build remoto S3 en `~/totem-01-s3/microros-esp` |
| Tótem 02 Lab `08D1F9261810` | CP210x `usb-0:14:1.0-port0`, `/dev/ttyUSB1`. Asignación documentada y MAC/alias observados en red y datos. El puente USB no revela la MAC | `10.42.0.46`, ICMP 2/2 y `/sensor_data` | Temperatura y pH sin verificación física. Referencia documentada `37274f6` |
| Multiparámetro `A842E3484AC0` | CP210x `usb-0:3:1.0-port0`, `/dev/ttyUSB0`. Asignación documentada y MAC/alias observados en red y datos | `10.42.0.130`, ICMP 2/2 y `/sensor_multiparam` | Siete medidas, entre ellas pH 13,84, EC y TDS cero. Contexto `dry_test`. Build en `~/build-multiparam/microros-esp` |
| Analógico `CC7B5CF1E3CC` | Sin cuarto USB enumerado ni vínculo USB confirmado | `10.42.0.189`, ICMP 2/2 y `/sensor_data` | Temperatura y pH sin verificación física. Identidad física y alimentación por confirmar |
| Histórico `240AC460C8E0` | Sin asignación USB observada | Sin vecino o publicador observado. Última lectura `2026-12-15 14:10:54.741` | Sigue autorizado en el gateway. Hay un volcado flash histórico asociado a su MAC |

Las rutas físicas viven debajo de `/dev/serial/by-path/pci-0000:00:14.0-`. Los dos CP210x reportan `ID_SERIAL_SHORT=0001`, por lo que el único enlace compartido en `by-id` no identifica a ambos. Para flashear se necesita cotejar la etiqueta física y leer MAC/identificación en bootloader con una ventana aceptada para un solo dispositivo. Esa lectura puede reiniciar el ESP. En la auditoría se inspeccionó sysfs/udev sin abrir ningún puerto serie. [Comportamiento de reset de esptool](https://docs.espressif.com/projects/esptool/en/latest/esp32/esptool/advanced-options.html).

**PC y red.** Ubuntu 24.04.4 LTS, Linux x86-64, Python 3.12.3, 7,7 GiB RAM con 6,9 GiB disponibles y swap sin usar al muestrear. `/` y `/home` comparten ext4, con 45 GiB libres y 15 % de inodos usados. Ethernet se usa para la LAN, una interfaz Wi-Fi USB aloja la red de sensores `10.42.0.0/24` y Tailscale da acceso al panel y a la administración. El socket UDP del Agent se observó en `0.0.0.0:8888` aunque su línea de arranque incluye `--ip 10.42.0.1`. Verificar el filtrado real para restringir el ingreso al segmento de sensores. Uvicorn escucha en loopback. `tailscale serve status --json` confirmó HTTPS en `443`, proxy a `127.0.0.1:8000` y Funnel deshabilitado. El control de acceso a nivel de política del tailnet queda por revisar.

| Componente | Evidencia de uso y diferencia |
| --- | --- |
| `smart-agent.service` | Habilitado, `Restart=always`. Ejecuta `~/Documentos/Github/sensores/scripts/start_agent.sh`, que llega al Agent compilado bajo `~/microros_ws`. El repo antiguo sigue siendo dependencia de arranque. El Agent y el colector usan `ROS_AUTOMATIC_DISCOVERY_RANGE=LOCALHOST` |
| `monitoring-collector.service`, `monitoring-web.service` | Habilitados, con `Restart=on-failure`, `RestartSec=5`, sin watchdog. CWD `~/microalgas-monitor`, copia sin `.git`. Ejecutan `scripts/start-monitoring.sh` con `/usr/bin/python3.12` a través de `.venv`. Agent, colector y web rondaban 32, 87 y 73 MiB de RSS respectivamente, ≈0,1 % de CPU promedio de proceso cada uno en ese muestreo |
| Backend | Se compararon 21 archivos desplegados por SHA-256. `collector.py` y `model.py` coinciden con los cambios multiparámetro locales que aún difieren de `HEAD`. `store.py`, `mongo.py`, `config.py` y ambos scripts de servicio coinciden con el workspace y `HEAD`. `api.py` difiere por `Cache-Control` en páginas y archivos estáticos |
| Panel | Ocho archivos estáticos difieren. La rama local tiene navegación, SVG/estado, archivo `buscador.js` y ajustes de pared más recientes. `simulate.py` es local. La actualización del backend puede preservarle al laboratorio su panel sin sustituir ambos de una vez |
| Bridge, alerter y Streamlit | `smart-bridge` y `smart-alerter` están instalados, deshabilitados e inactivos. No se observó proceso local de Streamlit ni cron legado de alerter/reporter para `lab-ros`. `~/Escritorio/Github/sensores` y `~/Documentos/Github/sensores` son checkouts distintos. Un panel externo antiguo y los consumidores de las colecciones legadas aún requieren confirmación antes de retirar nada |
| Firmware | Workspace y `~/build-multiparam` contienen fuente del CWT-MS8-S. El S3 remoto usa GPIO4 para pH y GPIO5 para temperatura. El firmware analógico local ESP32 clásico usa GPIO36/GPIO39. El build remoto S3 declara 16 MB, DIO 80 MHz y bootloader `0x0`. El manifiesto del build multiparámetro declara 2 MB DIO 40 MHz, mientras la instrucción histórica fuerza 4 MB. Confirmar tamaño físico, cabecera y tabla reales antes de cualquier escritura. El build de `Proyecto-desarrollo-e-innovacion` identifica una aplicación distinta, `portico_clasificacion_magnetica` |

Producción usa FastAPI 0.163.1, Uvicorn 0.54.0, PyMongo 4.16.0, python-dotenv 1.2.1, Pydantic 2.14.3 y Starlette 1.10.0. Los rangos de `monitoring/requirements.txt` son amplios. `monitoring/config.py` carga entorno, `monitoring/.env` y luego `database/.env` sin sobrescribir valores previos. Ambos `.env` remotos tienen modo 0600. Importan `GATEWAY_ID`, `MONITOR_SQLITE`, `MONITOR_DEVICE_IDS`, `MONGO_URI`, `MONGO_DB`, `MONITOR_COLLECTION_PREFIX` y la configuración de descubrimiento de ROS. La lista instalada tiene los cinco IDs de la tabla. `docs/MONITOREO.md` todavía documenta dos y el README principal mezcla la ruta antigua de Streamlit con la plataforma actual.

## Interrupción del colector

| UTC del 21 de diciembre | Evidencia |
| --- | --- |
| 01:56:42 a 01:56:44 | Último minuto de los tres publicadores analógicos antes de la pausa |
| 01:57:05 | Último registro del multiparámetro antes de la pausa |
| 02:03:23 | `journalctl -u monitoring-collector` registra salida por `status=9/KILL`. El journal del kernel consultado carece de evento OOM o E/S correlacionado |
| 02:03:28 | systemd relanza el colector. `smart-agent` seguía con su PID del arranque del día anterior |
| 02:03:42 a 02:04:06 | Reaparecen los cuatro flujos en SQLite. La réplica central sigue caída |

La coincidencia temporal sitúa la pérdida en una dependencia común. El journal prueba quién relanzó el servicio, no el origen de la señal. La publicación ROS observada previamente durante una incidencia es una pista y en esta visita se midió después del reinicio. Sin un registro simultáneo del tópico durante el hueco, contadores previos de callbacks ni pila del proceso antiguo, quedan abiertas una traba del callback/escritor, una interrupción de entrega DDS, un problema común de red/Agent o una espera de E/S a nivel de sistema.

**Reproducción aislada.** Un segundo escritor con `BEGIN IMMEDIATE` dejó esperando el `Store.ingest()` del callback durante 10,39 s y devolvió `SQLITE_BUSY`. El proceso seguía vivo y la muestra no se llegó a guardar. Eso demuestra un modo de fallo posible. En WAL aún puede haber solo un escritor a la vez. No hubo `SQLITE_BUSY` correlacionado en el journal consultado. [Concurrencia en SQLite WAL](https://sqlite.org/wal.html).

**Fallo distinto confirmado.** El 19 de diciembre a las `13:52:42 UTC` el colector terminó al construir `MongoClient`, con excepción de resolución SRV (`NoNameservers` → `ConfigurationError`). Se reprodujo inyectando esa excepción en aislamiento. La caída de MongoDB en régimen normal coexistió con escrituras correctas en SQLite, pero la resolución al construir el cliente antes de `rclpy.init()` sí puede impedir arrancar. El worker y el panel emiten avisos repetidos para un mismo corte, lo que reduce utilidad del journal.

Medir por separado vida del ejecutor, entrada ROS por tópico, aceptación/rechazo por ID, último commit, edad por dispositivo y antigüedad de réplica. Durante una recurrencia, conservar hora UTC, señales del kernel, estado de SQLite y progreso ROS antes de reiniciar si la operación lo permite. Recomiendo que el watchdog dependa de la vuelta real del ejecutor, con límite de reintentos, y que una ausencia de sondas alerte sin reiniciar en bucle al receptor. [Ejecutores en ROS 2 Jazzy](https://raw.githubusercontent.com/ros2/ros2_documentation/jazzy/source/Concepts/Intermediate/About-Executors.rst), [watchdog y reinicios de systemd](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html).

## Hallazgos priorizados

| Prioridad | Evidencia, impacto y certeza | Acción y esfuerzo orientativo |
| --- | --- | --- |
| Alta | `monitoring/collector.py:21–38`, `/healthz` en `api.py:91–93` y unidades sin watchdog. Incidente y ausencia de señal de progreso confirmados. Causa original abierta | Instrumentar callback, persistencia y executor. Alertar por edad y capacidad. Watchdog acotado tras pilotaje. 1–2 días |
| Alta | `mongo.py:11–14`, `collector.py:14–19`, `api.py:18–19`. Una dependencia central opcional impide incluso arrancar. Confirmado por journal y reproducción | Conectar desde el worker/ruta remota, separar fallos de arranque, evitar saturar logs y comprobar reinicio sin central. 0,5–1 día |
| Alta | `sensor_manager_filtered.c:69–83,145–274` y pH/mV del tótem 1. No hay calidad explícita para código de error, señal al límite o calibración ausente | Medición física, prueba de referencia y contrato de diagnóstico por canal. 0,5–1 día en banco más 1–2 de firmware/pruebas |
| Alta | `store.py:73–126` y 35.687 minutos pendientes. Un intervalo muy largo deja crecer el spool. `prune()` exige ACK por minuto y edad, sin consultar explícitamente el resumen. Mongo escribe colecciones por separado y su TTL puede expirar minutos anteriores a la reconexión | Medir y alertar primero. Implantar el criterio de cierre, conciliación y retención tras acordar política, con pruebas de caídas e importación tardía. 2–4 días |
| Alta | Copia de producción sin commit, discrepancias de compilación ESP y dos seriales USB idénticos. No se localizó una copia de firmware actual y verificada ligada a cada uno de los tres USB | Versionar manifestos y perfiles de placa. Crear, verificar y proteger respaldos con reinicio de un solo ESP en una ventana de banco, cuando el firmware esté en alcance. 1–2 días |
| Media | `store.py:79–94` realiza lectura antes de intentar escribir y compite con sync y API. `latest` retrocede si ingresa un registro anterior. Ambos caminos se verificaron en aislamiento | Transacción de escritura explícita, reintento acotado de contención y `latest` con orden monotónico. 0,5–1 día |
| Media | `api.py:40–48,115–129` comprueba `Origin` y permite editar metadatos. Las unidades confían en el acceso al tailnet. `/motor_commands` conserva tres suscriptores, sin emisor observado | Revisar ACL y quién debe editar. Limitar al segmento de sensores el Agent y separar monitoreo de actuadores si el equipo confirma que usa control. Evitar comandos de motor durante auditoría. 1–2 días |
| Media | `model.py` duplica verificación de identidad, `store.py:73–109` mezcla deduplicación/contexto/agregación, `app.js` local tiene 1.248 líneas. La prueba base falla en dos casos al heredar un `GATEWAY_ID` distinto | Aislar configuración de tests, separar lógica donde se amplíe y evitar incorporar los cambios del panel al piloto del colector. Actualizar guía de operación y versiones. 1–3 días |

Los esfuerzos son de trabajo técnico en condiciones de acceso y hardware disponibles. La espera de ventanas, las mediciones físicas y la observación prolongada se cuentan aparte.

## Sensores y calidad

**Analógico.** ADC1 a 12 bits, atenuación de 12 dB y mediana nominal de diez muestras por canal. Se toma una tanda separada para el diagnóstico de pH. La conversión de temperatura supone un factor de nivel `5/3,3`, escala de 20 °C/V y offset −0,7 °C. La de pH aplica `0,003848 × mV + 0,424346` y recorta a [0,14]. La calificación del ADC y la calibración química son pasos diferentes. En el código local, una lectura completamente fallida devuelve 0 °C o pH 7 y la conversión calibrada no comprueba su retorno. El fallback `raw × 3300/4095` no modela la curva real ni su tope. El firmware S3 es una variante remota y necesita sus propios pines y esquema de calibración. [ADC ESP32-S3 en ESP-IDF](https://docs.espressif.com/projects/esp-idf/en/release-v5.3/esp32s3/api-reference/peripherals/adc_oneshot.html).

**Tótem 1.** Las 1.434 muestras de 24 h incluyen 163 valores de temperatura, entre 66,24 y 74,36 °C. pH y mV de pH fueron exactamente constantes. Aplicar la ecuación de pH a 3.137 mV da 12,495522. Invertir la ecuación de temperatura para 74,360603 °C también da ≈3.137 mV. Es indicio de techo de conversión en dos canales, compatible con saturación o con señal común elevada y con el contexto `dry_test`. No establece el voltaje real en el pin, el estado de la sonda ni la causa eléctrica. Medir alimentación, GND y tensión antes/después del acondicionamiento en GPIO4/5, verificar modelo/esquema, capturar cuenta ADC y compararla con el multímetro y con referencias de temperatura y pH. Si el cableado excede el rango eléctrico especificado para la placa, corregirlo antes de volver a conectar. El pH requiere buffers conocidos y una sonda en condición adecuada. Determinar estabilidad física con referencia independiente, sin marcar valores por estabilidad sola.

**Multiparámetro.** UART2, RX 21, TX 22, DE/RE 4, 9600 8N1, esclavo 1 y lectura 0x03 desde el registro 1 de 12 palabras. Se validan respuesta, longitud y CRC. Tres intentos con timeout de 500 ms y pausas de 300 ms. `modbus_sensor_read()` escala temperatura ×0,1, pH ×0,01, salinidad ×0,1 y gravedad específica ×0,001. ORP usa entero con signo. TDS y EC combinan dos palabras de 16 bits. Confirmar direccionamiento, escalas y comportamiento de valores negativos con el mapa exacto de la revisión instalada. Al agotarse los intentos se suprime la publicación y se reintenta a los 10 s, por lo que la API no sabe si falló la sonda o el transporte. Hacer un diagnóstico de error incluso sin medidas y verificar rangos. El panel debe conservar como no verificados los ceros y el pH de `dry_test`. [Ficha del CWT-MS8-S](https://store.comwintop.com/products/8-in-1-water-quality-sensor-ph-ec-tds-temp-orp-salinity-specific-gravity-tester-with-rs485-output).

## ROS y alternativas

Hay ≈4 publicaciones/minuto en producción. Tres llevan 5 floats y una 9, en total 96 bytes/minuto de valores Float32, antes de incluir metadatos DDS/XRCE, transporte, confirmaciones y discovery. La periodicidad de un minuto se contrastó con los tiempos SQLite y el firmware. Para dimensionar, aun a 256 bytes por datagrama y cuatro datagramas por publicación serían ≈68 B/s de telemetría de red, más tráfico de control. El extremo a extremo desde adquisición queda sin medir porque los ESP no envían tiempo de toma y la sincronización de relojes no está instrumentada. El intervalo de publicación y el refresco del panel determinan la percepción de demora. No hay evidencia de que el transporte sea el límite de rendimiento.

| Alternativa | Confiabilidad y recuperación | Dependencias, seguridad y migración |
| --- | --- | --- |
| Mantener ROS/micro-ROS | QoS configurable, graph y herramientas de inspección. La entrega ROS no confirma commit SQLite. No queda cola durable en el ESP. Hacen falta secuencia, salud y contrato | Jazzy, DDS, agente XRCE, toolchain ESP y perfiles de descubrimiento. Conserva el posible uso de actuadores y permite corregir el colector sin firmware. Revisar acceso al Agent y commands |
| HTTP a gateway local | A nivel de aplicación puede devolver éxito tras el commit. Los reintentos usan ID idempotente, límite y cola RAM explícita. Se pueden enviar batches si llegan a ser necesarios | Encaja con un gateway por laboratorio. Un receptor HTTPS, autenticación por dispositivo, rotación y TLS mediante librerías mantenidas. Se reemplazan el grafo y la distribución a consumidores de ROS. Requiere firmware y canales separados si hay control |
| MQTT con broker local | QoS 1 permite duplicados y exige deduplicación. ACK del broker no acredita commit en SQLite. Sesión persistente, Last Will y estado de conexión son útiles al incorporar varios consumidores | Broker, ACL por tópico e identidad por dispositivo. Buen candidato para fan-out o varios receptores. Añade operación y persistencia del broker, además de la del consumidor. [MQTT 5.0](https://docs.oasis-open.org/mqtt/mqtt/v5.0/mqtt-v5.0.html) |
| UDP propio | Sin ACK, orden ni retransmisión incorporados. Si se exigen, toca diseñarlos y probarlos. Límites y pérdida seguirían siendo relevantes | Dependencias pequeñas. Necesita autenticación, validación e instrumentación de red, sin las herramientas de ROS. Poco atractivo para esta carga |
| Híbrido | Mantener ROS como entrada y añadir un único receptor nuevo en paralelo para un piloto. Usar la misma persistencia y comparar en sombra con un prefijo/SQLite independiente | Permite retirar el Agent solo cuando consumidores y motores estén inventariados. Temporalmente añade dos caminos y requiere evitar contar dos veces el mismo evento |

Mantener ROS durante la recuperación. Si el inventario de usuarios confirma telemetría hacia un solo gateway y conviene tocar el firmware por calidad, pilotar HTTP con acuse tras commit. Si el proyecto confirma múltiples consumidores independientes, reevaluar MQTT. Evitar adoptar transporte nuevo por el volumen actual. Conservar herramientas de diagnóstico equivalentes si se retira ROS. [Políticas QoS de ROS 2 Jazzy](https://raw.githubusercontent.com/ros2/ros2_documentation/jazzy/source/Concepts/Intermediate/About-Quality-of-Service-Settings.rst).

## Datos, capacidad y retención

Los firmwares revisados transmiten lecturas y no implementan cola de muestras ni BD en flash. El arranque Wi-Fi usa NVS y las compilaciones contienen parámetros de conexión. La presencia de particiones y NVS no implica registros de sensores persistentes. Una desconexión puede perder las publicaciones de ese tramo. Los firmwares no tienen identificador de evento persistente para reconciliarlas. No grabar la flash por cada minuto para compensar esto. Si se pide tolerancia a cortes cortos, empezar con un buffer RAM acotado, secuencia, contador de descartes y política explícita. Si es requisito sobrevivir al corte de energía, medir escrituras y endurance de la pieza y usar un log por bloques con recuperación, o almacenamiento externo adecuado.

**SQLite observada.** La base `~/microalgas-monitor/.monitoring/gateway.sqlite3` midió 60.448.768 bytes. Devolvió `quick_check=ok`, con páginas de 4.096 bytes, sin freelist en esa captura y `auto_vacuum=0`. `records` usa índice primario `(kind,id)` y tres índices secundarios para pendientes, hora y tiempo. `dbstat` atribuyó ≈13,3 MB a índices. Se contaron 50.561 minutos (35.687 pendientes), 1.443 horas (602 pendientes), 5 últimas y 5 metadatos. Los minutos pendientes más antiguos datan del 14 de diciembre a las `01:38 UTC`. El ACK por versión protege actualizaciones locales concurrentes. La caducidad libera páginas para reutilización, sin reducir de inmediato el archivo.

**MongoDB.** `MONGO_URI` configurado, `MONGO_DB=Microalgas-lab`, prefijo `monitor_v1_`. El código define `devices`, `latest`, `minutes`, `hours`, índices de tiempo y TTL de siete días en `minutes`. El `ping` agotó el tiempo en dos intentos y la API marcó `central_available=false`. En el segundo intento PyMongo resolvió tres miembros y las tres conexiones agotaron la negociación TLS. La evidencia confirma el punto donde falló el cliente desde el laboratorio y deja abierta la causa entre red y servicio. Colecciones, índices reales, capacidad y respaldos centrales quedan sin verificar. Tras restablecer conectividad, revisar estado de clúster, permisos y red y obtener `collStats` y la política de copias. La antigüedad de los documentos que se suban importa porque el TTL se ancla a la hora original. [Índice TTL de MongoDB](https://www.mongodb.com/docs/manual/core/index-ttl/).

**Proyección.** En 24 h se observaron ≈1.433 minutos por analógico y 1.431 del multiparámetro. Sus JSON medios son ≈618 y ≈926 bytes, y el factor físico aproximado de esta BD, incluidos índices, es 1,73 sobre el volumen de documento. A 1.440 minutos/día son ≈1,54 MB por analógico y ≈2,31 MB por multiparámetro. Con sus horas, los cuatro actuales suman ≈7,1 MB/día, 213 MB/30 días y 2,6 GB/año sin poda. Solo horas serían ≈62 MB/año para cuatro. Siete días de detalle actual serían ≈49 MB con esta mezcla, más horas, WAL y margen. El factor puede variar con el contexto, revisiones, checkpoints y fragmentación. Para Mongo medimos solo el volumen lógico de origen, no bytes facturados/comprimidos.

**Política propuesta para acordar.** Conservar siete días de minutos para diagnóstico, con 24 h y 30 días como alternativas operativas de ≈7 y ≈210 MB de detalle para los cuatro activos. Guardar a largo plazo una hora por gateway, dispositivo, módulo y contexto, con conteo total y por métrica, media, mínimo, máximo, calidad y cobertura esperada. Contar minutos según el intervalo de cada módulo y excluir inválidos de los estadísticos, manteniendo sus conteos. El resumen queda provisional durante la hora y una gracia inicial de 24 h. Una llegada tardía dentro de gracia recalcula la hora, la versiona y vuelve a ponerla pendiente. Fuera de gracia se conserva el evento como tardío con motivo o se reaplica como corrección explícita, sin rehacer una hora parcial con minutos borrados. Asignar el contexto vigente a la toma si el reloj y la transición son verificables. Para el legado, asignarlo en recepción. Dos contextos de una hora tienen filas separadas. El reinicio reconstruye estado desde las filas durables.

Antes de borrar un minuto, verificar en transacción que pasó la retención, corresponde a un resumen finalizado consistente y su revisión está en una copia verificable según la política acordada. Al reconectar, conciliar y priorizar sincronización de horas antes de confiar en TTL de minutos. Nunca sustituir una hora finalizada por un cálculo de solo el subconjunto que quedó tras limpieza. Mantener históricos, pendientes y respaldos durante la migración. Usar UTC para persistir y la zona America/Santiago en interfaz.

Umbrales candidatos para el gateway actual: alerta por central caída 30 min, pendiente más antiguo >24 h o backlog >100 MB, alerta alta a 1 GiB de SQLite+WAL o <10 GiB libres, reserva crítica de 2 GiB validada en el piloto. Registrar tasas de entrada y salida, bytes libres, edad de réplica y tiempo estimado para recuperar atraso. En crítico, proteger índices, resúmenes y copias verificadas y avisar al operador. Si SQLite no puede escribir, la lectura debe contabilizarse como fallida y el estado debe degradarse. La pérdida de detalle por necesidad de espacio requiere una política explícita y aviso, incluso si el resumen ya existe. Nunca borrar pendientes silenciosamente para hacer espacio.

## Arquitectura modular y contrato

Mantener dos capas sencillas en firmware, driver de adquisición y transporte. Devolver medición y diagnóstico por canal, con perfiles de pines y calibración por placa. En el gateway, adaptadores ROS v1 analógico y multiparámetro convierten a un modelo común. El almacén aplica idempotencia, política de hora y réplica. La API sirve la consulta, configuración y salud. Mantener UI y procesos de adquisición independientes.

```json
{
  "schema_version": 2,
  "device_id": "A842E3484AC0",
  "module_id": "oxigeno-1",
  "boot_id": "f7e5cc56",
  "sequence": 103,
  "measured_at": null,
  "received_at": "2026-12-21T02:44:11.293Z",
  "gateway_id": "lab-pc",
  "context": "culture",
  "firmware_version": "2.0.0",
  "calibration_id": "ox-2026-12",
  "measurements": {"oxigeno_disuelto": {"value": 7.2, "unit": "mg/L", "quality": "valid", "error": null}}
}
```

Propuesta de contrato. `value` puede ser `null` si el canal está ausente o es inválido. `quality` expresa `valid`, `unverified`/sin calibrar, `suspect`, `invalid` o `missing`. La API deriva `stale` de antigüedad con el intervalo esperado, sin borrar la última calidad observada. `error` usa códigos como `ADC_RAIL`, `CALIBRATION_MISSING` o `MODBUS_TIMEOUT`. Las cuentas ADC, mV o CRC quedan en diagnóstico opcional. `received_at` y `gateway_id` se asignan en recepción, `measured_at` se acepta cuando el reloj del ESP es fiable. La identidad `(device_id,module_id,boot_id,sequence)` sirve para reintentos. Para v1 conservar heurística por minuto y documentar que sin secuencia no se mide toda pérdida. Añadir campos opcionales preserva v2. Un cambio de significado crea nueva versión y adaptador en paralelo. Evitar que unidades distintas o calibraciones incompatibles compartan una hora sin normalización.

Para incorporar oxígeno disuelto, implementar su driver y perfil, registrar la métrica canónica `oxigeno_disuelto` y su unidad, e introducir una trama normalizada con fixtures válido, ausente e inválido. El almacén agrega por nombre de medición y la API exporta sus columnas sin exigir pH o temperatura. La UI añade su etiqueta y unidad o usa un fallback legible. Probar que la trama nueva convive con los dos topics v1 y conserva el mismo ID al reintentar. El ejemplo representa un módulo propuesto.

### Respaldo en el ESP32 durante cortes de varios días

El equipo confirmó que también se interrumpe el enlace entre los ESP y el PC. El diseño debe permitir que el ESP siga midiendo cada minuto y acumule por canal conteo, suma, mínimo, máximo y fallos. Los nodos que implementen este contrato serán la fuente del resumen horario de sus propios módulos. El PC conservará el detalle reciente que haya recibido y un resumen provisional en pantalla. Al recibir el resumen del ESP, sustituirá el provisional por el definitivo mediante una clave estable por dispositivo, módulo, hora UTC y contexto. Esto evita sumar dos veces las muestras que llegaron en vivo antes de un corte.

Cada ESP persistirá los resúmenes horarios en orden en una cola de flash acotada. Una meta inicial es 14 días, equivalentes a 336 horas por ESP si hay una fila por hora. Con un formato de 128 a 256 bytes por fila, serían aproximadamente 43 a 86 kB de datos por dispositivo, antes de metadatos y de la reserva del sistema de archivos. Medir el tamaño real y el desgaste en la placa piloto. Mantener un registro de desbordes aun cuando la cola se llene y señalar los períodos que no se pudieron conservar.

Al reconectar, reenviar por lotes a un ritmo que permita continuar tomando muestras. El ESP libera un resumen cuando el PC confirma que quedó guardado en SQLite. El PC mantiene ese resumen pendiente hasta la confirmación de MongoDB. Reintentar con la misma clave y versión debe conservar una sola fila. Si el ESP se reinicia en medio de la hora, el guardado horario protege las horas ya cerradas. La hora en curso puede requerir puntos de guardado, y un arranque sin fuente de hora fiable requiere marcar la incertidumbre de su fecha.

Para aceptar el piloto, probar una desconexión ESP–PC, un reinicio del ESP con la cola pendiente, una semana simulada y un retorno del enlace con MongoDB aún fuera de servicio. Verificar que SQLite recibe cada resumen una sola vez, que MongoDB se pone al día cuando vuelve Internet y que la interfaz representa como desactualizada una muestra cuyo ESP sigue aislado.

#### Implementación y piloto del 21 de diciembre

Se separó la adquisición de la tarea de comunicación en ambas variantes, se eliminó el reinicio automático por desconexión Wi-Fi y se añadió una cola de 336 segmentos horarios en una partición NVS de 384 KiB. El firmware usa la hora obtenida del Agent en la red local. Durante un arranque sin reloj verificado preserva los segmentos sin fecha UTC. El colector registra los segmentos y confirma después del commit. Al construir una hora, usa las muestras locales de minutos que el ESP no cubrió. Si una recuperación parcial tardía reduciría la cobertura de un resumen antiguo, conserva el resumen y guarda la recuperación para conciliación.

En `lab-pc`, el colector quedó con `MONITOR_HOURLY_ONLY=1` mediante `80-horas-edge.conf`. `81-edge-merge.conf` selecciona la revisión que mezcla la hora de transición. La web y el Agent conservan sus configuraciones. Antes del cambio se verificó y restauró el snapshot `~/microalgas-backups/antes-horas-edge-20261221T153836Z`. Se hicieron dos comprobaciones de nuevas muestras por cada una de las cuatro fuentes. MongoDB estaba conectado y el primer muestreo posterior mostró 17 minutos nuevos en SQLite y cero minutos nuevos en Atlas. Para volver a la réplica anterior se pueden retirar ambos drop-ins, recargar systemd y reiniciar solo el colector.

Pasaron 30 pruebas de Python en el workspace y en el laboratorio. La prueba con ROS Jazzy y SQLite aislada confirmó que el acuse espera al commit, que los reenvíos se deduplican y que el detalle y la última lectura se quedan en SQLite en modo horario. Una simulación del C de la cola conservó una semana de muestras a través de un reinicio simulado y comprobó que el límite de 336 bloques contabiliza descartes. Estas pruebas no equivalen a un corte de energía real de siete días.

El piloto USB fue el multiparámetro `A842E3484AC0`. Se leyó su MAC con esptool, se confirmó flash de 4 MiB y se respaldó físicamente en `~/microalgas-backups/edge-A842E3484AC0-20261221T154245Z`. El respaldo entero se verificó contra la flash del dispositivo. La distribución nueva conserva los offsets de NVS, `phy_init`, bootloader y aplicación, y reutiliza espacio que en el respaldo estaba borrado. El procedimiento escribe solo tabla y aplicación y comprueba los dos digests antes de evaluar Wi-Fi. El respaldo incluye los dos archivos originales para restaurarlos y un manifiesto privado. Los otros ESP siguieron con su firmware instalado durante la prueba.

Las variantes ESP32 clásico, ESP32-S3 y multiparámetro compilaron en ESP-IDF 5.5.2. En el piloto se escribieron y verificaron dos candidatas y se revirtió a la tabla y aplicación originales tras cada intento, con verificación de los digests en el ESP. Su última lectura conservada precede a la entrada en bootloader para el respaldo. La consola confirmó que el firmware original arranca y llega a intentar asociarse. Las credenciales incrustadas en ambos binarios coinciden con las del punto de acceso. La candidata de diagnóstico informó motivos Wi-Fi 204 y 205 y el kernel de `lab-pc` registró fallos repetidos de reporte de transmisión en `rtw88_8821au`. Hay evidencia de una falla de asociación común a las dos imágenes. La causa específica en el enlace y el piloto completo de la cola siguen pendientes. El punto de acceso se mantuvo en servicio para las otras tres fuentes. [Códigos Wi-Fi de Espressif](https://docs.espressif.com/projects/esp-idf/en/v5.5.4/esp32/api-guides/wifi.html).

En el cierre de las `16:00 UTC` se consultó Atlas desde el gateway. Se encontraron los cuatro resúmenes cerrados de las `15:00 UTC` con sus conteos reales, entre 39 y 40 muestras. La hora de las `16:00 UTC` seguía abierta y aún no se replicaba. Se contaron 63 minutos nuevos de uso local en SQLite y cero minutos nuevos en Atlas. El colector, el panel y el Agent estaban activos y MongoDB respondía. Al cierre, `08D1F9261810`, `14C19F28A928` y `CC7B5CF1E3CC` seguían actualizando lecturas. `A842E3484AC0` conservaba su imagen anterior verificada y seguía desactualizado en el panel. Los borrados de detalle nuevo al pasar 24 h se probaron en SQLite aislada. Su primera ejecución por antigüedad en producción queda pendiente de observación.

## Implementación, migración y aceptación

1. **Estabilizar colector y réplica.** Un cambio acotado para separar arranque de Mongo, distinguir progreso de proceso y lectura, tratar la contención SQLite y endurecer las pruebas. Aceptar si con Mongo inalcanzable los dos tópicos producen commits, si la hora sobrevive al reinicio y si la falta de lecturas, la traba del ejecutor y el estado de réplica se distinguen. Usar una copia SQLite y un dominio ROS aislado. Preservar el panel de producción durante el piloto.
2. **Asegurar continuidad.** Respaldar fuente, configuración privada y unidades y generar snapshot SQLite con API de backup. Con el snapshot, verificar `integrity_check`, recuentos por tipo y estado, restauración en archivo separado y consulta desde API aislada. Añadir hash y versión. Mantener .env con acceso restringido en el laboratorio. Probar con la versión remota de Python/ROS y con espacio y red controlados. [API de backup de SQLite](https://sqlite.org/backup.html).
3. **Promover una versión identificable.** Registrar hashes y directorio de release, probar en sombra y cambiar primero el colector en una ventana. Verificar las cuatro fuentes durante varios ciclos y observar backlog y reinicios por al menos un día antes de considerar estable. Definir reversión por reinicios repetidos, commit ausente con publicación confirmada, inconsistencia de históricos/pendientes o fallas de API. Para revertir el código, restaurar versión y unidad anteriores y reutilizar SQLite si el esquema es compatible. Si hay corrupción o cambio incompatible, preservar la BD posterior como otra copia, restaurar el snapshot verificado en archivo nuevo y reconciliar el delta antes de sustituir nada.
4. **Resolver calidad y capacidad.** Verificar físicamente el tótem 1 y el multiparámetro. Introducir contrato y estado de calidad en banco con un solo ESP. Antes de cualquier flasheo, confirmar placa y MAC por USB y etiqueta, capacidad real, particiones, imagen y estado de mecanismos de protección. Respaldar flash y configuración por dispositivo cuando se permita su lectura, verificar tamaño, hash y consistencia con una segunda lectura, proteger las credenciales y documentar procedimiento y límites de restauración. Confirmar reconexión, calibración y pinout con una ventana de observación y reversión. Acordar y probar la política de retención antes de habilitar cualquier borrado nuevo.
5. **Decidir transporte posterior.** Inventariar usuarios de ROS fuera de la ventana, en especial control de motor y dashboards externos. Si sigue justificado, medir piloto híbrido, verificar acuse luego de commit, carga, reinicio, identidad y rollback por dispositivo antes de retirar dependencias.

## Pruebas de línea base y decisiones pendientes

- El conjunto local original pasó 16/16 con `GATEWAY_ID=lab-pc`, Mongo desactivado y SQLite temporal. La primera ejecución heredó configuración local y falló en selección de gateway para historial y allowlist. Esa fragilidad se reproduce sin modificar producción.
- Inspección real completada para ICMP, mensajes ROS, persistencia y API local, integralidad SQLite y fallo de conexión a Mongo. Se reprodujeron en ambiente temporal SQLite ocupado, retroceso de última lectura y error de resolución al construir Mongo.
- Pendientes de producción: recuperación tras corte de energía del PC, observación de varias horas, reanudación y verificación contra Mongo, autenticación de tailnet y confirmación de consumidores externos. Pendientes físicos: mapa inequívoco CP210x↔módulo antes de escribir, exactitud de sondas, voltajes del S3, mapa Modbus de la revisión instalada y flash/particiones reales.
- El equipo debe acordar cuánto detalle conserva cuando la operación alcance sus límites y quién puede hacer la medición de banco y autorizar ventanas de intervención. El responsable de Mongo debe confirmar disponibilidad y copias de su base. El uso futuro de `/motor_commands` y de los datos legados determina el alcance de una segunda migración.

## Cambios y verificación del piloto del gateway

- `monitoring/mongo.py` difiere la creación del cliente hasta una operación remota, propaga los fallos del worker para evitar señalarlos como sincronización exitosa y limita los avisos repetidos. `monitoring/api.py` expone el heartbeat en `/healthz` y mantiene el historial local accesible con la central caída.
- `monitoring/collector.py` cuenta tramas recibidas, persistidas, filtradas por identidad, rechazadas y fallidas por tópico. Reintenta una vez exclusivamente por contención de SQLite. `monitoring/progress.py` publica un estado atómico desde el ejecutor de ROS. `stale` indica falta de avance del ejecutor y la edad de la lectura por dispositivo indica falta de datos. El watchdog se alimenta desde el mismo ejecutor y limita a tres arranques en diez minutos. Los dos indicadores pueden alimentar alertas externas. El envío de alertas a personas requiere configurar el canal y su responsable.
- `monitoring/store.py` adquiere la transacción de escritura antes de leer metadatos, conserva el `latest` más reciente y exige ACK de la hora además del minuto antes de la poda existente. Si faltan minutos ya usados en un resumen, rechaza la reagrupación en vez de sobrescribirlo con cobertura inferior. El criterio de siete días permanece en esta candidata. La política futura de cierre, correcciones y tamaño de spool sigue sujeta a las decisiones de retención.
- En ROS Jazzy aislado en el propio laboratorio se verificaron ambos tópicos, rechazo de trama, commits sin central, reintento tras 11 s de bloqueo real, detección de ejecutor suspendido con PID vivo y recuperación íntegra después de `SIGKILL` y arranque. systemd de usuario detectó el timeout de 40 s y relanzó únicamente la unidad de prueba. La API de la copia conservó los dispositivos y sirvió las pantallas.
- La suite final pasó 22/22 tanto en macOS con Python 3.13 como en el laboratorio con Python 3.12. Incluye una hora antigua e incompleta con un valor inválido excluido del resumen y la conservación de una hora sincronizada ante un minuto tardío posterior a la limpieza.
- Una carga local de siete días simulados de cuatro ESP sin MongoDB acumuló 40.320 minutos y 672 horas, todas pendientes, con una SQLite de 44.236.800 bytes y `quick_check=ok`. Inyectar `SQLITE_FULL` por límite de páginas dejó la transacción revertida, sin últimas lecturas ni minutos parciales. La simulación dimensiona crecimiento lógico. Un corte real de energía, fallos eléctricos de sensores y la operación prolongada en tiempo real siguen pendientes.

### Respaldos y estado de despliegue

En `lab-pc`, `~/microalgas-backups/auditoria-20261221T025357Z` tiene modo 0700. Contiene fuente desplegada, configuración privada, unidades, script de arranque del Agent, snapshot SQLite de 60.497.920 bytes y `SHA256.json`. Se verificaron 32 archivos. Se restauró SQLite en otro archivo, se comprobó `integrity_check=ok` y se conciliaron los conteos, incluidos **36.334 pendientes**. La API candidata leyó cinco IDs y 24 horas del tótem 1 desde esa copia. La réplica central y los ESP ocupan un alcance independiente. Se encontraron volcados de firmware antiguos, y el laboratorio tiene ESP-IDF 5.5.2 y `esptool.py v4.11.dev2`. Las dos tablas de compilación candidatas muestran NVS de 24 KiB, `phy_init` de 4 KiB y aplicación `factory` a `0x10000` de 1 MiB. La evidencia de compilación no confirma qué imagen ocupa hoy la flash. Cualquier lectura de recuperación debe hacerse por equipo, confirmar identidad y protecciones, conservar el volcado en un directorio privado y verificarlo antes de flashear o restaurar.

El piloto conserva los archivos estáticos remotos y vive en `~/.local/state/microalgas-audit/piloto-26bkxafu`, con hashes `SHA256SUMS`, referencias a los archivos de configuración protegidos y drop-ins de colector y web verificados con `systemd-analyze verify`. Primero se validó en aislamiento. La sesión SSH original necesitaba autenticación administrativa para gestionar las unidades del sistema. La activación se realizó después de obtenerla y verificar un respaldo actualizado.

### Activación ejecutada el 21 de diciembre de 2026

El respaldo previo a la intervención quedó en `~/microalgas-backups/preactivacion-20261221T042319Z` en `lab-pc`, con permisos 0700. Se verificaron 38 archivos, incluida la configuración activa, unidades, estado de Tailscale Serve y un snapshot de SQLite de 60.956.672 bytes. Se restauró a un archivo separado y se verificaron `integrity_check`, marcas de tiempo y recuentos, incluidos **36.698 registros pendientes**.

Se activó primero el colector a las `04:24:49 UTC`. SQLite registró tres minutos nuevos por cada una de las cuatro fuentes activas `08D1F9261810`, `14C19F28A928`, `A842E3484AC0` y `CC7B5CF1E3CC` después de ese arranque. Los contadores del colector mostraron nueve commits en `/sensor_data` y tres en `/sensor_multiparam`, con cero fallos de escritura. El proceso saliente registró un error de doble cierre de ROS durante su parada. El journal lo atribuye al PID anterior `10812`. El colector candidato quedó con PID `13266`, watchdog de 40 s y cero reinicios automáticos. `smart-agent` mantuvo el PID `1345`.

La web candidata quedó operativa a las `04:27:52 UTC` con PID `13448`. Se verificaron los archivos activos, el panel privado por HTTPS en Tailscale, `/healthz` con `collector.state=running`, los cuatro dispositivos recientes, el ID histórico `240AC460C8E0` como desactualizado, historial, CSV y las cuatro vistas. Un `quick_check` posterior confirmó SQLite íntegra. MongoDB seguía inaccesible desde el gateway y había **36.718 registros pendientes** al cierre de la comprobación. Las versiones de firmware siguen pendientes de verificación física y la estabilidad prolongada requiere observación adicional.

### Seguimiento de MongoDB Atlas

El 21 de diciembre, a las `04:35 UTC`, se verificó que el colector activo obtiene de `monitoring/.env` una URI de Atlas con usuario y contraseña. La URI de `database/.env` corresponde a otro clúster y devolvió `NXDOMAIN`. Los tres nodos de la URI activa resolvieron y aceptaron TCP en el puerto 27017 desde el laboratorio. La negociación TLS devolvió `TLSV1_ALERT_INTERNAL_ERROR` antes de autenticar, y el resultado se reprodujo desde el cliente de trabajo. Forzar TLS 1.2 o 1.3 en una prueba directa desde el laboratorio devolvió la misma alerta. En esa comprobación `/healthz` mostró un colector en progreso, central caída y **36.747 registros pendientes**. Se requiere acceso de lectura al proyecto Atlas para verificar el estado del clúster y la lista de acceso de red. [Diagnóstico de conexiones de Atlas](https://www.mongodb.com/docs/atlas/troubleshoot-connection/).

Con acceso de lectura a Atlas se confirmó que la URI activa apunta a `monitoreo-microalgas`, que el clúster está operativo con estado `IDLE` y sin pausa, y que el usuario configurado tiene `readWrite` sobre `Microalgas-lab`. La lista de red contiene dos entradas `/32`. La dirección pública que Tailscale registró en el laboratorio a las `04:22 UTC` queda fuera de ambas. Es la hipótesis principal y se debe validar con una prueba de acceso acotada, ya que la dirección observada por STUN podría diferir del egreso TCP hacia Atlas. Un nuevo `ping` desde el laboratorio volvió a fallar en TLS y SQLite tenía **36.771 pendientes**. [Lista de acceso de Atlas](https://www.mongodb.com/docs/atlas/security/ip-access-list/).

Con autorización se agregó la dirección `/32` del laboratorio a la lista de Atlas y se verificó que las dos entradas previas seguían presentes. Antes se generó y restauró de prueba el respaldo `~/microalgas-backups/antes-reconexion-atlas-20261221T044425Z`, con **36.782 registros pendientes**. El `ping` autenticado desde el gateway volvió a responder a las `04:46:09 UTC`. En dos intervalos la cola bajó de 35.791 a 35.392 registros. En Atlas las colecciones del gateway pasaron de 602 a 994 minutos y de 663 a 671 horas durante el muestreo. El colector y la web conservaron sus PIDs y reportaron cero reinicios. La cola continuaba procesándose al cerrar la comprobación.

### Procedimiento de activación y reversión

Usar una ventana corta, verificar el respaldo y observar durante al menos tres períodos de publicación antes de habilitar la web candidata. La web activa puede seguir leyendo SQLite durante el cambio del colector. Los ESP y el Agent siguen funcionando. El siguiente bloque se ejecuta en `lab-pc` desde `lab-ros` con acceso administrativo a systemd. Usar otro nombre si ya existe uno de estos drop-ins y conservar cualquier configuración anterior.

```bash
pilot="$HOME/.local/state/microalgas-audit/piloto-26bkxafu"
(cd "$pilot" && sha256sum --quiet -c SHA256SUMS) || exit 1
sudo install -d /etc/systemd/system/monitoring-collector.service.d
sudo install -m 0644 "$pilot/dropins/collector.conf" \
  /etc/systemd/system/monitoring-collector.service.d/70-auditoria.conf
sudo systemctl daemon-reload
sudo systemctl restart monitoring-collector
systemctl show monitoring-collector -p MainPID -p WorkingDirectory -p WatchdogTimestamp -p NRestarts
journalctl -u monitoring-collector --since '5 minutes ago' --no-pager
```

Comprobar en `/api/v1/devices` que las cuatro fuentes anteriormente activas avancen durante al menos tres publicaciones por equipo. La antigüedad de `240AC460C8E0` debe seguir visible. El número de pendientes puede crecer si continúa la caída central. Cuando el colector pase esta comprobación, activar el drop-in web. Verificar `collector.state=running`, contadores en ambos tópicos, historial, exportación y panel desde el tailnet. Registrar el resultado y revisar reinicios, fuentes y respaldo al día siguiente.

```bash
sudo install -d /etc/systemd/system/monitoring-web.service.d
sudo install -m 0644 "$pilot/dropins/web.conf" \
  /etc/systemd/system/monitoring-web.service.d/70-auditoria.conf
sudo systemctl daemon-reload
sudo systemctl restart monitoring-web
curl --fail --silent http://127.0.0.1:8000/healthz
```

**Reversión del código.** Retirar de la configuración efectiva únicamente los drop-ins `70-auditoria.conf` instalados para este piloto, guardarlos con extensión distinta de `.conf`, recargar systemd y reiniciar solo los servicios que cambiaron. El SQLite actual debe seguir con las lecturas acumuladas hasta la reversión porque esta candidata conserva el esquema. Usar el snapshot únicamente ante corrupción o cambio incompatible, luego de proteger y conciliar las filas posteriores al respaldo. Si se revierte únicamente la web, el colector puede mantener su heartbeat y seguir escribiendo.
