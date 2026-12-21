/**
 * @file cola_horas.h
 * @brief Cola persistente de 336 horas (14 días) en la partición NVS cola_horas.
 *
 * Guarda la hora en curso cada 5 muestras y sella cada hora cerrada en flash.
 * Un segmento solo se borra al recibir el acuse exacto del gateway tras el
 * commit en SQLite. Si se llena la cola, conserva lo antiguo y cuenta descartes.
 */
#ifndef MICROALGAS_COLA_HORAS_H
#define MICROALGAS_COLA_HORAS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "tipos.h"

#define COLA_RANURAS 336
#define COLA_ID_TAM  40

typedef struct {
    double suma;
    float minimo;
    float maximo;
    uint32_t conteo;
    uint32_t errores;
} estadistico_t;

typedef struct {
    uint32_t formato;
    uint32_t orden;
    uint32_t arranque;
    uint32_t secuencia;
    uint32_t hora_utc_seg;   // 0 si se midió sin reloj sincronizado
    uint32_t descartadas;
    uint64_t mascara_minutos;
    estadistico_t stats[MAX_MEDICIONES];
} segmento_hora_t;

bool cola_horas_iniciar(size_t num_metricas, const char *mac_hex, uint32_t arranque);
void cola_horas_registrar(const lectura_sensor_t *lectura, int64_t ahora_ms, bool reloj_listo);
bool cola_horas_primero(segmento_hora_t *salida);
bool cola_horas_confirmar(const char *id_recibido);
void cola_horas_id(const segmento_hora_t *seg, char salida[COLA_ID_TAM]);
uint32_t cola_horas_pendientes(void);
uint32_t cola_horas_descartadas(void);

#endif
