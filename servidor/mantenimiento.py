"""Herramienta CLI de mantenimiento seguro: respaldar, verificar y reiniciar pruebas.

Uso:
  python -m servidor.mantenimiento respaldar
  python -m servidor.mantenimiento respaldar --diario
  python -m servidor.mantenimiento verificar
  python -m servidor.mantenimiento reiniciar-pruebas --confirmar
"""

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
import sqlite3

from pymongo.errors import PyMongoError

from .almacen import AlmacenSQLite
from .configuracion import Configuracion, RAIZ_PROYECTO, cargar_configuracion
from .sincronizador import SincronizadorAtlas


def _sha256(ruta: Path) -> str:
    h = hashlib.sha256()
    with ruta.open('rb') as f:
        for bloque in iter(lambda: f.read(1 << 20), b''):
            h.update(bloque)
    return h.hexdigest()


NOMBRE_RESPALDO = re.compile(r'respaldo-\d{8}T\d{6}Z')


def respaldar(
    config: Configuracion,
    carpeta_base: Path | None = None,
    *,
    tolerar_sin_atlas: bool = False,
) -> Path:
    marca = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    destino = (carpeta_base or Path(config.ruta_respaldos)) / f'respaldo-{marca}'
    destino.mkdir(parents=True, exist_ok=True)
    manifiesto = {}

    if Path(config.ruta_sqlite).is_file():
        copia_sql = destino / 'microalgas.sqlite3'
        origen = sqlite3.connect(f'file:{config.ruta_sqlite}?mode=ro', uri=True)
        copia = sqlite3.connect(str(copia_sql))
        try:
            origen.backup(copia)
            estado = copia.execute('PRAGMA integrity_check').fetchone()[0]
            if estado != 'ok':
                raise RuntimeError(f'Respaldo SQLite corrupto: {estado}')
        finally:
            copia.close()
            origen.close()
        manifiesto[copia_sql.name] = _sha256(copia_sql)

    if config.mongo_uri:
        atlas = SincronizadorAtlas(config)
        try:
            for col in ('equipos', 'ultima_lectura', 'horas', 'horas_sin_fecha'):
                docs = atlas.exportar(col)
                archivo = destino / f'atlas_{col}.json'
                archivo.write_text(
                    json.dumps(docs, ensure_ascii=False, default=str, indent=2),
                    encoding='utf-8',
                )
                manifiesto[archivo.name] = _sha256(archivo)
        except PyMongoError as error:
            if not tolerar_sin_atlas:
                raise
            for archivo in destino.glob('atlas_*.json'):
                archivo.unlink()
                manifiesto.pop(archivo.name, None)
            print(f'AVISO: Atlas no disponible ({type(error).__name__}); se respaldó solo SQLite.')
        finally:
            atlas.cerrar()

    (destino / 'SHA256SUMS.json').write_text(
        json.dumps(manifiesto, indent=2, ensure_ascii=False),
        encoding='utf-8',
    )
    print(f'Respaldo creado y verificado en: {destino}')
    return destino


def podar_respaldos(carpeta: Path, conservar: int) -> list[Path]:
    """Deja los `conservar` respaldos completos más nuevos de la carpeta diaria."""
    propios = sorted(
        d for d in carpeta.iterdir()
        if d.is_dir() and not d.is_symlink() and NOMBRE_RESPALDO.fullmatch(d.name)
    )
    completos = [d for d in propios if (d / 'SHA256SUMS.json').is_file()]
    if not completos:
        return []
    mantener = set(completos[-conservar:])
    borrados = [d for d in propios if d not in mantener and d.name < completos[-1].name]
    for d in borrados:
        shutil.rmtree(d)
    return borrados


def respaldo_diario(config: Configuracion) -> Path:
    """Respaldo sin supervisión: funciona sin Internet y limpia los antiguos.

    Usa la subcarpeta `diarios`, así los respaldos hechos a mano nunca se borran.
    """
    # Sin base local no se respalda nada útil: fallar antes de podar los anteriores.
    if config.modo_servidor == 'gateway' and not Path(config.ruta_sqlite).is_file():
        raise SystemExit(f'No existe SQLite en: {config.ruta_sqlite}; no se hizo respaldo.')
    carpeta = Path(config.ruta_respaldos) / 'diarios'
    destino = respaldar(config, carpeta_base=carpeta, tolerar_sin_atlas=True)
    borrados = podar_respaldos(carpeta, config.respaldos_a_conservar)
    if borrados:
        print(f'Respaldos antiguos borrados: {len(borrados)}')
    return destino


def verificar(config: Configuracion) -> int:
    ruta = Path(config.ruta_sqlite)
    if not ruta.is_file():
        print(f'No existe SQLite aún en: {ruta}')
        return 1
    db = sqlite3.connect(f'file:{ruta}?mode=ro', uri=True)
    try:
        chequeo = db.execute('PRAGMA integrity_check').fetchone()[0]
        print(f'Integridad SQLite: {chequeo}')
        for tipo, pendiente, total in db.execute(
            'SELECT tipo, pendiente, count(*) FROM registros GROUP BY tipo, pendiente ORDER BY tipo, pendiente'
        ):
            print(f'  {tipo:18s} pendiente={pendiente} total={total}')
        seg = db.execute('SELECT count(*) FROM segmentos_hora').fetchone()[0]
        print(f'  segmentos_hora     total={seg}')
    finally:
        db.close()
    return 0


def reiniciar_pruebas(
    config: Configuracion,
    *,
    confirmar: bool,
    conservar_equipos: bool = True,
    carpeta_base: Path | None = None,
) -> None:
    if not confirmar:
        raise SystemExit('Para borrar datos de prueba debes indicar --confirmar (siempre respalda primero).')
    respaldar(config, carpeta_base=carpeta_base)

    if Path(config.ruta_sqlite).is_file():
        almacen = AlmacenSQLite(config.ruta_sqlite)
        with almacen.conectar(escritura=True) as db:
            if conservar_equipos:
                db.execute("DELETE FROM registros WHERE tipo != 'equipos'")
                db.execute("UPDATE registros SET pendiente = 1 WHERE tipo = 'equipos'")
            else:
                db.execute('DELETE FROM registros')
            db.execute('DELETE FROM segmentos_hora')
        print('SQLite de pruebas limpiada (respaldo previo guardado).')

    if config.mongo_uri:
        atlas = SincronizadorAtlas(config)
        try:
            atlas.conectar()
            for col in ('ultima_lectura', 'horas', 'horas_sin_fecha'):
                atlas.coleccion(col).delete_many({'gateway_id': config.id_gateway})
            if not conservar_equipos:
                atlas.coleccion('equipos').delete_many({'gateway_id': config.id_gateway})
            print('Colecciones de prueba en Atlas limpiadas para este gateway.')
        finally:
            atlas.cerrar()


def main() -> None:
    parser = argparse.ArgumentParser(description='Mantenimiento del sistema Microalgas v2')
    sub = parser.add_subparsers(dest='comando', required=True)
    p_resp = sub.add_parser('respaldar', help='Respalda SQLite y colecciones v2 de Atlas con SHA-256')
    p_resp.add_argument('--tolerar-sin-atlas', action='store_true', help='Si la nube no responde, respalda solo la base local')
    p_resp.add_argument('--diario', action='store_true', help='Modo automático: tolera falta de Internet y poda')
    sub.add_parser('verificar', help='Revisa integridad y conteos de SQLite local')
    p_reset = sub.add_parser('reiniciar-pruebas', help='Respalda y borra datos de prueba')
    p_reset.add_argument('--confirmar', action='store_true', help='Confirmación explícita')
    p_reset.add_argument('--borrar-equipos', action='store_true', help='También borra alias y metadatos')

    args = parser.parse_args()
    cfg = cargar_configuracion()
    if args.comando == 'respaldar':
        respaldo_diario(cfg) if args.diario else respaldar(cfg, tolerar_sin_atlas=args.tolerar_sin_atlas)
    elif args.comando == 'verificar':
        raise SystemExit(verificar(cfg))
    elif args.comando == 'reiniciar-pruebas':
        reiniciar_pruebas(cfg, confirmar=args.confirmar, conservar_equipos=not args.borrar_equipos)


if __name__ == '__main__':
    main()
