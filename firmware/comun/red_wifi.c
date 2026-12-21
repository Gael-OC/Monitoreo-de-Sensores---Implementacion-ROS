/**
 * @file red_wifi.c
 * @brief Gestor Wi-Fi con reconexión suave y sin exposición de credenciales.
 */
#include "red_wifi.h"

#include <stdio.h>
#include <string.h>

#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "nvs_flash.h"

static const char *TAG = "RED_WIFI";
static volatile bool s_tiene_ip = false;
static volatile bool s_asociado = false;
static int64_t s_proximo_reintento_ms = 0;

static void manejar_evento(void *arg, esp_event_base_t base, int32_t id, void *datos)
{
    (void)arg;
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
        esp_wifi_connect();
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_CONNECTED) {
        s_asociado = true;
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        const wifi_event_sta_disconnected_t *ev = datos;
        s_asociado = false;
        s_tiene_ip = false;
        s_proximo_reintento_ms = (esp_timer_get_time() / 1000) + 5000;
        ESP_LOGW(TAG, "Wi-Fi desconectado (motivo=%u); reintentando en 5 s",
                 ev ? (unsigned)ev->reason : 0);
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        const ip_event_got_ip_t *ev = datos;
        s_tiene_ip = true;
        ESP_LOGI(TAG, "IP asignada: " IPSTR, IP2STR(&ev->ip_info.ip));
    }
}

bool red_wifi_iniciar(const char *ssid, const char *clave, char mac_hex[16])
{
    esp_err_t ret = nvs_flash_init();
    if (ret == ESP_ERR_NVS_NO_FREE_PAGES || ret == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        ret = nvs_flash_init();
    }
    if (ret != ESP_OK) return false;

    uint8_t mac[6] = {0};
    if (esp_read_mac(mac, ESP_MAC_WIFI_STA) != ESP_OK) return false;
    snprintf(mac_hex, 16, "%02X%02X%02X%02X%02X%02X",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);

    if (esp_netif_init() != ESP_OK || esp_event_loop_create_default() != ESP_OK) return false;
    esp_netif_create_default_wifi_sta();

    wifi_init_config_t init_cfg = WIFI_INIT_CONFIG_DEFAULT();
    if (esp_wifi_init(&init_cfg) != ESP_OK) return false;

    esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, &manejar_evento, NULL);
    esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, &manejar_evento, NULL);

    wifi_config_t cfg = {0};
    strncpy((char *)cfg.sta.ssid, ssid, sizeof(cfg.sta.ssid) - 1);
    strncpy((char *)cfg.sta.password, clave, sizeof(cfg.sta.password) - 1);
    cfg.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
    cfg.sta.pmf_cfg.capable = false;
    cfg.sta.pmf_cfg.required = false;

    esp_wifi_set_mode(WIFI_MODE_STA);
    esp_wifi_set_config(WIFI_IF_STA, &cfg);
    // Modo 802.11b/g evita inestabilidad del driver Broadcom en Raspberry Pi.
    esp_wifi_set_protocol(WIFI_IF_STA, WIFI_PROTOCOL_11B | WIFI_PROTOCOL_11G);
    esp_wifi_set_ps(WIFI_PS_NONE);

    if (esp_wifi_start() != ESP_OK) return false;
    ESP_LOGI(TAG, "Conectando a red '%s' (MAC %s)...", ssid, mac_hex);
    return true;
}

bool red_wifi_conectada(void)
{
    return s_tiene_ip;
}

int red_wifi_rssi(void)
{
    if (!s_asociado) return 0;
    wifi_ap_record_t ap;
    if (esp_wifi_sta_get_ap_info(&ap) == ESP_OK) return ap.rssi;
    return 0;
}

void red_wifi_mantener(void)
{
    if (s_tiene_ip || s_asociado) return;
    int64_t ahora_ms = esp_timer_get_time() / 1000;
    if (s_proximo_reintento_ms > 0 && ahora_ms >= s_proximo_reintento_ms) {
        s_proximo_reintento_ms = ahora_ms + 15000;
        esp_wifi_connect();
    }
}
