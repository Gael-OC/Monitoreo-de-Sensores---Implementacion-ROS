"""Pruebas de la cola horaria de 14 días (336 h), duplicados, reinicios y reloj."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest

from servidor.almacen import AlmacenSQLite
from servidor.modelo import a_iso, crear_lectura, validar_hora_nodo


class PruebasColaHoras(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.almacen = AlmacenSQLite(Path(self.tmp.name) / 'cola.sqlite3')
        self.inicio = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)
        self.ahora = self.inicio + timedelta(days=20)

    def _seg(self, *, hora=None, arranque='b1', seq=1, mascara=0b111, perdidas=0, temp=22.0, ph=7.0, sin_fecha=False):
        conteo = mascara.bit_count()
        return validar_hora_nodo({
            'version': 2,
            'nodo': 'A842E3484AC0',
            'arranque': arranque,
            'secuencia': seq,
            'hora_utc': None if sin_fecha else a_iso(hora or self.inicio),
            'mascara_minutos': mascara,
            'horas_descartadas': perdidas,
            'contexto': 'cultivo',
            'estadisticos': {
                'temperatura': {'suma': temp * conteo, 'minimo': temp, 'maximo': temp, 'conteo': conteo, 'unidad': '°C'},
                'ph': {'suma': ph * conteo, 'minimo': ph, 'maximo': ph, 'conteo': conteo, 'unidad': 'pH'},
            },
        }, gateway_id='lab-pc', ahora=self.ahora)

    def test_reenvios_idempotentes_y_rechaza_reuso_alterado(self):
        seg = self._seg()
        id1 = self.almacen.registrar_hora_nodo(seg, ahora=self.ahora)
        instantanea = self.almacen.documentos('horas')
        self.assertEqual(id1, self.almacen.registrar_hora_nodo(seg, ahora=self.ahora))
        self.assertEqual(self.almacen.documentos('horas'), instantanea)

        alterado = dict(seg, horas_descartadas=5)
        with self.assertRaises(ValueError):
            self.almacen.registrar_hora_nodo(alterado, ahora=self.ahora)

    def test_reinicio_mezcla_segmentos_y_cuenta_solapes(self):
        self.almacen.registrar_hora_nodo(self._seg(arranque='b1', mascara=0b000111), ahora=self.ahora)
        self.almacen.registrar_hora_nodo(self._seg(arranque='b2', mascara=0b011100), ahora=self.ahora)  # solapa bit 2
        self.almacen.registrar_hora_nodo(self._seg(arranque='b3', mascara=0b111000000), ahora=self.ahora)
        hora = self.almacen.documentos('horas')[0]
        self.assertEqual(hora['total_muestras'], 6)
        self.assertEqual(hora['segmentos_solapados'], 1)
        self.assertEqual(hora['resumen']['ph']['conteo'], 6)

    def test_hora_conserva_minutos_previos_al_corte_del_firmware(self):
        self.almacen.registrar_lectura(crear_lectura(
            gateway_id='lab-pc', nodo='A842E3484AC0', recibido_en=self.inicio,
            contexto='cultivo', estado_sonda='en_agua',
            mediciones={'temperatura': {'valor': 10.0, 'unidad': '°C', 'calidad': 'valida', 'error': None}},
        ), preservar_contexto=True)
        self.almacen.registrar_hora_nodo(self._seg(mascara=0b111 << 30, temp=20.0), ahora=self.ahora)
        hora = self.almacen.documentos('horas')[0]
        self.assertEqual(hora['total_muestras'], 4)
        self.assertAlmostEqual(hora['resumen']['temperatura']['promedio'], 17.5)

    def test_recuperacion_parcial_tardia_no_reduce_cobertura(self):
        for m in range(8):
            self.almacen.registrar_lectura(crear_lectura(
                gateway_id='lab-pc', nodo='A842E3484AC0', secuencia=m,
                recibido_en=self.inicio + timedelta(minutes=m),
                contexto='cultivo', estado_sonda='en_agua',
                mediciones={'ph': {'valor': 7.0, 'unidad': 'pH', 'calidad': 'valida', 'error': None}},
            ), preservar_contexto=True)
        self.almacen.podar_minutos(ahora=self.inicio + timedelta(days=3), espacio_libre_gib=1.0)
        self.almacen.registrar_hora_nodo(self._seg(mascara=0b111), ahora=self.inicio + timedelta(days=3))
        hora = self.almacen.documentos('horas')[0]
        self.assertEqual(hora['total_muestras'], 8)
        self.assertEqual(hora['muestras_recuperadas'], 3)
        self.assertTrue(hora['requiere_conciliacion'])

    def test_reloj_sin_sincronizar_se_preserva_sin_inventar_fecha(self):
        self.almacen.registrar_hora_nodo(self._seg(sin_fecha=True), ahora=self.ahora)
        self.assertEqual(self.almacen.documentos('horas'), [])
        sin_fecha = self.almacen.documentos('horas_sin_fecha')
        self.assertEqual(len(sin_fecha), 1)
        self.assertIsNone(sin_fecha[0]['timestamp'])

    def test_cola_completa_14_dias_336_horas(self):
        for i in range(336):
            seg = self._seg(hora=self.inicio + timedelta(hours=i), seq=i + 1, mascara=0b1111)
            self.assertEqual(self.almacen.registrar_hora_nodo(seg, ahora=self.ahora), seg['id'])
        self.assertEqual(len(self.almacen.documentos('horas')), 336)
        with self.almacen.conectar() as db:
            self.assertEqual(db.execute('PRAGMA quick_check').fetchone()[0], 'ok')
