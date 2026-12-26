"""Actualización automática: qué instala, qué no, y que vuelva atrás si algo falla."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

GUION = Path(__file__).resolve().parents[1] / 'scripts' / 'autoactualizar.sh'

# Reemplazos de los programas del sistema: anotan lo que se les pide y responden lo que diga la prueba.
FALSOS = {
    'systemctl': '''case "$1" in
  show) echo "${PID_FIJO:-1}";;
  is-active) grep -q roto "$REPO/servidor/app.py" && exit 1; exit 0;;
esac''',
    'sudo': 'echo "$*" >> "$REGISTRO"',
    'sleep': 'exit 0',
    'curl': '''case "$*" in
  *api.github.com*) cat "$REPO/../pruebas.json";;
  */api/v1/nodos*) case "$*" in *-o*) ;; *) cat "$REPO/../nodos.json";; esac;;
esac''',
}


@unittest.skipUnless(shutil.which('git') and shutil.which('bash'), 'Necesita git y bash')
class PruebasAutoactualizar(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.autor, self.pi, self.registro = base / 'autor', base / 'pi', base / 'registro.txt'
        bin_falso = base / 'bin'
        bin_falso.mkdir()
        for nombre, cuerpo in FALSOS.items():
            self.ejecutable(bin_falso / nombre, cuerpo)
        self.entorno = {
            **os.environ, 'PATH': f'{bin_falso}:{os.environ["PATH"]}', 'REPO': str(self.pi), 'REGISTRO': str(self.registro),
            'GIT_AUTHOR_NAME': 'x', 'GIT_AUTHOR_EMAIL': 'x@x', 'GIT_COMMITTER_NAME': 'x', 'GIT_COMMITTER_EMAIL': 'x@x',
            'GIT_CONFIG_GLOBAL': os.devnull,
        }
        self.git(base, 'init', '-q', '--bare', '-b', 'main', 'origen.git')
        self.git(base, 'clone', '-q', 'origen.git', 'autor')
        self.git(self.autor, 'checkout', '-q', '-B', 'main')
        (self.autor / 'scripts').mkdir()
        shutil.copy(GUION, self.autor / 'scripts')
        (self.autor / '.gitignore').write_text('datos/\n.venv/\n')
        self.subir({'servidor/app.py': 'uno', 'servidor/requisitos.txt': 'a', 'servidor/panel/x.js': '1'})
        self.git(base, 'clone', '-q', 'origen.git', 'pi')
        self.ejecutable(self.pi / '.venv/bin/python', f'''case "$*" in
  "-m pip"*) echo pip >> "$REGISTRO";;
  *cargar_configuracion*) echo copia >> "$REGISTRO";;
  *) exec "{sys.executable}" "$@";;
esac''')
        self.pruebas('completed', 'success')
        self.calibrando(False)

    def ejecutable(self, ruta, cuerpo):
        ruta.parent.mkdir(parents=True, exist_ok=True)
        ruta.write_text('#!/bin/bash\n' + cuerpo + '\n')
        ruta.chmod(0o755)

    def git(self, donde, *orden):
        return subprocess.run(['git', *orden], cwd=donde, env=self.entorno, check=True, capture_output=True, text=True).stdout.strip()

    def subir(self, archivos):
        for nombre, texto in archivos.items():
            ruta = self.autor / nombre
            ruta.parent.mkdir(parents=True, exist_ok=True)
            ruta.write_text(texto)
        self.git(self.autor, 'add', '-A')
        self.git(self.autor, 'commit', '-qm', 'cambio')
        self.git(self.autor, 'push', '-q', 'origin', 'main')
        return self.git(self.autor, 'rev-parse', 'HEAD')

    def pruebas(self, estado, conclusion):
        valor = f'"{conclusion}"' if conclusion else 'null'
        (self.pi.parent / 'pruebas.json').write_text(f'{{"workflow_runs":[{{"status":"{estado}","conclusion":{valor}}}]}}')

    def calibrando(self, si):
        (self.pi.parent / 'nodos.json').write_text('{"nodos":[{"calibrando":%s}]}' % str(si).lower())

    def correr(self):
        r = subprocess.run(['bash', 'scripts/autoactualizar.sh'], cwd=self.pi, env=self.entorno, capture_output=True, text=True, timeout=30)
        return r.returncode, r.stdout + r.stderr

    def version(self):
        return self.git(self.pi, 'rev-parse', 'HEAD')

    def hecho(self):
        return self.registro.read_text() if self.registro.exists() else ''

    def test_sin_novedades_no_hace_nada(self):
        self.assertEqual(self.correr(), (0, ''))
        self.assertEqual(self.hecho(), '')

    def test_solo_panel_no_reinicia(self):
        nueva = self.subir({'servidor/panel/x.js': '2'})
        self.assertEqual(self.correr()[0], 0)
        self.assertEqual((self.version(), self.hecho()), (nueva, ''))

    def test_servidor_copia_la_base_y_reinicia(self):
        nueva = self.subir({'servidor/app.py': 'dos'})
        codigo, texto = self.correr()
        self.assertEqual((codigo, self.version()), (0, nueva), texto)
        self.assertTrue(self.hecho().startswith('copia\n'))
        self.assertIn('systemctl restart microalgas-recolector.service microalgas-panel.service', self.hecho())
        self.assertNotIn('pip', self.hecho())
        self.assertFalse((self.pi / 'datos/autoactualizar.en_curso').exists())

    def test_dependencia_nueva_se_instala(self):
        self.subir({'servidor/requisitos.txt': 'b'})
        self.correr()
        self.assertIn('pip', self.hecho())

    def test_espera_o_rechaza_segun_las_pruebas(self):
        antes = self.version()
        self.subir({'servidor/app.py': 'dos'})
        for estado, conclusion in (('in_progress', ''), ('completed', 'failure'), ('completed', 'cancelled')):
            self.pruebas(estado, conclusion)
            self.assertEqual(self.correr()[0], 0)
            self.assertEqual(self.version(), antes)
        (self.pi.parent / 'pruebas.json').write_text('{"workflow_runs":[]}')
        self.correr()
        self.assertEqual((self.version(), self.hecho()), (antes, ''))

    def test_vuelve_atras_y_no_reintenta_hasta_el_arreglo(self):
        antes = self.version()
        self.subir({'servidor/app.py': 'roto'})
        codigo, texto = self.correr()
        self.assertEqual((codigo, self.version()), (1, antes), texto)
        self.assertIn('La versión anterior está funcionando', texto)
        self.registro.unlink()
        self.assertEqual(self.correr(), (0, ''))
        self.assertEqual(self.hecho(), '')
        arreglo = self.subir({'servidor/app.py': 'tres'})
        self.correr()
        self.assertEqual(self.version(), arreglo)

    def test_espera_mientras_calibran(self):
        antes = self.version()
        nueva = self.subir({'servidor/app.py': 'dos'})
        self.calibrando(True)
        self.correr()
        self.assertEqual((self.version(), self.hecho()), (antes, ''))
        self.calibrando(False)
        self.correr()
        self.assertEqual(self.version(), nueva)

    def test_no_pisa_cambios_hechos_a_mano(self):
        antes = self.version()
        self.subir({'servidor/panel/x.js': '2'})
        (self.pi / 'servidor/app.py').write_text('a mano')
        self.assertEqual(self.correr()[0], 1)
        self.assertEqual(self.version(), antes)
        self.assertEqual((self.pi / 'servidor/app.py').read_text(), 'a mano')

    def test_pausa(self):
        antes = self.version()
        self.subir({'servidor/panel/x.js': '2'})
        (self.pi / 'datos').mkdir()
        (self.pi / 'datos/autoactualizar.pausa').touch()
        self.correr()
        self.assertEqual(self.version(), antes)

    def test_retoma_una_instalacion_cortada(self):
        antes = self.version()
        self.subir({'servidor/app.py': 'roto'})
        self.git(self.pi, 'pull', '-q')
        (self.pi / 'datos').mkdir()
        (self.pi / 'datos/autoactualizar.en_curso').write_text(antes)
        self.assertEqual(self.correr()[0], 1)
        self.assertEqual(self.version(), antes)


if __name__ == '__main__':
    unittest.main()
