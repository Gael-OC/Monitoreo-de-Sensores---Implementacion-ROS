# WiFi and sdkconfig are prepared by the root CMakeLists before ESP-IDF loads Kconfig.

# ============================================================================
# SELECCIÓN DE VERSIÓN
# Comenta la versión que NO quieres usar
# ============================================================================

# Selección por línea de comandos:  idf.py -DFIRMWARE=multiparam build
#   wifi       (por defecto) Tótem con sensor analógico pH + temperatura
#   multiparam Caja con sensor multiparámetro CWT-MS8-S por RS485/Modbus
if(NOT DEFINED FIRMWARE)
    set(FIRMWARE "wifi")
endif()

if(FIRMWARE STREQUAL "multiparam")
# OPCIÓN M: Nodo multiparámetro (reutiliza la capa WiFi de versions/wifi)
idf_component_register(
    SRCS
        "edge/hour_queue.c"
        "edge/edge_ros.c"
        "versions/multiparam/src/main.c"
        "versions/multiparam/src/modbus_sensor.c"
        "versions/multiparam/src/ros_publisher.c"
        "versions/wifi/src/network_manager.c"
    INCLUDE_DIRS
        "edge"
        "."
        "versions/wifi"
        "versions/multiparam/include"
    REQUIRES
        micro_ros_espidf_component
        esp_adc
        esp_wifi
        esp_netif
        nvs_flash
        esp_timer
        driver
)
message(STATUS "Firmware seleccionado: multiparam (CWT-MS8-S)")
elseif(NOT FIRMWARE STREQUAL "wifi")
    message(FATAL_ERROR "FIRMWARE desconocido: '${FIRMWARE}' (usa 'wifi' o 'multiparam')")
else()
# OPCIÓN A: Versión WiFi/UDP (modular) - Para Agent UDP
idf_component_register(
    SRCS 
        "edge/hour_queue.c"
        "edge/edge_ros.c"
        "versions/wifi/src/main.c"
        "versions/wifi/src/sensor_manager_filtered.c"
        "versions/wifi/src/ros_publisher.c"
        "versions/wifi/src/network_manager.c"
        "versions/wifi/src/motor_controller.c"
    INCLUDE_DIRS 
        "edge"
        "." 
        "versions/wifi"
        "versions/wifi/include"
    REQUIRES 
        micro_ros_espidf_component 
        esp_adc 
        esp_wifi 
        esp_netif 
        nvs_flash
        esp_timer
        driver
)
endif()

# ============================================================================
# VERIFICACIÓN DE VERSIÓN DEL SENSOR MANAGER
# ============================================================================
message(STATUS "")
message(STATUS "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
message(STATUS "📊 VERSIÓN DE SENSOR MANAGER: FILTRADA (MEDIANA)")
message(STATUS "   Archivo: sensor_manager_filtered.c")
message(STATUS "   Filtro: Mediana de 10 muestras")
message(STATUS "   Beneficios: Elimina outliers y spikes")
message(STATUS "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━")
message(STATUS "")

# OPCIÓN B: Versión Serial/UART - Para Agent Serial
# Descomenta esta y comenta la OPCIÓN A para usar serial
# idf_component_register(
#     SRCS "versions/sensor_temp_ph/sensor_tempV3.c"
#          "esp32_serial_transport.c"
#     INCLUDE_DIRS "." "versions/sensor_temp_ph"
#     REQUIRES micro_ros_espidf_component esp_adc driver
# )

# UDP es el transporte por defecto, no necesita macro especial
