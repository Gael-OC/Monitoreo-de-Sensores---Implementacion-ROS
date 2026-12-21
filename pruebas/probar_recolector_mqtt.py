"""Pruebas del recolector MQTT: acuse solo tras commit SQLite, filtro y errores."""

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from servidor.almacen import AlmacenSQLite
from servidor.configuracion import Configuracion
from servidor.modelo import a_iso
from servidor.recolector import EstadoRecolector, procesar_mensaje


def _cfg(ruta_sqlite: str, permitidos: frozenset[str] = frozenset()) -> Configuracion:
    return Configuracion(
        id_gateway='lab-pc', modo_servidor='gateway', ruta_sqlite=ruta_sqlite,
        dias_minutos_locales=7, dias_minutos_emergencia=2,
        gib_minimos_alerta_disco=5, gib_minimos_critico_disco=2,
        mqtt_host='127.0.0.1', mqtt_puerto=1883, mqtt_usuario='', mqtt_clave='',
        segundos_publicar_hora=15, nodos_permitidos=permitidos,
        mongo_uri='', mongo_bd='test', prefijo_colecciones='t_',
        segundos_actualizar_ultima_remota=120, host_web='127.0.0.1', puerto_web=8000,
        zona_horaria='America/Santiago',
    )


class PruebasRecolectorMQTT(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.ruta = str(Path(self.tmp.name) / 'rec.sqlite3')
        self.almacen = AlmacenSQLite(self.ruta)
        self.estado = EstadoRecolector(self.ruta)
        self.acuses = []
        self.hora_pasada = a_iso(datetime.now(timezone.utc) - timedelta(hours=3)).replace('+00:00', 'Z')
        self.hora_pasada = a_iso(
            (datetime.now(timezone.utc) - timedelta(hours=3)).replace(minute=0, second=0, microsecond=0)
        )

    def _publicar(self, topico, carga):
        self.acuses.append((topico, json.loads(carga)))

    def test_acuse_se_envia_solo_tras_commit_en_sqlite(self):
        payload = json.dumps({
            'version': 2,
            'nodo': 'A842E3484AC0',
            'arranque': 'b1',
            'secuencia': 9,
            'hora_utc': self.hora_pasada,
            'mascara_minutos': 0b11,
            'estadisticos': {'ph': {'suma': 14.4, 'minimo': 7.1, 'maximo': 7.3, 'conteo': 2, 'unidad': 'pH'}},
        }).encode()
        ok = procesar_mensaje(
            'microalgas/lab-pc/A842E3484AC0/hora', payload,
            config=_cfg(self.ruta), almacen=self.almacen, estado=self.estado,
            publicar_acuse=self._publicar,
        )
        self.assertTrue(ok)
        self.assertEqual(len(self.acuses), 1)
        self.assertEqual(self.acuses[0][0], 'microalgas/lab-pc/A842E3484AC0/acuse')
        self.assertEqual(self.acuses[0][1]['id'], 'A842E3484AC0:b1:9')

    def test_fallo_sqlite_no_envia_acuse(self):
        payload = json.dumps({
            'version': 2,
            'nodo': 'A842E3484AC0',
            'arranque': 'b1',
            'secuencia': 10,
            'hora_utc': self.hora_pasada,
            'mascara_minutos': 1,
            'estadisticos': {'ph': {'suma': 7.2, 'minimo': 7.2, 'maximo': 7.2, 'conteo': 1, 'unidad': 'pH'}},
        }).encode()
        with patch.object(self.almacen, 'registrar_hora_nodo', side_effect=sqlite3.OperationalError('disk full')):
            ok = procesar_mensaje(
                'microalgas/lab-pc/A842E3484AC0/hora', payload,
                config=_cfg(self.ruta), almacen=self.almacen, estado=self.estado,
                publicar_acuse=self._publicar,
            )
        self.assertFalse(ok)
        self.assertEqual(self.acuses, [])
        self.assertEqual(self.estado.canales['hora']['fallos_escritura'], 1)

    def test_filtra_nodo_no_permitido_y_rechaza_json_invalido(self):
        malo = procesar_mensaje(
            'microalgas/lab-pc/A842E3484AC0/lectura', b'{no-json',
            config=_cfg(self.ruta), almacen=self.almacen, estado=self.estado,
            publicar_acuse=self._publicar,
        )
        self.assertFalse(malo)
        self.assertEqual(self.estado.canales['lectura']['rechazados'], 1)

        valido = json.dumps({
            'version': 2,
            'nodo': '999999999999',
            'mediciones': {'ph': {'valor': 7.0, 'unidad': 'pH', 'calidad': 'valida'}},
        }).encode()
        filtrado = procesar_mensaje(
            'microalgas/lab-pc/999999999999/lectura', valido,
            config=_cfg(self.ruta, permitidos=frozenset({'A842E3484AC0'})),
            almacen=self.almacen, estado=self.estado, publicar_acuse=self._publicar,
        )
        self.assertFalse(filtrado)
        self.assertEqual(self.estado.canales['lectura']['filtrados'], 1)

    def test_estado_offline_no_borra_ultima_medicion(self):
        lec = json.dumps({
            'version': 2,
            'nodo': 'A842E3484AC0',
            'mediciones': {'temperatura': {'valor': 24.5, 'unidad': '°C', 'calidad': 'valida'}},
        }).encode()
        procesar_mensaje(
            'microalgas/lab-pc/A842E3484AC0/lectura', lec,
            config=_cfg(self.ruta), almacen=self.almacen, estado=self.estado,
            publicar_acuse=self._publicar,
        )
        est = json.dumps({'conectado': False, 'motivo': 'last_will'}).encode()
        procesar_mensaje(
            'microalgas/lab-pc/A842E3484AC0/estado', est,
            config=_cfg(self.ruta), almacen=self.almacen, estado=self.estado,
            publicar_acuse=self._publicar,
        )
        ultima = self.almacen.documentos('ultima_lectura')[0]
        self.assertFalse(ultima['estado_conexion']['conectado'])
        self.assertEqual(ultima['mediciones']['temperatura']['valor'], 24.5)

    def test_tipo_equipo_se_corrige_si_estado_llega_antes_que_lectura(self):
        est = json.dumps({'conectado': True, 'firmware': '2.0.0'}).encode()
        procesar_mensaje(
            'microalgas/lab-pc/A842E3484AC0/estado', est,
            config=_cfg(self.ruta), almacen=self.almacen, estado=self.estado,
            publicar_acuse=self._publicar,
        )
        lec = json.dumps({
            'version': 2,
            'nodo': 'A842E3484AC0',
            'tipo': 'multiparametro',
            'firmware': '2.0.0',
            'calibracion': 'mp-sin-calibrar',
            'mediciones': {'temperatura': {'valor': 24.5, 'unidad': '°C', 'calidad': 'sin_calibrar'}},
        }).encode()
        procesar_mensaje(
            'microalgas/lab-pc/A842E3484AC0/lectura', lec,
            config=_cfg(self.ruta), almacen=self.almacen, estado=self.estado,
            publicar_acuse=self._publicar,
        )
        eq = self.almacen.equipo('lab-pc', 'A842E3484AC0')
        self.assertEqual(eq['tipo'], 'multiparametro')
        self.assertEqual(eq['calibracion'], 'mp-sin-calibrar')
