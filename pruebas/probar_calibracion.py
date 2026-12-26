"""Pruebas de la calibración desde el panel: cuentas, API, recolector y actualización por Wi-Fi."""

import ctypes
from datetime import timedelta
import hashlib
import json
from pathlib import Path
import queue
import shutil
import subprocess
import tempfile
import unittest

from fastapi.testclient import TestClient

from pruebas.probar_api import _cfg
from servidor import actualizar_nodo
from servidor.almacen import AlmacenSQLite
from servidor.calibracion import RegistroCalibracion, calcular, resumir_vivo
from servidor.modelo import a_iso, ahora_utc
from servidor.recolector import EstadoRecolector, procesar_mensaje
from servidor.servidor import crear_app
from servidor.simulador import poblar_simulacion

FABRICA_PH = {'pendiente': 0.003848, 'intercepto': 0.424346, 'valida': False, 'id': ''}
FABRICA_TEMP = {'pendiente': 0.030303, 'intercepto': -20.7, 'valida': False, 'id': ''}
SIN_AJUSTE = {'pendiente': 1.0, 'intercepto': 0.0, 'valida': False, 'id': ''}
NODO = 'A842E3484AC0'


def puntos(*pares):
    return [{'crudo': c, 'referencia': r} for c, r in pares]


class PruebasCuentas(unittest.TestCase):
    def test_tres_soluciones_de_ph(self):
        r = calcular('ph', puntos((900, 4.01), (1650, 6.86), (2260, 9.18)), FABRICA_PH)
        self.assertTrue(r['valida'])
        self.assertGreater(r['r2'], 0.999)
        self.assertAlmostEqual(r['pendiente'] * 1650 + r['intercepto'], 6.86, delta=0.05)
        self.assertEqual(r['advertencias'], [])

    def test_puntos_desalineados_no_quedan_como_calibrada(self):
        r = calcular('ph', puntos((900, 4.01), (2200, 6.86), (2260, 9.18)), FABRICA_PH)
        self.assertFalse(r['valida'])
        self.assertTrue(r['advertencias'])

    def test_reconoce_los_vasos_cambiados(self):
        # Dos vasos cambiados dan una recta perfecta, pero al revés: antes se guardaba como buena.
        real = {'pendiente': 0.003348, 'intercepto': 1.476, 'valida': True, 'id': 'cal-20261223-171206'}
        crudos = {4.01: 742, 6.86: 1644, 9.18: 2280}
        for vigente in (FABRICA_PH, real):
            for pares, culpables in (
                (((2280, 4.01), (1644, 6.86), (742, 9.18)), {4.01, 9.18}),
                (((1644, 4.01), (742, 6.86), (2280, 9.18)), {4.01, 6.86}),
                (((742, 4.01), (2280, 6.86), (1644, 9.18)), {6.86, 9.18}),
                (((1644, 4.01), (742, 6.86)), {4.01, 6.86}),
                (((2280, 6.86), (1644, 9.18)), {6.86, 9.18}),
            ):
                with self.subTest(pares=pares, vigente=vigente['id']):
                    r = calcular('ph', puntos(*pares), vigente)
                    self.assertFalse(r['valida'])
                    self.assertEqual(r['revisar']['motivo'], 'cambiados')
                    self.assertEqual({pares[i][1] for i in r['revisar']['vasos']}, culpables)
            bien = calcular('ph', puntos(*((c, r) for r, c in crudos.items())), vigente)
            self.assertTrue(bien['valida'])
            self.assertIsNone(bien['revisar'])

    def test_dice_cual_vaso_repetir(self):
        # Agua de enjuague capturada como si fuera la solución de 9,18.
        r = calcular('ph', puntos((742, 4.01), (1644, 6.86), (1700, 9.18)), FABRICA_PH)
        self.assertEqual((r['revisar']['motivo'], r['revisar']['vasos']), ('no_calza', [2]))
        self.assertIn('9,18', r['revisar']['texto'])
        real = {'pendiente': 0.003348, 'intercepto': 1.476, 'valida': True, 'id': 'cal-1'}
        # Con dos vasos no hay un tercero que delate: se compara con la calibración anterior.
        self.assertEqual(calcular('ph', puntos((742, 4.01), (1000, 9.18)), real)['revisar']['motivo'], 'cambio_grande')
        self.assertTrue(calcular('ph', puntos((760, 4.01), (1650, 6.86)), real)['valida'])
        # Un solo vaso muy lejos de lo que marcaba una sonda ya calibrada.
        self.assertTrue(calcular('ph', puntos((1660, 6.86)), real)['valida'])
        self.assertIsNotNone(calcular('ph', puntos((742, 9.18)), real)['revisar'])

    def test_agua_fria_y_tibia_cambiadas(self):
        r = calcular('temperatura', puntos((1900, 12.0), (1100, 35.0)), FABRICA_TEMP)
        self.assertEqual(r['revisar']['motivo'], 'cambiados')

    def test_valores_mal_escritos(self):
        for metrica, ps in (('conductividad', puntos((1300, 1.413))), ('orp', puntos((210, 25600)))):
            with self.subTest(metrica=metrica), self.assertRaises(ValueError):
                calcular(metrica, ps, SIN_AJUSTE)

    def test_un_punto_corrige_la_diferencia(self):
        r = calcular('temperatura', puntos((1500, 25.0)), FABRICA_TEMP)
        self.assertEqual(r['pendiente'], FABRICA_TEMP['pendiente'])
        self.assertAlmostEqual(r['pendiente'] * 1500 + r['intercepto'], 25.0)
        self.assertTrue(r['valida'])
        self.assertFalse(calcular('ph', puntos((1500, 7.0)), FABRICA_PH)['valida'])

    def test_un_punto_de_conductividad_corrige_la_escala(self):
        r = calcular('conductividad', puntos((1300, 1413)), SIN_AJUSTE)
        self.assertEqual(r['intercepto'], 0.0)
        self.assertAlmostEqual(r['pendiente'], 1413 / 1300)

    def test_rechaza_lo_que_no_sirve(self):
        for metrica, ps, vigente in (
            ('ph', [], FABRICA_PH),
            ('ph', puntos((3137, 4.01), (3137, 6.86), (3137, 9.18)), FABRICA_PH),  # Saturado: no se mueve
            ('ph', puntos((3137, 4.01), (3139, 9.18)), FABRICA_PH),
            ('ph', puntos((900, 7.0), (1200, 7.0)), FABRICA_PH),
            ('ph', puntos((900, 40.0)), FABRICA_PH),
            ('conductividad', puntos((0, 1413)), SIN_AJUSTE),
        ):
            with self.subTest(metrica=metrica, ps=ps), self.assertRaises(ValueError):
                calcular(metrica, ps, vigente)

    def test_estable_solo_cuando_deja_de_moverse(self):
        def vivo(valores):
            return {'muestras': [{'recibido_en': a_iso(ahora_utc()), 'restan_seg': 100,
                                  'mediciones': {'ph': {'crudo': v * 100, 'valor': v, 'error': None}}} for v in valores]}
        self.assertFalse(resumir_vivo(vivo([7.0, 7.0]))['medidas']['ph']['estable'])
        self.assertFalse(resumir_vivo(vivo([6, 6.2, 6.4, 6.6, 6.8, 7.0]))['medidas']['ph']['estable'])
        quieto = resumir_vivo(vivo([5, 6, 7.0, 7.01, 7.0, 7.01, 7.0, 7.0]))
        self.assertTrue(quieto['activo'] and quieto['medidas']['ph']['estable'])
        self.assertAlmostEqual(quieto['medidas']['ph']['promedio_crudo'], 700.33, delta=0.1)
        tarde = resumir_vivo(vivo([7] * 6), ahora=ahora_utc() + timedelta(minutes=1))
        self.assertFalse(tarde['activo'])


class PruebasFlujo(unittest.TestCase):
    """Panel → orden → nodo → recolector → panel, con un nodo de mentira."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        ruta = str(Path(self.tmp.name) / 'cal.sqlite3')
        self.cfg = _cfg(ruta)
        self.almacen = AlmacenSQLite(ruta)
        self.estado = EstadoRecolector(ruta)
        self.ordenes = []
        self.cliente = TestClient(crear_app(self.cfg, publicador_orden=lambda gw, nd, o: self.ordenes.append((nd, o))))
        self.url = f'/api/v1/nodos/lab-pc/{NODO}/calibracion'

    def llega(self, canal, datos):
        return procesar_mensaje(f'microalgas/lab-pc/{NODO}/{canal}', json.dumps(datos).encode(),
                                config=self.cfg, almacen=self.almacen, estado=self.estado, publicar_acuse=lambda *_: None)

    def ajustes(self, **ph):
        return {'version': 2, 'perfil': 'esp32_clasico_analogico', 'firmware': '2.2.0', 'intervalo_seg': 60,
                'calibrando_seg': 0, 'respuesta': {'id': '', 'error': None},
                'calibraciones': {'ph': {'unidad': 'pH', 'crudo': 'mV', **FABRICA_PH, **ph}}}

    def test_nodo_antiguo_no_se_puede_calibrar(self):
        r = self.cliente.get(self.url)
        self.assertEqual(r.status_code, 409)
        self.assertIn('2.2.0', r.json()['detail'])
        self.assertEqual(self.cliente.post(self.url + '/modo', json={'segundos': 60}).status_code, 409)
        self.assertEqual(self.ordenes, [])

    def test_calibrar_guardar_confirmar_y_restaurar(self):
        self.assertTrue(self.llega('ajustes', self.ajustes()))
        self.assertEqual(self.cliente.post(self.url + '/modo', json={'segundos': 180}).status_code, 200)
        self.assertEqual(self.ordenes[-1][1]['accion'], 'modo_calibracion')
        for _ in range(7):
            self.assertTrue(self.llega('vivo', {'restan_seg': 170, 'mediciones': {'ph': {'crudo': 900.0, 'valor': 3.89, 'error': None}}}))
        vivo = self.cliente.get(self.url).json()['vivo']
        self.assertTrue(vivo['activo'] and vivo['medidas']['ph']['estable'])
        self.assertEqual(self.almacen.documentos('minutos'), [], 'Las muestras de calibración no entran al historial')

        cuerpo = {'metrica': 'ph', 'puntos': puntos((900, 4.01), (1650, 6.86), (2260, 9.18)), 'nota': 'Buffers nuevos'}
        self.assertEqual(self.cliente.post(self.url + '/calcular', json=cuerpo).status_code, 200)
        self.assertEqual(self.cliente.get(self.url).json()['historial'], [], 'Calcular no guarda nada')
        guardada = self.cliente.post(self.url + '/guardar', json=cuerpo).json()
        orden = self.ordenes[-1][1]
        self.assertEqual((orden['accion'], orden['metrica'], orden['id'], orden['valida']), ('calibrar', 'ph', guardada['id'], True))
        self.assertLessEqual(len(guardada['id']), 23, 'Debe caber en la memoria del ESP32')
        self.assertFalse(self.cliente.get(self.url).json()['historial'][0]['vigente'], 'Falta que el nodo la confirme')

        self.llega('ajustes', self.ajustes(pendiente=orden['pendiente'], intercepto=orden['intercepto'], valida=True, id=orden['id']))
        self.assertTrue(self.cliente.get(self.url).json()['historial'][0]['vigente'])
        self.almacen.actualizar_equipo('lab-pc', NODO, {})
        visto = self.cliente.get('/api/v1/nodos').json()['nodos'][0]['calibraciones']['ph']
        self.assertTrue(visto['calibrada'] and visto['valida'])
        self.assertEqual(visto['fecha'][:16], a_iso(ahora_utc())[:16])

        enviadas = len(self.ordenes)
        cambiados = self.cliente.post(self.url + '/guardar', json={'metrica': 'ph', 'puntos': puntos((2260, 4.01), (1650, 6.86), (900, 9.18))})
        self.assertEqual(cambiados.status_code, 422)
        self.assertIn('pH 4,01 y pH 9,18', cambiados.json()['detail'])
        self.assertEqual(len(self.ordenes), enviadas, 'Con vasos cambiados no se manda nada al nodo')

        self.cliente.post(self.url + '/restaurar', json={'metrica': 'ph'})
        self.assertEqual(self.ordenes[-1][1]['accion'], 'restaurar_calibracion')
        self.cliente.post(self.url + '/restaurar', json={'metrica': 'ph', 'id': guardada['id']})
        self.assertEqual(self.ordenes[-1][1]['pendiente'], orden['pendiente'])
        self.assertEqual(self.cliente.post(self.url + '/restaurar', json={'metrica': 'ph', 'id': 'otra'}).status_code, 404)
        self.assertEqual(self.cliente.post(self.url + '/guardar', json={**cuerpo, 'metrica': 'orp'}).status_code, 422)

    def test_nodo_calibrando_no_parece_caido(self):
        poblar_simulacion(self.almacen, gateway='lab-pc', cantidad=1, horas_previas=1)
        nodo = self.almacen.documentos('equipos')[0]['nodo']
        self.assertFalse(self.cliente.get('/api/v1/nodos').json()['nodos'][0]['calibrando'])
        RegistroCalibracion(self.almacen, 'lab-pc', nodo).agregar_muestra(
            {'recibido_en': a_iso(ahora_utc()), 'restan_seg': 9, 'mediciones': {'ph': {'crudo': 1.0, 'valor': 7.0, 'error': None}}})
        visto = self.cliente.get('/api/v1/nodos').json()['nodos'][0]
        self.assertTrue(visto['calibrando'] and visto['reciente'])

    def test_mensajes_malos_se_rechazan(self):
        for canal, datos in (('ajustes', {}), ('ajustes', {'calibraciones': {'ph': {'pendiente': 'x'}}}), ('vivo', {}), ('vivo', {'mediciones': {'ph': 3}})):
            with self.subTest(canal=canal, datos=datos):
                self.assertFalse(self.llega(canal, datos))


class NodoFalso:
    """Imita al ESP32 recibiendo una versión nueva, con un bloque perdido en el camino."""

    def __init__(self, mensajes, *, perfil='esp32_clasico_analogico', perder=2048):
        self.mensajes, self.perfil, self.perder = mensajes, perfil, perder
        self.recibido, self.orden = b'', None
        self.ajustes('2.2.0')

    def poner(self, canal, datos):
        self.mensajes.put((f'microalgas/lab-pc/{NODO}/{canal}', json.dumps(datos).encode()))

    def ajustes(self, version, error=None):
        self.poner('ajustes', {'perfil': self.perfil, 'firmware': version, 'respuesta': {'id': (self.orden or {}).get('id_orden', ''), 'error': error}})

    def pedir(self):
        self.poner('actualizacion', {'estado': 'recibiendo', 'pide': len(self.recibido)})

    def publish(self, tema, carga, qos=0):
        if tema.endswith('/orden'):
            self.orden = json.loads(carga)
            self.pedir()
            return
        posicion = int.from_bytes(carga[:4], 'little')
        if posicion == self.perder:
            self.perder = None
            self.pedir()
            return
        assert posicion == len(self.recibido) and len(carga) <= 4 + 2048
        self.recibido += carga[4:]
        if len(self.recibido) < self.orden['tam']:
            self.pedir()
        else:
            bien = hashlib.sha256(self.recibido).hexdigest() == self.orden['sha256']
            self.poner('actualizacion', {'estado': 'lista' if bien else 'error', 'detalle': 'SHA_DISTINTO'})


class PruebasActualizacion(unittest.TestCase):
    FIRMWARE = b'\xe9' + bytes(range(256)) * 40 + b'MICROALGAS_FW|esp32_clasico_analogico|2.3.0|' + b'\0' * 777

    def test_entrega_completa_aunque_se_pierda_un_bloque(self):
        mensajes = queue.Queue()
        nodo = NodoFalso(mensajes)
        avisos = []

        def avisar(texto):
            avisos.append(texto)
            if 'reiniciando' in texto:
                nodo.ajustes('2.3.0')
        reloj = iter(range(1000, 100000, 5))
        original, actualizar_nodo.time.time = actualizar_nodo.time.time, lambda: next(reloj)
        try:
            actualizar_nodo.actualizar(nodo, f'microalgas/lab-pc/{NODO}', mensajes, self.FIRMWARE, 'esp32_clasico_analogico', '2.3.0', avisar)
        finally:
            actualizar_nodo.time.time = original
        self.assertEqual(nodo.recibido, self.FIRMWARE)
        self.assertIn('2.3.0', avisos[-1])

    def test_no_envia_a_un_perfil_distinto(self):
        mensajes = queue.Queue()
        nodo = NodoFalso(mensajes, perfil='esp32_s3_analogico')
        with self.assertRaises(actualizar_nodo.ErrorActualizacion):
            actualizar_nodo.actualizar(nodo, 'b', mensajes, self.FIRMWARE, 'esp32_clasico_analogico', '2.3.0', lambda _: None)
        self.assertIsNone(nodo.orden)

    def test_solo_acepta_firmware_de_este_proyecto(self):
        with tempfile.TemporaryDirectory() as carpeta:
            ruta = Path(carpeta) / 'fw.bin'
            ruta.write_bytes(self.FIRMWARE)
            self.assertEqual(actualizar_nodo.leer_firmware(ruta)[1:], ('esp32_clasico_analogico', '2.3.0'))
            for malo in (b'hola', self.FIRMWARE[1:], b'\xe9' + b'\0' * 500, self.FIRMWARE + b'CAMBIAR_CLAVE'):
                ruta.write_bytes(malo)
                with self.assertRaises(actualizar_nodo.ErrorActualizacion):
                    actualizar_nodo.leer_firmware(ruta)


class Recta(ctypes.Structure):
    _fields_ = [('pendiente', ctypes.c_float), ('intercepto', ctypes.c_float)]


@unittest.skipUnless(shutil.which('cc') or shutil.which('gcc'), 'No hay compilador de C')
class PruebasRectaFirmware(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        salida = Path(cls.tmp.name) / 'recta.so'
        fuente = Path(__file__).resolve().parents[1] / 'firmware' / 'comun' / 'recta.c'
        subprocess.run([shutil.which('cc') or 'gcc', '-shared', '-fPIC', '-Wall', '-Wextra', '-Werror', str(fuente), '-o', str(salida), '-lm'], check=True)
        cls.lib = ctypes.CDLL(str(salida))
        f = ctypes.c_float
        cls.lib.recta_es_valida.argtypes, cls.lib.recta_es_valida.restype = [f, f], ctypes.c_bool
        cls.lib.recta_convertir.argtypes = [ctypes.POINTER(Recta), f, f, f, ctypes.POINTER(f)]
        cls.lib.recta_convertir.restype = ctypes.c_bool
        cls.lib.recta_id_valido.argtypes, cls.lib.recta_id_valido.restype = [ctypes.c_char_p, ctypes.c_int], ctypes.c_bool

    def convertir(self, a, b, crudo, minimo=0, maximo=0):
        valor = ctypes.c_float()
        dentro = self.lib.recta_convertir(ctypes.byref(Recta(a, b)), crudo, minimo, maximo, ctypes.byref(valor))
        return dentro, valor.value

    def test_convierte_igual_que_el_firmware_anterior(self):
        dentro, ph = self.convertir(0.003848, 0.424346, 1399, 0, 14)
        self.assertTrue(dentro)
        self.assertAlmostEqual(ph, 5.8077, places=3)
        _, temp = self.convertir(5 / 3.3 * 20 / 1000, -20.7, 1563)
        self.assertAlmostEqual(temp, 26.6636, places=3)

    def test_recorta_solo_si_hay_rango(self):
        self.assertEqual(self.convertir(1, 0, 15, 0, 14), (False, 14.0))
        self.assertEqual(self.convertir(1, 0, -40), (True, -40.0))

    def test_rechaza_rectas_e_identificadores_malos(self):
        self.assertTrue(self.lib.recta_es_valida(0.0038, 0.42))
        for a, b in ((0, 1), (float('nan'), 0), (1, float('inf')), (1e9, 0)):
            self.assertFalse(self.lib.recta_es_valida(a, b))
        self.assertTrue(self.lib.recta_id_valido(b'cal-20261223-153000', 23))
        for malo in (b'', b'a b', b'"x"', b'x' * 24):
            self.assertFalse(self.lib.recta_id_valido(malo, 23))


if __name__ == '__main__':
    unittest.main()
