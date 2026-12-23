/**
 * @file recta.h
 * @brief Recta de calibración: valor = pendiente × crudo + intercepto.
 *
 * Sin dependencias del ESP32, para poder probarla en el PC.
 */
#ifndef MICROALGAS_RECTA_H
#define MICROALGAS_RECTA_H

#include <stdbool.h>

typedef struct {
    float pendiente;
    float intercepto;
} recta_t;

/** Rechaza valores no finitos, pendiente nula o números absurdos. */
bool recta_es_valida(float pendiente, float intercepto);

/**
 * Convierte una lectura cruda. Si maximo > minimo, recorta el valor a ese rango.
 * @return false si hubo que recortar.
 */
bool recta_convertir(const recta_t *recta, float crudo, float minimo, float maximo, float *valor);

/** Solo letras, números, punto, guion y guion bajo; de 1 a `maximo` caracteres. */
bool recta_id_valido(const char *id, int maximo);

#endif
