/**
 * @file selector_broker.c
 * @brief Alternancia entre broker local y Tailscale.
 */
#include "selector_broker.h"

void selector_broker_iniciar(selector_broker_t *s)
{
    s->ruta = BROKER_LOCAL;
    s->sin_conexion_desde_ms = -1;
}

void selector_broker_pausar(selector_broker_t *s)
{
    s->sin_conexion_desde_ms = -1;
}

bool selector_broker_evaluar(selector_broker_t *s, int64_t ahora_ms,
                             bool mqtt_conectado, bool tailscale_listo)
{
    if (mqtt_conectado) {
        s->sin_conexion_desde_ms = -1;
        return false;
    }
    if (s->sin_conexion_desde_ms < 0) {
        s->sin_conexion_desde_ms = ahora_ms;
        return false;
    }

    int64_t plazo = (s->ruta == BROKER_LOCAL) ? BROKER_PLAZO_LOCAL_MS
                                              : BROKER_PLAZO_TAILSCALE_MS;
    if (ahora_ms - s->sin_conexion_desde_ms < plazo) return false;

    broker_ruta_t otra = (s->ruta == BROKER_LOCAL) ? BROKER_TAILSCALE : BROKER_LOCAL;
    /* Sin túnel no hay nada que probar por Tailscale: se sigue en la red local. */
    if (otra == BROKER_TAILSCALE && !tailscale_listo) return false;

    s->ruta = otra;
    s->sin_conexion_desde_ms = ahora_ms;
    return true;
}
