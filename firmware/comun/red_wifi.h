/**
 * @file red_wifi.h
 * @brief Conexión Wi-Fi estacionaria en modo 802.11b/g (compatible con PC y Raspberry Pi).
 *
 * Nunca reinicia el ESP32 al perder señal para no interrumpir el muestreo local
 * ni la cola en flash. Nunca imprime contraseñas por consola.
 */
#ifndef MICROALGAS_RED_WIFI_H
#define MICROALGAS_RED_WIFI_H

#include <stdbool.h>
#include <stdint.h>

bool red_wifi_iniciar(const char *ssid, const char *clave, char mac_hex[16]);
bool red_wifi_conectada(void);
int red_wifi_rssi(void);
void red_wifi_mantener(void);

#endif
