# MicroLink (Tailscale) solo existe en la compilación para ESP32-S3.
idf_build_get_property(objetivo IDF_TARGET)
set(dependencias_objetivo "")
if(objetivo STREQUAL "esp32s3")
    set(dependencias_objetivo camm2325__microlink)
endif()

idf_component_register(
    SRCS
        "reloj.c"
        "cola_horas.c"
        "mensaje_json.c"
        "red_wifi.c"
        "cliente_mqtt.c"
        "selector_broker.c"
        "red_tailscale.c"
        "recta.c"
        "ajustes.c"
        "actualizacion.c"
    INCLUDE_DIRS
        "."
        "../perfiles"
    REQUIRES
        esp_wifi
        esp_netif
        esp_event
        esp_timer
        nvs_flash
        mqtt
        json
        app_update
        mbedtls
        ${dependencias_objetivo}
)
