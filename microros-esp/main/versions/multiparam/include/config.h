/**
 * @file config.h
 * @brief Configuración del nodo multiparámetro (sensor CWT-MS8-S por RS485/Modbus)
 *
 * Los valores de bus (pines, baudios, dirección, registros) se obtuvieron del
 * firmware que traía la caja original (v2.8, Arduino) y están en el README.
 */

#ifndef MULTIPARAM_CONFIG_H
#define MULTIPARAM_CONFIG_H

#include "driver/gpio.h"
#include "driver/uart.h"

// ========================================
// BUS RS485 / MODBUS RTU
// ========================================

#define MODBUS_UART_NUM         UART_NUM_2
#define MODBUS_RX_PIN           GPIO_NUM_21   // RO del módulo RS485
#define MODBUS_TX_PIN           GPIO_NUM_22   // DI del módulo RS485
#define MODBUS_DE_RE_PIN        GPIO_NUM_4    // DE+RE unidos (HIGH = transmitir)
#define MODBUS_BAUD             9600
#define MODBUS_SLAVE_ID         1
#define MODBUS_FUNCTION         0x03          // Read Holding Registers

/** Primer registro a leer y cantidad (el firmware original leía 12 desde la 1). */
#define MODBUS_START_REG        1
#define MODBUS_REG_COUNT        12

/** Tiempo máximo esperando la respuesta del sensor y reintentos por ciclo. */
#define MODBUS_RESPONSE_TIMEOUT_MS   500
#define MODBUS_MAX_ATTEMPTS          3
#define MODBUS_RETRY_DELAY_MS        300

// ========================================
// PUBLICACIÓN
// ========================================

/** Una publicación por minuto (el panel espera 60 s por equipo). */
#define PUBLISH_INTERVAL_MS     60000U

/** Si el sensor no respondió, se reintenta antes de esperar un minuto completo. */
#define SENSOR_RETRY_INTERVAL_MS 10000U

/**
 * Topic con 9 floats:
 * [0] temperatura °C  [1] pH  [2] TDS ppm  [3] ORP mV  [4] salinidad ppt
 * [5] gravedad específica  [6] conductividad µS/cm  [7] MAC parte 1  [8] MAC parte 2
 */
#define TOPIC_MULTIPARAM        "sensor_multiparam"
#define MULTIPARAM_FIELDS       9

// ========================================
// TAREAS
// ========================================

#define MICRO_ROS_STACK_SIZE    16384
#define MICRO_ROS_PRIORITY      5
#define MICRO_ROS_CORE          1

// ========================================
// RESILIENCIA MICRO-ROS (misma lógica que la versión wifi)
// ========================================

#define ROS_AGENT_PING_INTERVAL_MS    5000U
#define ROS_AGENT_PING_TIMEOUT_MS      500U
#define ROS_AGENT_MAX_RETRIES             5
#define ROS_AGENT_RETRY_DELAY_MS        500U
#define ROS_AGENT_REINIT_DELAY_MS      1500U

#endif // MULTIPARAM_CONFIG_H
