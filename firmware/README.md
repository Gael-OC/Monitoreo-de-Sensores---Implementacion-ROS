# Firmware ESP32 — Monitoreo de Microalgas v2 (sin ROS)

Código en **ESP-IDF (C)** organizado para que editar un pin, una calibración o sumar un sensor nuevo sea sencillo y no exija tocar la lógica de red ni de almacenamiento.

## Carpetas

- `comun/`: Wi-Fi (`802.11b/g`, sin imprimir contraseñas), reloj UTC, cola de 336 horas en flash NVS, cliente MQTT y armado de mensajes JSON.
- `sensores/`: drivers independientes (`adc_interno`, plantilla `adc_externo` para ADS1115 I2C, `multiparametro_rs485` para CWT-MS8-S) y `calibracion` separada del hardware.
- `actuadores/`: reservado para el ciclo autónomo de inmersión/estanque de muestra de pH (Fase 6).
- `perfiles/`: **un archivo `.h` corto por placa/configuración** (pines, tipo de sensor, intervalos) y el inventario físico `pines_y_placas.md`.
- `principal/`: `main.c`, corto y legible (iniciar → muestrear → guardar en cola → enviar por MQTT).

La implementación se ejecuta en la **Fase 3** de [`../docs/PLAN_REDESIGN_V2.md`](../docs/PLAN_REDESIGN_V2.md).
