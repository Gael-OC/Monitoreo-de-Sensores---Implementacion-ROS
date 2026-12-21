# Instalación en Raspberry Pi (nueva ubicación portátil)

Guía paso a paso para levantar un punto nuevo con **Raspberry Pi + monitor portátil + teclado** en menos de 30 minutos. Cada Raspberry Pi administra sus propios ESP32 y sincroniza hacia la misma base MongoDB Atlas.

```mermaid
flowchart TD
    A["1. Raspberry Pi con OS 64-bit e Internet"] --> B["2. Clonar repo (rama arquitectura-v2)"]
    B --> C["3. Ejecutar sudo ./scripts/instalar_gateway.sh"]
    C --> D["4. Configurar config/local.env (ID_GATEWAY único)"]
    D --> E["5. Crear usuarios MQTT (recolector + cada ESP32)"]
    E --> F["6. Activar Wi-Fi AP 2,4 GHz (802.11b/g) y firewall UFW"]
    F --> G["7. Reiniciar servicios y verificar /salud"]
    G --> H["8. Grabar ESP32 del sitio y abrir panel en pantalla"]
```

## 1. Requisitos
- Raspberry Pi 4 o 5 (o PC Ubuntu 24.04) con sistema de **64 bits** y microSD de **32 GB o más**.
- Conexión a Internet (Ethernet o Wi-Fi) para sincronizar con Atlas.
- Punto de acceso local de **2,4 GHz** en modo compatible **`802.11b/g`** (la red interna de los ESP32). Si se usa dongle USB Realtek `rtw88_8821au`, aplicar:
  ```bash
  echo "options rtw88_core disable_lps_deep=y" | sudo tee /etc/modprobe.d/rtw88.conf
  ```

## 2. Clonar e instalar

```bash
git clone -b arquitectura-v2 https://github.com/Gael-OC/Monitoreo-de-Sensores---Implementacion-ROS.git ~/microalgas
cd ~/microalgas
sudo ./scripts/instalar_gateway.sh pi 10.42.0.1
```

*(Reemplaza `pi` por tu usuario y `10.42.0.1` por la IP de la interfaz Wi-Fi donde escuchará Mosquitto para los ESP32.)*

## 3. Configurar `config/local.env`

Edita `~/microalgas/config/local.env` (permisos `0600`, nunca se sube a Git):

```env
ID_GATEWAY=invernadero-1      # Único por ubicación, sin espacios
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

## 4. Crear usuarios MQTT y ajustar firewall

```bash
sudo mosquitto_passwd -c /etc/mosquitto/usuarios_microalgas.pwd recolector
sudo mosquitto_passwd    /etc/mosquitto/usuarios_microalgas.pwd nodo_sitio1_a
sudo chown mosquitto:mosquitto /etc/mosquitto/usuarios_microalgas.pwd
sudo chmod 600 /etc/mosquitto/usuarios_microalgas.pwd

# Permitir MQTT solo desde la subred privada de los ESP32
sudo ufw allow in on <interfaz_ap> from 10.42.0.0/24 to any port 1883 proto tcp comment "Microalgas MQTT local"
```

## 5. Arrancar y verificar

```bash
sudo systemctl restart mosquitto microalgas-recolector microalgas-panel
systemctl is-active mosquitto microalgas-recolector microalgas-panel
curl -s http://127.0.0.1:8000/salud | python3 -m json.tool
```

Debe mostrar `"mqtt_conectado": true` y `"atlas_disponible": true`. En MongoDB Atlas aparecerá automáticamente la nueva entrada en la colección `lugares` con el `ID_GATEWAY` de esta Raspberry Pi.

## 6. Monitor portátil (modo kiosko opcional)

Para abrir el panel a pantalla completa al encender la Raspberry Pi con escritorio gráfico:

```bash
chromium-browser --kiosk --incognito http://127.0.0.1:8000/pared
```

## 7. Panel global (modo central)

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

## 8. Actualizaciones futuras

```bash
cd ~/microalgas
./scripts/respaldar.sh
./scripts/actualizar.sh
```
