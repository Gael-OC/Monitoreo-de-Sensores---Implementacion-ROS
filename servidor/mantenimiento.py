"""Herramienta CLI de mantenimiento seguro: respaldar, verificar y reiniciar pruebas.

Uso:
  python -m servidor.mantenimiento respaldar
  python -m servidor.mantenimiento verificar
  python -m servidor.mantenimiento reiniciar-pruebas --confirmar
"""

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3

from .almacen import AlmacenSQLite
from .configuracion import Configuracion, RAIZ_PROYECTO, cargar_configuracion
from .sincronizador import SincronizadorAtlas


def _sha256(ruta: Path) -> str:
    h = hashlib.sha256()
    with ruta.open('rb') as f:
        for bloque in iter(lambda: f.read(1 << 20), b''):
            h.update(bloque)
    return h.hexdigest()


def respaldar(config: Configuracion, carpeta_base: Path | None = None) -> Path:
    marca = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    destino = (carpeta_base or (RAIZ_PROYECTO / 'respaldos')) / f'respaldo-{marca}'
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
                docs = atlas.leer(col, propagar_error=True)
                archivo = destino / f'atlas_{col}.json'
                archivo.write_text(
                    json.dumps(docs, ensure_ascii=False, default=str, indent=2),
                    encoding='utf-8',
                )
                manifiesto[archivo.name] = _sha256(archivo)
        finally:
            atlas.cerrar()

    (destino / 'SHA256SUMS.json').write_text(
        json.dumps(manifiesto, indent=2, ensure_ascii=False),
        encoding='utf-8',
    )
    print(f'Respaldo creado y verificado en: {destino}')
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
    sub.add_parser('respaldar', help='Respalda SQLite y colecciones v2 de Atlas con SHA-256')
    sub.add_parser('verificar', help='Revisa integridad y conteos de SQLite local')
    p_reset = sub.add_parser('reiniciar-pruebas', help='Respalda y borra datos de prueba')
    p_reset.add_argument('--confirmar', action='store_true', help='Confirmación explícita')
    p_reset.add_argument('--borrar-equipos', action='store_true', help='También borra alias y metadatos')

    args = parser.parse_args()
    cfg = cargar_configuracion()
    if args.comando == 'respaldar':
        respaldar(cfg)
    elif args.comando == 'verificar':
        raise SystemExit(verificar(cfg))
    elif args.comando == 'reiniciar-pruebas':
        reiniciar_pruebas(cfg, confirmar=args.confirmar, conservar_equipos=not args.borrar_equipos)


if __name__ == '__main__':
    main()
