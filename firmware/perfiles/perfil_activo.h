/**
 * @file perfil_activo.h
 * @brief Selecciona el archivo de perfil según la opción -DPERFIL de CMake.
 *
 * Para editar pines, intervalo o calibración, modifica únicamente el archivo
 * correspondiente en firmware/perfiles/.
 */
#ifndef PERFIL_ACTIVO_H
#define PERFIL_ACTIVO_H

#if __has_include("../credenciales_local.h")
#include "../credenciales_local.h"
#else
#include "../credenciales_ejemplo.h"
#endif

#ifndef PERFIL_ID
#define PERFIL_ID 1
#endif

#if PERFIL_ID == 1
#include "esp32_clasico_multiparam.h"
#elif PERFIL_ID == 2
#include "esp32_clasico_analogico.h"
#elif PERFIL_ID == 3
#include "esp32_s3_analogico.h"
#else
#error "PERFIL_ID desconocido"
#endif

#endif
