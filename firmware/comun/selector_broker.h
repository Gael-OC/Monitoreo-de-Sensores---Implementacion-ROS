/**
 * @file selector_broker.h
 * @brief Decide por qué camino llegar al broker: red local o Tailscale.
 *
 * Lógica pura (sin ESP-IDF) para poder probarla en el computador.
 * Se intenta primero la red local; si no conecta dentro del plazo, se alterna
 * con Tailscale. Una vez conectado se queda en ese camino hasta que se caiga.
 */
#ifndef MICROALGAS_SELECTOR_BROKER_H
#define MICROALGAS_SELECTOR_BROKER_H

#include <stdbool.h>
#include <stdint.h>

#define BROKER_PLAZO_LOCAL_MS     INT64_C(20000)
#define BROKER_PLAZO_TAILSCALE_MS INT64_C(40000)

typedef enum {
    BROKER_LOCAL = 0,
    BROKER_TAILSCALE = 1,
} broker_ruta_t;

typedef struct {
    broker_ruta_t ruta;
    int64_t sin_conexion_desde_ms; /* -1 = conectado o aún sin contar */
} selector_broker_t;

/** Parte en la red local. */
void selector_broker_iniciar(selector_broker_t *s);

/** Detiene el conteo (por ejemplo, mientras no hay Wi-Fi) sin cambiar de ruta. */
void selector_broker_pausar(selector_broker_t *s);

/**
 * @return true si hay que cambiar de camino; el nuevo queda en s->ruta.
 */
bool selector_broker_evaluar(selector_broker_t *s, int64_t ahora_ms,
                             bool mqtt_conectado, bool tailscale_listo);

#endif
