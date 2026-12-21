#include "edge_ros.h"
#include "hour_queue.h"

#include "esp_log.h"
#include "esp_timer.h"
#include <rcl/error_handling.h>
#include <rclc/rclc.h>
#include <rclc/executor.h>
#include <rmw_microros/rmw_microros.h>
#include <std_msgs/msg/float64_multi_array.h>
#include <std_msgs/msg/string.h>

static const char *TAG = "EDGE_ROS";
static rcl_publisher_t publisher;
static rcl_subscription_t subscription;
static rclc_executor_t executor;
static bool publisher_ready, subscription_ready, executor_ready, ready;
static double data[EDGE_FRAME_FIELDS];
static char ack[EDGE_ID_SIZE];
static std_msgs__msg__Float64MultiArray message;
static std_msgs__msg__String response;
static int64_t next_publish_ms, next_sync_ms;

static void received(const void *data)
{
    const std_msgs__msg__String *msg = data;
    if (msg->data.size == 30 && msg->data.data[msg->data.size] == '\0') {
        edge_acknowledge(msg->data.data);
    }
}

void edge_ros_stop(rcl_node_t *node)
{
    ready = false;
    if (executor_ready) rclc_executor_fini(&executor);
    if (subscription_ready) rcl_subscription_fini(&subscription, node);
    if (publisher_ready) rcl_publisher_fini(&publisher, node);
    executor_ready = subscription_ready = publisher_ready = false;
}

void edge_ros_start(rcl_node_t *node, rcl_context_t *context, rcl_allocator_t *allocator)
{
    publisher = rcl_get_zero_initialized_publisher();
    subscription = rcl_get_zero_initialized_subscription();
    executor = rclc_executor_get_zero_initialized_executor();
    if (rclc_publisher_init_default(&publisher, node,
            ROSIDL_GET_MSG_TYPE_SUPPORT(std_msgs, msg, Float64MultiArray), "/sensor_hour_v1") != RCL_RET_OK) goto failed;
    publisher_ready = true;
    if (rclc_subscription_init_default(&subscription, node,
            ROSIDL_GET_MSG_TYPE_SUPPORT(std_msgs, msg, String), "/sensor_hour_ack_v1") != RCL_RET_OK) goto failed;
    subscription_ready = true;
    response.data.data = ack;
    response.data.capacity = sizeof(ack);
    response.data.size = 0;
    if (rclc_executor_init(&executor, context, 1, allocator) != RCL_RET_OK) goto failed;
    executor_ready = true;
    if (rclc_executor_add_subscription(&executor, &subscription, &response, received, ON_NEW_DATA) != RCL_RET_OK) goto failed;
    message.data.data = data;
    message.data.capacity = EDGE_FRAME_FIELDS;
    next_publish_ms = next_sync_ms = 0;
    ready = true;
    return;
failed:
    ESP_LOGW(TAG, "Cola ROS no disponible; las horas siguen en flash");
    edge_ros_stop(node);
    rcl_reset_error();
}

void edge_ros_tick(void)
{
    if (!ready) return;
    rclc_executor_spin_some(&executor, 0);
    const int64_t now = esp_timer_get_time() / 1000;
    if (now >= next_sync_ms && !edge_clock_ready()) {
        next_sync_ms = now + 15000;
        if (rmw_uros_sync_session(200) == RMW_RET_OK) edge_clock_sync(rmw_uros_epoch_millis());
    }
    if (now < next_publish_ms) return;
    next_publish_ms = now + 2000;
    message.data.size = edge_head(data);
    if (message.data.size && rcl_publish(&publisher, &message, NULL) != RCL_RET_OK) {
        rcl_reset_error();
    }
}
