/**
 * @file main.c
 * @brief Programa principal — Monitoreo de Microalgas v2 (sin ROS).
 *
 * Flujo simple en dos tareas independientes:
 *   1. tarea_muestreo: lee el sensor cada INTERVALO_MUESTREO_MS y guarda en cola flash.
 *   2. tarea_red: mantiene Wi-Fi y MQTT, envía lecturas y vacía la cola cuando hay acuse.
 *      En ESP32-S3 alterna entre el broker de la red local y el de Tailscale.
 *
 * Calibraciones, intervalo y versión del firmware se cambian desde el servidor:
 * no hace falta volver a grabar la placa por USB.
 */
#include <inttypes.h>
#include <stdio.h>
#include <string.h>

#include "actualizacion.h"
#include "ajustes.h"
#include "calibracion.h"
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
#include "recta.h"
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
static QueueHandle_t s_cola_calibracion = NULL;

// scripts y servidor buscan este texto en el .bin para no grabar un perfil equivocado.
static const char MARCA_FIRMWARE[] = "MICROALGAS_FW|" PERFIL_NOMBRE "|" PERFIL_VERSION_FW "|";

#define PASO_CALIBRACION_MS     2000
#define MAX_CALIBRACION_SEG     900

static volatile bool s_pausado = false;
static volatile bool s_medir_ahora = false;
static volatile uint32_t s_intervalo_ms = INTERVALO_MUESTREO_MS;
// Instante (en segundos desde el arranque) en que termina el modo de calibración; 0 = apagado.
static volatile uint32_t s_calibrar_hasta_seg = 0;

// Respuesta a la última orden que pidió confirmación; viaja junto con los ajustes.
static volatile bool s_informar_ajustes = false;
static portMUX_TYPE s_candado_respuesta = portMUX_INITIALIZER_UNLOCKED;
static char s_respuesta_id[24] = {0};
static const char *s_respuesta_error = NULL;

static uint32_t segundos_encendido(void) { return (uint32_t)(esp_timer_get_time() / 1000000); }

static uint32_t calibracion_restante_seg(void)
{
    uint32_t hasta = s_calibrar_hasta_seg, ahora = segundos_encendido();
    return hasta > ahora ? hasta - ahora : 0;
}

static const char *texto(const cJSON *orden, const char *campo)
{
    const cJSON *item = cJSON_GetObjectItem(orden, campo);
    return cJSON_IsString(item) && item->valuestring ? item->valuestring : "";
}

static double numero(const cJSON *orden, const char *campo, double defecto)
{
    const cJSON *item = cJSON_GetObjectItem(orden, campo);
    return cJSON_IsNumber(item) ? item->valuedouble : defecto;
}

static const char *orden_calibrar(const cJSON *orden)
{
    const cJSON *a = cJSON_GetObjectItem(orden, "pendiente"), *b = cJSON_GetObjectItem(orden, "intercepto");
    if (!cJSON_IsNumber(a) || !cJSON_IsNumber(b)) return "CALIBRACION_INVALIDA";
    return calibracion_guardar(texto(orden, "metrica"), (float)a->valuedouble, (float)b->valuedouble,
                               cJSON_IsTrue(cJSON_GetObjectItem(orden, "valida")), texto(orden, "id"));
}

static const char *orden_actualizar(const cJSON *orden)
{
    if (strcmp(texto(orden, "perfil"), PERFIL_NOMBRE) != 0) return "PERFIL_DISTINTO";
    double tam = numero(orden, "tam", 0);
    return tam > 0 && tam < 16e6 ? actualizacion_empezar((uint32_t)tam, texto(orden, "sha256")) : "TAMANO_INVALIDO";
}

static void manejar_orden(const char *accion, const cJSON *orden)
{
    const char *error = NULL;
    ESP_LOGI(TAG, "Orden recibida: %s", accion);
    if (strcmp(accion, "medir_ahora") == 0) {
        s_medir_ahora = true;
    } else if (strcmp(accion, "pausar") == 0) {
        s_pausado = true;
    } else if (strcmp(accion, "reanudar") == 0) {
        s_pausado = false;
    } else if (strcmp(accion, "ajustar_intervalo") == 0) {
        double seg = numero(orden, "intervalo_seg", 0);
        if (seg >= 5 && seg <= 86400) {
            s_intervalo_ms = (uint32_t)seg * 1000U;
            if (!ajustes_guardar_intervalo_seg((uint32_t)seg)) error = "FLASH";
        } else {
            error = "INTERVALO_INVALIDO";
        }
    } else if (strcmp(accion, "modo_calibracion") == 0) {
        double seg = numero(orden, "segundos", 0);
        if (seg < 0) seg = 0;
        if (seg > MAX_CALIBRACION_SEG) seg = MAX_CALIBRACION_SEG;
        s_calibrar_hasta_seg = seg > 0 ? segundos_encendido() + (uint32_t)seg : 0;
    } else if (strcmp(accion, "calibrar") == 0) {
        error = orden_calibrar(orden);
    } else if (strcmp(accion, "restaurar_calibracion") == 0) {
        error = calibracion_restaurar(texto(orden, "metrica"));
    } else if (strcmp(accion, "servidor_tailscale") == 0) {
        if (!ajustes_guardar_ip_tailscale(texto(orden, "ip"))) error = "IP_INVALIDA"; // Rige al reiniciar.
    } else if (strcmp(accion, "actualizar") == 0) {
        error = orden_actualizar(orden);
    } else if (strcmp(accion, "subir_sonda") == 0) {
        ESP_LOGW(TAG, "Actuador aún no conectado (se implementa en Fase 6)");
    } else if (strcmp(accion, "informar_ajustes") != 0) {
        error = "ORDEN_DESCONOCIDA";
    }
    if (error) ESP_LOGW(TAG, "Orden %s rechazada: %s", accion, error);

    const char *id = texto(orden, "id_orden");
    portENTER_CRITICAL(&s_candado_respuesta);
    if (recta_id_valido(id, (int)sizeof(s_respuesta_id) - 1)) strcpy(s_respuesta_id, id);
    else s_respuesta_id[0] = '\0';
    s_respuesta_error = error;
    portEXIT_CRITICAL(&s_candado_respuesta);
    s_informar_ajustes = true;
}

static void tarea_muestreo(void *arg)
{
    (void)arg;
    int64_t proxima_ms = 0;
    while (true) {
        int64_t mono_ms = esp_timer_get_time() / 1000;

        // Calibrando, la sonda está en una solución de referencia: se mide seguido
        // y nada de eso entra a los promedios ni al historial.
        if (calibracion_restante_seg() > 0) {
            lectura_sensor_t muestra;
            sensor_leer(&muestra);
            xQueueOverwrite(s_cola_calibracion, &muestra);
            proxima_ms = 0;
            int64_t gastado = esp_timer_get_time() / 1000 - mono_ms;
            vTaskDelay(pdMS_TO_TICKS(gastado < PASO_CALIBRACION_MS - 200 ? PASO_CALIBRACION_MS - gastado : 200));
            continue;
        }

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

static void publicar_ajustes(char *buf, size_t tam)
{
    char id[24];
    portENTER_CRITICAL(&s_candado_respuesta);
    strcpy(id, s_respuesta_id);
    const char *error = s_respuesta_error;
    portEXIT_CRITICAL(&s_candado_respuesta);

    int p = snprintf(buf, tam,
        "{\"version\":2,\"perfil\":\"%s\",\"firmware\":\"%s\",\"intervalo_seg\":%" PRIu32 ",\"calibrando_seg\":%" PRIu32
        ",\"respuesta\":{\"id\":\"%s\",\"error\":%s%s%s},\"calibraciones\":",
        PERFIL_NOMBRE, PERFIL_VERSION_FW, s_intervalo_ms / 1000U, calibracion_restante_seg(),
        id, error ? "\"" : "", error ? error : "null", error ? "\"" : "");
    if (p <= 0 || (size_t)p >= tam) return;
    int n = calibracion_json(buf + p, tam - (size_t)p);
    if (n < 0 || (size_t)(p + n) + 2 > tam) {
        ESP_LOGE(TAG, "Los ajustes no caben en el mensaje");
        return;
    }
    strcpy(buf + p + n, "}");
    cliente_mqtt_publicar(CANAL_AJUSTES, buf, 1, 1);
}

static void publicar_muestra(char *buf, size_t tam, const lectura_sensor_t *m)
{
    static uint32_t numero_muestra = 0;
    int p = snprintf(buf, tam, "{\"version\":2,\"arranque\":\"%s\",\"muestra\":%" PRIu32 ",\"restan_seg\":%" PRIu32 ",\"mediciones\":{",
                     s_arranque_hex, ++numero_muestra, calibracion_restante_seg());
    for (size_t i = 0; i < s_num_metricas && i < m->cantidad && p > 0 && (size_t)p < tam; i++) {
        const medicion_t *x = &m->mediciones[i];
        p += snprintf(buf + p, tam - (size_t)p, "%s\"%s\":{\"crudo\":", i ? "," : "", s_metricas[i].nombre);
        if ((size_t)p >= tam) return;
        p += x->tiene_crudo ? snprintf(buf + p, tam - (size_t)p, "%.4f,\"valor\":%.4f", x->crudo, x->valor)
                            : snprintf(buf + p, tam - (size_t)p, "null,\"valor\":null");
        if ((size_t)p >= tam) return;
        p += snprintf(buf + p, tam - (size_t)p, ",\"error\":%s%s%s}",
                      x->error ? "\"" : "", x->error ? x->error : "null", x->error ? "\"" : "");
    }
    if (p <= 0 || (size_t)p + 3 > tam) return;
    strcpy(buf + p, "}}");
    cliente_mqtt_publicar(CANAL_VIVO, buf, 0, 0);
}

static void tarea_red(void *arg)
{
    (void)arg;
    bool mqtt_iniciado = false;
    int64_t proximo_envio_hora_ms = 0;
    static char json_buf[1536];
    char fecha_iso[32];
    char id_calibracion[24] = PERFIL_ID_CALIBRACION;
    char uri_tailscale[40];
    bool estaba_conectado = false;
    selector_broker_t selector;
    selector_broker_iniciar(&selector);
#if USAR_TAILSCALE
    char ip_ts[16];
    ajustes_ip_tailscale(ip_ts, sizeof(ip_ts), CRED_TS_SERVIDOR_IP);
    snprintf(uri_tailscale, sizeof(uri_tailscale), "mqtt://%s:1883", ip_ts);
    char nombre_ts[48];
    if (CRED_TS_NOMBRE[0]) {
        snprintf(nombre_ts, sizeof(nombre_ts), "%s", CRED_TS_NOMBRE);
    } else {
        snprintf(nombre_ts, sizeof(nombre_ts), "microalgas-%s", s_mac_hex);
    }
#else
    uri_tailscale[0] = '\0';
#endif

    while (true) {
        red_wifi_mantener();
        if (!red_wifi_conectada()) {
            selector_broker_pausar(&selector);
        } else {
#if USAR_TAILSCALE
            red_tailscale_mantener(ip_ts, CRED_TS_AUTH_KEY, nombre_ts);
#endif
            calibracion_id(id_calibracion, sizeof(id_calibracion), PERFIL_ID_CALIBRACION);
            cliente_mqtt_poner_calibracion(id_calibracion);
            if (!mqtt_iniciado) {
                mqtt_iniciado = cliente_mqtt_iniciar(
                    CRED_MQTT_URI, CRED_MQTT_USUARIO, CRED_MQTT_CLAVE,
                    CRED_PUNTO_GATEWAY, s_mac_hex,
                    PERFIL_VERSION_FW, id_calibracion,
                    manejar_orden
                );
            } else if (selector_broker_evaluar(&selector, esp_timer_get_time() / 1000,
                                               cliente_mqtt_conectado(), red_tailscale_listo())) {
                bool por_tailscale = (selector.ruta == BROKER_TAILSCALE);
                ESP_LOGW(TAG, "Sin broker; probando por %s", por_tailscale ? "Tailscale" : "red local");
                cliente_mqtt_cambiar_uri(por_tailscale ? uri_tailscale : CRED_MQTT_URI);
            }
        }

        bool conectado = cliente_mqtt_conectado();
        actualizacion_mantener(esp_timer_get_time() / 1000, conectado);
        if (conectado && !estaba_conectado) s_informar_ajustes = true;
        estaba_conectado = conectado;

        if (conectado) {
            // 0. Ajustes vigentes (al conectar o tras una orden) y muestras de calibración.
            if (s_informar_ajustes) {
                s_informar_ajustes = false;
                publicar_ajustes(json_buf, sizeof(json_buf));
            }
            lectura_sensor_t muestra;
            if (xQueueReceive(s_cola_calibracion, &muestra, 0) == pdPASS) {
                publicar_muestra(json_buf, sizeof(json_buf), &muestra);
            }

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
                    PERFIL_VERSION_FW, id_calibracion,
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
                        PERFIL_ESTADO_SONDA_DEFECTO,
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
    ESP_LOGI(TAG, "Microalgas v2 — perfil: %s (fw %s) %s", PERFIL_NOMBRE, PERFIL_VERSION_FW, MARCA_FIRMWARE);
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
    // Después del Wi-Fi, que es quien deja lista la NVS principal.
    calibracion_iniciar(s_metricas, s_num_metricas);
    s_intervalo_ms = ajustes_intervalo_seg(INTERVALO_MUESTREO_MS / 1000U) * 1000U;
    actualizacion_iniciar();
    if (!cola_horas_iniciar(s_num_metricas, s_mac_hex, s_arranque_id)) {
        ESP_LOGE(TAG, "Cola en flash no disponible; solo se enviará en vivo");
    }

    s_cola_viva = xQueueCreate(1, sizeof(lectura_sensor_t));
    s_cola_calibracion = xQueueCreate(1, sizeof(lectura_sensor_t));
    if (!s_cola_viva || !s_cola_calibracion) {
        ESP_LOGE(TAG, "Sin memoria para cola viva");
        return;
    }

    xTaskCreate(tarea_muestreo, "muestreo", 4096, NULL, 4, NULL);
    xTaskCreate(tarea_red, "red_mqtt", 6144, NULL, 3, NULL);
}
