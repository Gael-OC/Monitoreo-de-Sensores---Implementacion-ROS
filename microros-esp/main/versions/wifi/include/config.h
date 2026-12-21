/**
 * @file config.h
 * @brief Configuración centralizada del sistema de sensores
 */

#ifndef CONFIG_H
#define CONFIG_H

#include "esp_adc/adc_oneshot.h"

// ========================================
// CONFIGURACIÓN DEL HARDWARE
// =====================================

// Canales ADC
#if CONFIG_IDF_TARGET_ESP32S3
#define ADC_TEMP_CHANNEL    ADC_CHANNEL_4  // GPIO5
#define ADC_PH_CHANNEL      ADC_CHANNEL_3  // GPIO4
#else
#define ADC_TEMP_CHANNEL    ADC_CHANNEL_3  // GPIO39 (VN) - Temperatura
#define ADC_PH_CHANNEL      ADC_CHANNEL_0  // GPIO36 (VP) - pH
#endif
#define ADC_ATTEN           ADC_ATTEN_DB_12
#define ADC_WIDTH           ADC_BITWIDTH_12

// ========================================
// CALIBRACIÓN DE SENSORES
// ========================================

// Temperatura: conversión de voltaje a grados Celsius
#define TEMP_OFFSET_CAL     -0.7

// pH: conversiones anteriores (comentadas para historial)
// v1: slope=0.00375, intercept=0.58
// v2: slope=0.00356, intercept=1.049 (buffers 4.01, 6.86, 9.18 - ene 19)

/*  Puntos de calibración usados: 3
     Voltaje (mV)   pH buffer   pH predicho     Error
  ────────────────────────────────────────────────────────
           915.00       4.010         3.998   +0.0123
          1713.00       6.860         6.888   -0.0280
          2341.50       9.180         9.164   +0.0156
  ────────────────────────────────────────────────────────

  slope     = 0.003622
  intercept = 0.683614
  R²        = 0.999912 */ 

// pH: conversión lineal de mV a pH (calibrado 2026-01-20)
// Buffers: pH 4.01→878mV, 6.82→1687.5mV, 9.18→2311mV
// pH: calibrado 2026-02-19                                 
// Buffers: pH 4.01→915mV, pH 6.86→1713mV, pH 9.18→2342mV    
//#define PH_SLOPE       0.003622                              
//#define PH_INTERCEPT   0.683614 

// Coeficientes de la imagen instalada en Tótem 02 Lab.
// Su exactitud en este montaje queda por comprobar con buffers de referencia.
#define PH_SLOPE       0.003848
#define PH_INTERCEPT   0.424346

// ========================================
// CONFIGURACIÓN DE PUBLICACIÓN
// ========================================

#define PUBLISH_INTERVAL_MS 60000  // Una publicación por minuto

// ========================================
// CONFIGURACIÓN DE RED / MONITOR WIFI
// ========================================

/** Intervalo entre cada chequeo de estado de la red (ms). */
#define WIFI_MONITOR_INTERVAL_MS      5000U

/** Pausa entre intentos de reconexión consecutivos (ms). */
#define WIFI_RETRY_DELAY_MS           5000U

/**
 * Tiempo máximo permitido en estado desconectado antes de llamar a
 * esp_restart(). Pasados 90 s sin WiFi el driver de red puede quedar
 * en un estado corrupto; el reinicio es la recuperación más segura.
 */
#define WIFI_MAX_RECONNECT_TIME_MS   90000U

/**
 * Tiempo que espera wifi_reconnect_once() para recibir la IP tras
 * llamar a esp_wifi_connect(). Cada tick = WIFI_REPLY_POLL_MS ms.
 */
#define WIFI_IP_WAIT_MS              10000U
#define WIFI_IP_POLL_MS                250U

/** Recursos FreeRTOS para la tarea monitor (Core 0 / PRO_CPU). */
#define WIFI_MONITOR_STACK_SIZE       4096U
#define WIFI_MONITOR_PRIORITY            2
#define WIFI_MONITOR_CORE                0

// ========================================
// CONFIGURACIÓN DE TAREAS
// ========================================

// Optimizado: Stack incrementado para soportar mayor MTU UDP (2048 bytes)
// CRÍTICO: Mínimo para micro-ROS sin crash
#define MICRO_ROS_STACK_SIZE    16384
#define MICRO_ROS_PRIORITY      5
#define MICRO_ROS_CORE          1  // APP_CPU (Core 1)

// ========================================
// CONFIGURACIÓN DE NODO ROS
// ========================================

#define NODE_NAME               "esp32_sensor_node"
#define TOPIC_TEMPERATURE       "temperatura"
#define TOPIC_PH                "ph"
#define TOPIC_VOLTAGE_RAW_PH    "voltage_raw_ph"
#define TOPIC_MOTOR_CMD         "motor_commands"

// ========================================
// CONFIGURACIÓN DE MOTOR DC - Driver MINI 298
// ========================================

// ---- MOTOR 1 (cableado actual) ----
// Pines GPIO para driver MINI 298 (con PWM directo en IN1/IN2)
// ⚠️  No modificar: el cableado físico ya está listo con estos pines
#if CONFIG_IDF_TARGET_ESP32S3
#define MOTOR_IN1_PIN        GPIO_NUM_15
#define MOTOR_IN2_PIN        GPIO_NUM_16
#else
#define MOTOR_IN1_PIN        GPIO_NUM_25
#define MOTOR_IN2_PIN        GPIO_NUM_26
#endif
#define MOTOR_EN_PIN         GPIO_NUM_14  // Enable del driver (HIGH = ON)

// Configuración PWM para control de velocidad
#define MOTOR_PWM_FREQ       1000             // 1 KHz
#define MOTOR_PWM_TIMER      LEDC_TIMER_0
#define MOTOR_PWM_MODE       LEDC_LOW_SPEED_MODE
#define MOTOR_PWM_RESOLUTION LEDC_TIMER_8_BIT  // 0-255

// Canales PWM (uno para cada pin)
#define MOTOR_IN1_CHANNEL    LEDC_CHANNEL_0
#define MOTOR_IN2_CHANNEL    LEDC_CHANNEL_1

// Niveles de velocidad (duty cycle)
#define MOTOR_SPEED_SLOW     102  // 40% (~40% velocidad)
#define MOTOR_SPEED_MEDIUM   178  // 70% (~70% velocidad)
#define MOTOR_SPEED_FAST     255  // 100% (velocidad máxima)

// Velocidad por defecto
#define MOTOR_SPEED_DEFAULT  MOTOR_SPEED_FAST

// ---- MOTOR 2 (pines reservados — pendiente de conexión) ----
#if CONFIG_IDF_TARGET_ESP32S3
#define MOTOR2_IN1_PIN       GPIO_NUM_17
#define MOTOR2_IN2_PIN       GPIO_NUM_18
#define MOTOR2_EN_PIN        GPIO_NUM_21
#else
#define MOTOR2_IN1_PIN       GPIO_NUM_27  // PWM dirección izquierda
#define MOTOR2_IN2_PIN       GPIO_NUM_33  // PWM dirección derecha
#define MOTOR2_EN_PIN        GPIO_NUM_32  // Enable del driver (HIGH = ON)
#endif

// Configuración PWM - Motor 2 (timer y canales independientes)
#define MOTOR2_PWM_TIMER      LEDC_TIMER_1
#define MOTOR2_PWM_MODE       LEDC_LOW_SPEED_MODE
#define MOTOR2_PWM_RESOLUTION LEDC_TIMER_8_BIT
#define MOTOR2_IN1_CHANNEL    LEDC_CHANNEL_2
#define MOTOR2_IN2_CHANNEL    LEDC_CHANNEL_3

// ========================================
// RESILIENCIA MICRO-ROS (APP LAYER)
// ========================================

/** Intervalo entre cada ping al Agente (ms). */
#define ROS_AGENT_PING_INTERVAL_MS    5000U

/** Timeout de cada intento de ping al Agente (ms). */
#define ROS_AGENT_PING_TIMEOUT_MS      500U

/** Número de reintentos de ping antes de declarar sesión perdida. */
#define ROS_AGENT_MAX_RETRIES             5

/** Pausa entre reintentos de ping (ms). */
#define ROS_AGENT_RETRY_DELAY_MS        500U

/** Pausa de seguridad entre deinit e init durante hot-reload (ms). */
#define ROS_AGENT_REINIT_DELAY_MS      1500U

#endif // CONFIG_H
