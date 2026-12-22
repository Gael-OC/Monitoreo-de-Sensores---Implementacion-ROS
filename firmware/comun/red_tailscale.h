/**
 * @file red_tailscale.h
 * @brief Túnel Tailscale (MicroLink) para ESP32-S3 con PSRAM.
 *
 * En los ESP32 clásicos estas funciones no hacen nada.
 */
#ifndef MICROALGAS_RED_TAILSCALE_H
#define MICROALGAS_RED_TAILSCALE_H

#include <stdbool.h>

/**
 * Llamar periódicamente con el Wi-Fi conectado: inicia el túnel la primera vez
 * (o reintenta si falló) y muestra el enlace de autorización si hace falta.
 * No bloquea la conexión por red local.
 *
 * @param ip_servidor IP 100.x.y.z del servidor. Vacía = Tailscale desactivado.
 * @param auth_key    Clave de Tailscale. Vacía = autorización por enlace.
 * @param nombre      Nombre del equipo en Tailscale.
 */
void red_tailscale_mantener(const char *ip_servidor, const char *auth_key, const char *nombre);

/** true cuando el túnel está conectado. */
bool red_tailscale_listo(void);

#endif
