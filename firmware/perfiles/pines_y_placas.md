# Inventario físico de placas, pines y respaldos

> Antes de grabar cualquier placa, confirma siempre su **MAC real** y su ruta USB en `/dev/serial/by-path/` (nunca uses `/dev/ttyUSB0` fijo porque el número puede cambiar al reiniciar).

| Alias | MAC | Placa / Perfil | Ruta USB en `lab-pc` | Flash | Respaldo privado |
| --- | --- | --- | --- | --- | --- |
| Multiparámetro | `A8:42:E3:48:4A:C0` | ESP32-D0WD-V3 · `esp32_clasico_multiparam` | `pci-0000:00:14.0-usb-0:3:1.0-port0` | 4 MB | `~/microalgas-backups/edge-A842E3484AC0-20261221T154245Z` (SHA-256 OK) |
| Tótem 02 Lab | `08:D1:F9:26:18:10` | ESP32 clásico · `esp32_clasico_analogico` | `pci-0000:00:14.0-usb-0:14:1.0-port0` | Confirmar antes de grabar | Pendiente |
| Tótem 1 | `14:C1:9F:28:A9:28` | ESP32-S3 (USB nativo) · `esp32_s3_analogico` | `pci-0000:00:14.0-usb-0:9:1.0` | 16 MB (verificar) | Pendiente |
| Analógico 3 | `CC:7B:5C:F1:E3:CC` | Por identificar físicamente | Sin USB enumerado | Confirmar | Pendiente |

## Seguridad eléctrica al conectar sensores

- **CWT-MS8-S (RS485):** alimentar con **5–12 V DC** (0,9 W). **NO conectar a 24 V.** Masa común (GND) con el módulo RS485 y el ESP32.
- **Sensores analógicos / ADS1115:** el ESP32 y el ADS1115 alimentado a 3,3 V **no toleran 5 V directos en la entrada**. Medir siempre con multímetro antes de conectar.
