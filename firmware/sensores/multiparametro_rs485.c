/**
 * @file multiparametro_rs485.c
 * @brief Driver Modbus RTU para el sensor CWT-MS8-S (RS485).
 *
 * Reporta errores explícitos (MODBUS_SIN_RESPUESTA, MODBUS_CRC, MODBUS_EXCEPCION,
 * MODBUS_RESPUESTA_INVALIDA) en vez de quedarse en silencio.
 */
#include "perfil_activo.h"
#if USAR_MULTIPARAM_RS485

#include "calibracion.h"
#include "sensor.h"

#include <string.h>
#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_log.h"
#include "esp_rom_sys.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define RX_BUF_TAM 256
#define LARGO_RESPUESTA (5 + 2 * MODBUS_REG_CANTIDAD)

static const char *TAG = "MODBUS";
static bool s_listo = false;

static const metrica_meta_t METRICAS[] = {
    // El sensor ya entrega valores en su unidad: de fábrica no se corrige nada.
    {"temperatura", "°C", "°C", 1.0f, 0.0f, 0, 0},
    {"ph", "pH", "pH", 1.0f, 0.0f, 0.0f, 14.0f},
    {"tds", "ppm", "ppm", 1.0f, 0.0f, 0, 0},
    {"orp", "mV", "mV", 1.0f, 0.0f, 0, 0},
    {"salinidad", "ppt", "ppt", 1.0f, 0.0f, 0, 0},
    {"gravedad_especifica", "", "", 1.0f, 0.0f, 0, 0},
    {"conductividad", "µS/cm", "µS/cm", 1.0f, 0.0f, 0, 0},
};

static uint16_t crc16_modbus(const uint8_t *buf, int len)
{
    uint16_t crc = 0xFFFF;
    for (int i = 0; i < len; i++) {
        crc ^= buf[i];
        for (int k = 0; k < 8; k++) {
            crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : (crc >> 1);
        }
    }
    return crc;
}

static const char *leer_registros(uint16_t regs[MODBUS_REG_CANTIDAD])
{
    uint8_t peticion[8] = {
        MODBUS_ESCLAVO, 0x03,
        MODBUS_REG_INICIO >> 8, MODBUS_REG_INICIO & 0xFF,
        MODBUS_REG_CANTIDAD >> 8, MODBUS_REG_CANTIDAD & 0xFF, 0, 0,
    };
    uint16_t crc = crc16_modbus(peticion, 6);
    peticion[6] = crc & 0xFF;
    peticion[7] = crc >> 8;

    uart_flush_input(RS485_UART_NUM);
    gpio_set_level(RS485_PIN_DE_RE, 1);
    esp_rom_delay_us(500);
    uart_write_bytes(RS485_UART_NUM, peticion, sizeof(peticion));
    uart_wait_tx_done(RS485_UART_NUM, pdMS_TO_TICKS(100));
    esp_rom_delay_us(500);
    gpio_set_level(RS485_PIN_DE_RE, 0);

    uint8_t resp[LARGO_RESPUESTA + 8];
    int n = uart_read_bytes(RS485_UART_NUM, resp, LARGO_RESPUESTA, pdMS_TO_TICKS(MODBUS_TIMEOUT_MS));
    if (n < 5) return "MODBUS_SIN_RESPUESTA";
    if (resp[0] != MODBUS_ESCLAVO) return "MODBUS_RESPUESTA_INVALIDA";
    if (resp[1] == (0x03 | 0x80)) return "MODBUS_EXCEPCION";
    if (n != LARGO_RESPUESTA || resp[1] != 0x03 || resp[2] != 2 * MODBUS_REG_CANTIDAD) {
        return "MODBUS_RESPUESTA_INVALIDA";
    }
    crc = crc16_modbus(resp, n - 2);
    if ((crc & 0xFF) != resp[n - 2] || (crc >> 8) != resp[n - 1]) return "MODBUS_CRC";

    for (int i = 0; i < MODBUS_REG_CANTIDAD; i++) {
        regs[i] = ((uint16_t)resp[3 + 2 * i] << 8) | resp[4 + 2 * i];
    }
    return NULL;
}

bool sensor_iniciar(void)
{
    const uart_config_t cfg = {
        .baud_rate = RS485_BAUDIOS,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    if (uart_driver_install(RS485_UART_NUM, RX_BUF_TAM, 0, 0, NULL, 0) != ESP_OK ||
        uart_param_config(RS485_UART_NUM, &cfg) != ESP_OK ||
        uart_set_pin(RS485_UART_NUM, RS485_PIN_TX, RS485_PIN_RX, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE) != ESP_OK) {
        ESP_LOGE(TAG, "No se pudo configurar UART RS485");
        return false;
    }
    const gpio_config_t de_cfg = {
        .pin_bit_mask = 1ULL << RS485_PIN_DE_RE,
        .mode = GPIO_MODE_OUTPUT,
    };
    gpio_config(&de_cfg);
    gpio_set_level(RS485_PIN_DE_RE, 0);
    s_listo = true;
    ESP_LOGI(TAG, "RS485 listo: UART%d RX=%d TX=%d DE/RE=%d @ %d baudios",
             RS485_UART_NUM, RS485_PIN_RX, RS485_PIN_TX, RS485_PIN_DE_RE, RS485_BAUDIOS);
    return true;
}

const metrica_meta_t *sensor_metricas(size_t *cantidad)
{
    if (cantidad) *cantidad = sizeof(METRICAS) / sizeof(METRICAS[0]);
    return METRICAS;
}

void sensor_leer(lectura_sensor_t *salida)
{
    memset(salida, 0, sizeof(*salida));
    salida->cantidad = sizeof(METRICAS) / sizeof(METRICAS[0]);
    salida->estado_sonda = PERFIL_ESTADO_SONDA_DEFECTO;

    if (!s_listo) {
        for (size_t i = 0; i < salida->cantidad; i++) {
            salida->mediciones[i] = (medicion_t){.tiene_valor = false, .calidad = "invalida", .error = "SENSOR_DESCONECTADO"};
        }
        return;
    }

    uint16_t r[MODBUS_REG_CANTIDAD];
    const char *error = "MODBUS_SIN_RESPUESTA";
    for (int intento = 1; intento <= MODBUS_REINTENTOS; intento++) {
        error = leer_registros(r);
        if (!error) break;
        ESP_LOGW(TAG, "Intento %d/%d falló: %s", intento, MODBUS_REINTENTOS, error);
        if (intento < MODBUS_REINTENTOS) vTaskDelay(pdMS_TO_TICKS(MODBUS_PAUSA_REINTENTO_MS));
    }

    if (error) {
        salida->estado_sonda = "error";
        for (size_t i = 0; i < salida->cantidad; i++) {
            salida->mediciones[i] = (medicion_t){.tiene_valor = false, .calidad = "invalida", .error = error};
        }
        return;
    }

    const float valores[] = {
        r[0] * 0.1f,                                // temperatura °C
        r[2] * 0.01f,                               // pH
        (float)(((uint32_t)r[3] << 16) | r[4]),     // TDS ppm
        (float)(int16_t)r[5],                       // ORP mV (con signo)
        r[7] * 0.1f,                                // salinidad ppt
        r[8] * 0.001f,                              // gravedad específica
        (float)(((uint32_t)r[9] << 16) | r[10]),    // conductividad µS/cm
    };
    for (size_t i = 0; i < salida->cantidad; i++) {
        calibracion_convertir(i, valores[i], &salida->mediciones[i]);
    }
}

#endif
