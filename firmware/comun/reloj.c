/**
 * @file reloj.c
 * @brief Convierte el contador monotónico del ESP32 a hora UTC tras sincronizar.
 */
#include "reloj.h"

#include <stdio.h>
#include <time.h>

#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"

// 14-nov-2023 en milisegundos: rechaza fechas obviamente inválidas.
#define EPOCA_MINIMA_MS INT64_C(1700000000000)

static SemaphoreHandle_t s_candado = NULL;
static int64_t s_desfase_ms = 0;

void reloj_iniciar(void)
{
    if (!s_candado) {
        s_candado = xSemaphoreCreateMutex();
    }
}

void reloj_sincronizar(int64_t epoca_ms)
{
    if (!s_candado || epoca_ms < EPOCA_MINIMA_MS) return;
    int64_t mono_ms = esp_timer_get_time() / 1000;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    // Ajusta el desfase siempre que la diferencia sea grande o aún no esté sincronizado.
    int64_t nuevo = epoca_ms - mono_ms;
    if (s_desfase_ms == 0) {
        s_desfase_ms = nuevo;
    } else {
        int64_t diff = nuevo - s_desfase_ms;
        if (diff > 10000 || diff < -10000) s_desfase_ms = nuevo;
    }
    xSemaphoreGive(s_candado);
}

bool reloj_confiable(void)
{
    if (!s_candado) return false;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    bool listo = (s_desfase_ms != 0);
    xSemaphoreGive(s_candado);
    return listo;
}

int64_t reloj_ahora_ms(void)
{
    int64_t mono_ms = esp_timer_get_time() / 1000;
    if (!s_candado) return mono_ms;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    int64_t desfase = s_desfase_ms;
    xSemaphoreGive(s_candado);
    return desfase ? (mono_ms + desfase) : mono_ms;
}

void reloj_a_iso_utc(int64_t epoca_ms, char salida[32])
{
    time_t seg = (time_t)(epoca_ms / 1000);
    int64_t resto = epoca_ms % 1000;
    if (resto < 0) resto += 1000;
    struct tm utc;
    gmtime_r(&seg, &utc);
    snprintf(salida, 32, "%04u-%02u-%02uT%02u:%02u:%02u.%03uZ",
             (unsigned)((utc.tm_year + 1900) % 10000),
             (unsigned)((utc.tm_mon + 1) % 13),
             (unsigned)(utc.tm_mday % 32),
             (unsigned)(utc.tm_hour % 24),
             (unsigned)(utc.tm_min % 60),
             (unsigned)(utc.tm_sec % 60),
             (unsigned)resto);
}
