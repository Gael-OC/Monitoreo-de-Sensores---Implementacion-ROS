/**
 * @file reloj.h
 * @brief Reloj UTC sincronizado desde el gateway (sin depender de Internet).
 */
#ifndef MICROALGAS_RELOJ_H
#define MICROALGAS_RELOJ_H

#include <stdbool.h>
#include <stdint.h>

void reloj_iniciar(void);
void reloj_sincronizar(int64_t epoca_ms);
bool reloj_confiable(void);
int64_t reloj_ahora_ms(void);
void reloj_a_iso_utc(int64_t epoca_ms, char salida[32]);

#endif
