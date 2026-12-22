/**
 * @file red_tailscale.c
 * @brief Envoltorio de MicroLink. Nunca imprime la clave de Tailscale.
 */
#include "red_tailscale.h"

#include "sdkconfig.h"

#if CONFIG_IDF_TARGET_ESP32S3

#if !CONFIG_SPIRAM
#error "Falta la configuración del S3 (PSRAM). Borra el sdkconfig de la carpeta build y recompila."
#endif

#include <stdint.h>

#include "esp_log.h"
#include "esp_timer.h"
#include "microlink.h"

#define REINTENTO_INICIO_MS INT64_C(30000)

static const char *TAG = "TAILSCALE";
static microlink_t *s_ml = NULL;
static bool s_iniciado = false;
static bool s_enlace_mostrado = false;
static int64_t s_proximo_intento_ms = 0;

void red_tailscale_mantener(const char *ip_servidor, const char *auth_key, const char *nombre)
{
    if (!ip_servidor || !ip_servidor[0]) return;

    if (!s_iniciado) {
        int64_t ahora_ms = esp_timer_get_time() / 1000;
        if (ahora_ms < s_proximo_intento_ms) return;
        s_proximo_intento_ms = ahora_ms + REINTENTO_INICIO_MS;

        if (!s_ml) {
            microlink_config_t cfg = {
                .auth_key = (auth_key && auth_key[0]) ? auth_key : NULL,
                .device_name = nombre,
                .enable_derp = true,
                .enable_stun = true,
                .enable_disco = true,
                .max_peers = 8,
                .priority_peer_ip = microlink_parse_ip(ip_servidor),
            };
            s_ml = microlink_init(&cfg);
        }
        if (s_ml && microlink_start(s_ml) == ESP_OK) {
            s_iniciado = true;
            ESP_LOGI(TAG, "Túnel en marcha hacia %s", ip_servidor);
        } else {
            ESP_LOGE(TAG, "No se pudo iniciar; la red local sigue funcionando");
        }
        return;
    }

    if (!s_enlace_mostrado && microlink_get_state(s_ml) == ML_STATE_NEEDS_LOGIN) {
        char url[MICROLINK_AUTH_URL_MAX] = {0};
        if (microlink_get_auth_url(s_ml, url, sizeof(url)) == ESP_OK && url[0]) {
            ESP_LOGW(TAG, "Autoriza este nodo en Tailscale: %s", url);
            s_enlace_mostrado = true;
        }
    }
}

bool red_tailscale_listo(void)
{
    return s_iniciado && microlink_is_connected(s_ml);
}

#else /* ESP32 clásico: sin Tailscale */

void red_tailscale_mantener(const char *ip_servidor, const char *auth_key, const char *nombre)
{
    (void)ip_servidor;
    (void)auth_key;
    (void)nombre;
}

bool red_tailscale_listo(void)
{
    return false;
}

#endif
