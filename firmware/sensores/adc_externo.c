/**
 * @file adc_externo.c
 * @brief Driver ADS1115 (I2C, 16 bits, ±4.096 V) listo para cuando lleguen los ADC.
 *
 * IMPORTANTE: Si el ADS1115 se alimenta a 3,3 V, NUNCA aplicar más de 3,3 V a
 * sus entradas analógicas (usar divisor de tensión y medir con multímetro antes).
 * Para activarlo, cambia en el perfil: USAR_ADC_EXTERNO = 1, USAR_ADC_INTERNO = 0.
 */
#include "perfil_activo.h"
#if USAR_ADC_EXTERNO

#include "calibracion.h"
#include "sensor.h"

#include <string.h>
#include "driver/i2c_master.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define REG_CONVERSION 0x00
#define REG_CONFIG     0x01
#define LSB_MV_PGA_4096 0.125f   // Rango ±4.096 V => 0.125 mV por bit

static const char *TAG = "ADS1115";
static i2c_master_bus_handle_t s_bus = NULL;
static i2c_master_dev_handle_t s_dev = NULL;

#define TOPE_SATURACION_MV 3250.0f

static const metrica_meta_t METRICAS[] = {
    {"temperatura", "°C", "mV", CAL_FACTOR_DIVISOR_TEMP * CAL_TEMP_PENDIENTE_C_POR_V / 1000.0f, CAL_TEMP_OFFSET_C, 0, 0},
    {"ph", "pH", "mV", CAL_PH_PENDIENTE, CAL_PH_INTERCEPTO, 0.0f, 14.0f},
};

/** Convierte un canal y marca la lectura si el voltaje está pegado al techo. */
static void convertir(size_t indice, bool leido, float mv, medicion_t *salida)
{
    if (!leido || mv < 0.0f) {
        *salida = (medicion_t){.tiene_valor = false, .calidad = "invalida", .error = "ADC_ERROR"};
        return;
    }
    calibracion_convertir(indice, mv, salida);
    if (salida->tiene_valor && mv >= TOPE_SATURACION_MV) {
        salida->calidad = "sospechosa";
        salida->error = "ADC_SATURADO";
    }
}

static bool ads1115_leer_mv(uint8_t canal, float *mv_salida)
{
    if (!s_dev || canal > 3) return false;
    // Disparo único, entrada single-ended AINx vs GND, PGA ±4.096 V, 128 SPS.
    uint16_t mux = (uint16_t)(0x4 + canal);
    uint16_t cfg = (uint16_t)(0x8000 | (mux << 12) | 0x0200 | 0x0100 | 0x0080 | 0x0003);
    uint8_t trama[3] = {REG_CONFIG, (uint8_t)(cfg >> 8), (uint8_t)(cfg & 0xFF)};
    if (i2c_master_transmit(s_dev, trama, sizeof(trama), 100) != ESP_OK) return false;

    vTaskDelay(pdMS_TO_TICKS(15));
    uint8_t reg = REG_CONVERSION;
    uint8_t datos[2] = {0};
    if (i2c_master_transmit_receive(s_dev, &reg, 1, datos, 2, 100) != ESP_OK) return false;

    int16_t cuentas = (int16_t)(((uint16_t)datos[0] << 8) | datos[1]);
    *mv_salida = (float)cuentas * LSB_MV_PGA_4096;
    return true;
}

bool sensor_iniciar(void)
{
    i2c_master_bus_config_t bus_cfg = {
        .i2c_port = ADS1115_I2C_PUERTO,
        .sda_io_num = ADS1115_PIN_SDA,
        .scl_io_num = ADS1115_PIN_SCL,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    if (i2c_new_master_bus(&bus_cfg, &s_bus) != ESP_OK) {
        ESP_LOGE(TAG, "Error al iniciar bus I2C");
        return false;
    }
    i2c_device_config_t dev_cfg = {
        .dev_addr_length = I2C_ADDR_BIT_LEN_7,
        .device_address = ADS1115_DIRECCION_I2C,
        .scl_speed_hz = 100000,
    };
    if (i2c_master_bus_add_device(s_bus, &dev_cfg, &s_dev) != ESP_OK) {
        ESP_LOGE(TAG, "No se pudo registrar ADS1115 en 0x%02X", ADS1115_DIRECCION_I2C);
        return false;
    }
    ESP_LOGI(TAG, "ADS1115 listo en I2C 0x%02X (SDA=%d SCL=%d)",
             ADS1115_DIRECCION_I2C, ADS1115_PIN_SDA, ADS1115_PIN_SCL);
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
    salida->cantidad = 2;
    salida->estado_sonda = PERFIL_ESTADO_SONDA_DEFECTO;

    float temp_mv = -1.0f;
    float ph_mv = -1.0f;
    bool ok_temp = ads1115_leer_mv(ADS1115_CANAL_TEMP, &temp_mv);
    bool ok_ph = ads1115_leer_mv(ADS1115_CANAL_PH, &ph_mv);

    salida->diag_temp_mv = temp_mv;
    salida->tiene_diag_temp_mv = ok_temp;
    salida->diag_ph_mv = ph_mv;
    salida->tiene_diag_ph_mv = ok_ph;
    convertir(0, ok_temp, temp_mv, &salida->mediciones[0]);
    convertir(1, ok_ph, ph_mv, &salida->mediciones[1]);
}

#endif
