# Instalación en Raspberry Pi (nodo central o nueva ubicación)

Guía paso a paso para dejar una **Raspberry Pi 400 / 500 (o Pi 4 / 5)** corriendo 24/7 con **Raspberry Pi Connect** (pantalla, mouse/teclado y terminal desde el navegador de tu Mac), **Tailscale** (acceso privado y soporte para ESP32-S3 remotos) y **Microalgas v2** (Mosquitto, recolector SQLite/Atlas y dashboard).

```mermaid
flowchart TD
    A["1. Grabar Raspberry Pi OS 64-bit con SSH"] --> B["2. Activar Raspberry Pi Connect + Tailscale"]
    B --> C["3. Clonar repo monitoreo-microalgas"]
    C --> D["4. Ejecutar sudo ./scripts/instalar_gateway.sh"]
    D --> E["5. Configurar local.env y usuarios MQTT"]
    E --> F["6. Activar Wi-Fi AP 2,4 GHz (10.42.0.1) y UFW"]
    F --> G["7. Reiniciar servicios y verificar /salud"]
    G --> H["8. Dejar dashboard en tele (kiosko) y controlar desde tu Mac"]
```

## Cómo encaja todo

La Raspberry Pi es el servidor y el broker (Mosquitto). No se necesita VPS ni un broker en la nube. Tailscale no es un broker: es la red privada por la que un nodo lejano llega al Mosquitto de la Pi.

| Nodo | Cómo llega al broker |
| --- | --- |
| Conectado al hotspot de la Pi (clásico o S3) | Directo a `10.42.0.1`, funciona sin Internet |
| ESP32-S3 en otro edificio | Por Tailscale a la IP `100.x.y.z` de la Pi |
| ESP32 clásico en otro edificio | No soportado (Tailscale necesita PSRAM) |

El panel corre en la Pi y lee su SQLite (lecturas por minuto, en vivo) y además MongoDB Atlas (otros lugares). Atlas guarda una copia en la nube con horas cerradas y la última lectura; no hace falta que el panel dependa solo de Atlas. Para verlo desde otro edificio se entra por Tailscale (paso 3).

## 1. Requisitos y preparación de la microSD
- Raspberry Pi **400 / 500 / 4 / 5** con **fuente oficial USB-C** (5 V / 3 A en Pi 4/400; 5 V / 5 A en Pi 5/500).
- microSD de **32 GB o más** (idealmente *High Endurance*) o SSD USB para cuidar la tarjeta ante las escrituras por minuto de SQLite.
- Conexión a Internet:
  - **Ideal: cable Ethernet** al router (así el Wi-Fi integrado queda libre para crear la red `10.42.0.1` de los ESP32 sin adaptadores extra).
  - **Sin cable Ethernet:** el Wi-Fi integrado se conecta a Internet y se agrega un **adaptador Wi-Fi USB** para crear el hotspot `10.42.0.1`. Si usa chip Realtek `rtw88_8821au`, aplicar:
    ```bash
    echo "options rtw88_core disable_lps_deep=y" | sudo tee /etc/modprobe.d/rtw88.conf
    ```
- En **Raspberry Pi Imager**, elegir **Raspberry Pi OS (64-bit) with Desktop** (necesario si se conectará a una tele y para compartir pantalla con Raspberry Pi Connect) y dejar preconfigurado:
  - Nombre de equipo (ej. `microalgas-pi`), usuario y contraseña.
  - **SSH habilitado** (autenticación por contraseña o llave pública).
  - Red Wi-Fi del lugar (solo si no se usará Ethernet).

## 2. Activar Raspberry Pi Connect (pantalla, mouse y teclado desde tu Mac)

Conéctate por SSH (`ssh <usuario>@<ip-o-nombre-pi>`) o desde la propia Pi y ejecuta:

```bash
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y rpi-connect
loginctl enable-linger "$USER"
rpi-connect on
rpi-connect signin
```

- `rpi-connect signin` mostrará un enlace para vincular la Pi a tu **Raspberry Pi ID** (ábrelo en tu Mac).
- Desde entonces puedes entrar a **https://connect.raspberrypi.com** desde cualquier navegador para ver la pantalla de la tele, mover el mouse, escribir o abrir una terminal remota, **incluso si la Pi está en otra red o tras CGNAT**.
- `loginctl enable-linger` mantiene el servicio activo en segundo plano tras reiniciar la Pi aunque nadie haya iniciado sesión localmente.
- Para verificar el estado: `rpi-connect status`.

*(Nota: si en una ubicación no usarás escritorio ni pantalla, se puede usar `rpi-connect-lite` solo para terminal remota.)*

## 3. Instalar Tailscale (necesario para nodos en otros edificios)

Permite SSH directo desde tu Mac, dashboard HTTPS privado y recibir **ESP32-S3 remotos con MicroLink** sin abrir puertos en el router:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale ip -4   # Anota esta IP 100.x.y.z
```

Para exponer el dashboard por HTTPS dentro de tu red privada de Tailscale:

```bash
sudo tailscale serve --bg 8000
```

## 4. Clonar e instalar Microalgas v2

```bash
git clone https://github.com/Gael-OC/monitoreo-microalgas.git ~/microalgas
cd ~/microalgas
sudo ./scripts/instalar_gateway.sh "$USER" 10.42.0.1
```

*(Reemplaza `10.42.0.1` si usarás otra IP en la red local de los sensores.)*

## 5. Configurar `config/local.env`

Edita `~/microalgas/config/local.env` (permisos `0600`, nunca se sube a Git):

```env
ID_GATEWAY=lab-pc             # Único por ubicación, sin espacios (ej. invernadero-1)
MODO_SERVIDOR=gateway
MQTT_HOST=127.0.0.1
MQTT_PUERTO=1883
MQTT_USUARIO=recolector
MQTT_CLAVE=<clave_segura>
MONGO_URI=<uri_mongodb_atlas>
MONGO_BD=Microalgas-lab
PREFIJO_COLECCIONES=          # Vacío para usar lugares, equipos, ultima_lectura, horas
HOST_WEB=127.0.0.1
PUERTO_WEB=8000
ZONA_HORARIA=America/Santiago
```

*(Si la Pi reemplaza a `lab-pc`, ver la sección «Migración desde `lab-pc`» abajo para copiar `local.env`, usuarios MQTT y SQLite sin recrear nada.)*

## 6. Crear usuarios MQTT, listener Tailscale y firewall

```bash
sudo mosquitto_passwd -c /etc/mosquitto/usuarios_microalgas.pwd recolector
sudo mosquitto_passwd    /etc/mosquitto/usuarios_microalgas.pwd nodo_sitio1_a
sudo chown mosquitto:mosquitto /etc/mosquitto/usuarios_microalgas.pwd
sudo chmod 600 /etc/mosquitto/usuarios_microalgas.pwd
```

Si Tailscale ya estaba activo (paso 3), el instalador agregó solo el `listener 1883 <IP_TAILSCALE>` en `/etc/mosquitto/conf.d/microalgas.conf`. Si lo activaste después, vuelve a ejecutar el instalador. También deja `net.ipv4.ip_nonlocal_bind=1`, para que Mosquitto arranque aunque el hotspot o Tailscale aún no estén listos.

Y ajusta el firewall UFW (si lo tienes activo):

```bash
sudo ufw allow 22/tcp
sudo ufw allow in on tailscale0
sudo ufw allow in on <interfaz_ap> from 10.42.0.0/24 to any port 1883 proto tcp comment "Microalgas MQTT local"
```

## 7. Crear la red Wi-Fi propia para los ESP32 (`10.42.0.1`)

Si los ESP32 no pueden usar el Wi-Fi del router, crea un punto de acceso de **2,4 GHz** (`band bg`, canal fijo y WPA2) en la interfaz dedicada (`wlan0` si la Pi usa Ethernet, o la interfaz del dongle USB si la Pi usa su Wi-Fi para Internet):

```bash
IFACE_AP=wlan0   # Cambiar por el nombre real (ej. wlx...) si usas dongle USB
SSID_AP="microalgas-ap"
CLAVE_AP="<clave_wpa2_larga>"

sudo nmcli con add type wifi ifname "$IFACE_AP" con-name microalgas-ap autoconnect yes ssid "$SSID_AP"
sudo nmcli con modify microalgas-ap \
  802-11-wireless.mode ap \
  802-11-wireless.band bg \
  802-11-wireless.channel 6 \
  wifi-sec.key-mgmt wpa-psk \
  wifi-sec.psk "$CLAVE_AP" \
  ipv4.method shared \
  ipv4.addresses 10.42.0.1/24
sudo nmcli con up microalgas-ap
```

- Con `ipv4.method shared`, NetworkManager entrega IPs `10.42.0.x` por DHCP y da salida a Internet por NAT (así también funcionan los ESP32-S3 con Tailscale dentro de esta red).
- El Wi-Fi integrado de Pi 4/5/400/500 rinde bien con ~8–15 ESP32 cercanos. Para 20+ nodos o muros gruesos conviene un router/AP externo o un dongle con antena externa.

Si reemplazas a `lab-pc`, usa **el mismo nombre de red y la misma clave** que su hotspot: los ESP32 clásicos se reconectan sin volver a grabarlos.

## ESP32-S3 en otro edificio (Tailscale)

El S3 prueba primero el broker de la red local y, si no responde en 20 s, pasa a Tailscale; si tampoco conecta en 40 s, vuelve a alternar. Mientras tanto sigue midiendo y guardando en su flash.

1. En la consola de Tailscale, crea una *auth key* (idealmente con una etiqueta como `tag:sensor`).
2. En `firmware/credenciales_local.h` (no se sube a Git):
   ```c
   #define CRED_WIFI_SSID      "<wifi del edificio donde quedará>"
   #define CRED_WIFI_CLAVE     "<clave>"
   #define CRED_MQTT_URI       "mqtt://10.42.0.1:1883"   // camino local
   #define CRED_TS_SERVIDOR_IP "100.x.y.z"               // IP Tailscale de la Pi
   #define CRED_TS_AUTH_KEY    "tskey-auth-..."
   ```
3. Grabar con `./scripts/grabar_esp32.sh esp32_s3_analogico <puerto> <MAC>`.
4. En la consola de Tailscale: **desactivar la expiración de clave** de la Pi y de cada ESP32 (si vence, el nodo queda fuera), y limitar con reglas de acceso que `tag:sensor` solo llegue al puerto 1883 de la Pi. La flash no está cifrada: quien tenga la placa puede extraer las claves.

Límites actuales: un solo Wi-Fi por nodo, con clave WPA2 (no sirve eduroam ni redes con página de inicio de sesión).

## 8. Arrancar y verificar

```bash
sudo systemctl restart mosquitto microalgas-recolector microalgas-panel
systemctl is-active mosquitto microalgas-recolector microalgas-panel
curl -s http://127.0.0.1:8000/salud | python3 -m json.tool
```

Debe mostrar `"mqtt_conectado": true` y `"atlas_disponible": true`. En MongoDB Atlas aparecerá automáticamente la entrada en `lugares` con el `ID_GATEWAY` de esta Raspberry Pi. *(Si Atlas falla por IP pública nueva, agrega la IP pública actual de la Pi en la lista de acceso de Atlas.)*

## Respaldos automáticos

El instalador deja un respaldo diario a las 03:30 (si la Pi estaba apagada, se hace al encender). Copia SQLite y, si hay Internet, las colecciones de Atlas. Sin Internet guarda igual SQLite.

```bash
systemctl list-timers microalgas-respaldo.timer      # próxima ejecución
sudo systemctl start microalgas-respaldo.service     # respaldar ahora
journalctl -u microalgas-respaldo -n 20 --no-pager   # resultado del último
```

Quedan en `respaldos/diarios/` los últimos 14. Los hechos a mano con `./scripts/respaldar.sh` no se borran. En `config/local.env`:

```env
RUTA_RESPALDOS=/media/<usuario>/<pendrive>/microalgas   # otro disco: sobrevive si falla la microSD
RESPALDOS_A_CONSERVAR=14
```

Para restaurar la base local:

```bash
sudo systemctl stop microalgas-recolector microalgas-panel
rm -f datos/microalgas.sqlite3-wal datos/microalgas.sqlite3-shm
cp respaldos/diarios/respaldo-<fecha>/microalgas.sqlite3 datos/microalgas.sqlite3
sudo systemctl start microalgas-recolector microalgas-panel
```

## Avisos por Telegram (opcional)

El servidor avisa cuando un nodo lleva 10 minutos sin reportar, cuando lleva unos minutos entregando lecturas malas (saturadas, fuera de rango o sensor desconectado) y cuando se recupera; también si el recolector se cae, si queda poco disco o si el respaldo diario se atrasa. Solo necesita Internet de salida.

1. En Telegram, habla con **@BotFather**, envía `/newbot` y guarda el token.
2. Escríbele `/start` a tu bot (o agrégalo a un grupo y escribe `/start` ahí).
3. Agrega `TELEGRAM_BOT_TOKEN=...` en `config/local.env`.
4. Obtén el número del chat, agrégalo como `TELEGRAM_CHAT_ID=...` y prueba:
   ```bash
   .venv/bin/python -m servidor.avisos chats
   .venv/bin/python -m servidor.avisos probar
   ```

El instalador revisa cada minuto (`microalgas-avisos.timer`). Si el servidor se apaga o se queda sin Internet no puede avisar en ese momento. Usa el bot en **un solo servidor por token**: al migrar de `lab-pc` a la Pi, detén los avisos en el antiguo.

## 9. Migración rápida si reemplaza a `lab-pc`

Desde un equipo con acceso SSH a ambos (o copiando desde `lab-pc` hacia la Pi):

1. En `lab-pc`, detener el recolector y crear un respaldo verificado (copiar el `.sqlite3` a mano puede perder lo que aún está en el archivo `-wal`):
   ```bash
   sudo systemctl stop microalgas-recolector
   ./scripts/respaldar.sh
   ```
2. Copiar de forma privada (permisos `0600`, nunca por Git):
   - `config/local.env` → `~/microalgas/config/local.env` (ajustar `PUERTO_WEB=8000` si usaba `8002`).
   - `/etc/mosquitto/usuarios_microalgas.pwd` → la misma ruta en la Pi (luego `sudo chown mosquitto:mosquitto`).
   - `respaldos/respaldo-<fecha>/microalgas.sqlite3` → `~/microalgas/datos/microalgas.sqlite3`, con los servicios de la Pi detenidos y borrando antes los archivos `-wal` y `-shm` que haya ahí.
3. En `config/local.env` conservar `ID_GATEWAY=lab-pc` para continuar el mismo historial.
4. Los ESP32 que usan Tailscale apuntan a la IP `100.x` de `lab-pc`: hay que grabarlos de nuevo con la IP de la Pi.
5. No dejar `lab-pc` y la Pi recolectando a la vez con el mismo nombre de hotspot. En `lab-pc`, `usb-hotspot.service` lo vuelve a levantar al arrancar; se evita con `sudo systemctl disable usb-hotspot.service`.

## 10. Monitor o tele en modo kiosko (autoarranque)

En Raspberry Pi OS con escritorio (`labwc` / Wayland), para abrir el panel a pantalla completa al encender la Pi:

```bash
mkdir -p ~/.config/labwc
echo '$HOME/microalgas/scripts/modo_kiosko.sh >/dev/null 2>&1 &' >> ~/.config/labwc/autostart
```

*(Ajusta la ruta si clonaste el proyecto en otra carpeta; en `microalgas-pi` es `~/microalgas-v2`.)*

[`scripts/modo_kiosko.sh`](../scripts/modo_kiosko.sh) espera a que el panel responda, abre el modo pared y lo vuelve a abrir si el navegador se cierra. La tele recuerda lo elegido en **Viendo**: usa un perfil propio en `~/.config/microalgas-tele`. Necesita Chromium (`sudo apt install -y chromium`).

Para volver al escritorio:

```bash
pkill -f modo_kiosko.sh; pkill chromium
```

## 11. Panel global (modo central)

El mismo `servidor/servidor.py` sirve para ver **todos los lugares juntos** desde cualquier parte del mundo usando solo MongoDB Atlas (sin SQLite ni Mosquitto):

```env
MODO_SERVIDOR=central
MONGO_URI=<uri_mongodb_atlas>
MONGO_BD=Microalgas-lab
PREFIJO_COLECCIONES=
```

```bash
.venv/bin/python -m uvicorn servidor.servidor:app --host 127.0.0.1 --port 8080
```

En modo central:
- Se muestran todos los lugares (`lugares`) y nodos (`equipos` + `ultima_lectura`), filtrables por texto, ubicación o chips.
- El historial consulta la colección Time Series `horas` (no existen minutos ni órdenes directas de hardware).
- Si se expone fuera de Tailscale, colocar un proxy HTTPS con autenticación por delante.

## 12. Actualizaciones futuras

### Automáticas

Se activan una sola vez, con la contraseña de `sudo`:

```bash
sudo ./scripts/instalar_autoactualizacion.sh
```

Cada 3 minutos la Raspberry pregunta si hay cambios en `main`. GitHub nunca se conecta a ella.

1. Espera a que pasen las pruebas de GitHub (`.github/workflows/pruebas.yml`). Si fallan, no instala.
2. Si solo cambió el panel o la documentación, no reinicia nada. Si cambió el servidor, espera a que nadie esté calibrando, copia la base en `datos/antes_de_actualizar.sqlite3` y reinicia.
3. Si el panel o el recolector no quedan funcionando, vuelve a la versión anterior y no reintenta ese cambio.
4. La tele y las páginas abiertas se recargan solas.

No aplica cambios de `servicios/` (piden `sudo`) ni graba los ESP32. Si alguien editó archivos a mano en la Raspberry, no los pisa: se detiene y lo anota.

| Para | Comando |
| --- | --- |
| Ver qué hizo | `journalctl -u microalgas-autoactualizar -n 40` |
| Pausar | `touch datos/autoactualizar.pausa` (borrar el archivo para seguir) |
| Desactivar | `sudo ./scripts/instalar_autoactualizacion.sh --quitar` |

### A mano

```bash
cd ~/microalgas
git pull
sudo ./scripts/actualizar.sh
```
