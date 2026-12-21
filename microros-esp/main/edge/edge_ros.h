#pragma once

#include <rcl/rcl.h>

void edge_ros_start(rcl_node_t *node, rcl_context_t *context, rcl_allocator_t *allocator);
void edge_ros_stop(rcl_node_t *node);
void edge_ros_tick(void);
