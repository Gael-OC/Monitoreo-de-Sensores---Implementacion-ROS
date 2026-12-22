/**
 * @file cliente_mqtt.h
 * @brief Cliente MQTT con Last Will, sincronización UTC, acuses y órdenes.
 */
#ifndef MICROALGAS_CLIENTE_MQTT_H
#define MICROALGAS_CLIENTE_MQTT_H

#include <stdbool.h>
#include <stdint.h>

typedef void (*callback_orden_t)(const char *accion, int intervalo_seg);

bool cliente_mqtt_iniciar(
    const char *uri,
    const char *usuario,
    const char *clave,
    const char *punto,
    const char *mac_hex,
    const char *firmware,
    const char *calibracion,
    callback_orden_t al_recibir_orden
);

bool cliente_mqtt_conectado(void);
/** Reconecta contra otra dirección del mismo broker (mismas credenciales). */
bool cliente_mqtt_cambiar_uri(const char *uri);
void cliente_mqtt_publicar_lectura(const char *json);
void cliente_mqtt_publicar_hora(const char *json);
void cliente_mqtt_publicar_estado(const char *json);

#endif
