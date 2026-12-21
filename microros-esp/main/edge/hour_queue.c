#include "hour_queue.h"

#include <inttypes.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "esp_log.h"
#include "esp_mac.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "nvs.h"
#include "nvs_flash.h"

#define SLOTS 336
#define FORMAT UINT32_C(0x45444731)
#define CHECKPOINT_INTERVAL 5
#define MIN_EPOCH_MS INT64_C(1700000000000)

typedef struct {
    double sum;
    float min;
    float max;
    uint32_t count;
} statistic_t;

typedef struct {
    uint32_t format;
    uint32_t order;
    uint32_t boot;
    uint32_t sequence;
    uint32_t utc_hour;
    uint32_t losses;
    uint64_t minutes;
    statistic_t stats[EDGE_MAX_METRICS];
} hour_t;

static const char *TAG = "EDGE_QUEUE";
static nvs_handle_t storage;
static SemaphoreHandle_t mutex;
static uint32_t orders[SLOTS];
static uint32_t last_order;
static uint32_t losses;
static uint32_t boot;
static uint32_t sequence;
static uint32_t mac_high, mac_low;
static int64_t utc_offset_ms;
static int64_t active_bucket = -1;
static unsigned checkpoint_samples;
static size_t metric_count;
static uint8_t sensor_profile;
static hour_t active;

static void slot_key(size_t index, char key[8])
{
    snprintf(key, 8, "q%03u", (unsigned)index);
}

static bool read_hour(const char *key, hour_t *entry)
{
    size_t size = sizeof(*entry);
    esp_err_t err = nvs_get_blob(storage, key, entry, &size);
    if (err == ESP_ERR_NVS_NOT_FOUND) return false;
    if (err != ESP_OK || size != sizeof(*entry) || entry->format != FORMAT) {
        ESP_LOGE(TAG, "Bloque de telemetría ilegible (%s)", key);
        return false;
    }
    return true;
}

static bool save_hour(const char *key, const hour_t *entry)
{
    esp_err_t err = nvs_set_blob(storage, key, entry, sizeof(*entry));
    if (err == ESP_OK) err = nvs_commit(storage);
    if (err == ESP_OK) return true;
    ESP_LOGE(TAG, "Error al guardar telemetría: %s", esp_err_to_name(err));
    return false;
}

static size_t oldest_slot(void)
{
    size_t oldest = SLOTS;
    for (size_t i = 0; i < SLOTS; i++) {
        if (orders[i] && (oldest == SLOTS || orders[i] < orders[oldest])) oldest = i;
    }
    return oldest;
}

static bool seal(hour_t *entry)
{
    if (!entry->minutes) return true;
    if (entry->order) {
        for (size_t i = 0; i < SLOTS; i++) {
            if (orders[i] == entry->order) return true;
        }
    }
    size_t slot = 0;
    while (slot < SLOTS && orders[slot]) slot++;
    if (slot == SLOTS) {
        losses++;
        ESP_LOGE(TAG, "Cola llena; hora no encolada (pérdidas: %" PRIu32 ")", losses);
        esp_err_t err = nvs_set_u32(storage, "losses", losses);
        if (err == ESP_OK) err = nvs_commit(storage);
        if (err != ESP_OK) ESP_LOGE(TAG, "Contador de pérdidas no guardado");
        return true;
    }
    if (!entry->order) entry->order = ++last_order;
    char key[8];
    slot_key(slot, key);
    entry->losses = losses;
    if (!save_hour(key, entry)) return false;
    orders[slot] = entry->order;
    return true;
}

bool edge_queue_init(uint8_t profile, size_t metrics)
{
    if (!metrics || metrics > EDGE_MAX_METRICS) return false;
    esp_err_t err = nvs_flash_init_partition("edge_queue");
    if (err == ESP_OK) err = nvs_open_from_partition("edge_queue", "hours", NVS_READWRITE, &storage);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Almacenamiento de telemetría no disponible: %s", esp_err_to_name(err));
        return false;
    }
    sensor_profile = profile;
    metric_count = metrics;
    boot = esp_random();
    nvs_get_u32(storage, "losses", &losses);
    hour_t entry;
    for (size_t i = 0; i < SLOTS; i++) {
        char key[8];
        slot_key(i, key);
        if (read_hour(key, &entry)) {
            orders[i] = entry.order;
            if (entry.order > last_order) last_order = entry.order;
        }
    }
    if (read_hour("active", &entry) && entry.minutes) {
        // La clave del resumen coincide aunque falle el borrado del checkpoint.
        size_t i = 0;
        for (; i < SLOTS; i++) {
            if (!orders[i]) continue;
            char key[8];
            slot_key(i, key);
            hour_t queued;
            if (read_hour(key, &queued) && queued.boot == entry.boot && queued.sequence == entry.sequence) break;
        }
        if (i == SLOTS && !seal(&entry)) {
            active = entry;
            active_bucket = -1;
        }
    }
    if (!active.minutes) {
        nvs_erase_key(storage, "active");
        nvs_commit(storage);
    }
    uint8_t mac[6];
    if (esp_read_mac(mac, ESP_MAC_WIFI_STA) != ESP_OK) return false;
    mac_high = ((uint32_t)mac[0] << 16) | ((uint32_t)mac[1] << 8) | mac[2];
    mac_low = ((uint32_t)mac[3] << 16) | ((uint32_t)mac[4] << 8) | mac[5];
    mutex = xSemaphoreCreateMutex();
    return mutex != NULL;
}

void edge_clock_sync(int64_t epoch_millis)
{
    if (!mutex || epoch_millis < MIN_EPOCH_MS) return;
    xSemaphoreTake(mutex, portMAX_DELAY);
    if (!utc_offset_ms) utc_offset_ms = epoch_millis - esp_timer_get_time() / 1000;
    xSemaphoreGive(mutex);
}

bool edge_clock_ready(void)
{
    if (!mutex) return true;
    xSemaphoreTake(mutex, portMAX_DELAY);
    bool ready = utc_offset_ms != 0;
    xSemaphoreGive(mutex);
    return ready;
}

void edge_capture(const float *values, uint32_t valid_mask)
{
    if (!mutex) return;
    xSemaphoreTake(mutex, portMAX_DELAY);
    uint32_t seconds = (uint32_t)((esp_timer_get_time() / 1000 + utc_offset_ms) / 1000);
    uint32_t hour = (seconds / 3600) * 3600;
    uint32_t utc_hour = utc_offset_ms ? hour : 0;
    int64_t bucket = seconds / 3600;
    if (bucket != active_bucket || utc_hour != active.utc_hour) {
        if (!seal(&active)) goto done;
        active = (hour_t){.format = FORMAT, .boot = boot, .sequence = ++sequence, .utc_hour = utc_hour};
        active_bucket = bucket;
        checkpoint_samples = CHECKPOINT_INTERVAL - 1;
    }
    uint64_t bit = UINT64_C(1) << ((seconds % 3600) / 60);
    if (active.minutes & bit) goto done;
    active.minutes |= bit;
    for (size_t i = 0; i < metric_count; i++) {
        if (!(valid_mask & (1U << i)) || !isfinite(values[i])) continue;
        statistic_t *s = &active.stats[i];
        if (!s->count || values[i] < s->min) s->min = values[i];
        if (!s->count || values[i] > s->max) s->max = values[i];
        s->sum += values[i];
        s->count++;
    }
    if (++checkpoint_samples >= CHECKPOINT_INTERVAL && save_hour("active", &active)) {
        checkpoint_samples = 0;
    }
done:
    xSemaphoreGive(mutex);
}

size_t edge_head(double *values)
{
    if (!mutex) return 0;
    xSemaphoreTake(mutex, portMAX_DELAY);
    size_t slot = oldest_slot();
    size_t fields = 0;
    if (slot < SLOTS) {
        char key[8];
        hour_t entry;
        slot_key(slot, key);
        if (read_hour(key, &entry)) {
            const double header[] = {1, sensor_profile, mac_high, mac_low, entry.boot, entry.sequence,
                                     entry.utc_hour, (uint32_t)entry.minutes, entry.minutes >> 32, entry.losses};
            memcpy(values, header, sizeof(header));
            fields = 10;
            for (size_t i = 0; i < metric_count; i++) {
                const statistic_t *stat = &entry.stats[i];
                values[fields++] = stat->sum;
                values[fields++] = stat->min;
                values[fields++] = stat->max;
                values[fields++] = stat->count;
            }
        }
    }
    xSemaphoreGive(mutex);
    return fields;
}

void edge_acknowledge(const char *id)
{
    if (!mutex) return;
    xSemaphoreTake(mutex, portMAX_DELAY);
    size_t slot = oldest_slot();
    if (slot < SLOTS) {
        char key[8], expected[EDGE_ID_SIZE];
        hour_t entry;
        slot_key(slot, key);
        if (read_hour(key, &entry)) {
            snprintf(expected, sizeof(expected), "%06" PRIX32 "%06" PRIX32 ":%08" PRIX32 ":%08" PRIX32,
                     mac_high, mac_low, entry.boot, entry.sequence);
            if (strcmp(expected, id) == 0) {
                esp_err_t err = nvs_erase_key(storage, key);
                if (err == ESP_OK) err = nvs_commit(storage);
                if (err == ESP_OK) orders[slot] = 0;
                else ESP_LOGE(TAG, "No se pudo liberar hora confirmada: %s", esp_err_to_name(err));
            }
        }
    }
    xSemaphoreGive(mutex);
}
