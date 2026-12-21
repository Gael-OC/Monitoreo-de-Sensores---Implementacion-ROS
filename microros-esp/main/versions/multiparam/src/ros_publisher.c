/**
 * @file ros_publisher.c
 * @brief Publicador micro-ROS del nodo multiparámetro (solo publica; sin motor)
 *
 * Misma estrategia de resiliencia que la versión wifi: espera al Agente antes
 * del handshake, ping periódico y recreación de entidades si la sesión se pierde.
 */

#include "../include/ros_publisher.h"
#include "edge_ros.h"
#include "../include/config.h"
// Se reutiliza la capa WiFi del Tótem 02 (versions/wifi).
#include "../../wifi/include/network_manager.h"

#include <stdio.h>
#include <string.h>

#include "esp_log.h"
#include "esp_system.h"
#include "esp_mac.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include <rcl/rcl.h>
#include <rcl/error_handling.h>
#include <rclc/rclc.h>
#include <std_msgs/msg/float32_multi_array.h>
#include <rmw_microros/rmw_microros.h>

static const char *TAG = "ROS_MULTI";

#define RCSOFTCHECK(fn) { \
    rcl_ret_t temp_rc = fn; \
    if (temp_rc != RCL_RET_OK) { \
        ESP_LOGW(TAG, "RCSOFTCHECK falló en línea %d: %d", __LINE__, (int)temp_rc); \
    } \
}

static rclc_support_t support;
static rcl_allocator_t allocator;
static rcl_node_t node;
static rcl_publisher_t publisher;
static std_msgs__msg__Float32MultiArray msg;

static float data_array[MULTIPARAM_FIELDS];
static uint8_t mac_address[6] = {0};
static bool initialized = false;

static char s_agent_ip[64]  = {0};
static char s_agent_port[8] = {0};

static void load_mac(void)
{
    if (mac_address[0] == 0 && mac_address[1] == 0) {
        esp_read_mac(mac_address, ESP_MAC_WIFI_STA);
    }
}

static void ros_entities_destroy(void)
{
    ESP_LOGI(TAG, "[Resilience] Destruyendo entidades ROS...");
    edge_ros_stop(&node);
    RCSOFTCHECK(rcl_publisher_fini(&publisher, &node));
    RCSOFTCHECK(rcl_node_fini(&node));
    RCSOFTCHECK(rclc_support_fini(&support));
    initialized = false;
}

static bool ros_entities_create(void)
{
    ESP_LOGI(TAG, "[Resilience] Creando entidades ROS. HEAP libre: %lu",
             (unsigned long)esp_get_free_heap_size());

    rcl_init_options_t init_options = rcl_get_zero_initialized_init_options();
    if (rcl_init_options_init(&init_options, allocator) != RCL_RET_OK) {
        ESP_LOGE(TAG, "rcl_init_options_init falló");
        return false;
    }
    rmw_init_options_t *rmw_options = rcl_init_options_get_rmw_init_options(&init_options);
    if (rmw_uros_options_set_udp_address(s_agent_ip, s_agent_port, rmw_options) != RCL_RET_OK) {
        ESP_LOGE(TAG, "Configuración UDP del Agente falló");
        rcl_init_options_fini(&init_options);
        return false;
    }
    rcl_ret_t rc = rclc_support_init_with_options(&support, 0, NULL, &init_options, &allocator);
    rcl_init_options_fini(&init_options);
    if (rc != RCL_RET_OK) {
        ESP_LOGE(TAG, "rclc_support_init_with_options falló: %d", (int)rc);
        RCSOFTCHECK(rclc_support_fini(&support));
        return false;
    }

    // El agente puede tardar en crear el DataWriter con varios ESP32 a la vez.
    rmw_uros_set_context_entity_creation_session_timeout(
        rcl_context_get_rmw_context(&support.context), 10000);

    load_mac();
    char node_name[32];
    snprintf(node_name, sizeof(node_name), "esp32_%02X%02X%02X",
             mac_address[3], mac_address[4], mac_address[5]);
    rc = rclc_node_init_default(&node, node_name, "", &support);
    if (rc != RCL_RET_OK) {
        ESP_LOGE(TAG, "rclc_node_init_default falló: %d", (int)rc);
        goto fail;
    }

    rc = rclc_publisher_init_default(
        &publisher, &node,
        ROSIDL_GET_MSG_TYPE_SUPPORT(std_msgs, msg, Float32MultiArray),
        TOPIC_MULTIPARAM);
    if (rc != RCL_RET_OK) {
        ESP_LOGE(TAG, "rclc_publisher_init_default falló: %d", (int)rc);
        goto fail;
    }

    msg.data.data     = data_array;
    msg.data.size     = MULTIPARAM_FIELDS;
    msg.data.capacity = MULTIPARAM_FIELDS;
    msg.layout.dim.data     = NULL;
    msg.layout.dim.size     = 0;
    msg.layout.dim.capacity = 0;
    msg.layout.data_offset  = 0;

    edge_ros_start(&node, &support.context, &allocator);
    initialized = true;
    ESP_LOGI(TAG, "Nodo '%s' publicando en /%s", node_name, TOPIC_MULTIPARAM);
    return true;

fail:
    ros_entities_destroy();
    rcl_reset_error();
    return false;
}

/** Ping al Agente con opciones frescas (evita punteros obsoletos tras un fini). */
static bool agent_ping_once(void)
{
    bool alive = false;
    rcl_init_options_t opts = rcl_get_zero_initialized_init_options();
    if (rcl_init_options_init(&opts, allocator) == RCL_RET_OK) {
        rmw_init_options_t *rmw = rcl_init_options_get_rmw_init_options(&opts);
        if (rmw_uros_options_set_udp_address(s_agent_ip, s_agent_port, rmw) == RCL_RET_OK) {
            alive = (rmw_uros_ping_agent_options((int)ROS_AGENT_PING_TIMEOUT_MS, 1, rmw)
                     == RMW_RET_OK);
        }
        rcl_init_options_fini(&opts);
    }
    return alive;
}

bool ros_publisher_init(void)
{
    allocator = rcl_get_default_allocator();
    strncpy(s_agent_ip,   CONFIG_MICRO_ROS_AGENT_IP,   sizeof(s_agent_ip)   - 1);
    strncpy(s_agent_port, CONFIG_MICRO_ROS_AGENT_PORT, sizeof(s_agent_port) - 1);

    ESP_LOGI(TAG, "Esperando al Agente en %s:%s ...", s_agent_ip, s_agent_port);
    while (!agent_ping_once()) {
        ESP_LOGW(TAG, "Agente no disponible. Reintentando en %u ms...",
                 (unsigned)ROS_AGENT_REINIT_DELAY_MS);
        vTaskDelay(pdMS_TO_TICKS(ROS_AGENT_REINIT_DELAY_MS));
    }
    ESP_LOGI(TAG, "Agente disponible. Iniciando handshake XRCE-DDS...");

    // El ahorro de energía WiFi agrega latencia UDP que rompe el handshake.
    esp_wifi_set_ps(WIFI_PS_NONE);
    vTaskDelay(pdMS_TO_TICKS(1000));

    // El primer intento suele fallar por una sesión vieja del mismo client_key.
    for (int attempt = 1; attempt <= 3; attempt++) {
        if (ros_entities_create()) {
            return true;
        }
        ESP_LOGW(TAG, "Fallo al crear entidades (intento %d/3)", attempt);
        vTaskDelay(pdMS_TO_TICKS(ROS_AGENT_REINIT_DELAY_MS));
    }
    return false;
}

bool ros_publisher_publish(const multiparam_data_t *d)
{
    if (!initialized || d == NULL) {
        return false;
    }
    load_mac();
    data_array[0] = d->temperature;
    data_array[1] = d->ph;
    data_array[2] = d->tds_ppm;
    data_array[3] = d->orp_mv;
    data_array[4] = d->salinity_ppt;
    data_array[5] = d->sg;
    data_array[6] = d->ec_us;
    // MAC en dos mitades de 24 bits: un float32 las representa sin pérdida.
    data_array[7] = (float)(((uint32_t)mac_address[0] << 16) | (mac_address[1] << 8) | mac_address[2]);
    data_array[8] = (float)(((uint32_t)mac_address[3] << 16) | (mac_address[4] << 8) | mac_address[5]);

    RCSOFTCHECK(rcl_publish(&publisher, &msg, NULL));
    ESP_LOGI(TAG, "Publicado: T=%.1f°C pH=%.2f TDS=%.0f ORP=%.0f Sal=%.1f SG=%.3f EC=%.0f",
             d->temperature, d->ph, d->tds_ppm, d->orp_mv, d->salinity_ppt, d->sg, d->ec_us);
    return true;
}

void ros_publisher_deinit(void)
{
    if (initialized) {
        ros_entities_destroy();
    }
}

bool ros_agent_check_and_reconnect(void)
{
    if (!network_manager_is_connected()) {
        ESP_LOGW(TAG, "[Resilience] WiFi sin IP; posponiendo ping/hot-reload.");
        return false;
    }

    if (initialized) {
        for (int attempt = 1; attempt <= ROS_AGENT_MAX_RETRIES; attempt++) {
            if (agent_ping_once()) {
                return true;
            }
            ESP_LOGW(TAG, "[Resilience] Ping fallido (%d/%d)", attempt, ROS_AGENT_MAX_RETRIES);
            vTaskDelay(pdMS_TO_TICKS(ROS_AGENT_RETRY_DELAY_MS));
        }
        ESP_LOGW(TAG, "[Resilience] Sesión perdida. Recreando entidades...");
        ros_entities_destroy();
    }

    vTaskDelay(pdMS_TO_TICKS(ROS_AGENT_REINIT_DELAY_MS));
    if (!ros_entities_create()) {
        ESP_LOGE(TAG, "[Resilience] Hot-reload falló; se reintentará.");
        return false;
    }
    ESP_LOGI(TAG, "[Resilience] Sistema ROS operativo.");
    return true;
}
