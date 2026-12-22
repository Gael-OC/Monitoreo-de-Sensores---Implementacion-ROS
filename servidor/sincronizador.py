"""Sincronizador hacia MongoDB Atlas (sin subir minutos).

Se conecta recién cuando hace falta (si falla Internet o DNS al arrancar, el
servidor local sigue funcionando). Usa nombres limpios sin sufijos de versión:
- `lugares`: 1 doc por Raspberry Pi / sitio (escala a 20+ ubicaciones).
- `equipos`: 1 doc por nodo ESP32.
- `ultima_lectura`: 1 doc sobrescrito por nodo (vista global en vivo).
- `horas`: colección nativa **Time Series** (`timeField: timestamp`,
  `metaField: meta`, `granularity: hours`) para compresión óptima a largo plazo
  (ej. 20 lugares × 20 nodos = 400 nodos).
- `horas_sin_fecha`: solo si un ESP32 cerró un bloque sin reloj UTC.
"""

from datetime import datetime, timezone
import logging
import threading
import time
from zoneinfo import ZoneInfo

import pymongo
from pymongo import MongoClient, ReplaceOne
from pymongo.errors import BulkWriteError, CollectionInvalid, DuplicateKeyError, PyMongoError

from .almacen import AlmacenSQLite
from .configuracion import Configuracion
from .modelo import a_iso, ahora_utc, parsear_iso

logger = logging.getLogger(__name__)
SEGUNDOS_EXPORTAR = 300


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


def _hora_local(timestamp: str | datetime | None, zona_horaria: str) -> str | None:
    if not timestamp:
        return None
    try:
        dt = timestamp if isinstance(timestamp, datetime) else parsear_iso(timestamp)
        return dt.astimezone(ZoneInfo(zona_horaria)).strftime('%Y-%m-%d %H:%M')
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

    Para `horas` (colección Time Series), `timestamp` se guarda como `datetime`
    UTC y `meta` agrupa `{gateway_id, nodo, contexto}` para que MongoDB
    comprima automáticamente por serie. En la raíz quedan `alias`, `hora_local`,
    `temperatura`, `ph` y el resto de métricas redondeadas.
    """
    revision = doc.get('_revision') or f'{time.time_ns():020d}'

    if tipo == 'horas':
        ts_dt = parsear_iso(doc['timestamp']) if isinstance(doc.get('timestamp'), str) else doc.get('timestamp')
        limpio: dict = {
            'timestamp': ts_dt,
            'meta': {
                'gateway_id': doc.get('gateway_id', ''),
                'nodo': doc.get('nodo', ''),
                'contexto': doc.get('contexto', 'sin_definir'),
            },
        }
        if alias:
            limpio['alias'] = alias
        hora_loc = _hora_local(ts_dt, zona_horaria)
        if hora_loc:
            limpio['hora_local'] = hora_loc
        resumen = doc.get('resumen') or {}
        for metrica, datos in sorted(resumen.items()):
            limpio[metrica] = _redondear(metrica, datos.get('promedio'))
        limpio['muestras'] = doc.get('total_muestras', 0)
        limpio['muestras_excluidas'] = doc.get('muestras_excluidas', 0)
        limpio['fuente'] = doc.get('fuente', 'gateway')
        limpio['resumen'] = resumen
        limpio['clave_hora'] = doc['_id']
        if doc.get('requiere_conciliacion'):
            limpio['requiere_conciliacion'] = True
            limpio['resumen_recuperado'] = doc.get('resumen_recuperado')
        limpio['_revision'] = revision
        filtro_ts = {
            'meta.gateway_id': limpio['meta']['gateway_id'],
            'meta.nodo': limpio['meta']['nodo'],
            'meta.contexto': limpio['meta']['contexto'],
            'timestamp': ts_dt,
        }
        return filtro_ts, limpio

    limpio = {'_id': doc['_id']}
    if tipo in ('ultima_lectura', 'horas_sin_fecha') and alias:
        limpio['alias'] = alias
    if tipo == 'ultima_lectura':
        hora_loc = _hora_local(doc.get('timestamp'), zona_horaria)
        if hora_loc:
            limpio['hora_local'] = hora_loc

    for campo in ('gateway_id', 'nodo', 'timestamp', 'contexto'):
        if campo in doc:
            limpio[campo] = doc[campo]

    if tipo == 'ultima_lectura':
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


def traducir_filtro_horas_ts(filtro: dict | None) -> dict:
    """Convierte filtros planos de la API al formato Time Series (`meta.*` + `Date`)."""
    if not filtro:
        return {}
    salida: dict = {}
    for k, v in filtro.items():
        if k in ('gateway_id', 'nodo', 'contexto'):
            salida[f'meta.{k}'] = v
        elif k == 'timestamp' and isinstance(v, dict):
            rango = {}
            for op, val in v.items():
                rango[op] = parsear_iso(val) if isinstance(val, str) else val
            salida['timestamp'] = rango
        elif k == 'timestamp' and isinstance(v, str):
            salida['timestamp'] = parsear_iso(v)
        else:
            salida[k] = v
    return salida


def normalizar_hora_ts(doc: dict) -> dict:
    """Normaliza un documento leído de la colección Time Series `horas` para la API."""
    meta = doc.get('meta') or {}
    ts = doc.get('timestamp')
    if isinstance(ts, datetime):
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        ts_iso = a_iso(ts)
    else:
        ts_iso = ts
    gw = meta.get('gateway_id') or doc.get('gateway_id', '')
    nd = meta.get('nodo') or doc.get('nodo', '')
    ctx = meta.get('contexto') or doc.get('contexto', 'sin_definir')
    salida = dict(doc)
    salida['_id'] = doc.get('clave_hora') or f'{gw}:{nd}:{ts_iso}:{ctx}'
    salida['gateway_id'] = gw
    salida['nodo'] = nd
    salida['contexto'] = ctx
    salida['timestamp'] = ts_iso
    if 'total_muestras' not in salida:
        salida['total_muestras'] = doc.get('muestras', 0)
    return salida


class SincronizadorAtlas:
    def __init__(self, config: Configuracion):
        self.config = config
        self.uri = config.mongo_uri
        self.cliente: MongoClient | None = None
        self.bd = None
        self._candado = threading.Lock()
        self._proximo_aviso_lectura = 0.0
        self._proxima_actualizacion_lugar = 0.0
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
        nombre_horas = f'{self.config.prefijo_colecciones}horas'
        if nombre_horas not in self.bd.list_collection_names():
            try:
                self.bd.create_collection(
                    nombre_horas,
                    timeseries={
                        'timeField': 'timestamp',
                        'metaField': 'meta',
                        'granularity': 'hours',
                    },
                )
                logger.info('Colección Time Series creada en Atlas: %s', nombre_horas)
            except CollectionInvalid:
                pass
        self.coleccion('horas').create_index(
            [('meta.gateway_id', 1), ('meta.nodo', 1), ('timestamp', 1)]
        )
        self.coleccion('horas_sin_fecha').create_index([('gateway_id', 1), ('nodo', 1)])
        self.coleccion('ultima_lectura').create_index([('gateway_id', 1), ('nodo', 1)])
        self.coleccion('equipos').create_index([('gateway_id', 1), ('nodo', 1)])

    @staticmethod
    def preparar(
        tipo: str,
        doc: dict,
        *,
        alias: str | None = None,
        zona_horaria: str = 'America/Santiago',
    ) -> tuple[dict, dict]:
        return preparar_para_atlas(tipo, doc, alias=alias, zona_horaria=zona_horaria)

    def _subir_hora_ts(self, doc: dict, *, alias: str | None = None) -> None:
        filtro_ts, limpio = self.preparar('horas', doc, alias=alias, zona_horaria=self.config.zona_horaria)
        col = self.coleccion('horas')
        existente = col.find_one(filtro_ts, {'_revision': 1})
        if existente:
            if existente.get('_revision', '') >= limpio['_revision']:
                return
            col.delete_many(filtro_ts)
        col.insert_one(limpio)

    def subir_documento(self, tipo: str, doc: dict, *, alias: str | None = None) -> None:
        self.conectar()
        if self.bd is None:
            raise ConnectionError('MongoDB no está configurado')
        if tipo == 'horas':
            self._subir_hora_ts(doc, alias=alias)
            return
        filtro, limpio = self.preparar(tipo, doc, alias=alias, zona_horaria=self.config.zona_horaria)
        try:
            self.coleccion(tipo).replace_one(filtro, limpio, upsert=True)
        except DuplicateKeyError:
            pass

    def leer(self, tipo: str, filtro: dict | None = None, *, propagar_error: bool = False) -> list[dict]:
        try:
            self.conectar()
            if self.bd is None:
                return []
            consulta = traducir_filtro_horas_ts(filtro) if tipo == 'horas' else (filtro or {})
            filas = list(
                self.coleccion(tipo).find(consulta).limit(50000).max_time_ms(3000)
            )
            if tipo == 'horas':
                filas = [normalizar_hora_ts(f) for f in filas]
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

    def exportar(self, tipo: str) -> list[dict]:
        """Colección completa para respaldos, sin los topes de las consultas del panel."""
        self.conectar()
        if self.bd is None:
            return []
        if self.cliente is not None:
            # Falla rápido sin Internet; el plazo largo es solo para descargar.
            self.cliente.admin.command('ping')
        with pymongo.timeout(SEGUNDOS_EXPORTAR):
            filas = list(self.coleccion(tipo).find({}))
        return [normalizar_hora_ts(f) for f in filas] if tipo == 'horas' else filas

    def _actualizar_lugar(self, almacen: AlmacenSQLite) -> None:
        ahora = ahora_utc()
        equipos = almacen.documentos('equipos', {'gateway_id': self.config.id_gateway})
        doc = {
            '_id': self.config.id_gateway,
            'gateway_id': self.config.id_gateway,
            'nodos_registrados': len(equipos),
            'hora_local': _hora_local(ahora, self.config.zona_horaria),
            'ultima_actualizacion': a_iso(ahora),
            'zona_horaria': self.config.zona_horaria,
        }
        self.coleccion('lugares').replace_one({'_id': doc['_id']}, doc, upsert=True)

    def sincronizar_una_vez(self, almacen: AlmacenSQLite) -> dict:
        self.conectar()
        if self.bd is None:
            return {'subidos': 0, 'ultimas': 0}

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
            if tipo == 'horas':
                for _, _, doc, _ in filas:
                    self._subir_hora_ts(doc, alias=_alias(doc))
            else:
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

        if time.monotonic() >= self._proxima_actualizacion_lugar:
            self._actualizar_lugar(almacen)
            self._proxima_actualizacion_lugar = time.monotonic() + 300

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
