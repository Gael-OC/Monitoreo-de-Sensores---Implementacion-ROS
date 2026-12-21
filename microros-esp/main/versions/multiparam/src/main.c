/** Adquisición RS485 independiente de la red y de la sesión micro-ROS. */
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "edge_ros.h"
#include "hour_queue.h"
#include "../include/config.h"
#include "../include/modbus_sensor.h"
#include "../include/ros_publisher.h"
#include "../../wifi/include/network_manager.h"

static const char *TAG = "MAIN";
static QueueHandle_t live;

static void sample_task(void *arg)
{
    TickType_t wake = xTaskGetTickCount();
    while (true) {
        multiparam_data_t frame;
        if (modbus_sensor_read(&frame)) {
            const float values[] = {frame.temperature, frame.ph, frame.tds_ppm, frame.orp_mv,
                                    frame.salinity_ppt, frame.sg, frame.ec_us};
            edge_capture(values, 0x7f);
            xQueueOverwrite(live, &frame);
        } else {
            edge_capture(NULL, 0);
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
            edge_ros_tick();
            multiparam_data_t frame;
            if (xQueueReceive(live, &frame, 0) == pdPASS) ros_publisher_publish(&frame);
        } else {
            xQueueReset(live);
        }
        vTaskDelay(pdMS_TO_TICKS(100));
    }
}

void app_main(void)
{
    if (!modbus_sensor_init()) return;
    if (!edge_queue_init(2, 7)) ESP_LOGE(TAG, "Respaldo de horas deshabilitado");
    live = xQueueCreate(1, sizeof(multiparam_data_t));
    if (!live || xTaskCreate(sample_task, "sensor", 4096, NULL, 4, NULL) != pdPASS) {
        ESP_LOGE(TAG, "No se pudo iniciar la adquisición");
        return;
    }
    if (xTaskCreatePinnedToCore(communication_task, "micro_ros_task", MICRO_ROS_STACK_SIZE,
                               NULL, MICRO_ROS_PRIORITY, NULL, MICRO_ROS_CORE) != pdPASS) {
        ESP_LOGE(TAG, "No se pudo iniciar la comunicación; la adquisición sigue en flash");
    }
}
