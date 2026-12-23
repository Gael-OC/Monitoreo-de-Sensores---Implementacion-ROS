# Hardware, placas y cableado

Resumen de seguridad eléctrica, pines por perfil de firmware e inventario real del laboratorio.

```mermaid
flowchart LR
    subgraph MP["Nodo Multiparámetro (ESP32 v1)"]
        CWT["CWT-MS8-S (5–12 V DC)"] -->|"A / B"| MAX["Módulo RS485"]
        MAX -->|"RO→GPIO21, DI→GPIO22, DE/RE→GPIO4"| E1["ESP32-D0WD-V3"]
    end

    subgraph ANA["Nodo Analógico Actual (ADC interno)"]
        SP["Sonda pH + T (0–5 V)"] --> DIV["Divisor de tensión (≤3,3 V)"]
        DIV --> E2["ESP32 v1 (GPIO36/39) o S3 (GPIO4/5)"]
    end

    subgraph FUT["Nodo Analógico Futuro (ADS1115)"]
        SP2["Sonda pH + T"] --> ADS["ADS1115 16 bits (I2C 0x48, 3,3 V)"]
        ADS -->|"SDA / SCL"| E3["ESP32 v1 (21/22) o S3 (8/9)"]
    end
```

> **Seguridad eléctrica obligatoria:**
> - **CWT-MS8-S (RS485):** alimentar con **5–12 V DC** (0,9 W). **NO conectar a 24 V.** Unir GND entre fuente, módulo RS485 y ESP32.
> - **Entradas analógicas (ESP32 o ADS1115 a 3,3 V):** **no toleran 5 V directos.** Verificar siempre con multímetro antes de conectar.

## Inventario real del laboratorio

Los nodos envían a la Raspberry Pi `microalgas-pi`. Las rutas USB son las de `lab-pc`, desde donde se grabaron.

| Alias | MAC | Placa / perfil | Ruta USB (`by-path`) | Estado | Respaldo privado en `lab-pc` |
| --- | --- | --- | --- | --- | --- |
| **Multiparámetro** | `A8:42:E3:48:4A:C0` | ESP32-D0WD-V3 · 4 MB · `esp32_clasico_multiparam` | `pci-0000:00:14.0-usb-0:3:1.0-port0` | **Activo MQTT** (`fw 2.2.0`) | `~/microalgas-backups/edge-A842E3484AC0-20261221T154245Z/` |
| **Tótem 02 Lab** | `08:D1:F9:26:18:10` | ESP32-D0WD-V3 · 4 MB · `esp32_clasico_analogico` | `pci-0000:00:14.0-usb-0:14:1.0-port0` | **Activo MQTT** (`fw 2.2.0`) | `~/microalgas-backups/v2-08D1F9261810-20261221T204857Z/` *(leer/grabar a `115200` baud; sector `0x47000` hace timeout a `460800`)* |
| **Tótem 1** | `14:C1:9F:28:A9:28` | ESP32-S3 · 16 MB flash / 8 MB PSRAM · `esp32_s3_analogico` | `pci-0000:00:14.0-usb-0:9:1.0` | **Activo MQTT** (`fw 2.2.0`; temperatura `ADC_SATURADO` en `3137 mV`) | `~/microalgas-backups/v2-14C19F28A928-20261221T210525Z/` *(bootloader `0x0` `16MB/80MHz/DIO`)* |
| Analógico 3 | `CC:7B:5C:F1:E3:CC` | Por identificar físicamente | Sin USB enumerado | Pendiente conectar por USB | Pendiente |
| Histórico | `24:0A:C4:60:C8:E0` | Retirado | — | Eliminado de producción | `~/microalgas-backups/retiro-240AC460C8E0-20261221T215716Z/` |

## Pines por perfil de firmware

| Perfil | Archivo | Sensor activo | Pines |
| --- | --- | --- | --- |
| Multiparámetro | [`esp32_clasico_multiparam.h`](../firmware/perfiles/esp32_clasico_multiparam.h) | CWT-MS8-S (RS485/Modbus 9600 bps, esclavo 1) | `RX=21`, `TX=22`, `DE/RE=4` |
| Analógico v1 | [`esp32_clasico_analogico.h`](../firmware/perfiles/esp32_clasico_analogico.h) | ADC interno (o ADS1115 I2C) | Temp `GPIO39` (CH3), pH `GPIO36` (CH0); I2C `SDA=21`, `SCL=22` |
| Analógico S3 | [`esp32_s3_analogico.h`](../firmware/perfiles/esp32_s3_analogico.h) | ADC interno (o ADS1115 I2C) | Temp `GPIO5` (CH4), pH `GPIO4` (CH3); I2C `SDA=8`, `SCL=9` |

## Revisión eléctrica pendiente — Tótem 1 (`14C19F28A928`)
Ambos canales (`GPIO4` y `GPIO5`) reportan **`3137 mV`** exactos (`T=74,4 °C`, `pH=12,50`, marcados `calidad: "sospechosa"`, `error: "ADC_SATURADO"`). Antes de calibrar:
1. Desconectar la placa y medir con multímetro alimentación, GND común y voltaje real en `GPIO4` y `GPIO5`.
2. Verificar relación del divisor de tensión y si la sonda está al aire.
3. Comparar el voltaje medido con `diagnostico.ph_mv` y `diagnostico.temperatura_mv` en el panel / Atlas.

## Conversor externo ADS1115 (opcional)
1. Conectar `VDD` a `3,3 V`, `GND` común, `ADDR` a `GND` (`0x48`), `SDA`/`SCL` según la tabla.
2. Verificar voltaje máximo en `A0` (temperatura) y `A1` (pH) `<= 3,3 V`.
3. En el perfil `.h`, cambiar `USAR_ADC_INTERNO 0` y `USAR_ADC_EXTERNO 1`.
4. Probar en banco con multímetro y buffers antes de pasar a cultivo.
