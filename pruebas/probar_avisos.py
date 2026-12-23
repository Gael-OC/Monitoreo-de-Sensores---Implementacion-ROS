"""Pruebas de los avisos por Telegram (sin Internet: el envío es simulado)."""

from datetime import timedelta
import json
from pathlib import Path
import tempfile
import unittest

from servidor.almacen import AlmacenSQLite
from servidor.avisos import ErrorTelegram, revisar
from servidor.configuracion import Configuracion
from servidor.modelo import a_iso, ahora_utc, crear_lectura
from servidor.recolector import ruta_estado_recolector


class PruebasAvisos(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.sqlite = Path(tmp.name) / 'datos.sqlite3'
        self.almacen = AlmacenSQLite(self.sqlite)
        self.ahora = ahora_utc()
        self.enviados = []
        self.cfg = Configuracion(
            id_gateway='lab-pc', modo_servidor='gateway', ruta_sqlite=str(self.sqlite),
            dias_minutos_locales=7, dias_minutos_emergencia=2,
            gib_minimos_alerta_disco=0, gib_minimos_critico_disco=0,
            mqtt_host='127.0.0.1', mqtt_puerto=1883, mqtt_usuario='', mqtt_clave='',
            segundos_publicar_hora=15, nodos_permitidos=frozenset(),
            mongo_uri='', mongo_bd='test', prefijo_colecciones='t_',
            segundos_actualizar_ultima_remota=120, host_web='127.0.0.1', puerto_web=8000,
            zona_horaria='America/Santiago', ruta_respaldos=str(Path(tmp.name) / 'respaldos'),
            telegram_token='x', telegram_chat_id='1', avisos_minutos_sin_reporte=10,
        )

    def _recolector(self, momento, *, activo_hace_min=60):
        ruta_estado_recolector(str(self.sqlite)).write_text(json.dumps({
            'latido_en': a_iso(ahora_utc()),
            'iniciado_en': a_iso(momento - timedelta(minutes=activo_hace_min)),
            'mqtt_conectado': True,
        }))

    def _lectura(self, momento, secuencia=1):
        self.almacen.registrar_lectura(crear_lectura(
            gateway_id='lab-pc', nodo='A842E3484AC0', recibido_en=momento, secuencia=secuencia,
            mediciones={'ph': {'valor': 7.0, 'unidad': 'pH', 'calidad': 'valida', 'error': None}},
        ))

    def _minutos(self, desde, cantidad, *, calidad, error=None, secuencia=1):
        for i in range(cantidad):
            self.almacen.registrar_lectura(crear_lectura(
                gateway_id='lab-pc', nodo='A842E3484AC0', secuencia=secuencia + i,
                recibido_en=self.ahora + timedelta(minutes=desde + i),
                mediciones={'ph': {'valor': 12.5, 'unidad': 'pH', 'calidad': calidad, 'error': error}},
            ))

    def test_lecturas_malas_avisan_una_vez_y_al_recuperarse(self):
        self._recolector(self.ahora)
        self._minutos(0, 2, calidad='sospechosa', error='ADC_SATURADO')
        self.assertEqual(self._revisar(self.ahora + timedelta(minutes=1)), '')
        self._minutos(2, 3, calidad='sospechosa', error='ADC_SATURADO', secuencia=3)
        texto = self._revisar(self.ahora + timedelta(minutes=4))
        self.assertIn('lecturas malas de pH (ADC_SATURADO)', texto)
        # Una lectura buena suelta no lo da por resuelto ni repite el aviso.
        self._minutos(5, 1, calidad='sin_calibrar', secuencia=6)
        self.assertEqual(self._revisar(self.ahora + timedelta(minutes=5)), '')
        self._minutos(6, 6, calidad='sin_calibrar', secuencia=7)
        self.assertIn('volvió a dar lecturas normales', self._revisar(self.ahora + timedelta(minutes=11)))
        self.assertEqual(len(self.enviados), 2)

    def test_un_nodo_caido_no_cuenta_como_lecturas_recuperadas(self):
        self._recolector(self.ahora)
        self._minutos(0, 5, calidad='invalida', error='SENSOR_DESCONECTADO')
        self.assertIn('SENSOR_DESCONECTADO', self._revisar(self.ahora + timedelta(minutes=4)))
        texto = self._revisar(self.ahora + timedelta(minutes=30))
        self.assertIn('no reporta', texto)
        self.assertNotIn('volvió', texto)

    def _revisar(self, momento):
        return revisar(self.cfg, ahora=momento, enviar_mensaje=lambda _c, t: self.enviados.append(t))

    def test_avisa_una_sola_vez_y_avisa_cuando_vuelve(self):
        self._lectura(self.ahora)
        self._recolector(self.ahora)
        self.assertEqual(self._revisar(self.ahora + timedelta(minutes=5)), '')
        self.assertIn('no reporta hace 11 min', self._revisar(self.ahora + timedelta(minutes=11)))
        self.assertEqual(self._revisar(self.ahora + timedelta(minutes=12)), '')
        self._lectura(self.ahora + timedelta(minutes=13), secuencia=2)
        self.assertIn('volvió a reportar', self._revisar(self.ahora + timedelta(minutes=13)))
        self.assertEqual(len(self.enviados), 2)

    def test_recolector_caido_avisa_solo_eso(self):
        self._lectura(self.ahora)
        texto = self._revisar(self.ahora + timedelta(minutes=30))
        self.assertIn('recolector', texto)
        self.assertNotIn('no reporta', texto)

    def test_recien_arrancado_no_culpa_a_los_nodos(self):
        self._lectura(self.ahora - timedelta(hours=2))
        self._recolector(self.ahora, activo_hace_min=2)
        self.assertEqual(self._revisar(self.ahora), '')

    def test_sin_internet_reintenta_en_la_siguiente_revision(self):
        self._lectura(self.ahora)
        self._recolector(self.ahora)

        def fallar(_c, _t):
            raise ErrorTelegram('sin red')

        with self.assertRaises(ErrorTelegram):
            revisar(self.cfg, ahora=self.ahora + timedelta(minutes=11), enviar_mensaje=fallar)
        self.assertIn('no reporta', self._revisar(self.ahora + timedelta(minutes=12)))

    def test_respaldo_atrasado(self):
        self._recolector(self.ahora)
        (Path(self.cfg.ruta_respaldos) / 'diarios').mkdir(parents=True)
        self.assertIn('respaldo', self._revisar(self.ahora))


if __name__ == '__main__':
    unittest.main()
