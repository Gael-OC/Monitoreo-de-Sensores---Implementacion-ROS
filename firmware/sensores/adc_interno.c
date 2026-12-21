/**
 * @file adc_interno.c
 * @brief Lectura analógica (temperatura y pH) usando ADC1 interno del ESP32/S3.
 *
 * Toma la mediana de 10 muestras por canal. Si la lectura falla, devuelve
 * calidad="invalida" y error="ADC_ERROR" (nunca inventa 0 °C ni pH 7).
 */
#include "perfil_activo.h"
#if USAR_ADC_INTERNO

#include "calibracion.h"
#include "sensor.h"

#include <stdlib.h>
#include <string.h>
#include "esp_adc/adc_cali.h"
#include "esp_adc/adc_cali_scheme.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static const char *TAG = "ADC_INTERNO";
static adc_oneshot_unit_handle_t s_adc = NULL;
static adc_cali_handle_t s_cali = NULL;

static const metrica_meta_t METRICAS[] = {
    {"temperatura", "°C"},
    {"ph", "pH"},
};

static int comparar_int(const void *a, const void *b)
{
    int va = *(const int *)a;
    int vb = *(const int *)b;
    return (va > vb) - (va < vb);
}

static bool leer_canal_mv(adc_channel_t canal, float *mv_salida)
{
    if (!s_adc) return false;
    int muestras[ADC_MUESTRAS_MEDIANA];
    int validas = 0;
    for (int i = 0; i < ADC_MUESTRAS_MEDIANA; i++) {
        int raw = 0;
        if (adc_oneshot_read(s_adc, canal, &raw) == ESP_OK) {
            muestras[validas++] = raw;
        }
        if (i + 1 < ADC_MUESTRAS_MEDIANA) vTaskDelay(pdMS_TO_TICKS(ADC_PAUSA_MUESTRA_MS));
    }
    if (validas == 0) return false;
    qsort(muestras, (size_t)validas, sizeof(int), comparar_int);
    int mediana = (validas % 2 == 0)
        ? (muestras[validas / 2 - 1] + muestras[validas / 2]) / 2
        : muestras[validas / 2];

    if (s_cali) {
        int mv = 0;
        if (adc_cali_raw_to_voltage(s_cali, mediana, &mv) != ESP_OK) return false;
        *mv_salida = (float)mv;
    } else {
        *mv_salida = (float)mediana * 3300.0f / 4095.0f;
    }
    return true;
}

bool sensor_iniciar(void)
{
    adc_oneshot_unit_init_cfg_t init_cfg = {.unit_id = ADC_UNIT_1, .ulp_mode = ADC_ULP_MODE_DISABLE};
    if (adc_oneshot_new_unit(&init_cfg, &s_adc) != ESP_OK) {
        ESP_LOGE(TAG, "Error al iniciar ADC1");
        return false;
    }
    adc_oneshot_chan_cfg_t chan_cfg = {.bitwidth = ADC_BITWIDTH_12, .atten = ADC_ATTEN_DB_12};
    if (adc_oneshot_config_channel(s_adc, (adc_channel_t)ADC_CANAL_TEMP, &chan_cfg) != ESP_OK ||
        adc_oneshot_config_channel(s_adc, (adc_channel_t)ADC_CANAL_PH, &chan_cfg) != ESP_OK) {
        ESP_LOGE(TAG, "Error al configurar canales ADC1");
        return false;
    }

#if ADC_CALI_SCHEME_CURVE_FITTING_SUPPORTED
    adc_cali_curve_fitting_config_t cali = {
        .unit_id = ADC_UNIT_1, .chan = (adc_channel_t)ADC_CANAL_PH,
        .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_12,
    };
    esp_err_t rc = adc_cali_create_scheme_curve_fitting(&cali, &s_cali);
#else
    adc_cali_line_fitting_config_t cali = {
        .unit_id = ADC_UNIT_1, .atten = ADC_ATTEN_DB_12, .bitwidth = ADC_BITWIDTH_12,
    };
    esp_err_t rc = adc_cali_create_scheme_line_fitting(&cali, &s_cali);
#endif
    if (rc != ESP_OK) {
        ESP_LOGW(TAG, "Calibración de fábrica ADC no disponible; se usará escala aproximada");
        s_cali = NULL;
    }
    ESP_LOGI(TAG, "ADC1 listo: temp=CH%d, pH=CH%d (mediana %d muestras)",
             ADC_CANAL_TEMP, ADC_CANAL_PH, ADC_MUESTRAS_MEDIANA);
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
    bool ok_temp = leer_canal_mv((adc_channel_t)ADC_CANAL_TEMP, &temp_mv);
    bool ok_ph = leer_canal_mv((adc_channel_t)ADC_CANAL_PH, &ph_mv);

    if (ok_temp) {
        salida->diag_temp_mv = temp_mv;
        salida->tiene_diag_temp_mv = true;
        calibracion_convertir_temp_mv(temp_mv, ADC_TOPE_SATURACION_MV, &salida->mediciones[0]);
    } else {
        salida->mediciones[0] = (medicion_t){.tiene_valor = false, .calidad = "invalida", .error = "ADC_ERROR"};
    }

    if (ok_ph) {
        salida->diag_ph_mv = ph_mv;
        salida->tiene_diag_ph_mv = true;
        calibracion_convertir_ph_mv(ph_mv, ADC_TOPE_SATURACION_MV, &salida->mediciones[1]);
    } else {
        salida->mediciones[1] = (medicion_t){.tiene_valor = false, .calidad = "invalida", .error = "ADC_ERROR"};
    }
}

#endif
