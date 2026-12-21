# Nodo multiparámetro (sensor CWT-MS8-S)

Firmware ESP32 + micro-ROS para la caja que usa el sensor multiparámetro
**CWT-MS8-S** por RS485/Modbus, en lugar de los sensores analógicos de pH y
temperatura del Tótem 02. Convive con el firmware `wifi`: mismo WiFi, mismo
Agente, mismo panel.

Código: `main/versions/multiparam/`. La capa WiFi se reutiliza de `versions/wifi`.

## Origen

El firmware original de esa caja (Arduino, "CWT-MS8-S Water Sensor Node v2.8")
no tenía fuente disponible. Se reconstruyó el protocolo desde un volcado de su
flash (pines, baudios, dirección y registros) y se reescribió sobre ESP-IDF.
El respaldo del firmware original quedó en `~/respaldos-esp32/` (fuera del
repo: contiene contraseñas WiFi en su NVS).

## Conexión

| Señal | GPIO | Módulo RS485 |
|---|---|---|
| RX | 21 | RO |
| TX | 22 | DI |
| DE+RE | 4 | DE y RE unidos (HIGH = transmitir) |

Modbus RTU, 9600 8N1, esclavo 1, función 0x03, 12 registros desde el 1.

### Cables del sensor y alimentación

Según la ficha del fabricante (Comwintop, [página del producto](https://store.comwintop.com/products/8-in-1-water-quality-sensor-ph-ec-tds-temp-orp-salinity-specific-gravity-tester-with-rs485-output)):

| Cable | Función |
|---|---|
| Rojo | Alimentación (+) |
| Negro | GND (−) |
| Blanco | RS485 A (+) |
| Verde | RS485 B (−) |

**Alimentación: 5–12 V DC, 0,9 W.** ⚠️ **No conectar a 24 V** (la fuente Mean Well
del lab entrega 24 V y dañaría el sensor). Opciones seguras: el pin 5 V del
ESP32, un adaptador de 5 a 12 V, o un reductor ajustable desde los 24 V
(medir con multímetro antes de conectar el sensor). El GND del sensor debe
compartirse con el del módulo RS485 / ESP32.

## Registros

| Reg | Valor | Escala |
|---|---|---|
| 0 | Temperatura °C | ×0,1 |
| 1 | Temperatura °F (no se publica) | ×0,1 |
| 2 | pH | ×0,01 |
| 3–4 | TDS ppm | uint32 (reg 3 = parte alta) |
| 5 | ORP mV | int16 con signo |
| 6 | Salinidad % (no se publica) | ×0,01 |
| 7 | Salinidad ppt | ×0,1 |
| 8 | Gravedad específica | ×0,001 |
| 9–10 | Conductividad µS/cm | uint32 (reg 9 = parte alta) |

## Publicación

Topic `/sensor_multiparam`, `std_msgs/Float32MultiArray` de 9 valores, cada 60 s:

`[temperatura, pH, TDS, ORP, salinidad_ppt, gravedad_especifica, conductividad, mac_parte1, mac_parte2]`

La MAC va en dos mitades de 24 bits, igual que el analógico (`/sensor_data`).
Si el sensor no responde **no se publica nada** y se reintenta cada 10 s.
El colector (`monitoring/collector.py`) escucha ambos topics.

## Compilar y flashear

Credenciales y agente salen de `main/versions/wifi/.env`, igual que el Tótem.

```bash
cd microros-esp
idf.py -B build-multiparam -DFIRMWARE=multiparam build
idf.py -B build-multiparam -p /dev/ttyUSB0 flash monitor
```

Sin `-DFIRMWARE` se compila el Tótem (`wifi`), como antes.

## Si el sensor no responde

El log muestra `Sin respuesta del sensor (0 bytes)`. Revisar, en este orden:
alimentación del sensor (5–12 V; los cables sueltos no lo alimentan solos), cableado A/B del
RS485 (probar invertido), masa común entre el módulo y el sensor, y que la
dirección/baudios no hayan sido cambiados.

## Operación en el lab (`lab-pc`)

**Puertos USB.** Los números `ttyUSB*` cambian al reiniciar o recablear; usar las
rutas estables por puerto físico (mientras cada ESP32 siga en el mismo puerto):

| Ruta `/dev/serial/by-path/…` | Placa | MAC |
|---|---|---|
| `pci-0000:00:14.0-usb-0:3:1.0-port0` | Multiparámetro (ESP32) | `A8:42:E3:48:4A:C0` |
| `pci-0000:00:14.0-usb-0:14:1.0-port0` | Tótem 02 Lab (ESP32) | `08:D1:F9:26:18:10` |
| `pci-0000:00:14.0-usb-0:9:1.0` | Tótem 1 (ESP32-S3, USB nativo) | `14:C1:9F:28:A9:28` |

Para confirmar quién es quién: `python -m esptool --port <ruta> read_mac` (reinicia la placa).

**Reflashear por SSH** (el usuario `lab-ros` ya está en el grupo `dialout`). Compilar en
el servidor y escribir a 460800 baudios:

```bash
source ~/esp/v5.5.2/esp-idf/export.sh
cd ~/build-multiparam/microros-esp
idf.py -B build-multiparam -DFIRMWARE=multiparam build
cd build-multiparam
python -m esptool --chip esp32 --port /dev/serial/by-path/pci-0000:00:14.0-usb-0:3:1.0-port0 \
  --baud 460800 write_flash --flash_mode dio --flash_size 4MB --flash_freq 40m \
  0x1000 bootloader/bootloader.bin 0x8000 partition_table/partition-table.bin 0x10000 hello_world.bin
```

Probado el 15-dic-2026 con el multiparámetro (hash verificado). Si falla a 460800, bajar a 115200.

**Panel.** El colector solo guarda los dispositivos de `MONITOR_DEVICE_IDS`
(`monitoring/.env` en el servidor); una caja nueva debe agregarse ahí y reiniciar
colector y web. Después, ponerle alias y `expected_interval_seconds=60` con
`PATCH /api/v1/devices/lab-pc/<ID>`; sin eso la interfaz asume 4 s y lo marca atrasado.
El panel muestra temperatura, pH, conductividad, salinidad y ORP; TDS y gravedad
específica se guardan pero no se muestran.
