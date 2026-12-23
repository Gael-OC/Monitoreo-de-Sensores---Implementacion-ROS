# Operación diaria, diagnóstico y reversión

Guía práctica para verificar el laboratorio, diagnosticar cortes y revertir cualquier cambio de forma segura.

## 1. Árbol rápido de diagnóstico

```mermaid
flowchart TD
    INICIO["Un nodo no muestra datos nuevos"] --> P1{"¿El panel abre?"}
    P1 -- No --> F1["Revisar: systemctl status microalgas-panel"]
    P1 -- Sí --> P2{"¿GET /salud muestra mqtt_conectado=true?"}
    P2 -- No --> F2["Revisar mosquitto y microalgas-recolector"]
    P2 -- Sí --> P3{"¿Está activa la conexión microalgas-nodos?"}
    P3 -- No --> F3["Levantar microalgas-nodos en la Pi y revisar que lab-pc no emita el mismo Wi-Fi"]
    P3 -- Sí --> P4{"¿El ESP32 responde en consola o tiene IP?"}
    P4 -- No --> F4["Revisar energía, cable USB, SSID/clave o credenciales MQTT"]
    P4 -- Sí --> P5{"¿Atlas dice atlas_disponible=true?"}
    P5 -- No --> F5["Revisar Internet/DNS; SQLite retiene todo localmente"]
    P5 -- Sí --> F6["Abrir el nodo en el panel, Datos del equipo: señal wifi, horas por enviar y error del sensor"]
```

## 2. Comandos útiles en la Raspberry Pi

El servidor es `microalgas-pi` desde el 2026-12-23: `ssh microalgas-pi@100.79.75.73` (ver [`AGENTS.md`](../AGENTS.md)).

```bash
# Estado de servicios
systemctl status mosquitto microalgas-recolector microalgas-panel

# Salud en vivo (MQTT, SQLite, disco, pendientes Atlas)
curl -s http://127.0.0.1:8000/salud | python3 -m json.tool

# Logs recientes
journalctl -u microalgas-recolector -n 30 --no-pager
journalctl -u microalgas-panel -n 30 --no-pager

# Wi-Fi de los nodos: conexión activa y equipos conectados
nmcli connection show --active
ip neigh show dev wlan0

# Tele: volver al escritorio
pkill -f modo_kiosko.sh; pkill chromium

# Estado del enlace Tailscale
tailscale serve status

# Respaldo manual rápido
cd ~/microalgas-v2 && ./scripts/respaldar.sh
```

## 3. Respaldos y reversión

La Pi respalda su base de datos todos los días (`microalgas-respaldo.timer`). Los respaldos anteriores al cambio y las memorias flash originales quedaron en `lab-pc`, con permisos privados (`0700`/`0600`), en `~/microalgas-backups/`:

| Qué respalda | Carpeta en `lab-pc` |
| --- | --- |
| Estado completo pre-limpieza (SQLite v1 59 MB, SQLite v2, `.env`, unidades systemd y JSON de las 8 colecciones antiguas de Atlas) | `~/microalgas-backups/retiro-final-v1-20261221T220955Z/` |
| Retiro de `240AC460C8E0` (`1.238` filas + `.env`) | `~/microalgas-backups/retiro-240AC460C8E0-20261221T215716Z/` |
| Flash original de `A842E3484AC0` (Multiparámetro) | `~/microalgas-backups/edge-A842E3484AC0-20261221T154245Z/` |
| Flash original de `08D1F9261810` (Tótem 02 Lab) | `~/microalgas-backups/v2-08D1F9261810-20261221T204857Z/` |
| Flash original de `14C19F28A928` (Tótem 1, ESP32-S3, `0x0..0x200000`) | `~/microalgas-backups/v2-14C19F28A928-20261221T210525Z/` |
| Unidad `usb-hotspot.service` anterior | `~/microalgas-backups/usb-hotspot.service.antes-v2` |

### Cómo restaurar un ESP32 si alguna vez falla una actualización

```bash
source ~/esp/v5.5.2/esp-idf/export.sh
python3 -m esptool --chip esp32 --port /dev/serial/by-path/<ruta_usb> --baud 115200 \
  write_flash 0x8000 <carpeta>/particiones_original.bin 0x10000 <carpeta>/app_original.bin
```

*(En ESP32-S3 usa `--chip esp32s3` y `--flash_mode keep --flash_size keep --flash_freq keep`.)*

### Sobre `horas_sin_fecha`
Si un ESP32 arranca sin conexión al PC/Raspberry Pi y alcanza a cerrar una muestra antes de recibir la hora UTC, la guarda en `horas_sin_fecha` para no inventar una fecha ni corromper `horas`. Al reconectarse, las nuevas lecturas vuelven automáticamente a `horas`.

## 4. Qué hacer si aparece un problema en el dongle Wi-Fi `rtw88_8821au`
- El archivo `/etc/modprobe.d/rtw88.conf` (`options rtw88_core disable_lps_deep=y`) mantiene desactivado el ahorro profundo del dongle.
- Si vuelven a aparecer `failed to get tx report from firmware`, reiniciar únicamente la conexión `Hotspot` (`nmcli connection up uuid e5fc02e1-bc89-4d4d-b3fe-0701eefcac6e`). Los ESP32 seguirán midiendo en flash durante el breve corte y reenviarán todo al volver.
