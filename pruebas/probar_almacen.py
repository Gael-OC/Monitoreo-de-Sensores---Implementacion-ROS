"""Pruebas de SQLite WAL, retención de 7 días y protección de horas."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest

from servidor.almacen import AlmacenSQLite, ErrorDetallePodado
from servidor.modelo import crear_lectura


class PruebasAlmacen(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.almacen = AlmacenSQLite(Path(self.tmp.name) / 'test.sqlite3')
        self.inicio = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)

    def _lectura(self, minuto: int, ph: float = 7.2, *, estado_sonda: str = 'en_agua', contexto: str = 'cultivo', calidad: str = 'valida'):
        return crear_lectura(
            gateway_id='lab-pc',
            nodo='AA11BB22CC33',
            secuencia=minuto,
            recibido_en=self.inicio + timedelta(minutes=minuto),
            estado_sonda=estado_sonda,
            contexto=contexto,
            mediciones={
                'temperatura': {'valor': 22.0, 'unidad': '°C', 'calidad': calidad, 'error': None},
                'ph': {'valor': ph, 'unidad': 'pH', 'calidad': calidad, 'error': None},
            },
        )

    def test_minutos_nunca_quedan_pendientes_para_atlas(self):
        self.almacen.registrar_lectura(self._lectura(0), preservar_contexto=True)
        with self.almacen.conectar() as db:
            pend_min = db.execute("SELECT count(*) FROM registros WHERE tipo='minutos' AND pendiente=1").fetchone()[0]
        self.assertEqual(pend_min, 0)
        # Hora aún abierta -> no sale en pendientes_atlas
        pend_abierta = self.almacen.pendientes_atlas(ahora=self.inicio + timedelta(minutes=30))
        self.assertEqual({t for t, *_ in pend_abierta}, {'equipos'})
        # Hora cerrada -> sí sale en pendientes_atlas
        pend_cerrada = self.almacen.pendientes_atlas(ahora=self.inicio + timedelta(hours=1, minutes=1))
        self.assertEqual({t for t, *_ in pend_cerrada}, {'equipos', 'horas'})

    def test_ultima_lectura_no_retrocede_con_muestra_tardia(self):
        self.almacen.registrar_lectura(self._lectura(10, ph=7.5), preservar_contexto=True)
        self.almacen.registrar_lectura(self._lectura(2, ph=6.1), preservar_contexto=True)
        ultima = self.almacen.documentos('ultima_lectura')[0]
        self.assertEqual(ultima['mediciones']['ph']['valor'], 7.5)

    def test_ph_fuera_del_agua_no_contamina_promedio_cultivo(self):
        self.almacen.registrar_lectura(self._lectura(0, ph=7.0, estado_sonda='en_agua'), preservar_contexto=True)
        self.almacen.registrar_lectura(self._lectura(1, ph=7.4, estado_sonda='en_agua'), preservar_contexto=True)
        self.almacen.registrar_lectura(self._lectura(2, ph=12.8, estado_sonda='fuera_del_agua'), preservar_contexto=True)
        hora = self.almacen.documentos('horas')[0]
        self.assertAlmostEqual(hora['resumen']['ph']['promedio'], 7.2)
        self.assertEqual(hora['resumen']['ph']['conteo'], 2)
        self.assertEqual(hora['resumen']['ph']['errores'], 1)
        self.assertEqual(hora['resumen']['temperatura']['conteo'], 3)

    def test_retencion_7_dias_espera_confirmacion_atlas(self):
        self.almacen.registrar_lectura(self._lectura(0), preservar_contexto=True)
        despues_8_dias = self.inicio + timedelta(days=8)

        # Hora sigue pendiente -> NO borra minutos
        r1 = self.almacen.podar_minutos(ahora=despues_8_dias, espacio_libre_gib=20.0)
        self.assertEqual(r1['minutos_eliminados'], 0)
        self.assertEqual(len(self.almacen.documentos('minutos')), 1)

        # Confirmar hora en Atlas -> ahora SÍ borra minutos >7 días
        horas = self.almacen.pendientes_atlas(ahora=despues_8_dias)
        self.almacen.confirmar_envios([(t, i, v) for t, i, _, v in horas if t == 'horas'])
        r2 = self.almacen.podar_minutos(ahora=despues_8_dias, espacio_libre_gib=20.0)
        self.assertEqual(r2['minutos_eliminados'], 1)
        self.assertEqual(len(self.almacen.documentos('minutos')), 0)
        self.assertEqual(len(self.almacen.documentos('horas')), 1)

        # Una llegada tardía tras la poda no puede sobrescribir la hora con menos cobertura
        with self.assertRaises(ErrorDetallePodado):
            self.almacen.registrar_lectura(self._lectura(5), preservar_contexto=True)

    def test_alerta_y_emergencia_disco(self):
        self.almacen.registrar_lectura(self._lectura(0), preservar_contexto=True)
        despues_3_dias = self.inicio + timedelta(days=3)

        # Alerta (4 GiB libres): baja a 2 días pero sigue exigiendo ACK de Atlas
        r_alerta = self.almacen.podar_minutos(ahora=despues_3_dias, espacio_libre_gib=4.0)
        self.assertEqual(r_alerta['nivel_disco'], 'alerta')
        self.assertEqual(r_alerta['minutos_eliminados'], 0)

        # Crítico (1 GiB libre): libera minutos >2 días si la hora existe local; nunca borra horas
        r_critico = self.almacen.podar_minutos(ahora=despues_3_dias, espacio_libre_gib=1.0)
        self.assertEqual(r_critico['nivel_disco'], 'critico')
        self.assertEqual(r_critico['minutos_eliminados'], 1)
        self.assertEqual(len(self.almacen.documentos('horas')), 1)

    def test_regulador_ultima_lectura_para_atlas(self):
        self.almacen.registrar_lectura(self._lectura(0), preservar_contexto=True)
        lista1 = self.almacen.ultimas_para_atlas(cada_segundos=120, ahora=self.inicio)
        self.assertEqual(len(lista1), 1)
        _, clave, _, ver = lista1[0]
        self.almacen.marcar_ultima_subida(clave, ver, self.inicio.isoformat())

        # Llega lectura nueva a los 60 s -> todavía no toca subir a Atlas
        self.almacen.registrar_lectura(self._lectura(1), preservar_contexto=True)
        lista2 = self.almacen.ultimas_para_atlas(cada_segundos=120, ahora=self.inicio + timedelta(seconds=60))
        self.assertEqual(lista2, [])

        # A los 130 s ya corresponde actualizar el doc único en Atlas
        lista3 = self.almacen.ultimas_para_atlas(cada_segundos=120, ahora=self.inicio + timedelta(seconds=130))
        self.assertEqual(len(lista3), 1)

    def test_documento_atlas_expone_ph_y_temperatura_arriba(self):
        from servidor.sincronizador import (
            normalizar_hora_ts,
            preparar_para_atlas,
            traducir_filtro_horas_ts,
        )
        self.almacen.registrar_lectura(self._lectura(0, ph=7.123456), preservar_contexto=True)
        hora = self.almacen.documentos('horas')[0]
        filtro_ts, doc_h = preparar_para_atlas('horas', hora, alias='Estanque Norte', zona_horaria='America/Santiago')
        self.assertIsInstance(doc_h['timestamp'], datetime)
        self.assertEqual(doc_h['meta'], {'gateway_id': 'lab-pc', 'nodo': 'AA11BB22CC33', 'contexto': 'cultivo'})
        self.assertEqual(doc_h['alias'], 'Estanque Norte')
        self.assertEqual(filtro_ts['meta.nodo'], 'AA11BB22CC33')
        self.assertIn('hora_local', doc_h)
        self.assertIn('ph', doc_h)
        self.assertIn('temperatura', doc_h)

        # Traducción de filtros ISO -> Date + meta.* y normalización de vuelta
        f_ts = traducir_filtro_horas_ts({
            'gateway_id': 'lab-pc',
            'nodo': 'AA11BB22CC33',
            'contexto': 'cultivo',
            'timestamp': {'$gte': hora['timestamp']},
        })
        self.assertEqual(f_ts['meta.gateway_id'], 'lab-pc')
        self.assertIsInstance(f_ts['timestamp']['$gte'], datetime)
        norm = normalizar_hora_ts(dict(doc_h, timestamp=doc_h['timestamp'].replace(tzinfo=None)))
        self.assertEqual(norm['_id'], hora['_id'])
        self.assertEqual(norm['gateway_id'], 'lab-pc')
        self.assertIsInstance(norm['timestamp'], str)
        self.assertEqual(norm['total_muestras'], 1)
        self.assertEqual(doc_h['ph'], 7.12)
        self.assertEqual(doc_h['muestras'], 1)
        ultima = self.almacen.documentos('ultima_lectura')[0]
        _, doc_u = preparar_para_atlas('ultima_lectura', ultima)
        self.assertEqual(doc_u['ph'], 7.12)
        self.assertNotIn('_ultima_subida_remota', doc_u)
