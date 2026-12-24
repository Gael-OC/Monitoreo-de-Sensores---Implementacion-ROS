"""Almacenamiento local durable en SQLite (modo WAL).

Guarda minutos (solo locales, 7 días rotativos condicionados a confirmación de
MongoDB Atlas), resúmenes horarios (indefinidos), última lectura y equipos.
Nunca borra horas ni registros pendientes de sincronización.
"""

from contextlib import contextmanager, nullcontext
from datetime import datetime, timedelta
import json
from pathlib import Path
import shutil
import sqlite3
import time

from .modelo import (
    a_iso,
    ahora_utc,
    excluir_de_promedio,
    mezclar_hora,
    parsear_iso,
)

GIB = 1024 ** 3


class ErrorDetallePodado(ValueError):
    """La reagregación necesita minutos que ya fueron retirados por retención."""


def fechar_contexto(anterior: dict, nuevo: dict) -> None:
    """Anota desde cuándo rige el uso (contexto) de un equipo.

    Las horas que un nodo reenvía tarde toman el uso que regía entonces: cambiarle
    el nombre, el cultivo o un recordatorio no debe dejarlas como «sin definir».
    """
    if nuevo.get('contexto') != anterior.get('contexto'):
        nuevo['contexto_desde'] = nuevo['actualizado_en']
    else:
        nuevo.setdefault('contexto_desde', anterior.get('actualizado_en', ''))


class AlmacenSQLite:
    def __init__(self, ruta: str | Path):
        self.ruta = str(ruta)
        Path(self.ruta).parent.mkdir(parents=True, exist_ok=True)
        with self.conectar() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.executescript('''
                CREATE TABLE IF NOT EXISTS registros (
                    tipo TEXT NOT NULL,
                    id TEXT NOT NULL,
                    documento TEXT NOT NULL,
                    version INTEGER NOT NULL DEFAULT 1,
                    pendiente INTEGER NOT NULL DEFAULT 1,
                    PRIMARY KEY (tipo, id)
                );
                CREATE INDEX IF NOT EXISTS idx_pendientes
                    ON registros(pendiente, tipo);
                CREATE INDEX IF NOT EXISTS idx_hora
                    ON registros(
                        tipo,
                        json_extract(documento, '$.hora'),
                        json_extract(documento, '$.gateway_id'),
                        json_extract(documento, '$.nodo'),
                        json_extract(documento, '$.contexto')
                    );
                CREATE INDEX IF NOT EXISTS idx_fecha
                    ON registros(
                        tipo,
                        json_extract(documento, '$.gateway_id'),
                        json_extract(documento, '$.nodo'),
                        json_extract(documento, '$.timestamp')
                    );
                CREATE TABLE IF NOT EXISTS segmentos_hora (
                    id TEXT PRIMARY KEY,
                    hora_utc TEXT,
                    nodo TEXT NOT NULL,
                    contenido TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_segmentos_nodo_hora
                    ON segmentos_hora(nodo, hora_utc);
                CREATE TABLE IF NOT EXISTS estado_sistema (
                    clave TEXT PRIMARY KEY,
                    valor TEXT NOT NULL
                );
            ''')

    @contextmanager
    def conectar(self, *, escritura: bool = False):
        db = sqlite3.connect(self.ruta, timeout=10)
        try:
            db.execute('PRAGMA synchronous=FULL')
            with db:
                if escritura:
                    db.execute('BEGIN IMMEDIATE')
                yield db
        finally:
            db.close()

    @staticmethod
    def guardar(db, tipo: str, documento: dict, *, pendiente: bool = True) -> None:
        doc = dict(documento, _revision=f'{time.time_ns():020d}')
        db.execute(
            '''INSERT INTO registros(tipo, id, documento, pendiente)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(tipo, id) DO UPDATE SET
                   documento = excluded.documento,
                   version = registros.version + 1,
                   pendiente = excluded.pendiente''',
            (tipo, doc['_id'], json.dumps(doc, allow_nan=False, ensure_ascii=False), int(pendiente)),
        )

    def guardar_estado(self, clave: str, valor: dict) -> None:
        with self.conectar(escritura=True) as db:
            db.execute(
                '''INSERT INTO estado_sistema(clave, valor) VALUES (?, ?)
                   ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor''',
                (clave, json.dumps(valor, ensure_ascii=False)),
            )

    def leer_estado(self, clave: str) -> dict | None:
        with self.conectar() as db:
            fila = db.execute('SELECT valor FROM estado_sistema WHERE clave=?', (clave,)).fetchone()
        return json.loads(fila[0]) if fila else None

    def estados(self, prefijo: str) -> dict[str, dict]:
        """Todos los estados cuya clave empieza con `prefijo`, sin repetir el prefijo."""
        with self.conectar() as db:
            filas = db.execute(
                'SELECT clave, valor FROM estado_sistema WHERE substr(clave, 1, ?) = ?', (len(prefijo), prefijo),
            ).fetchall()
        return {clave[len(prefijo):]: json.loads(valor) for clave, valor in filas}

    def documentos(self, tipo: str, consulta: dict | None = None) -> list[dict]:
        sql = 'SELECT documento FROM registros WHERE tipo=?'
        args: list = [tipo]
        for campo in ('gateway_id', 'nodo', 'contexto'):
            if consulta and campo in consulta:
                sql += f" AND json_extract(documento, '$.{campo}')=?"
                args.append(consulta[campo])
        if consulta and 'timestamp' in consulta:
            rango = consulta['timestamp']
            sql += " AND json_extract(documento, '$.timestamp')>=? AND json_extract(documento, '$.timestamp')<?"
            args.extend((rango['$gte'], rango['$lt']))
        with self.conectar() as db:
            return [json.loads(f[0]) for f in db.execute(sql, args)]

    def equipo(self, gateway_id: str, nodo: str, *, conexion=None) -> dict:
        clave = f'{gateway_id}:{nodo}'
        with (nullcontext(conexion) if conexion is not None else self.conectar()) as db:
            fila = db.execute(
                "SELECT documento FROM registros WHERE tipo='equipos' AND id=?",
                (clave,),
            ).fetchone()
        if fila:
            return json.loads(fila[0])
        return {
            '_id': clave,
            'gateway_id': gateway_id,
            'nodo': nodo,
            'alias': nodo,
            'ubicacion': '',
            'tipo': 'analogico',
            'contexto': 'prueba_en_seco',
            'intervalo_esperado_seg': 60,
            'calibracion': 'sin_calibrar',
            'actualizado_en': '',
        }

    def actualizar_equipo(self, gateway_id: str, nodo: str, cambios: dict) -> dict:
        with self.conectar(escritura=True) as db:
            doc = self.equipo(gateway_id, nodo, conexion=db)
            anterior = dict(doc)
            doc.update(cambios)
            doc['actualizado_en'] = a_iso(ahora_utc())
            fechar_contexto(anterior, doc)
            self.guardar(db, 'equipos', doc, pendiente=True)
        return doc

    def registrar_estado_nodo(self, estado: dict) -> None:
        """Actualiza presencia online/offline y RSSI sin tocar la última medición."""
        clave = f"{estado['gateway_id']}:{estado['nodo']}"
        with self.conectar(escritura=True) as db:
            fila_eq = db.execute(
                "SELECT documento FROM registros WHERE tipo='equipos' AND id=?",
                (clave,),
            ).fetchone()
            if not fila_eq:
                meta = self.equipo(estado['gateway_id'], estado['nodo'], conexion=db)
                self.guardar(db, 'equipos', meta, pendiente=True)
            fila = db.execute(
                "SELECT documento FROM registros WHERE tipo='ultima_lectura' AND id=?",
                (clave,),
            ).fetchone()
            doc = json.loads(fila[0]) if fila else {
                '_id': clave,
                'gateway_id': estado['gateway_id'],
                'nodo': estado['nodo'],
                'timestamp': None,
                'recibido_en': None,
                'mediciones': {},
            }
            doc['estado_conexion'] = estado
            self.guardar(db, 'ultima_lectura', doc, pendiente=True)

    def marcar_senal(self, gateway_id: str, nodo: str, recibido_en: str, *, cada_segundos: int = 15) -> None:
        """Un nodo en calibración no envía lecturas normales, pero sigue vivo."""
        clave = f'{gateway_id}:{nodo}'
        with self.conectar(escritura=True) as db:
            fila = db.execute(
                "SELECT documento FROM registros WHERE tipo='ultima_lectura' AND id=?", (clave,),
            ).fetchone()
            if not fila:
                return
            doc = json.loads(fila[0])
            previa = doc.get('calibrando_en')
            if previa and parsear_iso(recibido_en) - parsear_iso(previa) < timedelta(seconds=cada_segundos):
                return
            doc.update(recibido_en=recibido_en, calibrando_en=recibido_en)
            self.guardar(db, 'ultima_lectura', doc, pendiente=True)

    def registrar_lectura(
        self,
        lectura: dict,
        *,
        preservar_contexto: bool = False,
        conexion=None,
    ) -> dict:
        """Guarda última lectura, minuto (solo local) y actualiza hora provisional."""
        item = dict(lectura)
        gateway, nodo = item['gateway_id'], item['nodo']
        instante = parsear_iso(item['recibido_en'])
        minuto_iso = a_iso(instante.replace(second=0, microsecond=0))
        hora_iso = a_iso(instante.replace(minute=0, second=0, microsecond=0))
        clave = f'{gateway}:{nodo}'

        with (nullcontext(conexion) if conexion is not None else self.conectar(escritura=True)) as db:
            fila_eq = db.execute(
                "SELECT documento FROM registros WHERE tipo='equipos' AND id=?",
                (clave,),
            ).fetchone()
            meta = json.loads(fila_eq[0]) if fila_eq else self.equipo(gateway, nodo, conexion=db)
            cambios_eq = False
            if not fila_eq:
                cambios_eq = True
            tipo_lectura = item.get('tipo')
            if tipo_lectura and meta.get('tipo') != tipo_lectura and (not fila_eq or not meta.get('actualizado_en')):
                meta['tipo'] = tipo_lectura
                cambios_eq = True
            for c_eq in ('firmware', 'calibracion'):
                if item.get(c_eq) and meta.get(c_eq) != item[c_eq] and (not fila_eq or not meta.get('actualizado_en')):
                    meta[c_eq] = item[c_eq]
                    cambios_eq = True
            if cambios_eq:
                self.guardar(db, 'equipos', meta, pendiente=True)
            if not preservar_contexto:
                item['contexto'] = meta['contexto']

            # Actualización monotónica de ultima_lectura (no retrocede con atrasos)
            prev_fila = db.execute(
                "SELECT documento FROM registros WHERE tipo='ultima_lectura' AND id=?",
                (clave,),
            ).fetchone()
            prev_doc = json.loads(prev_fila[0]) if prev_fila else {}
            prev_ts = prev_doc.get('recibido_en')
            if not prev_ts or instante > parsear_iso(prev_ts):
                nuevo_ultimo = dict(item, _id=clave, timestamp=item['recibido_en'])
                if 'estado_conexion' in prev_doc:
                    nuevo_ultimo['estado_conexion'] = prev_doc['estado_conexion']
                if '_ultima_subida_remota' in prev_doc:
                    nuevo_ultimo['_ultima_subida_remota'] = prev_doc['_ultima_subida_remota']
                self.guardar(db, 'ultima_lectura', nuevo_ultimo, pendiente=True)

            # Los minutos son SIEMPRE locales (pendiente=False: nunca suben a Atlas).
            id_minuto = f"{clave}:{minuto_iso}:{item['contexto']}"
            if db.execute("SELECT 1 FROM registros WHERE tipo='minutos' AND id=?", (id_minuto,)).fetchone():
                return {'id_minuto': id_minuto, 'duplicado': True}

            doc_minuto = dict(
                item,
                _id=id_minuto,
                timestamp=minuto_iso,
                hora=hora_iso,
            )
            self.guardar(db, 'minutos', doc_minuto, pendiente=False)

            id_hora = f"{clave}:{hora_iso}:{item['contexto']}"
            prev_hora = db.execute(
                "SELECT json_extract(documento, '$.total_muestras'), json_extract(documento, '$.fuente') "
                "FROM registros WHERE tipo='horas' AND id=?",
                (id_hora,),
            ).fetchone()
            if prev_hora and prev_hora[1] == 'nodo_hora_v2':
                # El resumen oficial sellado por el ESP32 tiene prioridad.
                return {'id_minuto': id_minuto, 'duplicado': False}

            filas = db.execute(
                """SELECT documento FROM registros
                   WHERE tipo='minutos'
                     AND json_extract(documento, '$.hora')=?
                     AND json_extract(documento, '$.gateway_id')=?
                     AND json_extract(documento, '$.nodo')=?
                     AND json_extract(documento, '$.contexto')=?""",
                (hora_iso, gateway, nodo, item['contexto']),
            )
            muestras = sorted((json.loads(f[0]) for f in filas), key=lambda x: x['recibido_en'])
            if prev_hora and prev_hora[0] is not None and prev_hora[0] >= len(muestras):
                raise ErrorDetallePodado('El resumen existente requiere minutos ya podados')

            resumen = {}
            excluidas = 0
            todas_metricas = set().union(*(m['mediciones'] for m in muestras))
            for nombre in todas_metricas:
                validos = []
                errores = 0
                unidad = ''
                for m in muestras:
                    if nombre not in m['mediciones']:
                        continue
                    med = m['mediciones'][nombre]
                    unidad = unidad or med['unidad']
                    if excluir_de_promedio(
                        nombre,
                        med,
                        contexto=item['contexto'],
                        estado_sonda=m.get('estado_sonda', 'sin_definir'),
                    ):
                        errores += 1
                    else:
                        validos.append(med)
                if validos:
                    vals = [v['valor'] for v in validos]
                    calidad = 'valida' if all(v['calidad'] == 'valida' for v in validos) else validos[0]['calidad']
                    resumen[nombre] = {
                        'promedio': sum(vals) / len(vals),
                        'minimo': min(vals),
                        'maximo': max(vals),
                        'conteo': len(vals),
                        'errores': errores,
                        'unidad': unidad,
                        'calidad': calidad,
                    }
                elif errores:
                    resumen[nombre] = {
                        'promedio': None,
                        'minimo': None,
                        'maximo': None,
                        'conteo': 0,
                        'errores': errores,
                        'unidad': unidad,
                        'calidad': 'invalida',
                    }
                excluidas += errores

            puntual_doc = muestras[0] if parsear_iso(muestras[0]['recibido_en']).minute == 0 else None
            puntual = None
            if puntual_doc:
                puntual = {
                    k: v
                    for k, v in puntual_doc['mediciones'].items()
                    if not excluir_de_promedio(
                        k,
                        v,
                        contexto=item['contexto'],
                        estado_sonda=puntual_doc.get('estado_sonda', 'sin_definir'),
                    )
                }

            doc_hora = {
                '_id': id_hora,
                'version': 2,
                'gateway_id': gateway,
                'nodo': nodo,
                'timestamp': hora_iso,
                'contexto': item['contexto'],
                'fuente': 'gateway_v2',
                'resumen': resumen,
                'puntual': puntual,
                'puntual_recibido_en': puntual_doc['recibido_en'] if puntual_doc else None,
                'total_muestras': len(muestras),
                'muestras_excluidas': excluidas,
            }
            self.guardar(db, 'horas', doc_hora, pendiente=True)
            return {'id_minuto': id_minuto, 'duplicado': False}

    def registrar_hora_nodo(self, segmento: dict, *, ahora: datetime | None = None) -> str:
        """Persiste de forma idempotente un resumen horario enviado por el ESP32."""
        gateway = segmento['gateway_id']
        nodo = segmento['nodo']
        hora_iso = segmento['hora_utc']
        id_seg = segmento['id']
        contenido = json.dumps(segmento, sort_keys=True, allow_nan=False, ensure_ascii=False)
        referencia = ahora or ahora_utc()

        with self.conectar(escritura=True) as db:
            previo = db.execute('SELECT contenido FROM segmentos_hora WHERE id=?', (id_seg,)).fetchone()
            if previo:
                if previo[0] != contenido:
                    raise ValueError('El nodo reutilizó el ID de segmento con contenido distinto')
                return id_seg

            db.execute(
                'INSERT INTO segmentos_hora(id, hora_utc, nodo, contenido) VALUES (?, ?, ?, ?)',
                (id_seg, hora_iso, nodo, contenido),
            )

            segmentos = [segmento]
            if hora_iso:
                segmentos = [
                    json.loads(f[0])
                    for f in db.execute(
                        'SELECT contenido FROM segmentos_hora WHERE nodo=? AND hora_utc=?',
                        (nodo, hora_iso),
                    )
                ]

            meta = self.equipo(gateway, nodo, conexion=db)
            if segmento.get('contexto'):
                contexto = segmento['contexto']
            elif hora_iso and meta.get('contexto_desde', meta.get('actualizado_en', '')) <= hora_iso:
                contexto = meta['contexto']
            else:
                contexto = 'sin_definir'

            if hora_iso:
                existente_nodo = db.execute(
                    """SELECT documento FROM registros
                       WHERE tipo='horas'
                         AND json_extract(documento, '$.gateway_id')=?
                         AND json_extract(documento, '$.nodo')=?
                         AND json_extract(documento, '$.timestamp')=?
                         AND json_extract(documento, '$.fuente')='nodo_hora_v2'""",
                    (gateway, nodo, hora_iso),
                ).fetchone()
                if existente_nodo:
                    contexto = json.loads(existente_nodo[0])['contexto']

            minutos_locales = []
            if hora_iso:
                filas = db.execute(
                    """SELECT documento FROM registros
                       WHERE tipo='minutos'
                         AND json_extract(documento, '$.hora')=?
                         AND json_extract(documento, '$.gateway_id')=?
                         AND json_extract(documento, '$.nodo')=?
                         AND json_extract(documento, '$.contexto')=?""",
                    (hora_iso, gateway, nodo, contexto),
                )
                minutos_locales = [json.loads(f[0]) for f in filas]

            resumen, total_muestras, solapados, excluidas = mezclar_hora(
                segmentos, minutos_locales, contexto=contexto,
            )
            clave = f'{gateway}:{nodo}:{hora_iso}:{contexto}' if hora_iso else f'{gateway}:{id_seg}'
            doc = {
                '_id': clave,
                'version': 2,
                'gateway_id': gateway,
                'nodo': nodo,
                'timestamp': hora_iso,
                'contexto': contexto,
                'fuente': 'nodo_hora_v2',
                'resumen': resumen,
                'puntual': None,
                'puntual_recibido_en': None,
                'total_muestras': total_muestras,
                'muestras_excluidas': excluidas,
                'segmentos_solapados': solapados,
                'horas_descartadas': max(s['horas_descartadas'] for s in segmentos),
            }
            if hora_iso:
                anterior = db.execute(
                    "SELECT documento FROM registros WHERE tipo='horas' AND id=?",
                    (clave,),
                ).fetchone()
                if anterior:
                    viejo = json.loads(anterior[0])
                    doc['puntual'] = viejo.get('puntual')
                    doc['puntual_recibido_en'] = viejo.get('puntual_recibido_en')
                    if (
                        parsear_iso(hora_iso) < referencia - timedelta(days=1)
                        and viejo.get('total_muestras', 0) > total_muestras
                    ):
                        doc['requiere_conciliacion'] = True
                        doc['resumen_recuperado'] = resumen
                        doc['muestras_recuperadas'] = total_muestras
                        doc['resumen'] = viejo['resumen']
                        doc['total_muestras'] = viejo['total_muestras']

            self.guardar(db, 'horas' if hora_iso else 'horas_sin_fecha', doc, pendiente=True)
        return id_seg

    def pendientes_atlas(self, *, limite: int = 200, ahora: datetime | None = None) -> list[tuple]:
        """Devuelve equipos, horas CERRADAS y horas sin fecha pendientes para Atlas.

        Los minutos locales y ultima_lectura (regulada aparte) no se incluyen aquí.
        """
        corte_hora = a_iso((ahora or ahora_utc()).replace(minute=0, second=0, microsecond=0))
        with self.conectar() as db:
            filas = db.execute(
                """SELECT tipo, id, documento, version FROM registros
                   WHERE pendiente = 1
                     AND tipo IN ('equipos', 'horas', 'horas_sin_fecha')
                     AND (tipo != 'horas' OR json_extract(documento, '$.timestamp') < ?)
                   ORDER BY rowid LIMIT ?""",
                (corte_hora, limite),
            ).fetchall()
        return [(t, i, json.loads(d), v) for t, i, d, v in filas]

    def ultimas_para_atlas(self, *, cada_segundos: int = 120, ahora: datetime | None = None) -> list[tuple]:
        """Devuelve documentos `ultima_lectura` listos para actualizar en Atlas."""
        ref = ahora or ahora_utc()
        limite_fecha = a_iso(ref - timedelta(seconds=cada_segundos))
        with self.conectar() as db:
            filas = db.execute(
                """SELECT tipo, id, documento, version FROM registros
                   WHERE tipo = 'ultima_lectura'
                     AND pendiente = 1
                     AND (
                         json_extract(documento, '$._ultima_subida_remota') IS NULL
                         OR json_extract(documento, '$._ultima_subida_remota') <= ?
                     )""",
                (limite_fecha,),
            ).fetchall()
        return [(t, i, json.loads(d), v) for t, i, d, v in filas]

    def marcar_ultima_subida(self, clave: str, version: int, marca_iso: str) -> None:
        with self.conectar(escritura=True) as db:
            fila = db.execute(
                "SELECT documento, version FROM registros WHERE tipo='ultima_lectura' AND id=?",
                (clave,),
            ).fetchone()
            if not fila:
                return
            doc, ver_actual = json.loads(fila[0]), fila[1]
            doc['_ultima_subida_remota'] = marca_iso
            pendiente_nuevo = 0 if ver_actual == version else 1
            db.execute(
                "UPDATE registros SET documento=?, pendiente=? WHERE tipo='ultima_lectura' AND id=?",
                (json.dumps(doc, allow_nan=False, ensure_ascii=False), pendiente_nuevo, clave),
            )

    def confirmar_envios(self, filas: list[tuple[str, str, int]]) -> None:
        """Marca como sincronizados únicamente si la versión local no cambió."""
        with self.conectar(escritura=True) as db:
            db.executemany(
                'UPDATE registros SET pendiente=0 WHERE tipo=? AND id=? AND version=?',
                filas,
            )

    def podar_minutos(
        self,
        *,
        dias_normales: int = 7,
        dias_emergencia: int = 2,
        gib_alerta: float = 5.0,
        gib_critico: float = 2.0,
        ahora: datetime | None = None,
        espacio_libre_gib: float | None = None,
    ) -> dict:
        """Retira minutos locales antiguos protegiendo siempre horas y pendientes.

        - Normal: >7 días Y existe resumen horario Y Atlas ya confirmó esa hora.
        - Alerta (<gib_alerta): baja a >2 días, manteniendo la exigencia de confirmación.
        - Crítico (<gib_critico): alerta visible; permite retirar >2 días si la hora
          existe durablemente en SQLite local (jamás borra horas ni equipos).
        """
        ref = ahora or ahora_utc()
        if espacio_libre_gib is None:
            uso = shutil.disk_usage(Path(self.ruta).parent)
            libre_gib = uso.free / GIB
        else:
            libre_gib = espacio_libre_gib

        if libre_gib < gib_critico:
            nivel = 'critico'
            dias = dias_emergencia
            permitir_sin_ack_atlas = True
        elif libre_gib < gib_alerta:
            nivel = 'alerta'
            dias = dias_emergencia
            permitir_sin_ack_atlas = False
        else:
            nivel = 'normal'
            dias = dias_normales
            permitir_sin_ack_atlas = False

        corte = a_iso(ref - timedelta(days=dias))
        with self.conectar(escritura=True) as db:
            condicion_ack = '' if permitir_sin_ack_atlas else 'AND h.pendiente = 0'
            cursor = db.execute(
                f"""DELETE FROM registros
                    WHERE tipo = 'minutos'
                      AND json_extract(documento, '$.timestamp') < ?
                      AND EXISTS (
                          SELECT 1 FROM registros AS h
                          WHERE h.tipo = 'horas'
                            {condicion_ack}
                            AND h.id = json_extract(registros.documento, '$.gateway_id') || ':' ||
                                       json_extract(registros.documento, '$.nodo') || ':' ||
                                       json_extract(registros.documento, '$.hora') || ':' ||
                                       json_extract(registros.documento, '$.contexto')
                      )""",
                (corte,),
            )
            eliminados = cursor.rowcount if cursor.rowcount is not None else 0

        resultado = {
            'nivel_disco': nivel,
            'espacio_libre_gib': round(libre_gib, 2),
            'dias_retencion_aplicados': dias,
            'minutos_eliminados': eliminados,
            'verificado_en': a_iso(ref),
        }
        self.guardar_estado('disco', resultado)
        return resultado

    def salud(self) -> dict:
        with self.conectar() as db:
            pendientes = db.execute(
                "SELECT count(*) FROM registros WHERE pendiente=1 AND tipo IN ('equipos', 'horas', 'horas_sin_fecha')"
            ).fetchone()[0]
            minutos_locales = db.execute("SELECT count(*) FROM registros WHERE tipo='minutos'").fetchone()[0]
            horas_locales = db.execute("SELECT count(*) FROM registros WHERE tipo='horas'").fetchone()[0]
            horas_sin_fecha = db.execute("SELECT count(*) FROM registros WHERE tipo='horas_sin_fecha'").fetchone()[0]
        return {
            'pendientes_atlas': pendientes,
            'minutos_locales': minutos_locales,
            'horas_locales': horas_locales,
            'horas_sin_fecha': horas_sin_fecha,
            'disco': self.leer_estado('disco'),
        }
