/**
 * @file ajustes.c
 * @brief Lectura y escritura de ajustes en la partición NVS principal.
 */
#include "ajustes.h"

#include <stdio.h>
#include <string.h>

#include "nvs.h"

#define ESPACIO "ajustes"

uint32_t ajustes_intervalo_seg(uint32_t defecto)
{
    nvs_handle_t nvs;
    uint32_t valor = defecto;
    if (nvs_open(ESPACIO, NVS_READONLY, &nvs) != ESP_OK) return defecto;
    if (nvs_get_u32(nvs, "intervalo", &valor) != ESP_OK || valor < 5 || valor > 86400) valor = defecto;
    nvs_close(nvs);
    return valor;
}

bool ajustes_guardar_intervalo_seg(uint32_t segundos)
{
    nvs_handle_t nvs;
    if (nvs_open(ESPACIO, NVS_READWRITE, &nvs) != ESP_OK) return false;
    bool ok = nvs_set_u32(nvs, "intervalo", segundos) == ESP_OK && nvs_commit(nvs) == ESP_OK;
    nvs_close(nvs);
    return ok;
}

void ajustes_ip_tailscale(char *salida, size_t tam, const char *defecto)
{
    nvs_handle_t nvs;
    snprintf(salida, tam, "%s", defecto ? defecto : "");
    if (nvs_open(ESPACIO, NVS_READONLY, &nvs) != ESP_OK) return;
    char guardada[16];
    size_t n = sizeof(guardada);
    if (nvs_get_str(nvs, "ip_tailscale", guardada, &n) == ESP_OK) snprintf(salida, tam, "%s", guardada);
    nvs_close(nvs);
}

bool ajustes_guardar_ip_tailscale(const char *ip)
{
    unsigned a, b, c, d;
    char sobra;
    if (!ip || strlen(ip) > 15) return false;
    if (sscanf(ip, "%u.%u.%u.%u%c", &a, &b, &c, &d, &sobra) != 4) return false;
    if (a != 100 || b < 64 || b > 127 || c > 255 || d > 255) return false;
    nvs_handle_t nvs;
    if (nvs_open(ESPACIO, NVS_READWRITE, &nvs) != ESP_OK) return false;
    bool ok = nvs_set_str(nvs, "ip_tailscale", ip) == ESP_OK && nvs_commit(nvs) == ESP_OK;
    nvs_close(nvs);
    return ok;
}
