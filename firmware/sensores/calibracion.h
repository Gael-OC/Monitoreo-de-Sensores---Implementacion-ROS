/**
 * @file calibracion.h
 * @brief Calibración de cada medida, guardada en el propio ESP32 (NVS).
 *
 * Se cambia desde el panel; los valores del código son solo los de fábrica.
 */
#ifndef MICROALGAS_CALIBRACION_H
#define MICROALGAS_CALIBRACION_H

#include <stdbool.h>
#include <stddef.h>

#include "tipos.h"

/** Carga lo guardado. Llamar después de iniciar NVS y antes de medir. */
void calibracion_iniciar(const metrica_meta_t *metricas, size_t cantidad);

/** Convierte una lectura cruda usando la calibración vigente de esa medida. */
void calibracion_convertir(size_t indice, float crudo, medicion_t *salida);

/** Guarda en NVS y empieza a usarla de inmediato. @return NULL o código de error. */
const char *calibracion_guardar(const char *metrica, float pendiente, float intercepto, bool valida, const char *id);

/** Vuelve a los valores de fábrica. `metrica` vacía = todas. */
const char *calibracion_restaurar(const char *metrica);

/** Identificador de la calibración más reciente, o `defecto` si todo es de fábrica. */
void calibracion_id(char *salida, size_t tam, const char *defecto);

/** Escribe {"ph":{...},...}. @return caracteres escritos o -1 si no cupo. */
int calibracion_json(char *buf, size_t tam);

#endif
