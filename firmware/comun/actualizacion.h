/**
 * @file actualizacion.h
 * @brief Actualiza el firmware por la misma conexión MQTT, sin cable USB.
 *
 * El nodo pide el archivo por bloques y lo escribe en la partición que no está
 * en uso. Solo cambia de versión si el SHA-256 coincide. Si la versión nueva no
 * logra conectarse al servidor en 10 minutos, vuelve sola a la anterior.
 */
#ifndef MICROALGAS_ACTUALIZACION_H
#define MICROALGAS_ACTUALIZACION_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define ACTUALIZACION_TAM_BLOQUE 2048

void actualizacion_iniciar(void);
/** @return NULL si comenzó, o un código de error corto. */
const char *actualizacion_empezar(uint32_t tam, const char *sha256_hex);
/** `datos`: 4 bytes con la posición (little endian) y luego el contenido. */
void actualizacion_bloque(const uint8_t *datos, size_t largo);
/** Llamar seguido desde la tarea de red. */
void actualizacion_mantener(int64_t ahora_ms, bool conectado);

#endif
