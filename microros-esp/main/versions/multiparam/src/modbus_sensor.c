/**
 * @file modbus_sensor.c
 * @brief Cliente Modbus RTU mínimo para el sensor CWT-MS8-S
 *
 * Mapa de registros (función 0x03, desde el registro 1, esclavo 1):
 *   r0  temperatura °C   x0.1
 *   r1  temperatura °F   x0.1   (no se publica; se deriva de r0)
 *   r2  pH               x0.01
 *   r3,r4  TDS ppm       uint32 (r3 = parte alta)
 *   r5  ORP mV           int16
 *   r6  salinidad %      x0.01  (no se publica; = ppt / 10)
 *   r7  salinidad ppt    x0.1
 *   r8  gravedad espec.  x0.001
 *   r9,r10 EC µS/cm      uint32 (r9 = parte alta)
 */

#include "../include/modbus_sensor.h"
#include "../include/config.h"

#include <string.h>
#include "driver/uart.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_rom_sys.h"

static const char *TAG = "MODBUS";
static bool s_ready = false;

#define RX_BUF_SIZE 256
#define RESPONSE_LEN (5 + 2 * MODBUS_REG_COUNT)   // addr + fc + bytes + datos + crc

static uint16_t crc16(const uint8_t *buf, int len)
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

bool modbus_sensor_init(void)
{
    const uart_config_t cfg = {
        .baud_rate = MODBUS_BAUD,
        .data_bits = UART_DATA_8_BITS,
        .parity    = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };
    if (uart_driver_install(MODBUS_UART_NUM, RX_BUF_SIZE, 0, 0, NULL, 0) != ESP_OK ||
        uart_param_config(MODBUS_UART_NUM, &cfg) != ESP_OK ||
        uart_set_pin(MODBUS_UART_NUM, MODBUS_TX_PIN, MODBUS_RX_PIN,
                     UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE) != ESP_OK) {
        ESP_LOGE(TAG, "No se pudo configurar la UART del RS485");
        return false;
    }

    const gpio_config_t de = {
        .pin_bit_mask = 1ULL << MODBUS_DE_RE_PIN,
        .mode = GPIO_MODE_OUTPUT,
    };
    gpio_config(&de);
    gpio_set_level(MODBUS_DE_RE_PIN, 0);   // reposo: recibir

    s_ready = true;
    ESP_LOGI(TAG, "RS485 listo: UART%d RX=%d TX=%d DE/RE=%d, %d baudios, esclavo %d",
             MODBUS_UART_NUM, MODBUS_RX_PIN, MODBUS_TX_PIN, MODBUS_DE_RE_PIN,
             MODBUS_BAUD, MODBUS_SLAVE_ID);
    return true;
}

/** Una consulta. Devuelve true y llena regs[] si la respuesta es válida. */
static bool read_registers_once(uint16_t regs[MODBUS_REG_COUNT])
{
    uint8_t req[8] = {
        MODBUS_SLAVE_ID, MODBUS_FUNCTION,
        MODBUS_START_REG >> 8, MODBUS_START_REG & 0xFF,
        MODBUS_REG_COUNT >> 8, MODBUS_REG_COUNT & 0xFF, 0, 0,
    };
    uint16_t crc = crc16(req, 6);
    req[6] = crc & 0xFF;
    req[7] = crc >> 8;

    uart_flush_input(MODBUS_UART_NUM);

    gpio_set_level(MODBUS_DE_RE_PIN, 1);
    esp_rom_delay_us(500);
    uart_write_bytes(MODBUS_UART_NUM, req, sizeof(req));
    uart_wait_tx_done(MODBUS_UART_NUM, pdMS_TO_TICKS(100));
    esp_rom_delay_us(500);
    gpio_set_level(MODBUS_DE_RE_PIN, 0);

    uint8_t rsp[RESPONSE_LEN + 8];
    int n = uart_read_bytes(MODBUS_UART_NUM, rsp, RESPONSE_LEN,
                            pdMS_TO_TICKS(MODBUS_RESPONSE_TIMEOUT_MS));
    if (n < 5) {
        ESP_LOGW(TAG, "Sin respuesta del sensor (%d bytes)", n < 0 ? 0 : n);
        return false;
    }
    if (rsp[0] != MODBUS_SLAVE_ID) {
        ESP_LOGW(TAG, "Respuesta de esclavo inesperado: %u", rsp[0]);
        return false;
    }
    if (rsp[1] == (MODBUS_FUNCTION | 0x80)) {
        ESP_LOGW(TAG, "Excepción Modbus 0x%02X", rsp[2]);
        return false;
    }
    if (n != RESPONSE_LEN || rsp[1] != MODBUS_FUNCTION || rsp[2] != 2 * MODBUS_REG_COUNT) {
        ESP_LOGW(TAG, "Respuesta incompleta o inválida (%d de %d bytes)", n, RESPONSE_LEN);
        return false;
    }
    crc = crc16(rsp, n - 2);
    if ((crc & 0xFF) != rsp[n - 2] || (crc >> 8) != rsp[n - 1]) {
        ESP_LOGW(TAG, "CRC inválido");
        return false;
    }
    for (int i = 0; i < MODBUS_REG_COUNT; i++) {
        regs[i] = ((uint16_t)rsp[3 + 2 * i] << 8) | rsp[4 + 2 * i];
    }
    return true;
}

bool modbus_sensor_read(multiparam_data_t *out)
{
    if (!s_ready || out == NULL) {
        return false;
    }

    uint16_t r[MODBUS_REG_COUNT];
    bool ok = false;
    for (int attempt = 1; attempt <= MODBUS_MAX_ATTEMPTS && !ok; attempt++) {
        ok = read_registers_once(r);
        if (!ok && attempt < MODBUS_MAX_ATTEMPTS) {
            vTaskDelay(pdMS_TO_TICKS(MODBUS_RETRY_DELAY_MS));
        }
    }
    if (!ok) {
        return false;
    }

    out->temperature  = r[0] * 0.1f;
    out->ph           = r[2] * 0.01f;
    out->tds_ppm      = (float)(((uint32_t)r[3] << 16) | r[4]);
    out->orp_mv       = (float)(int16_t)r[5];
    out->salinity_ppt = r[7] * 0.1f;
    out->sg           = r[8] * 0.001f;
    out->ec_us        = (float)(((uint32_t)r[9] << 16) | r[10]);
    return true;
}
