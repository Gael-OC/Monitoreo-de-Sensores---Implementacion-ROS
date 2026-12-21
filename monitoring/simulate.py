"""Señales de prueba aisladas: python -m monitoring.simulate."""
import math
import time
from pathlib import Path

from .model import reading, utcnow
from .store import Store

GATEWAY = 'simulacion'
PATH = Path(__file__).resolve().parent.parent / '.monitoring' / 'simulacion.sqlite3'


def emit(store, moment):
    for number in range(1, 4):
        device = f'ESP32-SIMULADO-{number}'
        if store.device(GATEWAY, device).get('expected_interval_seconds') is None:
            store.update_device(GATEWAY, device, {
                'alias': f'ESP32 simulado {number}', 'location': 'Simulación local',
                'expected_interval_seconds': 10,
            })
        phase = moment.timestamp() / 60 + number
        store.ingest(reading(GATEWAY, device, {
            'temperatura': {'value': round(23 + number + math.sin(phase), 2), 'unit': '°C'},
            'ph': {'value': round(7 + number * 0.1 + 0.2 * math.cos(phase), 2), 'unit': 'pH'},
        }, received_at=moment, source='simulation'))
    # Caja multiparámetro (CWT-MS8-S): mismas señales más conductividad, TDS, etc.
    device = 'ESP32-SIMULADO-MULTI'
    if store.device(GATEWAY, device).get('expected_interval_seconds') is None:
        store.update_device(GATEWAY, device, {
            'alias': 'Multiparámetro simulado', 'location': 'Simulación local',
            'expected_interval_seconds': 10,
        })
    phase = moment.timestamp() / 60
    conductivity = round(1500 + 120 * math.sin(phase * 0.7))
    store.ingest(reading(GATEWAY, device, {
        'temperatura': {'value': round(24 + math.sin(phase), 2), 'unit': '°C'},
        'ph': {'value': round(7.6 + 0.2 * math.cos(phase), 2), 'unit': 'pH'},
        'conductividad': {'value': conductivity, 'unit': 'µS/cm'},
        'tds': {'value': round(conductivity * 0.5), 'unit': 'ppm'},
        'salinidad': {'value': round(conductivity * 0.0005, 2), 'unit': 'ppt'},
        'orp': {'value': round(210 + 25 * math.sin(phase * 1.3)), 'unit': 'mV'},
        'gravedad_especifica': {'value': round(1.000 + conductivity * 1e-6, 3), 'unit': ''},
    }, received_at=moment, source='simulation'))


def main():
    store = Store(PATH)
    print(f'Simulación local: {PATH}', flush=True)
    try:
        while True:
            emit(store, utcnow())
            time.sleep(10)
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
