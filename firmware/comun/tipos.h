/**
 * @file tipos.h
 * @brief Estructuras compartidas entre sensores, cola de horas, JSON y MQTT.
 */
#ifndef MICROALGAS_TIPOS_H
#define MICROALGAS_TIPOS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define MAX_MEDICIONES 8

typedef struct {
    const char *nombre;       // ej. "temperatura", "ph", "conductividad"
    const char *unidad;       // ej. "°C", "pH", "µS/cm"
    const char *unidad_cruda; // lo que entrega el sensor antes de calibrar, ej. "mV"
    float pendiente_fabrica;  // valor = pendiente × crudo + intercepto
    float intercepto_fabrica;
    float minimo;             // rango físico; se ignora si maximo <= minimo
    float maximo;
} metrica_meta_t;

typedef struct {
    float valor;
    bool tiene_valor;         // false cuando calidad == "invalida"
    const char *calidad;      // "valida", "sin_calibrar", "sospechosa", "invalida"
    const char *error;        // NULL o código como "MODBUS_SIN_RESPUESTA", "ADC_SATURADO"
    float crudo;              // lectura del sensor sin calibrar
    bool tiene_crudo;
} medicion_t;

typedef struct {
    size_t cantidad;
    medicion_t mediciones[MAX_MEDICIONES];
    const char *estado_sonda; // "en_agua", "fuera_del_agua", "enjuague", "reposo", "error", "sin_definir"
    float diag_ph_mv;
    bool tiene_diag_ph_mv;
    float diag_temp_mv;
    bool tiene_diag_temp_mv;
} lectura_sensor_t;

#endif
