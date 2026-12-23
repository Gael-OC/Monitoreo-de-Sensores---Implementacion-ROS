/**
 * @file recta.c
 * @brief Cuentas de la recta de calibración.
 */
#include "recta.h"

#include <math.h>
#include <stddef.h>

bool recta_es_valida(float pendiente, float intercepto)
{
    float a = fabsf(pendiente);
    return isfinite(pendiente) && isfinite(intercepto) &&
           a >= 1e-6f && a <= 1e6f && fabsf(intercepto) <= 1e6f;
}

bool recta_convertir(const recta_t *recta, float crudo, float minimo, float maximo, float *valor)
{
    float v = recta->pendiente * crudo + recta->intercepto;
    bool dentro = true;
    if (maximo > minimo) {
        if (v < minimo) { v = minimo; dentro = false; }
        if (v > maximo) { v = maximo; dentro = false; }
    }
    *valor = v;
    return dentro;
}

bool recta_id_valido(const char *id, int maximo)
{
    if (id == NULL) return false;
    int n = 0;
    for (; id[n]; n++) {
        char c = id[n];
        bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
                  c == '.' || c == '-' || c == '_';
        if (!ok || n >= maximo) return false;
    }
    return n > 0;
}
