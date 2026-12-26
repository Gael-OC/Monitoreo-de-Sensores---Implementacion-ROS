"""Pruebas del respaldo diario: limpieza de antiguos, sin Internet y sin base."""

import json
from pathlib import Path
import tempfile
import unittest

from servidor.almacen import AlmacenSQLite
from servidor.configuracion import Configuracion
from servidor.mantenimiento import podar_respaldos, respaldar, respaldo_diario
from servidor.sincronizador import SincronizadorAtlas


class PruebasRespaldo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.raiz = Path(tmp.name)
        self.sqlite = self.raiz / 'datos.sqlite3'
        AlmacenSQLite(self.sqlite)

    def _cfg(self, **cambios):
        base = dict(
            id_gateway='lab-pc', modo_servidor='gateway', ruta_sqlite=str(self.sqlite),
            dias_minutos_locales=7, dias_minutos_emergencia=2,
            gib_minimos_alerta_disco=5, gib_minimos_critico_disco=2,
            mqtt_host='127.0.0.1', mqtt_puerto=1883, mqtt_usuario='', mqtt_clave='',
            segundos_publicar_hora=15, nodos_permitidos=frozenset(),
            mongo_uri='', mongo_bd='test', prefijo_colecciones='t_',
            segundos_actualizar_ultima_remota=120, host_web='127.0.0.1', puerto_web=8000,
            zona_horaria='America/Santiago',
            ruta_respaldos=str(self.raiz / 'respaldos'), respaldos_a_conservar=3,
        )
        base.update(cambios)
        return Configuracion(**base)

    def _falso(self, carpeta, dia, *, completo=True):
        d = carpeta / f'respaldo-202601{dia:02d}T033000Z'
        d.mkdir(parents=True)
        if completo:
            (d / 'SHA256SUMS.json').write_text('{}')
        return d

    def test_diario_crea_copia_verificada_en_subcarpeta(self):
        destino = respaldo_diario(self._cfg())
        self.assertEqual(destino.parent, self.raiz / 'respaldos' / 'diarios')
        manifiesto = json.loads((destino / 'SHA256SUMS.json').read_text())
        self.assertIn('microalgas.sqlite3', manifiesto)

    def test_actualizar_respalda_aunque_la_nube_falle(self):
        from unittest.mock import patch
        from pymongo.errors import ServerSelectionTimeoutError
        from servidor import mantenimiento

        cfg = self._cfg(mongo_uri='mongodb://127.0.0.1:1')
        with patch.object(mantenimiento, 'cargar_configuracion', return_value=cfg), \
                patch.object(SincronizadorAtlas, 'exportar', side_effect=ServerSelectionTimeoutError('x')):
            with patch('sys.argv', ['mantenimiento', 'respaldar', '--tolerar-sin-atlas']):
                mantenimiento.main()
            # A mano y sin la opción, sigue avisando con un error.
            with patch('sys.argv', ['mantenimiento', 'respaldar']), self.assertRaises(ServerSelectionTimeoutError):
                mantenimiento.main()
        hechos = list((self.raiz / 'respaldos').glob('respaldo-*/SHA256SUMS.json'))
        self.assertTrue(any('microalgas.sqlite3' in json.loads(h.read_text()) for h in hechos))

    def test_poda_conserva_los_mas_nuevos_y_no_toca_lo_ajeno(self):
        carpeta = self.raiz / 'respaldos' / 'diarios'
        dias = [self._falso(carpeta, n) for n in range(1, 6)]
        roto = self._falso(carpeta, 6, completo=False)
        nuevo = self._falso(carpeta, 7)
        ajena = carpeta / 'fotos'
        ajena.mkdir()
        manual = self._falso(carpeta.parent, 1)

        podar_respaldos(carpeta, 3)

        self.assertEqual(
            sorted(d.name for d in carpeta.iterdir()),
            sorted(['fotos', dias[3].name, dias[4].name, nuevo.name]),
        )
        self.assertFalse(roto.exists())
        self.assertTrue(manual.exists())

    def test_sin_base_local_falla_y_no_borra_nada(self):
        carpeta = self.raiz / 'respaldos' / 'diarios'
        viejos = [self._falso(carpeta, n) for n in range(1, 6)]
        with self.assertRaises(SystemExit):
            respaldo_diario(self._cfg(ruta_sqlite=str(self.raiz / 'no-existe.sqlite3')))
        self.assertTrue(all(d.exists() for d in viejos))

    def test_sin_atlas_el_diario_guarda_sqlite_y_el_manual_avisa_fallando(self):
        cfg = self._cfg(mongo_uri='mongodb://127.0.0.1:1')
        destino = respaldo_diario(cfg)
        self.assertEqual(
            sorted(p.name for p in destino.iterdir()),
            ['SHA256SUMS.json', 'microalgas.sqlite3'],
        )
        with self.assertRaises(Exception):
            respaldar(cfg, carpeta_base=self.raiz / 'manual')

    def test_exportar_no_corta_en_50000_documentos(self):
        class Coleccion:
            def find(self, _filtro):
                return ({'_id': str(i)} for i in range(50_001))

        atlas = SincronizadorAtlas(self._cfg(mongo_uri='mongodb://127.0.0.1:1'))
        atlas.bd = {'t_equipos': Coleccion()}
        self.assertEqual(len(atlas.exportar('equipos')), 50_001)


if __name__ == '__main__':
    unittest.main()
