# Guía para agentes y personas que retoman el proyecto

Monitoreo de microalgas: ESP32 → MQTT → SQLite + panel web → MongoDB Atlas. Todo en español.

## Dónde está todo (desde el 2026-12-23)

**El servidor es la Raspberry Pi 400 `microalgas-pi`.** Reemplazó a `lab-pc`.

| Qué | Dónde |
| --- | --- |
| Panel | https://microalgas-pi.tail44b08c.ts.net (hay que tener acceso por Tailscale) |
| SSH | `ssh microalgas-pi@100.79.75.73` (por Tailscale, con una clave SSH autorizada) |
| Proyecto en la Pi | `~/microalgas-v2` (clon de `main`) |
| Configuración privada | `~/microalgas-v2/config/local.env` (no imprimir, copiar ni sobrescribir) |
| Servicios | `mosquitto`, `microalgas-recolector`, `microalgas-panel` (puerto 8000); timers `microalgas-avisos` y `microalgas-respaldo` |
| Wi-Fi de los nodos | conexión `microalgas-nodos` en `wlan0`, IP `10.42.0.1` |
| Internet de la Pi | solo por cable (`eth0`) |
| Tele (HDMI) | modo pared con `scripts/modo_kiosko.sh`, lanzado desde `~/.config/labwc/autostart` |

Revisión rápida desde un equipo en Tailscale:

```bash
ssh microalgas-pi@100.79.75.73 'systemctl is-active mosquitto microalgas-recolector microalgas-panel; curl -s http://127.0.0.1:8000/salud'
```

## Antes de tocar algo

- **`sudo` pide contraseña y la escribe la persona responsable.** Deja el comando listo; no la pidas ni la uses.
- **No cambies `ID_GATEWAY=lab-pc`** en la Pi. Es a propósito: los nodos lo llevan en sus temas MQTT y da continuidad al historial.
- **No enciendas el Wi-Fi de `lab-pc` junto con el de la Pi.** Tienen el mismo nombre e IP, y los nodos pueden conectarse al equivocado. En `lab-pc`, `usb-hotspot.service` lo levanta al arrancar mientras siga habilitado.
- **`lab-pc` queda solo para compilar firmware** (ESP-IDF 5.5.2) y guarda los respaldos de flash. No borrarlo. Puede estar apagado.
- El Internet del lugar es lento: una descarga grande en la Pi puede cortar el SSH mientras dura. Los nodos siguen guardando.
- Nunca subas a Git contraseñas, `.env`, `credenciales_local.h`, bases de datos ni `.bin` de flash. **El repositorio es público.**
- Commits en español y sin líneas de coautoría.

## Tareas frecuentes

- **Actualizar la Pi sola:** con la actualización automática activada (`sudo ./scripts/instalar_autoactualizacion.sh`, una vez), basta subir a `main`: si las pruebas pasan en GitHub, la Pi lo instala en unos minutos y vuelve atrás si no responde. **Lo que se sube a `main` llega a la tele.** Pausar: `touch datos/autoactualizar.pausa`. No aplica cambios de `servicios/` ni graba los ESP32.
- **Actualizar la Pi a mano:** `cd ~/microalgas-v2 && git pull`, y luego `sudo ./scripts/actualizar.sh`. Si solo cambió `servidor/panel/` o la documentación, basta el `git pull`.
- **Calibrar:** desde el panel; queda guardado en cada ESP32. Ver [`docs/CALIBRACION.md`](docs/CALIBRACION.md).
- **Actualizar un ESP32 por Wi-Fi:** `python -m servidor.actualizar_nodo <MAC> <bin>`. Ver [`firmware/README.md`](firmware/README.md).
- **Pruebas:** `.venv/bin/python -m unittest discover -s pruebas -p "probar_*.py"`

## Nodos (al 2026-12-23)

Los tres corren firmware 2.2.0. El panel muestra el estado actual de cada uno.

| Alias | MAC | Pendiente |
| --- | --- | --- |
| Tótem 02 Lab | `08D1F9261810` | pH calibrado; falta la temperatura |
| Tótem 1 (ESP32-S3) | `14C19F28A928` | Temperatura saturada (3137 mV): revisar la sonda y su conexión antes de calibrar |
| Multiparámetro | `A842E3484AC0` | Calibrar |

## Diseño del panel

Limpio y minimalista, para personas que no son informáticas. Funciones explícitas, espacio entre elementos, animaciones suaves y ligeras (corre en una Pi), y buena lectura tanto con 2 nodos como con 20.

## Más información

- [`docs/OPERACION_Y_FALLAS.md`](docs/OPERACION_Y_FALLAS.md): diagnóstico y comandos.
- [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md): qué hace cada archivo.
- [`docs/PLAN_REDESIGN_V2.md`](docs/PLAN_REDESIGN_V2.md): lo pendiente y la bitácora.
