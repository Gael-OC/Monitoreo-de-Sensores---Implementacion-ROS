# Firmware ESP32 — Monitoreo de Microalgas (sin ROS)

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

- `comun/`: Wi-Fi (`802.11b/g`, sin imprimir contraseñas), reloj UTC, cola de 336 horas (14 días) en flash NVS (`cola_horas`), cliente MQTT con `Last Will` y armado de JSON en español.
- `sensores/`: drivers independientes (`adc_interno.c`, `adc_externo.c` para ADS1115 I2C, `multiparametro_rs485.c` para CWT-MS8-S) y `calibracion.c` separada del hardware.
- `actuadores/`: reservado para el ciclo autónomo de inmersión/estanque de muestra de pH (Fase 6).
- `perfiles/`: **un archivo `.h` corto por placa/configuración** (`esp32_clasico_multiparam.h`, `esp32_clasico_analogico.h`, `esp32_s3_analogico.h`) y el inventario físico [`pines_y_placas.md`](perfiles/pines_y_placas.md).
- `principal/`: `main.c`, corto y legible (iniciar → muestrear → guardar en cola → enviar por MQTT).

Para el mapa de pines, seguridad eléctrica y revisión pendiente de Tótem 1, ver [`docs/HARDWARE_Y_CABLEADO.md`](../docs/HARDWARE_Y_CABLEADO.md).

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
