/**
 * @file cola_horas.c
 * @brief Implementación de la cola horaria persistente en flash NVS.
 */
#include "cola_horas.h"

#include <inttypes.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "nvs.h"
#include "nvs_flash.h"

#define FORMATO_SEG UINT32_C(0x4D414C32) // "MAL2"
#define CADA_MUESTRAS_CHECKPOINT 5

static const char *TAG = "COLA_HORAS";
static nvs_handle_t s_nvs;
static SemaphoreHandle_t s_candado;
static uint32_t s_ordenes[COLA_RANURAS];
static uint32_t s_ultimo_orden = 0;
static uint32_t s_descartadas = 0;
static uint32_t s_arranque = 0;
static uint32_t s_secuencia = 0;
static int64_t s_bloque_activo = -1;
static unsigned s_muestras_desde_checkpoint = 0;
static size_t s_num_metricas = 0;
static char s_mac_hex[16] = {0};
static segmento_hora_t s_activo;

static void clave_ranura(size_t idx, char salida[8])
{
    snprintf(salida, 8, "q%03u", (unsigned)idx);
}

static bool leer_ranura(const char *clave, segmento_hora_t *destino)
{
    size_t tam = sizeof(*destino);
    esp_err_t err = nvs_get_blob(s_nvs, clave, destino, &tam);
    if (err == ESP_ERR_NVS_NOT_FOUND) return false;
    if (err != ESP_OK || tam != sizeof(*destino) || destino->formato != FORMATO_SEG) {
        ESP_LOGE(TAG, "Bloque ilegible en NVS (%s)", clave);
        return false;
    }
    return true;
}

static bool guardar_ranura(const char *clave, const segmento_hora_t *seg)
{
    esp_err_t err = nvs_set_blob(s_nvs, clave, seg, sizeof(*seg));
    if (err == ESP_OK) err = nvs_commit(s_nvs);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "No se pudo guardar en flash: %s", esp_err_to_name(err));
        return false;
    }
    return true;
}

static size_t ranura_mas_antigua(void)
{
    size_t mejor = COLA_RANURAS;
    for (size_t i = 0; i < COLA_RANURAS; i++) {
        if (s_ordenes[i] && (mejor == COLA_RANURAS || s_ordenes[i] < s_ordenes[mejor])) {
            mejor = i;
        }
    }
    return mejor;
}

static bool sellar_segmento(segmento_hora_t *seg)
{
    if (!seg->mascara_minutos) return true;
    if (seg->orden) {
        for (size_t i = 0; i < COLA_RANURAS; i++) {
            if (s_ordenes[i] == seg->orden) return true;
        }
    }
    size_t libre = 0;
    while (libre < COLA_RANURAS && s_ordenes[libre]) libre++;
    if (libre == COLA_RANURAS) {
        s_descartadas++;
        ESP_LOGE(TAG, "Cola llena (336 h); descartes acumulados: %" PRIu32, s_descartadas);
        nvs_set_u32(s_nvs, "descartadas", s_descartadas);
        nvs_commit(s_nvs);
        return true;
    }
    if (!seg->orden) seg->orden = ++s_ultimo_orden;
    seg->descartadas = s_descartadas;
    char clave[8];
    clave_ranura(libre, clave);
    if (!guardar_ranura(clave, seg)) return false;
    s_ordenes[libre] = seg->orden;
    return true;
}

void cola_horas_id(const segmento_hora_t *seg, char salida[COLA_ID_TAM])
{
    snprintf(salida, COLA_ID_TAM, "%s:%08" PRIX32 ":%" PRIu32,
             s_mac_hex, seg->arranque, seg->secuencia);
}

bool cola_horas_iniciar(size_t num_metricas, const char *mac_hex, uint32_t arranque)
{
    if (!num_metricas || num_metricas > MAX_MEDICIONES || !mac_hex) return false;
    esp_err_t err = nvs_flash_init_partition("cola_horas");
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGW(TAG, "Partición cola_horas requiere formateo inicial");
        err = nvs_flash_erase_partition("cola_horas");
        if (err == ESP_OK) err = nvs_flash_init_partition("cola_horas");
    }
    if (err == ESP_OK) err = nvs_open_from_partition("cola_horas", "horas", NVS_READWRITE, &s_nvs);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Cola horaria no disponible: %s", esp_err_to_name(err));
        return false;
    }

    s_num_metricas = num_metricas;
    s_arranque = arranque;
    strncpy(s_mac_hex, mac_hex, sizeof(s_mac_hex) - 1);
    nvs_get_u32(s_nvs, "descartadas", &s_descartadas);

    segmento_hora_t tmp;
    for (size_t i = 0; i < COLA_RANURAS; i++) {
        char clave[8];
        clave_ranura(i, clave);
        if (leer_ranura(clave, &tmp)) {
            s_ordenes[i] = tmp.orden;
            if (tmp.orden > s_ultimo_orden) s_ultimo_orden = tmp.orden;
        }
    }

    // Recupera el punto de guardado si hubo un reinicio en mitad de la hora.
    if (leer_ranura("activa", &tmp) && tmp.mascara_minutos) {
        bool ya_esta = false;
        for (size_t i = 0; i < COLA_RANURAS; i++) {
            if (!s_ordenes[i]) continue;
            char clave[8];
            clave_ranura(i, clave);
            segmento_hora_t q;
            if (leer_ranura(clave, &q) && q.arranque == tmp.arranque && q.secuencia == tmp.secuencia) {
                ya_esta = true;
                break;
            }
        }
        if (!ya_esta && !sellar_segmento(&tmp)) {
            s_activo = tmp;
            s_bloque_activo = -1;
        }
    }
    if (!s_activo.mascara_minutos) {
        nvs_erase_key(s_nvs, "activa");
        nvs_commit(s_nvs);
    }

    s_candado = xSemaphoreCreateMutex();
    ESP_LOGI(TAG, "Cola lista: %" PRIu32 "/%d horas pendientes (descartes: %" PRIu32 ")",
             cola_horas_pendientes(), COLA_RANURAS, s_descartadas);
    return s_candado != NULL;
}

void cola_horas_registrar(const lectura_sensor_t *lectura, int64_t ahora_ms, bool reloj_listo)
{
    if (!s_candado || !lectura) return;
    xSemaphoreTake(s_candado, portMAX_DELAY);

    uint32_t seg_totales = (uint32_t)(ahora_ms / 1000);
    uint32_t hora_utc = reloj_listo ? ((seg_totales / 3600) * 3600) : 0;
    int64_t bloque = seg_totales / 3600;

    if (bloque != s_bloque_activo || hora_utc != s_activo.hora_utc_seg) {
        if (!sellar_segmento(&s_activo)) goto salir;
        memset(&s_activo, 0, sizeof(s_activo));
        s_activo.formato = FORMATO_SEG;
        s_activo.arranque = s_arranque;
        s_activo.secuencia = ++s_secuencia;
        s_activo.hora_utc_seg = hora_utc;
        s_bloque_activo = bloque;
        s_muestras_desde_checkpoint = CADA_MUESTRAS_CHECKPOINT - 1;
    }

    uint64_t bit = UINT64_C(1) << ((seg_totales % 3600) / 60);
    if (s_activo.mascara_minutos & bit) goto salir;
    s_activo.mascara_minutos |= bit;

    for (size_t i = 0; i < s_num_metricas && i < lectura->cantidad; i++) {
        estadistico_t *st = &s_activo.stats[i];
        const medicion_t *m = &lectura->mediciones[i];
        if (!m->tiene_valor || !isfinite(m->valor)) {
            st->errores++;
            continue;
        }
        if (st->conteo == 0 || m->valor < st->minimo) st->minimo = m->valor;
        if (st->conteo == 0 || m->valor > st->maximo) st->maximo = m->valor;
        st->suma += m->valor;
        st->conteo++;
    }

    if (++s_muestras_desde_checkpoint >= CADA_MUESTRAS_CHECKPOINT) {
        if (guardar_ranura("activa", &s_activo)) {
            s_muestras_desde_checkpoint = 0;
        }
    }

salir:
    xSemaphoreGive(s_candado);
}

bool cola_horas_primero(segmento_hora_t *salida)
{
    if (!s_candado || !salida) return false;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    size_t idx = ranura_mas_antigua();
    bool ok = false;
    if (idx < COLA_RANURAS) {
        char clave[8];
        clave_ranura(idx, clave);
        ok = leer_ranura(clave, salida);
    }
    xSemaphoreGive(s_candado);
    return ok;
}

bool cola_horas_confirmar(const char *id_recibido)
{
    if (!s_candado || !id_recibido) return false;
    xSemaphoreTake(s_candado, portMAX_DELAY);
    bool liberado = false;
    size_t idx = ranura_mas_antigua();
    if (idx < COLA_RANURAS) {
        char clave[8], esperado[COLA_ID_TAM];
        segmento_hora_t seg;
        clave_ranura(idx, clave);
        if (leer_ranura(clave, &seg)) {
            cola_horas_id(&seg, esperado);
            if (strcmp(esperado, id_recibido) == 0) {
                if (nvs_erase_key(s_nvs, clave) == ESP_OK && nvs_commit(s_nvs) == ESP_OK) {
                    s_ordenes[idx] = 0;
                    liberado = true;
                } else {
                    ESP_LOGE(TAG, "No se pudo liberar segmento confirmado (%s)", clave);
                }
            }
        }
    }
    xSemaphoreGive(s_candado);
    return liberado;
}

uint32_t cola_horas_pendientes(void)
{
    uint32_t total = 0;
    for (size_t i = 0; i < COLA_RANURAS; i++) {
        if (s_ordenes[i]) total++;
    }
    return total;
}

uint32_t cola_horas_descartadas(void)
{
    return s_descartadas;
}
