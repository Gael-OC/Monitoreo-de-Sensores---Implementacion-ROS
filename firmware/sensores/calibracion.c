/**
 * @file calibracion.c
 * @brief Ecuaciones de calibración para sensores analógicos (temperatura y pH).
 *
 * Los coeficientes salen exclusivamente del archivo de perfil en firmware/perfiles/.
 * Detecta lecturas pegadas al techo del conversor (ADC_SATURADO).
 */
#include "calibracion.h"

#include <math.h>
#include "perfil_activo.h"

#if USAR_ADC_INTERNO || USAR_ADC_EXTERNO

static const char *calidad_base(void)
{
    return CAL_MARCADA_CALIBRADA ? "valida" : "sin_calibrar";
}

void calibracion_convertir_temp_mv(float mv, float tope_saturacion_mv, medicion_t *salida)
{
    if (!isfinite(mv) || mv < 0.0f) {
        *salida = (medicion_t){.valor = 0.0f, .tiene_valor = false, .calidad = "invalida", .error = "ADC_ERROR"};
        return;
    }
    float voltaje_real_v = (mv / 1000.0f) * CAL_FACTOR_DIVISOR_TEMP;
    float temp_c = voltaje_real_v * CAL_TEMP_PENDIENTE_C_POR_V + CAL_TEMP_OFFSET_C;
    bool saturado = (tope_saturacion_mv > 0.0f && mv >= tope_saturacion_mv);
    *salida = (medicion_t){
        .valor = temp_c,
        .tiene_valor = true,
        .calidad = saturado ? "sospechosa" : calidad_base(),
        .error = saturado ? "ADC_SATURADO" : NULL,
    };
}

void calibracion_convertir_ph_mv(float mv, float tope_saturacion_mv, medicion_t *salida)
{
    if (!isfinite(mv) || mv < 0.0f) {
        *salida = (medicion_t){.valor = 0.0f, .tiene_valor = false, .calidad = "invalida", .error = "ADC_ERROR"};
        return;
    }
    float ph = (mv * CAL_PH_PENDIENTE) + CAL_PH_INTERCEPTO;
    bool fuera_rango = (ph < 0.0f || ph > 14.0f);
    if (ph < 0.0f) ph = 0.0f;
    if (ph > 14.0f) ph = 14.0f;
    bool saturado = (tope_saturacion_mv > 0.0f && mv >= tope_saturacion_mv);
    const char *error = saturado ? "ADC_SATURADO" : (fuera_rango ? "FUERA_DE_RANGO" : NULL);
    const char *calidad = (saturado || fuera_rango) ? "sospechosa" : calidad_base();
    *salida = (medicion_t){
        .valor = ph,
        .tiene_valor = true,
        .calidad = calidad,
        .error = error,
    };
}

#endif
