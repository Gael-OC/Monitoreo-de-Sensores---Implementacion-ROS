/**
 * @file credenciales_ejemplo.h
 * @brief Plantilla de credenciales locales (COPIAR como credenciales_local.h).
 *
 * IMPORTANTE: credenciales_local.h está en .gitignore y NUNCA debe subirse a Git.
 * Si no existe credenciales_local.h, el firmware usa estos valores de ejemplo
 * para poder compilar en pruebas de compilación (sin conectarse a ninguna red real).
 */
#ifndef CREDENCIALES_EJEMPLO_H
#define CREDENCIALES_EJEMPLO_H

#define CRED_WIFI_SSID      "CAMBIAR_RED_WIFI"
#define CRED_WIFI_CLAVE     "CAMBIAR_CLAVE_WIFI"

// Dirección del PC del laboratorio o Raspberry Pi donde corre Mosquitto.
#define CRED_MQTT_URI       "mqtt://10.42.0.1:1883"
#define CRED_MQTT_USUARIO   "nodo_cambiar"
#define CRED_MQTT_CLAVE     "CAMBIAR_CLAVE_MQTT"

// Identificador corto de la ubicación (debe coincidir con ID_GATEWAY del servidor).
#define CRED_PUNTO_GATEWAY  "lab-pc"

#endif
