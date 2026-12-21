/**
 * @file mensaje_json.c
 * @brief Construye mensajes JSON v2 compatibles con servidor/modelo.py.
 */
#include "mensaje_json.h"

#include <inttypes.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>

static int anexar(char *buf, size_t tam, int pos, const char *fmt, ...)
{
    if (pos < 0 || (size_t)pos >= tam) return -1;
    va_list args;
    va_start(args, fmt);
    int escrito = vsnprintf(buf + pos, tam - (size_t)pos, fmt, args);
    va_end(args);
    if (escrito < 0 || (size_t)(pos + escrito) >= tam) return -1;
    return pos + escrito;
}

int json_armar_lectura(
    char *buf, size_t tam,
    const char *mac_hex, const char *tipo, const char *arranque_hex, uint32_t secuencia,
    const char *medido_iso_o_null, bool reloj_listo,
    const char *contexto, const char *firmware, const char *calibracion,
    const metrica_meta_t *meta, size_t num_metricas, const lectura_sensor_t *lectura,
    int rssi_dbm, uint32_t cola_pendiente, uint32_t horas_descartadas
)
{
    int p = anexar(buf, tam, 0,
        "{\"version\":2,\"nodo\":\"%s\",\"tipo\":\"%s\",\"arranque\":\"%s\",\"secuencia\":%" PRIu32,
        mac_hex, tipo, arranque_hex, secuencia);
    if (medido_iso_o_null && reloj_listo) {
        p = anexar(buf, tam, p, ",\"medido_en\":\"%s\",\"reloj_confiable\":true", medido_iso_o_null);
    } else {
        p = anexar(buf, tam, p, ",\"medido_en\":null,\"reloj_confiable\":false");
    }
    p = anexar(buf, tam, p,
        ",\"estado_sonda\":\"%s\",\"contexto\":\"%s\",\"firmware\":\"%s\",\"calibracion\":\"%s\",\"mediciones\":{",
        lectura->estado_sonda ? lectura->estado_sonda : "sin_definir",
        contexto, firmware, calibracion);

    for (size_t i = 0; i < num_metricas && i < lectura->cantidad; i++) {
        const medicion_t *m = &lectura->mediciones[i];
        if (i > 0) p = anexar(buf, tam, p, ",");
        p = anexar(buf, tam, p, "\"%s\":{\"valor\":", meta[i].nombre);
        if (m->tiene_valor && isfinite(m->valor)) {
            p = anexar(buf, tam, p, "%.4f", m->valor);
        } else {
            p = anexar(buf, tam, p, "null");
        }
        p = anexar(buf, tam, p, ",\"unidad\":\"%s\",\"calidad\":\"%s\",\"error\":",
                   meta[i].unidad, m->calidad ? m->calidad : "sin_calibrar");
        if (m->error && m->error[0]) {
            p = anexar(buf, tam, p, "\"%s\"}", m->error);
        } else {
            p = anexar(buf, tam, p, "null}");
        }
    }

    p = anexar(buf, tam, p,
        "},\"diagnostico\":{\"rssi_dbm\":%d,\"cola_pendiente\":%" PRIu32 ",\"horas_descartadas\":%" PRIu32,
        rssi_dbm, cola_pendiente, horas_descartadas);
    if (lectura->tiene_diag_ph_mv && isfinite(lectura->diag_ph_mv)) {
        p = anexar(buf, tam, p, ",\"ph_mv\":%.1f", lectura->diag_ph_mv);
    }
    if (lectura->tiene_diag_temp_mv && isfinite(lectura->diag_temp_mv)) {
        p = anexar(buf, tam, p, ",\"temperatura_mv\":%.1f", lectura->diag_temp_mv);
    }
    return anexar(buf, tam, p, "}}");
}

int json_armar_hora(
    char *buf, size_t tam,
    const char *mac_hex, const segmento_hora_t *seg,
    const char *hora_iso_o_null, const char *contexto, const char *estado_sonda,
    const metrica_meta_t *meta, size_t num_metricas
)
{
    int p = anexar(buf, tam, 0,
        "{\"version\":2,\"nodo\":\"%s\",\"arranque\":\"%08" PRIX32 "\",\"secuencia\":%" PRIu32,
        mac_hex, seg->arranque, seg->secuencia);
    if (hora_iso_o_null && seg->hora_utc_seg > 0) {
        p = anexar(buf, tam, p, ",\"hora_utc\":\"%s\"", hora_iso_o_null);
    } else {
        p = anexar(buf, tam, p, ",\"hora_utc\":null");
    }
    p = anexar(buf, tam, p,
        ",\"mascara_minutos\":%" PRIu64 ",\"horas_descartadas\":%" PRIu32
        ",\"contexto\":\"%s\",\"estado_sonda\":\"%s\",\"estadisticos\":{",
        seg->mascara_minutos, seg->descartadas, contexto, estado_sonda);

    bool primero = true;
    for (size_t i = 0; i < num_metricas; i++) {
        const estadistico_t *st = &seg->stats[i];
        if (st->conteo == 0 && st->errores == 0) continue;
        if (!primero) p = anexar(buf, tam, p, ",");
        primero = false;
        if (st->conteo > 0) {
            p = anexar(buf, tam, p,
                "\"%s\":{\"suma\":%.6f,\"minimo\":%.4f,\"maximo\":%.4f,"
                "\"conteo\":%" PRIu32 ",\"errores\":%" PRIu32 ",\"unidad\":\"%s\"}",
                meta[i].nombre, st->suma, st->minimo, st->maximo,
                st->conteo, st->errores, meta[i].unidad);
        } else {
            p = anexar(buf, tam, p,
                "\"%s\":{\"suma\":0,\"minimo\":null,\"maximo\":null,"
                "\"conteo\":0,\"errores\":%" PRIu32 ",\"unidad\":\"%s\"}",
                meta[i].nombre, st->errores, meta[i].unidad);
        }
    }
    return anexar(buf, tam, p, "}}");
}

int json_armar_estado(
    char *buf, size_t tam,
    bool conectado, const char *firmware, const char *calibracion,
    int rssi_dbm, uint32_t cola_pendiente, uint32_t horas_descartadas
)
{
    return anexar(buf, tam, 0,
        "{\"conectado\":%s,\"firmware\":\"%s\",\"calibracion\":\"%s\","
        "\"rssi_dbm\":%d,\"cola_pendiente\":%" PRIu32 ",\"horas_descartadas\":%" PRIu32 "}",
        conectado ? "true" : "false", firmware, calibracion,
        rssi_dbm, cola_pendiente, horas_descartadas);
}
