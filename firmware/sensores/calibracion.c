/**
 * @file calibracion.c
 * @brief Rectas de calibración por medida, con respaldo en NVS.
 */
#include "calibracion.h"

#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "nvs.h"
#include "recta.h"

#define ESPACIO "calibracion"
#define FORMATO 1
#define TAM_ID 24

typedef struct {
    uint32_t formato;
    uint32_t orden;       // Crece con cada cambio: la mayor es la más reciente.
    recta_t recta;
    uint32_t valida;
    char id[TAM_ID];      // Vacío = de fábrica.
} guardada_t;

static const char *TAG = "CALIBRACION";
static SemaphoreHandle_t s_candado = NULL;
static const metrica_meta_t *s_metricas = NULL;
static size_t s_cantidad = 0;
static guardada_t s_cal[MAX_MEDICIONES];

// NVS admite claves de hasta 15 caracteres.
static void clave_nvs(const char *metrica, char clave[16]) { snprintf(clave, 16, "%.15s", metrica); }

static void poner_fabrica(size_t i)
{
    memset(&s_cal[i], 0, sizeof(s_cal[i]));
    s_cal[i].formato = FORMATO;
    s_cal[i].recta.pendiente = s_metricas[i].pendiente_fabrica;
    s_cal[i].recta.intercepto = s_metricas[i].intercepto_fabrica;
}

void calibracion_iniciar(const metrica_meta_t *metricas, size_t cantidad)
{
    s_metricas = metricas;
    s_cantidad = cantidad < MAX_MEDICIONES ? cantidad : MAX_MEDICIONES;
    s_candado = xSemaphoreCreateMutex();
    nvs_handle_t nvs;
    bool hay = nvs_open(ESPACIO, NVS_READONLY, &nvs) == ESP_OK;
    for (size_t i = 0; i < s_cantidad; i++) {
        poner_fabrica(i);
        if (!hay) continue;
        char clave[16];
        guardada_t leida;
        size_t tam = sizeof(leida);
        clave_nvs(metricas[i].nombre, clave);
        if (nvs_get_blob(nvs, clave, &leida, &tam) != ESP_OK || tam != sizeof(leida) || leida.formato != FORMATO) continue;
        leida.id[TAM_ID - 1] = '\0';
        if (!recta_es_valida(leida.recta.pendiente, leida.recta.intercepto) || !recta_id_valido(leida.id, TAM_ID - 1)) continue;
        s_cal[i] = leida;
        ESP_LOGI(TAG, "%s usa la calibración guardada %s", metricas[i].nombre, leida.id);
    }
    if (hay) nvs_close(nvs);
}

void calibracion_convertir(size_t indice, float crudo, medicion_t *salida)
{
    if (!s_candado || indice >= s_cantidad || !isfinite(crudo)) {
        *salida = (medicion_t){.tiene_valor = false, .calidad = "invalida", .error = "SENSOR_ERROR"};
        return;
    }
    xSemaphoreTake(s_candado, portMAX_DELAY);
    recta_t recta = s_cal[indice].recta;
    bool valida = s_cal[indice].valida != 0;
    xSemaphoreGive(s_candado);

    float valor;
    bool dentro = recta_convertir(&recta, crudo, s_metricas[indice].minimo, s_metricas[indice].maximo, &valor);
    *salida = (medicion_t){
        .valor = valor,
        .tiene_valor = true,
        .calidad = !dentro ? "sospechosa" : valida ? "valida" : "sin_calibrar",
        .error = dentro ? NULL : "FUERA_DE_RANGO",
        .crudo = crudo,
        .tiene_crudo = true,
    };
}

static uint32_t siguiente_orden(void)
{
    uint32_t mayor = 0;
    for (size_t i = 0; i < s_cantidad; i++) {
        if (s_cal[i].orden > mayor) mayor = s_cal[i].orden;
    }
    return mayor + 1;
}

const char *calibracion_guardar(const char *metrica, float pendiente, float intercepto, bool valida, const char *id)
{
    if (!s_candado) return "SIN_MEMORIA";
    if (!recta_es_valida(pendiente, intercepto) || !recta_id_valido(id, TAM_ID - 1)) return "CALIBRACION_INVALIDA";
    size_t i = 0;
    while (i < s_cantidad && strcmp(s_metricas[i].nombre, metrica ? metrica : "") != 0) i++;
    if (i == s_cantidad) return "MEDIDA_DESCONOCIDA";

    xSemaphoreTake(s_candado, portMAX_DELAY);
    guardada_t nueva = {
        .formato = FORMATO,
        .orden = siguiente_orden(),
        .recta = {.pendiente = pendiente, .intercepto = intercepto},
        .valida = valida,
    };
    snprintf(nueva.id, sizeof(nueva.id), "%s", id);

    // Primero a la flash: si falla, el nodo sigue con la calibración anterior.
    char clave[16];
    nvs_handle_t nvs;
    clave_nvs(metrica, clave);
    bool ok = nvs_open(ESPACIO, NVS_READWRITE, &nvs) == ESP_OK;
    if (ok) {
        ok = nvs_set_blob(nvs, clave, &nueva, sizeof(nueva)) == ESP_OK && nvs_commit(nvs) == ESP_OK;
        nvs_close(nvs);
    }
    if (ok) s_cal[i] = nueva;
    xSemaphoreGive(s_candado);
    if (!ok) return "FLASH";
    ESP_LOGI(TAG, "%s calibrada con %s", metrica, id);
    return NULL;
}

const char *calibracion_restaurar(const char *metrica)
{
    if (!s_candado) return "SIN_MEMORIA";
    bool todas = !metrica || !metrica[0];
    bool encontrada = false, ok = true;
    nvs_handle_t nvs;
    if (nvs_open(ESPACIO, NVS_READWRITE, &nvs) != ESP_OK) return "FLASH";
    xSemaphoreTake(s_candado, portMAX_DELAY);
    for (size_t i = 0; i < s_cantidad; i++) {
        if (!todas && strcmp(s_metricas[i].nombre, metrica) != 0) continue;
        encontrada = true;
        char clave[16];
        clave_nvs(s_metricas[i].nombre, clave);
        esp_err_t err = nvs_erase_key(nvs, clave);
        if (err == ESP_OK || err == ESP_ERR_NVS_NOT_FOUND) poner_fabrica(i);
        else ok = false;
    }
    if (nvs_commit(nvs) != ESP_OK) ok = false;
    xSemaphoreGive(s_candado);
    nvs_close(nvs);
    return !encontrada ? "MEDIDA_DESCONOCIDA" : ok ? NULL : "FLASH";
}

void calibracion_id(char *salida, size_t tam, const char *defecto)
{
    snprintf(salida, tam, "%s", defecto);
    if (!s_candado) return;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    uint32_t mayor = 0;
    for (size_t i = 0; i < s_cantidad; i++) {
        if (s_cal[i].id[0] && s_cal[i].orden > mayor) {
            mayor = s_cal[i].orden;
            snprintf(salida, tam, "%s", s_cal[i].id);
        }
    }
    xSemaphoreGive(s_candado);
}

int calibracion_json(char *buf, size_t tam)
{
    if (!s_candado || tam < 3) return -1;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    size_t p = (size_t)snprintf(buf, tam, "{");
    for (size_t i = 0; i < s_cantidad && p < tam; i++) {
        p += (size_t)snprintf(buf + p, tam - p,
            "%s\"%s\":{\"unidad\":\"%s\",\"crudo\":\"%s\",\"pendiente\":%.8g,\"intercepto\":%.8g,\"valida\":%s,\"id\":\"%s\"}",
            i ? "," : "", s_metricas[i].nombre, s_metricas[i].unidad, s_metricas[i].unidad_cruda,
            s_cal[i].recta.pendiente, s_cal[i].recta.intercepto, s_cal[i].valida ? "true" : "false", s_cal[i].id);
    }
    xSemaphoreGive(s_candado);
    if (p + 2 > tam) return -1;
    buf[p++] = '}';
    buf[p] = '\0';
    return (int)p;
}
