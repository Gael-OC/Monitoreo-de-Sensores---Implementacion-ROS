/** Adquisición analógica independiente de la red y de la sesión micro-ROS. */
#include <math.h>
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "rcl/rcl.h"
#include "edge_ros.h"
#include "hour_queue.h"
#include "../include/config.h"
#include "../include/sensor_manager.h"
#include "../include/ros_publisher.h"
#include "../include/network_manager.h"
#include "../include/motor_controller.h"

static const char *TAG = "MAIN";
static QueueHandle_t live;

static void sample_task(void *arg)
{
    TickType_t wake = xTaskGetTickCount();
    while (true) {
        sensor_data_t frame = {
            .temperature = sensor_read_temperature(),
            .ph = sensor_read_ph(),
            .voltage_raw_ph = sensor_read_ph_voltage_raw(),
        };
        float values[] = {frame.temperature, frame.ph};
        edge_capture(values, 3);
        // El contrato ROS v1 exige tres números finitos.
        if (isfinite(frame.temperature) && isfinite(frame.ph) && isfinite(frame.voltage_raw_ph)) {
            xQueueOverwrite(live, &frame);
        }
        vTaskDelayUntil(&wake, pdMS_TO_TICKS(PUBLISH_INTERVAL_MS));
    }
}

static void communication_task(void *arg)
{
    if (!network_manager_init()) {
        ESP_LOGE(TAG, "Wi-Fi no inicializado; la adquisición sigue en flash");
        vTaskDelete(NULL);
        return;
    }
    network_manager_start_monitor();
    while (!ros_publisher_init()) vTaskDelay(pdMS_TO_TICKS(ROS_AGENT_REINIT_DELAY_MS));

    TickType_t last_ping = xTaskGetTickCount();
    bool connected = true;
    while (true) {
        TickType_t now = xTaskGetTickCount();
        if (now - last_ping >= pdMS_TO_TICKS(ROS_AGENT_PING_INTERVAL_MS)) {
            connected = ros_agent_check_and_reconnect();
            last_ping = xTaskGetTickCount();
        }
        if (connected) {
            ros_executor_spin_some(RCL_MS_TO_NS(10));
            edge_ros_tick();
            sensor_data_t frame;
            if (xQueueReceive(live, &frame, 0) == pdPASS) ros_publisher_publish(&frame);
        } else {
            // La lectura histórica viaja con su hora, nunca como una lectura en vivo nueva.
            xQueueReset(live);
        }
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}

void app_main(void)
{
    if (!sensor_manager_init()) return;
    if (!motor_controller_init()) ESP_LOGW(TAG, "Controlador de motor no disponible");
    if (!edge_queue_init(1, 2)) ESP_LOGE(TAG, "Respaldo de horas deshabilitado");
    live = xQueueCreate(1, sizeof(sensor_data_t));
    if (!live || xTaskCreate(sample_task, "sensor", 4096, NULL, 4, NULL) != pdPASS) {
        ESP_LOGE(TAG, "No se pudo iniciar la adquisición");
        return;
    }
    if (xTaskCreatePinnedToCore(communication_task, "micro_ros_task", MICRO_ROS_STACK_SIZE,
                               NULL, MICRO_ROS_PRIORITY, NULL, MICRO_ROS_CORE) != pdPASS) {
        ESP_LOGE(TAG, "No se pudo iniciar la comunicación; la adquisición sigue en flash");
    }
}
