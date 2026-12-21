/**
 * @file calibracion.h
 * @brief Conversión de voltaje (mV) a temperatura (°C) y pH, separada del hardware.
 */
#ifndef MICROALGAS_CALIBRACION_H
#define MICROALGAS_CALIBRACION_H

#include "tipos.h"

void calibracion_convertir_temp_mv(float mv, float tope_saturacion_mv, medicion_t *salida);
void calibracion_convertir_ph_mv(float mv, float tope_saturacion_mv, medicion_t *salida);

#endif
