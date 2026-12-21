/**
 * @file ros_publisher.h
 * @brief Publicación micro-ROS del nodo multiparámetro
 */

#ifndef MULTIPARAM_ROS_PUBLISHER_H
#define MULTIPARAM_ROS_PUBLISHER_H

#include <stdbool.h>
#include "modbus_sensor.h"

/** Espera al Agente, abre sesión XRCE-DDS y crea nodo + publicador. */
bool ros_publisher_init(void);

/** Publica una lectura en /sensor_multiparam (9 floats, ver config.h). */
bool ros_publisher_publish(const multiparam_data_t *data);

/** Libera todas las entidades ROS. */
void ros_publisher_deinit(void);

/**
 * Comprueba la sesión con el Agente y la recrea (hot-reload) si se perdió.
 * Llamar cada ROS_AGENT_PING_INTERVAL_MS.
 */
bool ros_agent_check_and_reconnect(void);

#endif // MULTIPARAM_ROS_PUBLISHER_H
