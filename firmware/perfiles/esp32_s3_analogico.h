/**
 * @file esp32_s3_analogico.h
 * @brief Perfil: ESP32-S3 + sensores analógicos de temperatura y pH (Tótem 1).
 *
 * Cambia USAR_ADC_EXTERNO a 1 (y USAR_ADC_INTERNO a 0) cuando conectes el ADS1115.
 */
#ifndef PERFIL_ESP32_S3_ANALOGICO_H
#define PERFIL_ESP32_S3_ANALOGICO_H

#define PERFIL_NOMBRE               "esp32_s3_analogico"
#define PERFIL_TIPO_NODO            "analogico"
#define PERFIL_VERSION_FW           "2.1.0"
#define PERFIL_ID_CALIBRACION       "s3-sin-calibrar"
#define PERFIL_CONTEXTO_DEFECTO     "prueba_en_seco"
#define PERFIL_ESTADO_SONDA_DEFECTO "sin_definir"

// Respaldo por Tailscale si el broker de la red local no responde.
// Se activa de verdad solo si credenciales_local.h define CRED_TS_SERVIDOR_IP.
#define USAR_TAILSCALE              1

// Sensor activo (elegir exactamente uno)
#define USAR_MULTIPARAM_RS485       0
#define USAR_ADC_INTERNO            1
#define USAR_ADC_EXTERNO            0

// Canales ADC1 del ESP32-S3 (verificado en Tótem 1)
#define ADC_CANAL_TEMP              4    // GPIO5
#define ADC_CANAL_PH                3    // GPIO4
#define ADC_MUESTRAS_MEDIANA        10
#define ADC_PAUSA_MUESTRA_MS        2
#define ADC_TOPE_SATURACION_MV      3100

// Pines I2C para el futuro ADS1115 (cuando USAR_ADC_EXTERNO = 1)
#define ADS1115_I2C_PUERTO          0
#define ADS1115_PIN_SDA             8
#define ADS1115_PIN_SCL             9
#define ADS1115_DIRECCION_I2C       0x48
#define ADS1115_CANAL_TEMP          0    // A0
#define ADS1115_CANAL_PH            1    // A1

// Calibración inicial (REEMPLAZAR tras revisar tensión real y calibrar con buffers)
#define CAL_FACTOR_DIVISOR_TEMP     (5.0f / 3.3f)
#define CAL_TEMP_PENDIENTE_C_POR_V  20.0f
#define CAL_TEMP_OFFSET_C           (-20.7f)
#define CAL_PH_PENDIENTE            0.003848f
#define CAL_PH_INTERCEPTO           0.424346f
#define CAL_MARCADA_CALIBRADA       0    // 0 = sin_calibrar, 1 = valida

// Frecuencia de muestreo (ms). 60000 ms = 1 lectura por minuto.
#define INTERVALO_MUESTREO_MS       60000U

#endif
