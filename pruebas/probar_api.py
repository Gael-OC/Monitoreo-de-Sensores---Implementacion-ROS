"""Pruebas de API FastAPI (modo gateway y modo central), panel, CSV y simulador."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from servidor import mantenimiento
from servidor.almacen import AlmacenSQLite
from servidor.configuracion import Configuracion
from servidor.servidor import crear_app
from servidor.simulador import poblar_simulacion


def _cfg(ruta_sqlite: str, *, modo: str = 'gateway') -> Configuracion:
    return Configuracion(
        id_gateway='lab-pc', modo_servidor=modo, ruta_sqlite=ruta_sqlite,
        dias_minutos_locales=7, dias_minutos_emergencia=2,
        gib_minimos_alerta_disco=5, gib_minimos_critico_disco=2,
        mqtt_host='127.0.0.1', mqtt_puerto=1883, mqtt_usuario='', mqtt_clave='',
        segundos_publicar_hora=15, nodos_permitidos=frozenset(),
        mongo_uri='', mongo_bd='test', prefijo_colecciones='t_',
        segundos_actualizar_ultima_remota=120, host_web='127.0.0.1', puerto_web=8000,
        zona_horaria='America/Santiago',
    )


class PruebasAPI(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.ruta = str(Path(self.tmp.name) / 'api.sqlite3')

    def test_modo_gateway_20_nodos_panel_ordenes_y_csv(self):
        almacen = AlmacenSQLite(self.ruta)
        poblar_simulacion(almacen, gateway='lab-pc', cantidad=20, horas_previas=2)
        ordenes = []
        app = crear_app(_cfg(self.ruta), publicador_orden=lambda gw, nd, ord_: ordenes.append((gw, nd, ord_)))
        cliente = TestClient(app)

        for ruta_html in ('/', '/nodos', '/historial', '/pared'):
            r = cliente.get(ruta_html)
            self.assertEqual(r.status_code, 200)
            self.assertIn('Content-Security-Policy', r.headers)
            # Cada estilo, script o imagen que pide la página existe, y nada va en línea (lo bloquearía la CSP)
            for recurso in re.findall(r'(?:src|href)="(/panel/[^"]+)"', r.text):
                self.assertEqual(cliente.get(recurso).status_code, 200, recurso)
            self.assertNotRegex(r.text, r'<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)')

        r_nodos = cliente.get('/api/v1/nodos')
        self.assertEqual(r_nodos.status_code, 200)
        self.assertEqual(len(r_nodos.json()['nodos']), 20)

        primero = r_nodos.json()['nodos'][0]['nodo']
        r_patch = cliente.patch(f'/api/v1/nodos/lab-pc/{primero}', json={'alias': '=Estanque Peligroso'})
        self.assertEqual(r_patch.status_code, 200)

        r_orden = cliente.post(f'/api/v1/nodos/lab-pc/{primero}/orden', json={'accion': 'subir_sonda'})
        self.assertEqual(r_orden.status_code, 200)
        self.assertEqual(ordenes[0][1], primero)
        self.assertEqual(ordenes[0][2]['accion'], 'subir_sonda')

        fin = datetime.now(timezone.utc) + timedelta(minutes=5)
        inicio = fin - timedelta(hours=4)
        r_hist = cliente.get('/api/v1/historial', params={
            'gateway': 'lab-pc', 'nodo': primero,
            'inicio': inicio.isoformat(), 'fin': fin.isoformat(), 'resolucion': 'hora',
        })
        self.assertEqual(r_hist.status_code, 200)
        self.assertGreaterEqual(len(r_hist.json()['registros']), 2)

        r_csv = cliente.get('/api/v1/exportar.csv', params={
            'gateway': 'lab-pc', 'nodo': primero,
            'inicio': inicio.isoformat(), 'fin': fin.isoformat(), 'resolucion': 'hora',
        })
        self.assertEqual(r_csv.status_code, 200)
        self.assertIn('fecha_utc', r_csv.text)

        # Respaldo y limpieza segura de pruebas (todo en carpeta temporal)
        carpeta_respaldos = Path(self.tmp.name) / 'respaldos'
        carpeta = mantenimiento.respaldar(_cfg(self.ruta), carpeta_respaldos)
        self.assertTrue((carpeta / 'microalgas.sqlite3').is_file())
        self.assertTrue((carpeta / 'SHA256SUMS.json').is_file())
        mantenimiento.reiniciar_pruebas(
            _cfg(self.ruta), confirmar=True, conservar_equipos=True, carpeta_base=carpeta_respaldos,
        )
        self.assertEqual(len(almacen.documentos('horas')), 0)
        self.assertEqual(len(almacen.documentos('equipos')), 20)

    def test_modo_central_bloquea_minutos_y_ordenes_directas(self):
        app = crear_app(_cfg(self.ruta, modo='central'))
        cliente = TestClient(app)

        r_salud = cliente.get('/salud')
        self.assertEqual(r_salud.status_code, 200)
        self.assertEqual(r_salud.json()['modo_servidor'], 'central')

        r_min = cliente.get('/api/v1/historial', params={
            'gateway': 'otro-rpi', 'nodo': 'AA11', 'resolucion': 'minuto',
        })
        self.assertEqual(r_min.status_code, 422)

        r_orden = cliente.post('/api/v1/nodos/otro-rpi/AA11/orden', json={'accion': 'medir_ahora'})
        self.assertEqual(r_orden.status_code, 400)

        with patch('servidor.sincronizador.SincronizadorAtlas.leer', return_value=[]):
            r_hora = cliente.get('/api/v1/historial', params={
                'gateway': 'otro-rpi', 'nodo': 'AA11', 'resolucion': 'hora',
            })
            self.assertEqual(r_hora.status_code, 200)
