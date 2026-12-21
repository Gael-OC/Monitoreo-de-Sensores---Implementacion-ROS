#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define EDGE_MAX_METRICS 7
#define EDGE_FRAME_FIELDS (10 + 4 * EDGE_MAX_METRICS)
#define EDGE_ID_SIZE 32

bool edge_queue_init(uint8_t profile, size_t metrics);
void edge_capture(const float *values, uint32_t valid_mask);
void edge_clock_sync(int64_t epoch_millis);
bool edge_clock_ready(void);
size_t edge_head(double *values);
void edge_acknowledge(const char *id);
