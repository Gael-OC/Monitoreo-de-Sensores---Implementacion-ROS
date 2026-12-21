"""Simulador de 20 nodos (analógicos y multiparámetro) sin hardware ni Internet.

Uso rápido para probar el panel con una base temporal aislada:
  python -m servidor.simulador --nodos 20 --horas-previas 6 --sqlite datos/simulacion.sqlite3
"""

import argparse
from datetime import timedelta
import math
import random
import time

from .almacen import AlmacenSQLite
from .modelo import ahora_utc, crear_lectura


def _lectura_simulada(gateway: str, indice: int, momento, *, intervalo_seg: int = 60) -> dict:
    es_multi = (indice % 5 == 0)
    nodo = f'SIM{indice:09X}'
    fase = indice * 0.4 + momento.timestamp() / 1800.0
    temp = round(22.0 + 3.0 * math.sin(fase) + random.uniform(-0.2, 0.2), 2)
    ph = round(7.2 + 0.6 * math.cos(fase * 0.7) + random.uniform(-0.05, 0.05), 2)

    mediciones = {
        'temperatura': {'valor': temp, 'unidad': '°C', 'calidad': 'sin_calibrar', 'error': None},
        'ph': {'valor': ph, 'unidad': 'pH', 'calidad': 'sin_calibrar', 'error': None},
    }
    tipo = 'analogico'
    if es_multi:
        tipo = 'multiparametro'
        ec = round(1100 + 250 * math.sin(fase * 0.3) + random.uniform(-15, 15), 0)
        mediciones.update({
            'conductividad': {'valor': ec, 'unidad': 'µS/cm', 'calidad': 'sin_calibrar', 'error': None},
            'tds': {'valor': round(ec * 0.5, 0), 'unidad': 'ppm', 'calidad': 'sin_calibrar', 'error': None},
            'salinidad': {'valor': round(ec / 1800.0, 2), 'unidad': 'ppt', 'calidad': 'sin_calibrar', 'error': None},
            'orp': {'valor': round(220 + 40 * math.cos(fase * 0.5), 0), 'unidad': 'mV', 'calidad': 'sin_calibrar', 'error': None},
            'gravedad_especifica': {'valor': 1.001, 'unidad': '', 'calidad': 'sin_calibrar', 'error': None},
        })

    return crear_lectura(
        gateway_id=gateway,
        nodo=nodo,
        tipo=tipo,
        arranque='sim00001',
        secuencia=int(momento.timestamp()) // max(1, intervalo_seg),
        medido_en=momento,
        reloj_confiable=True,
        recibido_en=momento,
        estado_sonda='en_agua' if indice % 7 != 0 else 'fuera_del_agua',
        contexto='cultivo' if indice % 4 != 0 else 'prueba_en_seco',
        firmware='2.0.0-sim',
        calibracion='simulada',
        mediciones=mediciones,
        diagnostico={'rssi_dbm': -55 - (indice % 20), 'cola_pendiente': 0, 'horas_descartadas': 0},
    )


def poblar_simulacion(almacen: AlmacenSQLite, *, gateway: str, cantidad: int, horas_previas: int) -> None:
    fin = ahora_utc().replace(second=0, microsecond=0)
    for i in range(1, cantidad + 1):
        nodo = f'SIM{i:09X}'
        almacen.actualizar_equipo(gateway, nodo, {
            'alias': f'Estanque {i:02d}' + (' (Multi)' if i % 5 == 0 else ''),
            'ubicacion': f'Zona {(i - 1) // 5 + 1}',
            'tipo': 'multiparametro' if i % 5 == 0 else 'analogico',
            'contexto': 'cultivo' if i % 4 != 0 else 'prueba_en_seco',
            'intervalo_esperado_seg': 60,
        })
        inicio = fin - timedelta(hours=horas_previas)
        instante = inicio
        while instante <= fin:
            almacen.registrar_lectura(_lectura_simulada(gateway, i, instante))
            instante += timedelta(minutes=1)


def main() -> None:
    parser = argparse.ArgumentParser(description='Simulador de nodos para Microalgas v2')
    parser.add_argument('--gateway', default='simulacion')
    parser.add_argument('--nodos', type=int, default=20)
    parser.add_argument('--horas-previas', type=int, default=6)
    parser.add_argument('--sqlite', default='datos/simulacion.sqlite3')
    parser.add_argument('--intervalo', type=int, default=10, help='Segundos entre ciclos en vivo')
    parser.add_argument('--solo-poblar', action='store_true')
    args = parser.parse_args()

    almacen = AlmacenSQLite(args.sqlite)
    print(f'Generando {args.horas_previas} h iniciales para {args.nodos} nodos en {args.sqlite}…')
    poblar_simulacion(almacen, gateway=args.gateway, cantidad=args.nodos, horas_previas=args.horas_previas)
    if args.solo_poblar:
        print('Simulación inicial lista.')
        return
    print(f'Publicando en vivo cada {args.intervalo} s (Ctrl+C para detener)…')
    try:
        while True:
            ahora = ahora_utc()
            for i in range(1, args.nodos + 1):
                almacen.registrar_lectura(_lectura_simulada(args.gateway, i, ahora, intervalo_seg=args.intervalo))
            time.sleep(args.intervalo)
    except KeyboardInterrupt:
        print('Simulador detenido.')


if __name__ == '__main__':
    main()
