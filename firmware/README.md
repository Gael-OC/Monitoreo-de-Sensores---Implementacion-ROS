# Firmware ESP32 — Monitoreo de Microalgas

Código en **ESP-IDF (C)** organizado para que editar un pin, una calibración o sumar un sensor nuevo sea sencillo y no exija tocar la lógica de red ni de almacenamiento.

```mermaid
flowchart LR
    INIT["app_main()"] --> TM["tarea_muestreo (cada 60 s)"]
    INIT --> TR["tarea_red (Wi-Fi + MQTT)"]
    TM --> SENS["sensor_leer()"]
    SENS --> COLA[("cola_horas (336 h en NVS)")]
    SENS --> RAM["lectura viva"]
    RAM --> TR
    COLA -->|"pendiente"| TR
    TR -->|"acuse post-commit SQLite"| COLA
```

## Carpetas

- `comun/`: Wi-Fi (`802.11b/g`, sin imprimir contraseñas), reloj UTC, cola de 336 horas (14 días) en flash NVS (`cola_horas`), cliente MQTT con `Last Will` y armado de JSON.
- `sensores/`: drivers independientes (`adc_interno.c`, `adc_externo.c` para ADS1115 I2C, `multiparametro_rs485.c` para CWT-MS8-S) y `calibracion.c` separada del hardware.
- `actuadores/`: reservado para el ciclo autónomo de inmersión/estanque de muestra de pH (Fase 6).
- `perfiles/`: **un archivo `.h` corto por placa/configuración** (`esp32_clasico_multiparam.h`, `esp32_clasico_analogico.h`, `esp32_s3_analogico.h`) y el inventario físico [`pines_y_placas.md`](perfiles/pines_y_placas.md).
- `principal/`: `main.c`, corto y legible (iniciar → muestrear → guardar en cola → enviar por MQTT).

Para el mapa de pines, seguridad eléctrica y revisión pendiente de Tótem 1, ver [`docs/HARDWARE_Y_CABLEADO.md`](../docs/HARDWARE_Y_CABLEADO.md).

## Red local y Tailscale (solo ESP32-S3)

```mermaid
flowchart LR
    ESP["ESP32-S3"] -->|"1º: misma red que el servidor"| B["Mosquitto"]
    ESP -.->|"si no responde en 20 s"| TS["Tailscale"] -.-> B
```

La regla está en `comun/selector_broker.c` (con pruebas en `pruebas/probar_selector_broker.py`) y el túnel en `comun/red_tailscale.c`, que usa el componente `camm2325/microlink` (se descarga al compilar). Se activa con `USAR_TAILSCALE` en el perfil y `CRED_TS_SERVIDOR_IP` en las credenciales. El S3 usa `sdkconfig.defaults.esp32s3` y `partitions_microalgas_s3.csv`.

## Cómo compilar y grabar en 3 pasos

1. Copiar credenciales privadas (no se suben a Git):
   ```bash
   cp firmware/credenciales_ejemplo.h firmware/credenciales_local.h
   ```
2. Cargar ESP-IDF (`v5.5.2` en `lab-pc`):
   ```bash
   source ~/esp/v5.5.2/esp-idf/export.sh
   ```
3. Respaldar, compilar, grabar y verificar con un solo comando:
   ```bash
   ./scripts/grabar_esp32.sh esp32_clasico_multiparam \
     /dev/serial/by-path/pci-0000:00:14.0-usb-0:3:1.0-port0 A842E3484AC0
   ```

> Para pruebas de compilación sin conectar placas:
> `cd firmware && idf.py -B build_mp -DSDKCONFIG=build_mp/sdkconfig -DPERFIL=esp32_clasico_multiparam set-target esp32 && idf.py -B build_mp -DSDKCONFIG=build_mp/sdkconfig -DPERFIL=esp32_clasico_multiparam build`
>
> Nota: en `08D1F9261810` usa `--baud 115200` (el sector `0x47000` hace timeout a `460800`/`230400` por CP210x).

## Ajustes en el nodo y actualización por Wi-Fi (desde 2.2.0)

- **Calibraciones e intervalo** se guardan en la NVS del ESP32 y se cambian desde el panel (ver [docs/CALIBRACION.md](../docs/CALIBRACION.md)). Los `CAL_*` del perfil son solo el punto de partida.
- **Actualizar sin cable**, desde el servidor donde está el broker, con un `.bin` compilado para ese perfil y con las credenciales de ese nodo:
  ```bash
  .venv/bin/python -m servidor.actualizar_nodo <MAC> <archivo.bin>
  ```
  El nodo recibe el archivo por MQTT, comprueba su SHA-256 y reinicia. Si la versión nueva no logra conectarse al servidor en 10 minutos, vuelve sola a la anterior. Hay que subir `PERFIL_VERSION_FW` en cada versión.
- **Por USB** (`scripts/grabar_esp32.sh`): respalda antes de escribir y nunca borra la NVS, así que se conservan las calibraciones y la identidad de Tailscale. La primera vez que se pasa a 2.2.0 tiene que ser por USB, porque cambian el arranque y las particiones.
- El `.bin` contiene las claves de Wi-Fi y MQTT: no se sube a GitHub ni se comparte.
