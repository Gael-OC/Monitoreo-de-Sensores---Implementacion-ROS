# Proyecto raíz ESP-IDF — Monitoreo de Microalgas v2 (sin ROS)
#
# Uso:
#   idf.py -DPERFIL=esp32_clasico_multiparam -B build_mp build
#   idf.py -DPERFIL=esp32_clasico_analogico  -B build_v1 build
#   idf.py -DPERFIL=esp32_s3_analogico       -B build_s3 set-target esp32s3 && idf.py -DPERFIL=esp32_s3_analogico -B build_s3 build

cmake_minimum_required(VERSION 3.16)

if(NOT DEFINED PERFIL)
    set(PERFIL "esp32_clasico_multiparam")
endif()

set(EXTRA_COMPONENT_DIRS
    "${CMAKE_CURRENT_LIST_DIR}/comun"
    "${CMAKE_CURRENT_LIST_DIR}/sensores"
    "${CMAKE_CURRENT_LIST_DIR}/principal"
)

# Selecciona el perfil como macro numérica (fácil de leer en C).
if(PERFIL STREQUAL "esp32_clasico_multiparam")
    add_compile_definitions(PERFIL_ID=1)
elseif(PERFIL STREQUAL "esp32_clasico_analogico")
    add_compile_definitions(PERFIL_ID=2)
elseif(PERFIL STREQUAL "esp32_s3_analogico")
    add_compile_definitions(PERFIL_ID=3)
else()
    message(FATAL_ERROR "PERFIL desconocido: '${PERFIL}'. Usa: esp32_clasico_multiparam, esp32_clasico_analogico o esp32_s3_analogico")
endif()

message(STATUS "Compilando firmware Microalgas v2 con PERFIL=${PERFIL}")

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(microalgas_v2)
