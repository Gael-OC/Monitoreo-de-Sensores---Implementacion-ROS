/**
 * @file main.c
 * @brief Programa principal — Monitoreo de Microalgas v2 (sin ROS).
 *
 * Flujo simple en dos tareas independientes:
 *   1. tarea_muestreo: lee el sensor cada INTERVALO_MUESTREO_MS y guarda en cola flash.
 *   2. tarea_red: mantiene Wi-Fi y MQTT, envía lecturas y vacía la cola cuando hay acuse.
 *      En ESP32-S3 alterna entre el broker de la red local y el de Tailscale.
 */
#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "cliente_mqtt.h"
#include "cola_horas.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "mensaje_json.h"
#include "perfil_activo.h"
#include "red_tailscale.h"
#include "red_wifi.h"
#include "reloj.h"
#include "selector_broker.h"
#include "sensor.h"

static const char *TAG = "PRINCIPAL";
static char s_mac_hex[16] = {0};
static char s_arranque_hex[12] = {0};
static uint32_t s_arranque_id = 0;
static uint32_t s_secuencia = 0;
static size_t s_num_metricas = 0;
static const metrica_meta_t *s_metricas = NULL;
static QueueHandle_t s_cola_viva = NULL;

static volatile bool s_pausado = false;
static volatile bool s_medir_ahora = false;
static volatile uint32_t s_intervalo_ms = INTERVALO_MUESTREO_MS;

static void manejar_orden(const char *accion, int intervalo_seg)
{
    ESP_LOGI(TAG, "Orden recibida: %s (intervalo=%d)", accion, intervalo_seg);
    if (strcmp(accion, "medir_ahora") == 0) {
        s_medir_ahora = true;
    } else if (strcmp(accion, "pausar") == 0) {
        s_pausado = true;
    } else if (strcmp(accion, "reanudar") == 0) {
        s_pausado = false;
    } else if (strcmp(accion, "ajustar_intervalo") == 0 && intervalo_seg >= 5 && intervalo_seg <= 86400) {
        s_intervalo_ms = (uint32_t)intervalo_seg * 1000U;
    } else if (strcmp(accion, "subir_sonda") == 0) {
        ESP_LOGW(TAG, "Actuador aún no conectado (se implementa en Fase 6)");
    }
}

static void tarea_muestreo(void *arg)
{
    (void)arg;
    int64_t proxima_ms = 0;
    while (true) {
        int64_t mono_ms = esp_timer_get_time() / 1000;
        if (!s_pausado && (s_medir_ahora || mono_ms >= proxima_ms)) {
            s_medir_ahora = false;
            proxima_ms = mono_ms + (int64_t)s_intervalo_ms;

            lectura_sensor_t lectura;
            sensor_leer(&lectura);
            cola_horas_registrar(&lectura, reloj_ahora_ms(), reloj_confiable());
            xQueueOverwrite(s_cola_viva, &lectura);
        }
        vTaskDelay(pdMS_TO_TICKS(500));
    }
}

static void tarea_red(void *arg)
{
    (void)arg;
    bool mqtt_iniciado = false;
    int64_t proximo_envio_hora_ms = 0;
    char json_buf[1024];
    char fecha_iso[32];
    selector_broker_t selector;
    selector_broker_iniciar(&selector);
#if USAR_TAILSCALE
    char nombre_ts[48];
    if (CRED_TS_NOMBRE[0]) {
        snprintf(nombre_ts, sizeof(nombre_ts), "%s", CRED_TS_NOMBRE);
    } else {
        snprintf(nombre_ts, sizeof(nombre_ts), "microalgas-%s", s_mac_hex);
    }
#endif

    while (true) {
        red_wifi_mantener();
        if (!red_wifi_conectada()) {
            selector_broker_pausar(&selector);
        } else {
#if USAR_TAILSCALE
            red_tailscale_mantener(CRED_TS_SERVIDOR_IP, CRED_TS_AUTH_KEY, nombre_ts);
#endif
            if (!mqtt_iniciado) {
                mqtt_iniciado = cliente_mqtt_iniciar(
                    CRED_MQTT_URI, CRED_MQTT_USUARIO, CRED_MQTT_CLAVE,
                    CRED_PUNTO_GATEWAY, s_mac_hex,
                    PERFIL_VERSION_FW, PERFIL_ID_CALIBRACION,
                    manejar_orden
                );
            } else if (selector_broker_evaluar(&selector, esp_timer_get_time() / 1000,
                                               cliente_mqtt_conectado(), red_tailscale_listo())) {
                bool por_tailscale = (selector.ruta == BROKER_TAILSCALE);
                ESP_LOGW(TAG, "Sin broker; probando por %s", por_tailscale ? "Tailscale" : "red local");
                cliente_mqtt_cambiar_uri(por_tailscale ? URI_MQTT_TAILSCALE : CRED_MQTT_URI);
            }
        }

        if (cliente_mqtt_conectado()) {
            // 1. Enviar lectura en vivo si hay una nueva.
            lectura_sensor_t lectura;
            if (xQueueReceive(s_cola_viva, &lectura, 0) == pdPASS) {
                bool reloj_ok = reloj_confiable();
                if (reloj_ok) reloj_a_iso_utc(reloj_ahora_ms(), fecha_iso);
                s_secuencia++;
                int n = json_armar_lectura(
                    json_buf, sizeof(json_buf),
                    s_mac_hex, PERFIL_TIPO_NODO, s_arranque_hex, s_secuencia,
                    reloj_ok ? fecha_iso : NULL, reloj_ok,
                    PERFIL_CONTEXTO_DEFECTO, PERFIL_VERSION_FW, PERFIL_ID_CALIBRACION,
                    s_metricas, s_num_metricas, &lectura,
                    red_wifi_rssi(), cola_horas_pendientes(), cola_horas_descartadas()
                );
                if (n > 0) cliente_mqtt_publicar_lectura(json_buf);
            }

            // 2. Reenviar el resumen horario más antiguo pendiente (se borra solo con acuse).
            int64_t ahora_ms = esp_timer_get_time() / 1000;
            if (ahora_ms >= proximo_envio_hora_ms) {
                proximo_envio_hora_ms = ahora_ms + 3000;
                segmento_hora_t seg;
                if (cola_horas_primero(&seg)) {
                    const char *iso_ptr = NULL;
                    if (seg.hora_utc_seg > 0) {
                        reloj_a_iso_utc((int64_t)seg.hora_utc_seg * 1000, fecha_iso);
                        iso_ptr = fecha_iso;
                    }
                    int n = json_armar_hora(
                        json_buf, sizeof(json_buf),
                        s_mac_hex, &seg, iso_ptr,
                        PERFIL_CONTEXTO_DEFECTO, PERFIL_ESTADO_SONDA_DEFECTO,
                        s_metricas, s_num_metricas
                    );
                    if (n > 0) cliente_mqtt_publicar_hora(json_buf);
                }
            }
        }
        vTaskDelay(pdMS_TO_TICKS(250));
    }
}

void app_main(void)
{
    ESP_LOGI(TAG, "Microalgas v2 — perfil: %s (fw %s)", PERFIL_NOMBRE, PERFIL_VERSION_FW);
    reloj_iniciar();
    s_arranque_id = esp_random();
    snprintf(s_arranque_hex, sizeof(s_arranque_hex), "%08" PRIX32, s_arranque_id);

    if (!sensor_iniciar()) {
        ESP_LOGE(TAG, "Fallo al iniciar sensor (seguiremos reportando error explícito)");
    }
    s_metricas = sensor_metricas(&s_num_metricas);

    if (!red_wifi_iniciar(CRED_WIFI_SSID, CRED_WIFI_CLAVE, s_mac_hex)) {
        ESP_LOGE(TAG, "No se pudo iniciar Wi-Fi; la adquisición continuará localmente");
    }
    if (!cola_horas_iniciar(s_num_metricas, s_mac_hex, s_arranque_id)) {
        ESP_LOGE(TAG, "Cola en flash no disponible; solo se enviará en vivo");
    }

    s_cola_viva = xQueueCreate(1, sizeof(lectura_sensor_t));
    if (!s_cola_viva) {
        ESP_LOGE(TAG, "Sin memoria para cola viva");
        return;
    }

    xTaskCreate(tarea_muestreo, "muestreo", 4096, NULL, 4, NULL);
    xTaskCreate(tarea_red, "red_mqtt", 6144, NULL, 3, NULL);
}
