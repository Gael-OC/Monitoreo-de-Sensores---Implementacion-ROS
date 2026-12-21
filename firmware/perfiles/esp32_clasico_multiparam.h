/**
 * @file esp32_clasico_multiparam.h
 * @brief Perfil: ESP32 clásico v1 + sensor multiparámetro CWT-MS8-S (RS485/Modbus).
 */
#ifndef PERFIL_ESP32_CLASICO_MULTIPARAM_H
#define PERFIL_ESP32_CLASICO_MULTIPARAM_H

#define PERFIL_NOMBRE               "esp32_clasico_multiparam"
#define PERFIL_TIPO_NODO            "multiparametro"
#define PERFIL_VERSION_FW           "2.0.0"
#define PERFIL_ID_CALIBRACION       "mp-sin-calibrar"
#define PERFIL_CONTEXTO_DEFECTO     "prueba_en_seco"
#define PERFIL_ESTADO_SONDA_DEFECTO "sin_definir"

// Sensor activo (1 = habilitado, 0 = deshabilitado)
#define USAR_MULTIPARAM_RS485       1
#define USAR_ADC_INTERNO            0
#define USAR_ADC_EXTERNO            0

// Pines RS485 / Modbus RTU (verificado en placa A8:42:E3:48:4A:C0)
#define RS485_UART_NUM              2
#define RS485_PIN_RX                21   // RO del módulo RS485
#define RS485_PIN_TX                22   // DI del módulo RS485
#define RS485_PIN_DE_RE             4    // DE+RE unidos (HIGH = transmitir)
#define RS485_BAUDIOS               9600
#define MODBUS_ESCLAVO              1
#define MODBUS_REG_INICIO           1
#define MODBUS_REG_CANTIDAD         12
#define MODBUS_TIMEOUT_MS           500
#define MODBUS_REINTENTOS           3
#define MODBUS_PAUSA_REINTENTO_MS   300

// Frecuencia de muestreo (ms). 60000 ms = 1 lectura por minuto.
#define INTERVALO_MUESTREO_MS       60000U

#endif
