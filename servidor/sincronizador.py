"""Sincronizador hacia MongoDB Atlas (sin subir minutos).

Se conecta recién cuando hace falta (si falla Internet o DNS al arrancar, el
servidor local sigue funcionando). En Atlas viven solo tres colecciones de uso
normal: `equipos`, `ultima_lectura` (1 doc sobrescrito por nodo) y `horas`
(24 docs/día por nodo), más `horas_sin_fecha` si un ESP arrancó sin reloj.
"""

import logging
import threading
import time
from zoneinfo import ZoneInfo

from pymongo import MongoClient, ReplaceOne
from pymongo.errors import BulkWriteError, DuplicateKeyError, PyMongoError

from .almacen import AlmacenSQLite
from .configuracion import Configuracion
from .modelo import a_iso, ahora_utc, parsear_iso

logger = logging.getLogger(__name__)


DECIMALES_ATLAS = {
    'temperatura': 1,
    'ph': 2,
    'conductividad': 0,
    'tds': 0,
    'salinidad': 1,
    'orp': 0,
    'gravedad_especifica': 3,
}


def _redondear(metrica: str, valor):
    if valor is None or isinstance(valor, bool) or not isinstance(valor, (int, float)):
        return None
    dec = DECIMALES_ATLAS.get(metrica, 2)
    return round(float(valor), dec)


def _hora_local(timestamp_iso: str | None, zona_horaria: str) -> str | None:
    if not timestamp_iso:
        return None
    try:
        return parsear_iso(timestamp_iso).astimezone(ZoneInfo(zona_horaria)).strftime('%Y-%m-%d %H:%M')
    except Exception:
        return None


def preparar_para_atlas(
    tipo: str,
    doc: dict,
    *,
    alias: str | None = None,
    zona_horaria: str = 'America/Santiago',
) -> tuple[dict, dict]:
    """Arma el documento compacto y legible en MongoDB Atlas.

    Pone `alias`, `hora_local`, `temperatura`, `ph` y el resto de métricas
    redondeadas al principio del documento para que cualquier persona las lea al
    abrir Atlas/Compass, sin perder el detalle completo en `resumen` o `mediciones`.
    """
    revision = doc.get('_revision') or f'{time.time_ns():020d}'
    limpio: dict = {'_id': doc['_id']}

    if tipo in ('horas', 'ultima_lectura', 'horas_sin_fecha') and alias:
        limpio['alias'] = alias
    if tipo in ('horas', 'ultima_lectura'):
        hora_loc = _hora_local(doc.get('timestamp'), zona_horaria)
        if hora_loc:
            limpio['hora_local'] = hora_loc

    for campo in ('gateway_id', 'nodo', 'timestamp', 'contexto'):
        if campo in doc:
            limpio[campo] = doc[campo]

    if tipo == 'horas':
        resumen = doc.get('resumen') or {}
        for metrica, datos in sorted(resumen.items()):
            limpio[metrica] = _redondear(metrica, datos.get('promedio'))
        limpio['muestras'] = doc.get('total_muestras', 0)
        limpio['muestras_excluidas'] = doc.get('muestras_excluidas', 0)
        limpio['fuente'] = doc.get('fuente', 'gateway_v2')
        limpio['resumen'] = resumen
        if doc.get('requiere_conciliacion'):
            limpio['requiere_conciliacion'] = True
            limpio['resumen_recuperado'] = doc.get('resumen_recuperado')
    elif tipo == 'ultima_lectura':
        mediciones = doc.get('mediciones') or {}
        for metrica, datos in sorted(mediciones.items()):
            limpio[metrica] = _redondear(metrica, datos.get('valor'))
        conn = doc.get('estado_conexion') or {}
        if 'conectado' in conn:
            limpio['conectado'] = conn['conectado']
        if 'rssi_dbm' in conn:
            limpio['rssi_dbm'] = conn['rssi_dbm']
        limpio['estado_sonda'] = doc.get('estado_sonda', 'sin_definir')
        limpio['mediciones'] = mediciones
        if doc.get('diagnostico'):
            limpio['diagnostico'] = doc['diagnostico']
    else:
        for k, v in doc.items():
            if k not in {'_id', '_ultima_subida_remota', '_revision'}:
                limpio[k] = v

    limpio['_revision'] = revision
    filtro = {
        '_id': limpio['_id'],
        '$or': [
            {'_revision': {'$lte': revision}},
            {'_revision': {'$exists': False}},
        ],
    }
    return filtro, limpio


class SincronizadorAtlas:
    def __init__(self, config: Configuracion):
        self.config = config
        self.uri = config.mongo_uri
        self.cliente: MongoClient | None = None
        self.bd = None
        self._candado = threading.Lock()
        self._proximo_aviso_lectura = 0.0
        self.en_linea = False

    def conectar(self) -> None:
        if self.bd is not None or not self.uri:
            return
        with self._candado:
            if self.bd is None:
                cliente = MongoClient(
                    self.uri,
                    serverSelectionTimeoutMS=2500,
                    connectTimeoutMS=2500,
                    socketTimeoutMS=5000,
                    timeoutMS=6000,
                )
                try:
                    self.bd = cliente[self.config.mongo_bd]
                except Exception:
                    cliente.close()
                    raise
                self.cliente = cliente

    def cerrar(self) -> None:
        with self._candado:
            if self.cliente is not None:
                self.cliente.close()
            self.cliente = None
            self.bd = None
            self.en_linea = False

    def coleccion(self, tipo: str):
        return self.bd[f'{self.config.prefijo_colecciones}{tipo}']

    def asegurar_indices(self) -> None:
        self.conectar()
        if self.bd is None:
            return
        self.coleccion('horas').create_index([('gateway_id', 1), ('nodo', 1), ('timestamp', 1)])
        self.coleccion('horas').create_index('timestamp')
        self.coleccion('horas_sin_fecha').create_index([('gateway_id', 1), ('nodo', 1)])
        self.coleccion('ultima_lectura').create_index([('gateway_id', 1), ('nodo', 1)])

    @staticmethod
    def preparar(tipo: str, doc: dict, *, alias: str | None = None, zona_horaria: str = 'America/Santiago') -> tuple[dict, dict]:
        return preparar_para_atlas(tipo, doc, alias=alias, zona_horaria=zona_horaria)

    def subir_documento(self, tipo: str, doc: dict) -> None:
        self.conectar()
        if self.bd is None:
            raise ConnectionError('MongoDB no está configurado')
        filtro, limpio = self.preparar(tipo, doc)
        try:
            self.coleccion(tipo).replace_one(filtro, limpio, upsert=True)
        except DuplicateKeyError:
            pass  # Una revisión más nueva ganó la carrera.

    def leer(self, tipo: str, filtro: dict | None = None, *, propagar_error: bool = False) -> list[dict]:
        try:
            self.conectar()
            if self.bd is None:
                return []
            filas = list(
                self.coleccion(tipo).find(filtro or {}).limit(50000).max_time_ms(3000)
            )
            self.en_linea = True
            return filas
        except PyMongoError as error:
            self.en_linea = False
            if propagar_error:
                raise
            if time.monotonic() >= self._proximo_aviso_lectura:
                logger.warning('Atlas no disponible (%s); usando copia local', type(error).__name__)
                self._proximo_aviso_lectura = time.monotonic() + 300
            return []

    def sincronizar_una_vez(self, almacen: AlmacenSQLite) -> dict:
        self.conectar()
        if self.bd is None:
            return {'subidos': 0, 'ultimas': 0}

        # Bajar cambios de configuración (alias, ubicación, contexto) hechos en el panel central.
        for remoto in self.leer('equipos', {'gateway_id': self.config.id_gateway}, propagar_error=True):
            local = almacen.equipo(remoto['gateway_id'], remoto['nodo'])
            if remoto.get('actualizado_en', '') <= local.get('actualizado_en', ''):
                continue
            with almacen.conectar(escritura=True) as db:
                actual = almacen.equipo(remoto['gateway_id'], remoto['nodo'], conexion=db)
                if remoto.get('actualizado_en', '') > actual.get('actualizado_en', ''):
                    almacen.guardar(db, 'equipos', remoto, pendiente=False)

        lote = almacen.pendientes_atlas()
        subidos = 0
        aliases: dict[tuple[str, str], str] = {}

        def _alias(doc: dict) -> str | None:
            gw, nd = doc.get('gateway_id'), doc.get('nodo')
            if not gw or not nd:
                return None
            par = (gw, nd)
            if par not in aliases:
                aliases[par] = almacen.equipo(gw, nd).get('alias') or nd
            return aliases[par]

        for tipo in {fila[0] for fila in lote}:
            filas = [f for f in lote if f[0] == tipo]
            operaciones = [
                ReplaceOne(
                    *self.preparar(tipo, f[2], alias=_alias(f[2]), zona_horaria=self.config.zona_horaria),
                    upsert=True,
                )
                for f in filas
            ]
            try:
                self.coleccion(tipo).bulk_write(operaciones, ordered=False)
            except BulkWriteError as error:
                detalles = error.details or {}
                if detalles.get('writeConcernErrors') or any(
                    e.get('code') != 11000 for e in detalles.get('writeErrors', [])
                ):
                    raise
            almacen.confirmar_envios([(t, k, v) for t, k, _, v in filas])
            subidos += len(filas)

        # Actualizar `ultima_lectura` en Atlas (regulado para no gastar escrituras).
        ultimas = almacen.ultimas_para_atlas(cada_segundos=self.config.segundos_actualizar_ultima_remota)
        ultimas_subidas = 0
        if ultimas:
            marca = a_iso(ahora_utc())
            operaciones = [
                ReplaceOne(
                    *self.preparar('ultima_lectura', f[2], alias=_alias(f[2]), zona_horaria=self.config.zona_horaria),
                    upsert=True,
                )
                for f in ultimas
            ]
            try:
                self.coleccion('ultima_lectura').bulk_write(operaciones, ordered=False)
            except BulkWriteError as error:
                detalles = error.details or {}
                if detalles.get('writeConcernErrors') or any(
                    e.get('code') != 11000 for e in detalles.get('writeErrors', [])
                ):
                    raise
            for _, clave, _, version in ultimas:
                almacen.marcar_ultima_subida(clave, version, marca)
            ultimas_subidas = len(ultimas)

        self.en_linea = True
        return {'subidos': subidos, 'ultimas': ultimas_subidas}

    def bucle_trabajador(self, almacen: AlmacenSQLite, detener: threading.Event) -> None:
        indices_listos = False
        proximo_aviso = 0.0
        proxima_poda = 0.0

        while not detener.is_set():
            if time.monotonic() >= proxima_poda:
                proxima_poda = time.monotonic() + 60
                try:
                    info_disco = almacen.podar_minutos(
                        dias_normales=self.config.dias_minutos_locales,
                        dias_emergencia=self.config.dias_minutos_emergencia,
                        gib_alerta=self.config.gib_minimos_alerta_disco,
                        gib_critico=self.config.gib_minimos_critico_disco,
                    )
                    if info_disco['nivel_disco'] != 'normal':
                        logger.warning(
                            'Espacio en disco %s (%.2f GiB libres); retención local ajustada a %d días',
                            info_disco['nivel_disco'],
                            info_disco['espacio_libre_gib'],
                            info_disco['dias_retencion_aplicados'],
                        )
                except Exception as error:
                    logger.warning('Poda local diferida (%s)', type(error).__name__)

            if not self.uri:
                detener.wait(10)
                continue

            etapa = 'sincronización'
            try:
                if not indices_listos:
                    etapa = 'índices'
                    self.asegurar_indices()
                    indices_listos = True
                    etapa = 'sincronización'
                self.sincronizar_una_vez(almacen)
            except Exception as error:
                self.en_linea = False
                if time.monotonic() >= proximo_aviso:
                    logger.warning(
                        'Sin conexión con MongoDB Atlas en %s (%s); los datos siguen seguros en SQLite',
                        etapa,
                        type(error).__name__,
                    )
                    proximo_aviso = time.monotonic() + 300
            else:
                if proximo_aviso:
                    logger.info('Sincronización con MongoDB Atlas recuperada')
                    proximo_aviso = 0.0
            detener.wait(10)
