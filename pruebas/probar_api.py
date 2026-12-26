"""Pruebas de API FastAPI (modo gateway y modo central), panel, CSV y simulador."""

import csv
from datetime import datetime, timedelta, timezone
import io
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

    def test_version_del_panel_cambia_con_sus_archivos(self):
        cliente = TestClient(crear_app(_cfg(self.ruta), publicador_orden=lambda *_: None))
        version = lambda: cliente.get('/api/v1/nodos').headers['X-Version-Panel']
        with tempfile.TemporaryDirectory() as carpeta, patch('servidor.servidor.CARPETA_PANEL', Path(carpeta)):
            (Path(carpeta) / 'a.js').write_text('1')
            antes = version()
            self.assertEqual(version(), antes)
            (Path(carpeta) / 'a.js').write_text('dos')
            self.assertNotEqual(version(), antes)

    def test_rango_de_fechas_maximo_por_resolucion(self):
        almacen = AlmacenSQLite(self.ruta)
        poblar_simulacion(almacen, gateway='lab-pc', cantidad=1, horas_previas=0)
        cliente = TestClient(crear_app(_cfg(self.ruta), publicador_orden=lambda *_: None))
        fin = datetime.now(timezone.utc)

        # Por hora caben tres meses; por minuto, uno. Igual para verlo y para bajarlo a Excel.
        for resolucion, dias, esperado in (('hora', 93, 200), ('hora', 94, 422), ('minuto', 31, 200), ('minuto', 32, 422)):
            for ruta in ('/api/v1/historial', '/api/v1/exportar.csv'):
                with self.subTest(ruta=ruta, resolucion=resolucion, dias=dias):
                    respuesta = cliente.get(ruta, params={
                        'gateway': 'lab-pc', 'nodo': 'SIM000000001', 'resolucion': resolucion,
                        'inicio': (fin - timedelta(days=dias)).isoformat(), 'fin': fin.isoformat(),
                    })
                    self.assertEqual(respuesta.status_code, esperado)

    def test_cultivo_rango_y_recordatorio_de_cada_nodo(self):
        almacen = AlmacenSQLite(self.ruta)
        poblar_simulacion(almacen, gateway='lab-pc', cantidad=1, horas_previas=0)
        cliente = TestClient(crear_app(_cfg(self.ruta), publicador_orden=lambda *_: None))
        url = '/api/v1/nodos/lab-pc/SIM000000001'

        guardado = cliente.patch(url, json={
            'cultivo': 'Chlorella', 'dibujo': 'esfera', 'rango_ph': [7, 8.4],
            'recordar_calibracion': {'ph': 15},
        }).json()
        self.assertEqual((guardado['cultivo'], guardado['rango_ph']), ('Chlorella', [7, 8.4]))
        # Cada medida tiene su plazo: cambiar una no borra la otra.
        cliente.patch(url, json={'recordar_calibracion': {'temperatura': 0}})
        nodo = cliente.get('/api/v1/nodos').json()['nodos'][0]
        self.assertEqual(nodo['recordar_calibracion'], {'ph': 15, 'temperatura': 0})
        self.assertIsNone(nodo['calibraciones'], 'Sin firmware 2.2.0 no se puede calibrar desde el panel')

        # null borra el rango, y lo que no se envía queda igual.
        self.assertIsNone(cliente.patch(url, json={'rango_ph': None, 'alias': None}).json()['rango_ph'])
        nodo = cliente.get('/api/v1/nodos').json()['nodos'][0]
        self.assertEqual((nodo['cultivo'], nodo['alias']), ('Chlorella', 'Estanque 01'))

        for malo in ({'rango_ph': [8, 7]}, {'rango_ph': [7]}, {'rango_ph': [7, 15]}, {'dibujo': 'pez'},
                     {'recordar_calibracion': {'ph': 999}}, {'recordar_calibracion': {'P H': 3}}):
            with self.subTest(malo=malo):
                self.assertEqual(cliente.patch(url, json=malo).status_code, 422)

    def test_cambiar_el_nombre_no_toca_el_uso_de_las_horas_atrasadas(self):
        almacen = AlmacenSQLite(self.ruta)
        antes = almacen.actualizar_equipo('lab-pc', 'AA11', {'contexto': 'cultivo'})
        despues = almacen.actualizar_equipo('lab-pc', 'AA11', {'alias': 'Tótem 9', 'cultivo': 'Espirulina'})
        self.assertGreater(despues['actualizado_en'], antes['actualizado_en'])
        self.assertEqual(despues['contexto_desde'], antes['actualizado_en'])
        self.assertGreater(almacen.actualizar_equipo('lab-pc', 'AA11', {'contexto': 'prueba_en_seco'})['contexto_desde'],
                           antes['actualizado_en'])

    def test_abrir_el_panel_renueva_lo_elegido_en_el_equipo(self):
        cliente = TestClient(crear_app(_cfg(self.ruta), publicador_orden=lambda *_: None))
        elegido = 'e=edificio+a&pista=0'
        for pagina in ('/', '/nodos', '/historial', '/pared'):
            puesta = cliente.get(pagina, headers={'Cookie': f'microalgas_equipo={elegido}'}).headers.get('set-cookie', '')
            self.assertIn(f'microalgas_equipo={elegido};', puesta, pagina)
            self.assertIn('Max-Age=31536000', puesta)
            self.assertIn('SameSite=Lax', puesta)
        # Sin nada elegido, fuera de las páginas o con algo raro, no se toca la cookie.
        cliente.cookies.clear()
        self.assertNotIn('set-cookie', cliente.get('/').headers)
        self.assertNotIn('set-cookie', cliente.get('/api/v1/nodos', headers={'Cookie': f'microalgas_equipo={elegido}'}).headers)
        self.assertNotIn('set-cookie', cliente.get('/', headers={'Cookie': 'microalgas_equipo=<script>'}).headers)

    def test_descarga_para_excel_de_varios_nodos(self):
        almacen = AlmacenSQLite(self.ruta)
        poblar_simulacion(almacen, gateway='lab-pc', cantidad=2, horas_previas=1)
        almacen.actualizar_equipo('lab-pc', 'SIM000000001', {'alias': '=1+1', 'cultivo': 'Chlorella'})
        cliente = TestClient(crear_app(_cfg(self.ruta), publicador_orden=lambda *_: None))
        r = cliente.get('/api/v1/exportar.csv', params={
            'nodos': 'lab-pc:SIM000000001,lab-pc:SIM000000002', 'formato': 'excel',
        })
        self.assertEqual(r.status_code, 200)
        self.assertIn('microalgas_2_nodos.csv', r.headers['content-disposition'])
        filas = list(csv.DictReader(io.StringIO(r.text.lstrip('\ufeff')), delimiter=';'))
        self.assertEqual({f['Código'] for f in filas}, {'lab-pc:SIM000000001', 'lab-pc:SIM000000002'})
        self.assertEqual(filas[0]['Nodo'], "'=1+1")
        self.assertRegex(filas[0]['Fecha'], r'^\d\d-\d\d-\d{4} \d\d:00$')
        self.assertRegex(filas[0]['pH'], r'^\d+(,\d+)?$')
        self.assertLessEqual(float(filas[0]['pH mín.'].replace(',', '.')), float(filas[0]['pH máx.'].replace(',', '.')))
        self.assertEqual(cliente.get('/api/v1/exportar.csv').status_code, 422)
