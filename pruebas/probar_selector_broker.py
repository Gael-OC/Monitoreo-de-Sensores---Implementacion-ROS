"""Pruebas de la alternancia local/Tailscale del firmware (C compilado en el PC)."""

import ctypes
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

FUENTE = Path(__file__).resolve().parents[1] / 'firmware' / 'comun' / 'selector_broker.c'
COMPILADOR = shutil.which('cc') or shutil.which('gcc')
LOCAL, TAILSCALE = 0, 1


class Selector(ctypes.Structure):
    _fields_ = [('ruta', ctypes.c_int), ('sin_conexion_desde_ms', ctypes.c_int64)]


@unittest.skipUnless(COMPILADOR, 'No hay compilador de C')
class PruebasSelectorBroker(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        salida = Path(cls.tmp.name) / 'selector.so'
        subprocess.run(
            [COMPILADOR, '-shared', '-fPIC', '-Wall', '-Werror', str(FUENTE), '-o', str(salida)],
            check=True,
        )
        cls.lib = ctypes.CDLL(str(salida))
        cls.lib.selector_broker_evaluar.restype = ctypes.c_bool
        cls.lib.selector_broker_evaluar.argtypes = [
            ctypes.POINTER(Selector), ctypes.c_int64, ctypes.c_bool, ctypes.c_bool,
        ]

    def setUp(self):
        self.s = Selector()
        self.lib.selector_broker_iniciar(ctypes.byref(self.s))

    def evaluar(self, ms, conectado=False, tunel=True):
        return self.lib.selector_broker_evaluar(ctypes.byref(self.s), ms, conectado, tunel)

    def test_parte_local_y_pasa_a_tailscale_al_vencer_el_plazo(self):
        self.assertEqual(self.s.ruta, LOCAL)
        self.assertFalse(self.evaluar(0))
        self.assertFalse(self.evaluar(19_999))
        self.assertTrue(self.evaluar(20_000))
        self.assertEqual(self.s.ruta, TAILSCALE)

    def test_vuelve_a_local_si_tailscale_tampoco_conecta(self):
        self.evaluar(0)
        self.evaluar(20_000)
        self.assertFalse(self.evaluar(59_999))
        self.assertTrue(self.evaluar(60_000))
        self.assertEqual(self.s.ruta, LOCAL)

    def test_sin_tunel_se_queda_en_local_y_cambia_apenas_esta_listo(self):
        self.evaluar(0, tunel=False)
        self.assertFalse(self.evaluar(500_000, tunel=False))
        self.assertEqual(self.s.ruta, LOCAL)
        self.assertTrue(self.evaluar(500_250, tunel=True))
        self.assertEqual(self.s.ruta, TAILSCALE)

    def test_conectado_reinicia_el_conteo(self):
        self.evaluar(0)
        self.assertFalse(self.evaluar(15_000, conectado=True))
        self.assertFalse(self.evaluar(100_000))
        self.assertFalse(self.evaluar(119_999))
        self.assertTrue(self.evaluar(120_000))

    def test_pausa_sin_wifi_no_cuenta_como_fallo(self):
        self.evaluar(0)
        self.lib.selector_broker_pausar(ctypes.byref(self.s))
        self.assertFalse(self.evaluar(300_000))
        self.assertEqual(self.s.ruta, LOCAL)


if __name__ == '__main__':
    unittest.main()
