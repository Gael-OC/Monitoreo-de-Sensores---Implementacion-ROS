"""API REST y panel web en español (FastAPI).

Soporta dos modos con el mismo código:
- gateway: sirve su propio SQLite local en vivo (incluso sin Internet) y suma
  otros puntos desde MongoDB Atlas.
- central: lee exclusivamente MongoDB Atlas (equipos, ultima_lectura y horas)
  para que cualquier persona vea todos los nodos o filtre solo los suyos.
"""

from contextlib import asynccontextmanager
import csv
from datetime import datetime, timedelta
import json
import io
import logging
from pathlib import Path
import threading
import time
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .almacen import AlmacenSQLite
from .calibracion import RegistroCalibracion, calcular, resumir_vivo
from .configuracion import Configuracion, cargar_configuracion
from .modelo import a_iso, ahora_utc, parsear_iso
from .recolector import leer_estado_recolector
from .sincronizador import SincronizadorAtlas

logger = logging.getLogger(__name__)
CARPETA_PANEL = Path(__file__).parent / 'panel'


class ActualizacionEquipo(BaseModel):
    alias: str | None = Field(default=None, min_length=1, max_length=80)
    ubicacion: str | None = Field(default=None, max_length=160)
    contexto: Literal['cultivo', 'prueba_en_seco', 'calibracion', 'sin_definir'] | None = None
    intervalo_esperado_seg: int | None = Field(default=None, ge=1, le=86400)
    calibracion: str | None = Field(default=None, min_length=1, max_length=48)


class OrdenNodo(BaseModel):
    accion: Literal['medir_ahora', 'pausar', 'reanudar', 'subir_sonda', 'ajustar_intervalo']
    intervalo_seg: int | None = Field(default=None, ge=5, le=86400)


class ModoCalibracion(BaseModel):
    segundos: int = Field(ge=0, le=900)


class PuntoCalibracion(BaseModel):
    crudo: float
    referencia: float


class CalculoCalibracion(BaseModel):
    metrica: str = Field(min_length=1, max_length=64)
    puntos: list[PuntoCalibracion] = Field(min_length=1, max_length=6)
    nota: str = Field(default='', max_length=160)


class RestaurarCalibracion(BaseModel):
    metrica: str = Field(min_length=1, max_length=64)
    id: str | None = Field(default=None, max_length=24)  # None = valores de fábrica


SEGUNDOS_CALIBRANDO = 45


def _publicar_orden_mqtt(config: Configuracion, gateway: str, nodo: str, orden: dict) -> None:
    import paho.mqtt.client as mqtt

    cliente = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        client_id=f'orden-{config.id_gateway}-{time.time_ns() % 100000}',
    )
    if config.mqtt_usuario:
        cliente.username_pw_set(config.mqtt_usuario, config.mqtt_clave)
    topico = f'microalgas/{gateway}/{nodo.upper()}/orden'
    cliente.connect(config.mqtt_host, config.mqtt_puerto, keepalive=10)
    cliente.loop_start()
    try:
        info = cliente.publish(topico, json.dumps(orden, ensure_ascii=False), qos=1)
        info.wait_for_publish(timeout=3)
    finally:
        cliente.loop_stop()
        cliente.disconnect()


def crear_app(config: Configuracion | None = None, *, publicador_orden=None) -> FastAPI:
    cfg = config or cargar_configuracion()
    almacen = AlmacenSQLite(cfg.ruta_sqlite) if cfg.modo_servidor == 'gateway' else None
    atlas = SincronizadorAtlas(cfg)
    cache_remoto: dict[str, list[dict]] = {'equipos': [], 'ultima_lectura': []}
    enviar_orden = publicador_orden or (lambda gw, nd, ord_: _publicar_orden_mqtt(cfg, gw, nd, ord_))

    @asynccontextmanager
    async def ciclo_vida(_app: FastAPI):
        detener = threading.Event()

        def refrescar_remoto():
            while not detener.is_set():
                if cfg.mongo_uri:
                    equipos = atlas.leer('equipos')
                    if detener.is_set():
                        return
                    ultimas = atlas.leer('ultima_lectura')
                    cache_remoto['equipos'] = equipos
                    cache_remoto['ultima_lectura'] = ultimas
                detener.wait(10)

        hilo = threading.Thread(target=refrescar_remoto, daemon=True)
        hilo.start()
        try:
            yield
        finally:
            detener.set()
            hilo.join(timeout=6)
            atlas.cerrar()

    app = FastAPI(title='Monitoreo de Microalgas v2', version='2.0.0', lifespan=ciclo_vida)
    app.mount('/panel', StaticFiles(directory=CARPETA_PANEL), name='panel')

    @app.middleware('http')
    async def seguridad(request: Request, call_next):
        if request.method not in {'GET', 'HEAD', 'OPTIONS'}:
            origen = request.headers.get('origin')
            esperado = f"{request.url.scheme}://{request.headers.get('host', '')}"
            if origen and origen != esperado:
                return Response('Origen no permitido', status_code=403)
        respuesta = await call_next(request)
        respuesta.headers['X-Content-Type-Options'] = 'nosniff'
        respuesta.headers['Content-Security-Policy'] = (
            "default-src 'self'; style-src 'self'; script-src 'self'; "
            "object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        )
        es_api = request.url.path.startswith('/api/') or request.url.path == '/salud'
        respuesta.headers['Cache-Control'] = 'no-store' if es_api else 'no-cache'
        return respuesta

    def combinar(tipo: str, consulta: dict | None = None) -> list[dict]:
        es_solo_local = (
            cfg.modo_servidor == 'gateway'
            and consulta is not None
            and consulta.get('gateway_id') == cfg.id_gateway
        )
        if es_solo_local:
            remotos: dict[str, dict] = {}
        elif tipo in ('equipos', 'ultima_lectura'):
            remotos = {d['_id']: d for d in cache_remoto.get(tipo, [])}
        elif tipo == 'minutos' and cfg.modo_servidor == 'central':
            # En modo central NO existen minutos (solo horas y última lectura).
            remotos = {}
        else:
            remotos = {d['_id']: d for d in atlas.leer(tipo, consulta)}

        if almacen is not None:
            for doc in almacen.documentos(tipo, consulta):
                remotos[doc['_id']] = doc
        return list(remotos.values())

    def estado_salud() -> dict:
        base = {
            'modo_servidor': cfg.modo_servidor,
            'gateway_id': cfg.id_gateway,
            'atlas_disponible': atlas.en_linea,
            'zona_horaria': cfg.zona_horaria,
        }
        if almacen is not None:
            base.update(almacen.salud())
            base['recolector'] = leer_estado_recolector(cfg.ruta_sqlite)
        else:
            base.update({
                'pendientes_atlas': 0,
                'minutos_locales': 0,
                'horas_locales': 0,
                'horas_sin_fecha': 0,
                'disco': None,
                'recolector': {'estado': 'modo_central', 'edad_latido_seg': None, 'canales': {}},
            })
        return base

    def presentar(fila: dict, resolucion: str, modo: str) -> dict:
        doc = dict(fila)
        if resolucion == 'hora':
            resumen = fila.get('resumen') or {}
            if modo == 'resumen':
                doc['mediciones'] = {
                    k: {
                        'valor': v['promedio'],
                        'unidad': v['unidad'],
                        'calidad': v['calidad'],
                        'error': None,
                    }
                    for k, v in resumen.items()
                    if v.get('promedio') is not None
                }
            else:
                doc['mediciones'] = fila.get('puntual') or {}
            doc['completa'] = (
                bool(resumen)
                and fila.get('total_muestras') == 60
                and all(v.get('conteo') == 60 for v in resumen.values())
            )
            doc['cerrada'] = bool(fila.get('timestamp')) and parsear_iso(fila['timestamp']) + timedelta(hours=1) <= ahora_utc()
        else:
            doc['mediciones'] = {
                k: v for k, v in (fila.get('mediciones') or {}).items()
                if v.get('calidad') != 'invalida' and v.get('valor') is not None
            }
        return doc

    def seleccionar_historial(gateway, nodo, inicio, fin, resolucion, contexto):
        if cfg.modo_servidor == 'gateway' and gateway == cfg.id_gateway and not cfg.permite_nodo(nodo.upper()):
            raise HTTPException(404, 'Nodo fuera de la lista permitida en este gateway')
        if resolucion == 'minuto' and (cfg.modo_servidor == 'central' or gateway != cfg.id_gateway):
            raise HTTPException(
                422,
                'El detalle por minuto solo existe en el gateway local; usa resolución "hora" para ver otros puntos.',
            )
        termino = fin.astimezone(ahora_utc().tzinfo) if fin and fin.tzinfo else (fin or ahora_utc())
        comienzo = inicio.astimezone(ahora_utc().tzinfo) if inicio and inicio.tzinfo else (inicio or termino - timedelta(days=1))
        try:
            desde_iso, hasta_iso = a_iso(comienzo), a_iso(termino)
        except ValueError as error:
            raise HTTPException(422, str(error))
        if termino <= comienzo or termino - comienzo > timedelta(days=31):
            raise HTTPException(422, 'Selecciona un rango válido de hasta 31 días')
        consulta = {
            'gateway_id': gateway,
            'nodo': nodo.upper(),
            'timestamp': {'$gte': desde_iso, '$lt': hasta_iso},
        }
        if contexto:
            consulta['contexto'] = contexto
        filas = combinar('horas' if resolucion == 'hora' else 'minutos', consulta)
        filas.sort(key=lambda d: (d.get('timestamp') or '', d.get('contexto') or ''))
        return filas

    @app.get('/')
    @app.get('/nodos')  # Dirección antigua: los nodos ahora viven en la página principal.
    def pagina_principal():
        return FileResponse(CARPETA_PANEL / 'index.html')

    @app.get('/historial')
    def pagina_historial():
        return FileResponse(CARPETA_PANEL / 'historial.html')

    @app.get('/pared')
    def pagina_pared():
        return FileResponse(CARPETA_PANEL / 'pared.html')

    @app.get('/salud')
    def salud():
        return estado_salud()

    @app.get('/api/v1/nodos')
    def listar_nodos():
        equipos = {d['_id']: d for d in combinar('equipos')}
        ultimas = {d['_id']: d for d in combinar('ultima_lectura')}
        lista = []
        for clave in sorted(equipos.keys() | ultimas.keys()):
            meta = dict(equipos.get(clave, {'_id': clave, 'alias': clave, 'ubicacion': ''}))
            if meta.get('gateway_id') == cfg.id_gateway and not cfg.permite_nodo(meta.get('nodo', '')):
                continue
            ultima = ultimas.get(clave)
            edad = None
            if ultima and ultima.get('recibido_en'):
                edad = max(0.0, (ahora_utc() - parsear_iso(ultima['recibido_en'])).total_seconds())
            intervalo = meta.get('intervalo_esperado_seg', 60)
            limite = max(30, 3 * intervalo)
            calibrando_en = (ultima or {}).get('calibrando_en')
            lista.append(dict(
                meta,
                calibrando=bool(
                    calibrando_en
                    and (ahora_utc() - parsear_iso(calibrando_en)).total_seconds() <= SEGUNDOS_CALIBRANDO
                ),
                ultima=ultima,
                edad_segundos=edad,
                reciente=(edad is not None and edad <= limite),
            ))
        return {'nodos': lista, **estado_salud()}

    @app.patch('/api/v1/nodos/{gateway}/{nodo}')
    def actualizar_nodo(gateway: str, nodo: str, cambio: ActualizacionEquipo):
        nodo_id = nodo.upper()
        clave = f'{gateway}:{nodo_id}'
        conocidos = {d['_id']: d for d in combinar('equipos')}
        if clave not in conocidos:
            raise HTTPException(404, 'Nodo desconocido')
        cambios = cambio.model_dump(exclude_none=True)
        if not cambios:
            return conocidos[clave]
        if almacen is not None and gateway == cfg.id_gateway:
            return almacen.actualizar_equipo(gateway, nodo_id, cambios)
        doc = dict(conocidos[clave], **cambios, actualizado_en=a_iso(ahora_utc()), _revision=f'{time.time_ns():020d}')
        try:
            atlas.subir_documento('equipos', doc)
        except Exception:
            raise HTTPException(503, 'No se pudo guardar el cambio en MongoDB Atlas')
        return doc

    def nodo_propio(gateway: str, nodo: str) -> str:
        if cfg.modo_servidor != 'gateway' or gateway != cfg.id_gateway:
            raise HTTPException(400, 'Las órdenes directas se envían desde el gateway dueño del nodo')
        nodo_id = nodo.upper()
        if not cfg.permite_nodo(nodo_id):
            raise HTTPException(404, 'Nodo fuera de la lista permitida')
        return nodo_id

    def mandar(gateway: str, nodo_id: str, carga: dict) -> dict:
        carga['solicitado_en'] = a_iso(ahora_utc())
        try:
            enviar_orden(gateway, nodo_id, carga)
        except Exception as error:
            logger.warning('No se pudo publicar orden MQTT (%s)', type(error).__name__)
            raise HTTPException(503, 'No se pudo enviar la orden al broker MQTT')
        return {'enviada': True, 'nodo': nodo_id, 'orden': carga}

    @app.post('/api/v1/nodos/{gateway}/{nodo}/orden')
    def ordenar_nodo(gateway: str, nodo: str, orden: OrdenNodo):
        return mandar(gateway, nodo_propio(gateway, nodo), orden.model_dump(exclude_none=True))

    # ---------- Calibración ----------
    def registro_de(gateway: str, nodo: str) -> tuple[RegistroCalibracion, dict]:
        nodo_id = nodo_propio(gateway, nodo)
        registro = RegistroCalibracion(almacen, gateway, nodo_id)
        ajustes = registro.ajustes()
        if not ajustes:
            raise HTTPException(409, 'Este nodo todavía no se puede calibrar desde el panel: necesita el firmware 2.2.0 o posterior')
        return registro, ajustes

    def recta_de(ajustes: dict, datos: CalculoCalibracion) -> dict:
        vigente = ajustes['calibraciones'].get(datos.metrica)
        if not vigente:
            raise HTTPException(422, 'Este nodo no tiene esa medida')
        try:
            return calcular(datos.metrica, [p.model_dump() for p in datos.puntos], vigente)
        except ValueError as error:
            raise HTTPException(422, str(error))

    @app.get('/api/v1/nodos/{gateway}/{nodo}/calibracion')
    def ver_calibracion(gateway: str, nodo: str):
        registro, ajustes = registro_de(gateway, nodo)
        vigentes = {c['id'] for c in ajustes['calibraciones'].values() if c['id']}
        return {
            'ajustes': ajustes,
            'vivo': resumir_vivo(registro.vivo()),
            'historial': [dict(r, vigente=r['id'] in vigentes) for r in registro.historial()],
        }

    @app.post('/api/v1/nodos/{gateway}/{nodo}/calibracion/modo')
    def modo_calibracion(gateway: str, nodo: str, modo: ModoCalibracion):
        registro, _ = registro_de(gateway, nodo)
        respuesta = mandar(gateway, registro.nodo, {'accion': 'modo_calibracion', 'segundos': modo.segundos})
        if modo.segundos == 0:
            registro.terminar_vivo()
        return respuesta

    @app.post('/api/v1/nodos/{gateway}/{nodo}/calibracion/calcular')
    def calcular_calibracion(gateway: str, nodo: str, datos: CalculoCalibracion):
        return recta_de(registro_de(gateway, nodo)[1], datos)

    @app.post('/api/v1/nodos/{gateway}/{nodo}/calibracion/guardar')
    def guardar_calibracion(gateway: str, nodo: str, datos: CalculoCalibracion):
        registro, ajustes = registro_de(gateway, nodo)
        recta = recta_de(ajustes, datos)
        ahora = ahora_utc()
        identificador = f'cal-{ahora:%Y%m%d-%H%M%S}'
        enviar = {'id': identificador, **{c: recta[c] for c in ('metrica', 'pendiente', 'intercepto', 'valida')}}
        mandar(gateway, registro.nodo, {'accion': 'calibrar', 'id_orden': identificador, **enviar})
        registro.anotar({**recta, 'id': identificador, 'guardada_en': a_iso(ahora), 'nota': datos.nota.strip()})
        registro.reiniciar_serie()
        return {**recta, 'id': identificador}

    @app.post('/api/v1/nodos/{gateway}/{nodo}/calibracion/restaurar')
    def restaurar_calibracion(gateway: str, nodo: str, datos: RestaurarCalibracion):
        registro, ajustes = registro_de(gateway, nodo)
        if datos.metrica not in ajustes['calibraciones']:
            raise HTTPException(422, 'Este nodo no tiene esa medida')
        if datos.id is None:
            orden = {'accion': 'restaurar_calibracion', 'metrica': datos.metrica}
        else:
            previa = next((r for r in registro.historial() if r['id'] == datos.id and r['metrica'] == datos.metrica), None)
            if not previa:
                raise HTTPException(404, 'No se encontró esa calibración')
            orden = {'accion': 'calibrar', **{c: previa[c] for c in ('id', 'metrica', 'pendiente', 'intercepto', 'valida')}}
        orden['id_orden'] = f'res-{ahora_utc():%Y%m%d-%H%M%S}'
        mandar(gateway, registro.nodo, orden)
        registro.reiniciar_serie()
        return {'id': datos.id or '', 'id_orden': orden['id_orden']}

    @app.get('/api/v1/historial')
    def historial(
        gateway: str,
        nodo: str,
        inicio: datetime | None = None,
        fin: datetime | None = None,
        resolucion: Literal['hora', 'minuto'] = 'hora',
        modo: Literal['resumen', 'puntual'] = 'resumen',
        contexto: Literal['cultivo', 'prueba_en_seco', 'calibracion', 'sin_definir'] | None = None,
    ):
        filas = seleccionar_historial(gateway, nodo, inicio, fin, resolucion, contexto)
        return {
            'registros': [presentar(f, resolucion, modo) for f in filas],
            'resolucion': resolucion,
            'modo': modo,
            **estado_salud(),
        }

    @app.get('/api/v1/exportar.csv')
    def exportar_csv(
        gateway: str,
        nodo: str,
        inicio: datetime | None = None,
        fin: datetime | None = None,
        resolucion: Literal['hora', 'minuto'] = 'hora',
        modo: Literal['resumen', 'puntual'] = 'resumen',
        contexto: Literal['cultivo', 'prueba_en_seco', 'calibracion', 'sin_definir'] | None = None,
    ):
        filas = seleccionar_historial(gateway, nodo, inicio, fin, resolucion, contexto)
        flujo = io.StringIO(newline='')
        escritor = csv.writer(flujo)
        escritor.writerow([
            'fecha_utc', 'gateway', 'nodo', 'contexto', 'modo',
            'sensor', 'valor', 'unidad', 'calidad', 'error',
            'minimo', 'maximo', 'muestras', 'errores_hora', 'fecha_puntual_utc',
        ])
        for fila in filas:
            vista = presentar(fila, resolucion, modo)
            resumen = fila.get('resumen') or {}
            nombres = sorted(set(vista['mediciones']) | set(resumen))
            for nombre in nombres:
                m = vista['mediciones'].get(nombre, {})
                s = resumen.get(nombre, {})
                celdas = [
                    fila.get('timestamp', ''),
                    gateway,
                    nodo.upper(),
                    fila.get('contexto', ''),
                    modo if resolucion == 'hora' else 'minuto',
                    nombre,
                    m.get('valor', ''),
                    m.get('unidad', s.get('unidad', '')),
                    m.get('calidad', s.get('calidad', 'sin_calibrar')),
                    m.get('error', '') or '',
                    s.get('minimo', ''),
                    s.get('maximo', ''),
                    s.get('conteo', 1 if m else 0),
                    s.get('errores', 0),
                    fila.get('puntual_recibido_en', '') or '',
                ]
                # Evita inyección de fórmulas en Excel/Calc incluso en texto.
                seguras = [
                    "'" + c if isinstance(c, str) and c.startswith(('=', '+', '-', '@', '\t', '\r')) else c
                    for c in celdas
                ]
                escritor.writerow(seguras)
        return Response(
            '\ufeff' + flujo.getvalue(),
            media_type='text/csv',
            headers={'Content-Disposition': f'attachment; filename="microalgas_{nodo.upper()}.csv"'},
        )

    return app


app = crear_app()
