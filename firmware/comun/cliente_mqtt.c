/**
 * @file cliente_mqtt.c
 * @brief Implementación MQTT (esp_mqtt_client) para Microalgas v2.
 */
#include "cliente_mqtt.h"

#include <stdio.h>
#include <string.h>

#include "actualizacion.h"
#include "cJSON.h"
#include "cola_horas.h"
#include "esp_log.h"
#include "mensaje_json.h"
#include "mqtt_client.h"
#include "red_wifi.h"
#include "reloj.h"

static const char *TAG = "MQTT";
static esp_mqtt_client_handle_t s_cliente = NULL;
static volatile bool s_conectado = false;
static callback_orden_t s_cb_orden = NULL;
static char s_topico_lectura[96];
static char s_topico_hora[96];
static char s_topico_estado[96];
static char s_topico_acuse[96];
static char s_topico_orden[96];
static char s_topico_bloque[96];
static char s_topico_extra[CANALES_EXTRA][96];
static const char *const NOMBRES_EXTRA[CANALES_EXTRA] = {"ajustes", "vivo", "actualizacion"};
static char s_fw[32];
static char s_cal[48];

static void manejar_mensaje(const char *topico, int topico_len, const char *datos, int datos_len)
{
    if (!topico || !datos || datos_len <= 0) return;
    // Los bloques de firmware son binarios y más largos: van aparte.
    if (topico_len == (int)strlen(s_topico_bloque) && memcmp(topico, s_topico_bloque, (size_t)topico_len) == 0) {
        actualizacion_bloque((const uint8_t *)datos, (size_t)datos_len);
        return;
    }
    if (datos_len > 1024) return;
    char copia_topico[128] = {0};
    char copia_datos[1025] = {0};
    if (topico_len >= (int)sizeof(copia_topico)) return;
    memcpy(copia_topico, topico, (size_t)topico_len);
    memcpy(copia_datos, datos, (size_t)datos_len);

    cJSON *raiz = cJSON_Parse(copia_datos);
    if (!raiz) return;

    if (strcmp(copia_topico, "microalgas/sistema/hora_utc") == 0) {
        cJSON *ep = cJSON_GetObjectItem(raiz, "epoca_ms");
        if (cJSON_IsNumber(ep)) reloj_sincronizar((int64_t)ep->valuedouble);
    } else if (strcmp(copia_topico, s_topico_acuse) == 0) {
        cJSON *id = cJSON_GetObjectItem(raiz, "id");
        if (cJSON_IsString(id) && id->valuestring) {
            if (cola_horas_confirmar(id->valuestring)) {
                ESP_LOGI(TAG, "Hora confirmada y liberada de flash: %s", id->valuestring);
            }
        }
    } else if (strcmp(copia_topico, s_topico_orden) == 0 && s_cb_orden) {
        cJSON *acc = cJSON_GetObjectItem(raiz, "accion");
        if (cJSON_IsString(acc) && acc->valuestring) s_cb_orden(acc->valuestring, raiz);
    }

    cJSON_Delete(raiz);
}

static void manejar_evento(void *arg, esp_event_base_t base, int32_t id, void *datos)
{
    (void)arg; (void)base;
    esp_mqtt_event_handle_t ev = datos;
    switch ((esp_mqtt_event_id_t)id) {
    case MQTT_EVENT_CONNECTED: {
        s_conectado = true;
        ESP_LOGI(TAG, "Conectado al broker MQTT");
        esp_mqtt_client_subscribe(s_cliente, "microalgas/sistema/hora_utc", 0);
        esp_mqtt_client_subscribe(s_cliente, s_topico_acuse, 1);
        esp_mqtt_client_subscribe(s_cliente, s_topico_orden, 1);
        esp_mqtt_client_subscribe(s_cliente, s_topico_bloque, 0);
        char buf[192];
        if (json_armar_estado(buf, sizeof(buf), true, s_fw, s_cal,
                              red_wifi_rssi(), cola_horas_pendientes(), cola_horas_descartadas()) > 0) {
            esp_mqtt_client_publish(s_cliente, s_topico_estado, buf, 0, 1, 1);
        }
        break;
    }
    case MQTT_EVENT_DISCONNECTED:
        s_conectado = false;
        ESP_LOGW(TAG, "Desconectado del broker MQTT (la adquisición sigue en flash)");
        break;
    case MQTT_EVENT_DATA:
        // Un mensaje más grande que el buffer llega partido: no se procesa a medias.
        if (ev->data_len == ev->total_data_len) manejar_mensaje(ev->topic, ev->topic_len, ev->data, ev->data_len);
        break;
    default:
        break;
    }
}

bool cliente_mqtt_iniciar(
    const char *uri,
    const char *usuario,
    const char *clave,
    const char *punto,
    const char *mac_hex,
    const char *firmware,
    const char *calibracion,
    callback_orden_t al_recibir_orden
)
{
    s_cb_orden = al_recibir_orden;
    strncpy(s_fw, firmware, sizeof(s_fw) - 1);
    strncpy(s_cal, calibracion, sizeof(s_cal) - 1);

    snprintf(s_topico_lectura, sizeof(s_topico_lectura), "microalgas/%s/%s/lectura", punto, mac_hex);
    snprintf(s_topico_hora, sizeof(s_topico_hora), "microalgas/%s/%s/hora", punto, mac_hex);
    snprintf(s_topico_estado, sizeof(s_topico_estado), "microalgas/%s/%s/estado", punto, mac_hex);
    snprintf(s_topico_acuse, sizeof(s_topico_acuse), "microalgas/%s/%s/acuse", punto, mac_hex);
    snprintf(s_topico_orden, sizeof(s_topico_orden), "microalgas/%s/%s/orden", punto, mac_hex);

    snprintf(s_topico_bloque, sizeof(s_topico_bloque), "microalgas/%s/%s/bloque", punto, mac_hex);
    for (int i = 0; i < CANALES_EXTRA; i++) {
        snprintf(s_topico_extra[i], sizeof(s_topico_extra[i]), "microalgas/%s/%s/%s", punto, mac_hex, NOMBRES_EXTRA[i]);
    }

    static const char *LWT_MSG = "{\"conectado\":false,\"motivo\":\"last_will\"}";
    static char client_id[40];
    snprintf(client_id, sizeof(client_id), "esp32-%s", mac_hex);

    esp_mqtt_client_config_t cfg = {
        .broker.address.uri = uri,
        .credentials = {
            .username = (usuario && usuario[0]) ? usuario : NULL,
            .authentication.password = (clave && clave[0]) ? clave : NULL,
            .client_id = client_id,
        },
        .session = {
            .keepalive = 30,
            .last_will = {
                .topic = s_topico_estado,
                .msg = LWT_MSG,
                .msg_len = (int)strlen(LWT_MSG),
                .qos = 1,
                .retain = 1,
            },
        },
        .network = {
            .reconnect_timeout_ms = 5000,
            .timeout_ms = 5000,
        },
        .buffer = {
            .size = ACTUALIZACION_TAM_BLOQUE + 512,
            .out_size = 1536,
        },
        .task.stack_size = 8192,
    };

    s_cliente = esp_mqtt_client_init(&cfg);
    if (!s_cliente) return false;
    esp_mqtt_client_register_event(s_cliente, ESP_EVENT_ANY_ID, manejar_evento, NULL);
    return esp_mqtt_client_start(s_cliente) == ESP_OK;
}

bool cliente_mqtt_conectado(void) { return s_conectado; }

bool cliente_mqtt_cambiar_uri(const char *uri)
{
    if (!s_cliente || !uri) return false;
    esp_mqtt_client_stop(s_cliente); // falla sin consecuencias si no estaba en marcha
    s_conectado = false;
    bool ok = esp_mqtt_client_set_uri(s_cliente, uri) == ESP_OK;
    return esp_mqtt_client_start(s_cliente) == ESP_OK && ok;
}

void cliente_mqtt_publicar_lectura(const char *json)
{
    if (s_cliente && s_conectado && json) {
        esp_mqtt_client_publish(s_cliente, s_topico_lectura, json, 0, 1, 0);
    }
}

void cliente_mqtt_publicar_hora(const char *json)
{
    if (s_cliente && s_conectado && json) {
        esp_mqtt_client_publish(s_cliente, s_topico_hora, json, 0, 1, 0);
    }
}

void cliente_mqtt_publicar_estado(const char *json)
{
    if (s_cliente && s_conectado && json) {
        esp_mqtt_client_publish(s_cliente, s_topico_estado, json, 0, 1, 1);
    }
}

void cliente_mqtt_publicar(canal_extra_t canal, const char *json, int qos, int retener)
{
    if (s_cliente && s_conectado && json && canal < CANALES_EXTRA) {
        esp_mqtt_client_publish(s_cliente, s_topico_extra[canal], json, 0, qos, retener);
    }
}

void cliente_mqtt_poner_calibracion(const char *id)
{
    snprintf(s_cal, sizeof(s_cal), "%s", id);
}
