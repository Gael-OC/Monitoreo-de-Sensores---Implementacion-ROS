"""Pruebas del contrato JSON v2 en español."""

from datetime import datetime, timedelta, timezone
import unittest

from servidor import modelo


class PruebasModelo(unittest.TestCase):
    def setUp(self):
        self.hora_cerrada = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
        self.ahora = self.hora_cerrada + timedelta(hours=2)

    def test_lectura_valida_y_medicion_invalida_con_nulo(self):
        lectura = modelo.validar_lectura({
            'version': 2,
            'nodo': 'a842e3484ac0',
            'tipo': 'multiparametro',
            'arranque': 'boot1',
            'secuencia': 7,
            'medido_en': '2026-12-01T12:05:00Z',
            'reloj_confiable': True,
            'estado_sonda': 'en_agua',
            'contexto': 'cultivo',
            'mediciones': {
                'temperatura': {'valor': 23.4, 'unidad': '°C', 'calidad': 'valida', 'error': None},
                'ph': {'valor': None, 'unidad': 'pH', 'calidad': 'invalida', 'error': 'MODBUS_CRC'},
            },
        }, gateway_id='lab-pc')
        self.assertEqual(lectura['nodo'], 'A842E3484AC0')
        self.assertEqual(lectura['id_evento'], 'A842E3484AC0:boot1:7')
        self.assertIsNone(lectura['mediciones']['ph']['valor'])
        self.assertEqual(lectura['mediciones']['ph']['error'], 'MODBUS_CRC')

    def test_rechaza_nulo_si_calidad_no_es_invalida(self):
        with self.assertRaises(ValueError):
            modelo.validar_lectura({
                'version': 2,
                'nodo': 'AA11BB22CC33',
                'mediciones': {'ph': {'valor': None, 'unidad': 'pH', 'calidad': 'valida'}},
            }, gateway_id='lab-pc')

    def test_rechaza_version_desconocida_y_nan(self):
        with self.assertRaises(ValueError):
            modelo.validar_lectura({'version': 1, 'nodo': 'AA', 'mediciones': {}}, gateway_id='lab-pc')
        with self.assertRaises(ValueError):
            modelo.validar_lectura({
                'version': 2,
                'nodo': 'AA11',
                'mediciones': {'ph': {'valor': float('nan'), 'unidad': 'pH', 'calidad': 'valida'}},
            }, gateway_id='lab-pc')

    def test_hora_nodo_valida_acepta_fragmento_en_curso_y_rechaza_futura(self):
        seg = modelo.validar_hora_nodo({
            'version': 2,
            'nodo': 'a842e3484ac0',
            'arranque': 'b1',
            'secuencia': 1,
            'hora_utc': '2026-12-01T12:00:00Z',
            'mascara_minutos': 0b111,
            'estadisticos': {
                'ph': {'suma': 21.0, 'minimo': 6.9, 'maximo': 7.1, 'conteo': 3, 'unidad': 'pH'},
            },
        }, gateway_id='lab-pc', ahora=self.ahora)
        self.assertEqual(seg['id'], 'A842E3484AC0:b1:1')
        self.assertEqual(seg['mascara_minutos'], 7)

        # Fragmento sellado por reinicio a mitad de hora en curso (14:00Z recibido a las 14:30Z): OK
        parcial = modelo.validar_hora_nodo({
            'version': 2,
            'nodo': 'a842e3484ac0',
            'arranque': 'b1',
            'secuencia': 2,
            'hora_utc': '2026-12-01T14:00:00Z',
            'mascara_minutos': 1,
            'estadisticos': {'ph': {'suma': 7.0, 'minimo': 7.0, 'maximo': 7.0, 'conteo': 1, 'unidad': 'pH'}},
        }, gateway_id='lab-pc', ahora=self.ahora + timedelta(minutes=30))
        self.assertEqual(parcial['hora_utc'], '2026-12-01T14:00:00.000+00:00')

        # Hora futura (15:00Z cuando son 14:00Z): rechazada
        with self.assertRaises(ValueError):
            modelo.validar_hora_nodo({
                'version': 2,
                'nodo': 'a842e3484ac0',
                'arranque': 'b1',
                'secuencia': 3,
                'hora_utc': '2026-12-01T15:00:00Z',
                'mascara_minutos': 1,
                'estadisticos': {'ph': {'suma': 7.0, 'minimo': 7.0, 'maximo': 7.0, 'conteo': 1, 'unidad': 'pH'}},
            }, gateway_id='lab-pc', ahora=self.ahora)

    def test_exclusion_sonda_fuera_del_agua_en_cultivo(self):
        med = {'valor': 12.1, 'calidad': 'valida'}
        self.assertTrue(modelo.excluir_de_promedio('ph', med, contexto='cultivo', estado_sonda='fuera_del_agua'))
        self.assertTrue(modelo.excluir_de_promedio('ph', med, contexto='cultivo', estado_sonda='enjuague'))
        self.assertFalse(modelo.excluir_de_promedio('ph', med, contexto='cultivo', estado_sonda='en_agua'))
        self.assertFalse(modelo.excluir_de_promedio('ph', med, contexto='prueba_en_seco', estado_sonda='fuera_del_agua'))
        self.assertFalse(modelo.excluir_de_promedio('temperatura', med, contexto='cultivo', estado_sonda='fuera_del_agua'))
