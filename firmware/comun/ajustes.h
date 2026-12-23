/**
 * @file ajustes.h
 * @brief Ajustes que se cambian desde el panel y sobreviven a los reinicios (NVS).
 */
#ifndef MICROALGAS_AJUSTES_H
#define MICROALGAS_AJUSTES_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/** Intervalo guardado en segundos, o `defecto` si nunca se cambió. */
uint32_t ajustes_intervalo_seg(uint32_t defecto);
bool ajustes_guardar_intervalo_seg(uint32_t segundos);

/** IP de Tailscale del servidor: la guardada o, si no hay, `defecto`. */
void ajustes_ip_tailscale(char *salida, size_t tam, const char *defecto);
/** Acepta solo IP 100.x.y.z. */
bool ajustes_guardar_ip_tailscale(const char *ip);

#endif
