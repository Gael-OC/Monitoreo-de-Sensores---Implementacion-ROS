/**
 * @file modbus_sensor.h
 * @brief Lectura del sensor multiparámetro CWT-MS8-S por RS485 / Modbus RTU
 */

#ifndef MODBUS_SENSOR_H
#define MODBUS_SENSOR_H

#include <stdbool.h>

typedef struct {
    float temperature;   // °C
    float ph;            // pH
    float tds_ppm;       // sólidos disueltos, ppm
    float orp_mv;        // potencial redox, mV (con signo)
    float salinity_ppt;  // salinidad, ppt (g/kg)
    float sg;            // gravedad específica
    float ec_us;         // conductividad, µS/cm
} multiparam_data_t;

/** Configura la UART2 y el pin DE/RE. */
bool modbus_sensor_init(void);

/**
 * Lee todos los parámetros (con reintentos). Devuelve false si el sensor no
 * respondió o la respuesta es inválida; en ese caso `out` no se modifica.
 */
bool modbus_sensor_read(multiparam_data_t *out);

#endif // MODBUS_SENSOR_H
