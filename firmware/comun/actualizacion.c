/**
 * @file actualizacion.c
 * @brief Actualización por MQTT con verificación y vuelta atrás automática.
 */
#include "actualizacion.h"

#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "cliente_mqtt.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "mbedtls/sha256.h"

#define REPETIR_PEDIDO_MS   INT64_C(4000)
#define ABANDONAR_MS        INT64_C(180000)
#define ESTABLE_MS          INT64_C(20000)
#define VOLVER_ATRAS_MS     INT64_C(600000)

static const char *TAG = "ACTUALIZA";
static SemaphoreHandle_t s_candado = NULL;
static bool s_activa = false;
static const esp_partition_t *s_destino = NULL;
static esp_ota_handle_t s_ota = 0;
static mbedtls_sha256_context s_sha;
static uint8_t s_sha_esperado[32];
static uint32_t s_tam = 0;
static uint32_t s_escrito = 0;
static int64_t s_ultimo_avance_ms = 0;
static int64_t s_ultimo_pedido_ms = 0;
static int64_t s_reiniciar_ms = 0;
static bool s_por_confirmar = false;
static int64_t s_conectado_desde_ms = 0;

static int64_t ahora(void) { return esp_timer_get_time() / 1000; }

static void informar(const char *estado, const char *detalle)
{
    char json[128];
    snprintf(json, sizeof(json), "{\"estado\":\"%s\",\"detalle\":\"%s\",\"pide\":%" PRIu32 ",\"tam\":%" PRIu32 "}",
             estado, detalle ? detalle : "", s_escrito, s_tam);
    cliente_mqtt_publicar(CANAL_ACTUALIZACION, json, 0, 0);
}

static void pedir(void)
{
    s_ultimo_pedido_ms = ahora();
    informar("recibiendo", NULL);
}

static void cancelar(const char *motivo)
{
    ESP_LOGE(TAG, "Actualización cancelada: %s", motivo);
    if (s_ota) esp_ota_abort(s_ota);
    s_ota = 0;
    mbedtls_sha256_free(&s_sha);
    s_activa = false;
}

static void abandonar(const char *motivo)
{
    cancelar(motivo);
    informar("error", motivo);
}

void actualizacion_iniciar(void)
{
    s_candado = xSemaphoreCreateMutex();
    esp_ota_img_states_t estado;
    if (esp_ota_get_state_partition(esp_ota_get_running_partition(), &estado) == ESP_OK &&
        estado == ESP_OTA_IMG_PENDING_VERIFY) {
        s_por_confirmar = true;
        ESP_LOGW(TAG, "Versión nueva en prueba: se confirma al conectar con el servidor");
    }
}

static bool leer_hex(const char *hex, uint8_t salida[32])
{
    if (!hex || strlen(hex) != 64) return false;
    for (int i = 0; i < 32; i++) {
        unsigned byte;
        if (sscanf(hex + 2 * i, "%2x", &byte) != 1) return false;
        salida[i] = (uint8_t)byte;
    }
    return true;
}

const char *actualizacion_empezar(uint32_t tam, const char *sha256_hex)
{
    if (!s_candado) return "SIN_MEMORIA";
    const char *error = NULL;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    if (s_activa || s_reiniciar_ms) {
        error = "YA_EN_CURSO";
    } else if (s_por_confirmar) {
        error = "VERSION_EN_PRUEBA";
    } else if (!leer_hex(sha256_hex, s_sha_esperado)) {
        error = "SHA_INVALIDO";
    } else if (!(s_destino = esp_ota_get_next_update_partition(NULL))) {
        error = "SIN_PARTICION";
    } else if (tam < 65536 || tam > s_destino->size) {
        error = "TAMANO_INVALIDO";
    } else if (esp_ota_begin(s_destino, OTA_WITH_SEQUENTIAL_WRITES, &s_ota) != ESP_OK) {
        s_ota = 0;
        error = "FLASH";
    } else {
        mbedtls_sha256_init(&s_sha);
        mbedtls_sha256_starts(&s_sha, 0);
        s_tam = tam;
        s_escrito = 0;
        s_ultimo_avance_ms = ahora();
        s_activa = true;
        ESP_LOGW(TAG, "Recibiendo versión nueva (%" PRIu32 " bytes) en %s", tam, s_destino->label);
        pedir();
    }
    xSemaphoreGive(s_candado);
    return error;
}

static void terminar(void)
{
    uint8_t real[32];
    mbedtls_sha256_finish(&s_sha, real);
    if (memcmp(real, s_sha_esperado, sizeof(real)) != 0) {
        abandonar("SHA_DISTINTO");
        return;
    }
    esp_err_t err = esp_ota_end(s_ota);
    s_ota = 0;
    if (err != ESP_OK || esp_ota_set_boot_partition(s_destino) != ESP_OK) {
        abandonar("IMAGEN_INVALIDA");
        return;
    }
    mbedtls_sha256_free(&s_sha);
    s_activa = false;
    s_reiniciar_ms = ahora() + 2000;
    informar("lista", NULL);
    ESP_LOGW(TAG, "Versión nueva verificada; reiniciando");
}

void actualizacion_bloque(const uint8_t *datos, size_t largo)
{
    if (!s_candado || largo <= 4 || largo > 4 + ACTUALIZACION_TAM_BLOQUE) return;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    uint32_t posicion = (uint32_t)datos[0] | ((uint32_t)datos[1] << 8) |
                        ((uint32_t)datos[2] << 16) | ((uint32_t)datos[3] << 24);
    size_t n = largo - 4;
    // Un bloque repetido o adelantado se ignora: el nodo vuelve a pedir el que le falta.
    if (s_activa && posicion == s_escrito && n <= s_tam - s_escrito) {
        if (esp_ota_write(s_ota, datos + 4, n) != ESP_OK) {
            abandonar("FLASH");
        } else {
            mbedtls_sha256_update(&s_sha, datos + 4, n);
            s_escrito += n;
            s_ultimo_avance_ms = ahora();
            if (s_escrito == s_tam) terminar();
            else pedir();
        }
    }
    xSemaphoreGive(s_candado);
}

void actualizacion_mantener(int64_t ahora_ms, bool conectado)
{
    if (!s_candado) return;
    if (s_por_confirmar) {
        if (!conectado) {
            s_conectado_desde_ms = 0;
        } else if (!s_conectado_desde_ms) {
            s_conectado_desde_ms = ahora_ms;
        } else if (ahora_ms - s_conectado_desde_ms >= ESTABLE_MS) {
            esp_ota_mark_app_valid_cancel_rollback();
            s_por_confirmar = false;
            ESP_LOGI(TAG, "Versión nueva confirmada");
        }
        if (s_por_confirmar && ahora_ms > VOLVER_ATRAS_MS) {
            ESP_LOGE(TAG, "La versión nueva no logró conectarse; se vuelve a la anterior");
            esp_ota_mark_app_invalid_rollback_and_reboot();
            s_por_confirmar = false; // Solo se llega aquí si no había versión anterior.
        }
    }

    // El cliente MQTT toma su propio candado al publicar y también al entregar
    // bloques: publicar aquí con s_candado tomado bloquearía ambas tareas.
    bool vencida = false, repetir = false;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    if (s_reiniciar_ms && ahora_ms >= s_reiniciar_ms) esp_restart();
    if (s_activa && ahora_ms - s_ultimo_avance_ms > ABANDONAR_MS) {
        cancelar("SIN_AVANCE");
        vencida = true;
    } else if (s_activa && conectado && ahora_ms - s_ultimo_pedido_ms > REPETIR_PEDIDO_MS) {
        repetir = true;
    }
    xSemaphoreGive(s_candado);
    if (vencida) informar("error", "SIN_AVANCE");
    if (repetir) pedir();
}
