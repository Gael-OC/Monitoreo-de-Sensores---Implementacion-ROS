/**
 * @file cliente_mqtt.h
 * @brief Cliente MQTT con Last Will, sincronización UTC, acuses y órdenes.
 */
#ifndef MICROALGAS_CLIENTE_MQTT_H
#define MICROALGAS_CLIENTE_MQTT_H

#include <stdbool.h>
#include <stdint.h>

#include "cJSON.h"

typedef void (*callback_orden_t)(const char *accion, const cJSON *orden);

typedef enum {
    CANAL_AJUSTES = 0,      // Calibraciones y ajustes vigentes (retenido).
    CANAL_VIVO,             // Muestras rápidas del modo de calibración.
    CANAL_ACTUALIZACION,    // Avance de la actualización por Wi-Fi.
    CANALES_EXTRA
} canal_extra_t;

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
void cliente_mqtt_publicar(canal_extra_t canal, const char *json, int qos, int retener);
/** Cambia el identificador de calibración que se informa al conectar. */
void cliente_mqtt_poner_calibracion(const char *id);

#endif
