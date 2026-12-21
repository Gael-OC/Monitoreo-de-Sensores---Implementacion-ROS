/**
 * @file sensor.h
 * @brief Interfaz común para cualquier sensor (RS485, ADC interno o ADS1115 I2C).
 *
 * Para agregar un sensor nuevo en el futuro, basta implementar estas 3 funciones.
 */
#ifndef MICROALGAS_SENSOR_H
#define MICROALGAS_SENSOR_H

#include <stdbool.h>
#include <stddef.h>

#include "tipos.h"

bool sensor_iniciar(void);
void sensor_leer(lectura_sensor_t *salida);
const metrica_meta_t *sensor_metricas(size_t *cantidad);

#endif
