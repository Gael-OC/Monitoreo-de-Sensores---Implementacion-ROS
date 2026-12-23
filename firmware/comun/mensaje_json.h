/**
 * @file mensaje_json.h
 * @brief Serialización del contrato JSON v2 en español (sin asignación dinámica).
 */
#ifndef MICROALGAS_MENSAJE_JSON_H
#define MICROALGAS_MENSAJE_JSON_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "cola_horas.h"
#include "tipos.h"

// El contexto (cultivo, prueba…) lo decide el panel: el nodo no lo conoce y no lo manda.
int json_armar_lectura(
    char *buf, size_t tam,
    const char *mac_hex, const char *tipo, const char *arranque_hex, uint32_t secuencia,
    const char *medido_iso_o_null, bool reloj_listo,
    const char *firmware, const char *calibracion,
    const metrica_meta_t *meta, size_t num_metricas, const lectura_sensor_t *lectura,
    int rssi_dbm, uint32_t cola_pendiente, uint32_t horas_descartadas
);

int json_armar_hora(
    char *buf, size_t tam,
    const char *mac_hex, const segmento_hora_t *seg,
    const char *hora_iso_o_null, const char *estado_sonda,
    const metrica_meta_t *meta, size_t num_metricas
);

int json_armar_estado(
    char *buf, size_t tam,
    bool conectado, const char *firmware, const char *calibracion,
    int rssi_dbm, uint32_t cola_pendiente, uint32_t horas_descartadas
);

#endif
