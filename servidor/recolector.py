"""Recolector MQTT para PC del laboratorio o Raspberry Pi.

Escucha lecturas, estados y resúmenes horarios en Mosquitto, valida cada trama,
guarda en SQLite local y envía el acuse `.../acuse` recién DESPUÉS del commit.
También publica periódicamente la hora UTC para que los ESP32 sincronicen reloj.
"""

import json
import logging
import os
from pathlib import Path
import signal
import sqlite3
import threading
import time

from .almacen import AlmacenSQLite, ErrorDetallePodado
from .calibracion import RegistroCalibracion, validar_ajustes, validar_muestra
from .configuracion import Configuracion, cargar_configuracion
from .modelo import (
    PATRON_ID,
    a_iso,
    ahora_utc,
    validar_estado_nodo,
    validar_hora_nodo,
    validar_lectura,
)
from .sincronizador import SincronizadorAtlas

logger = logging.getLogger(__name__)

TOPICO_HORA_SISTEMA = 'microalgas/sistema/hora_utc'
SEGUNDOS_LATIDO = 5
SEGUNDOS_SIN_LATIDO = 20


def ruta_estado_recolector(ruta_sqlite: str) -> Path:
    return Path(ruta_sqlite).with_suffix('.recolector.json')


def leer_estado_recolector(ruta_sqlite: str) -> dict:
    archivo = ruta_estado_recolector(ruta_sqlite)
    if not archivo.is_file():
        return {'estado': 'sin_reporte', 'edad_latido_seg': None, 'canales': {}}
    try:
        datos = json.loads(archivo.read_text(encoding='utf-8'))
        latido = datos.get('latido_en')
        if latido:
            from .modelo import parsear_iso
            edad = max(0.0, (ahora_utc() - parsear_iso(latido)).total_seconds())
            datos['edad_latido_seg'] = round(edad, 2)
            datos['estado'] = 'ejecutando' if edad <= SEGUNDOS_SIN_LATIDO else 'detenido'
        else:
            datos['edad_latido_seg'] = None
            datos['estado'] = 'sin_reporte'
        return datos
    except Exception:
        return {'estado': 'ilegible', 'edad_latido_seg': None, 'canales': {}}


class EstadoRecolector:
    def __init__(self, ruta_sqlite: str):
        self.archivo = ruta_estado_recolector(ruta_sqlite)
        self.iniciado_en = a_iso(ahora_utc())
        self.candado = threading.Lock()
        self.canales = {
            canal: {
                'recibidos': 0,
                'guardados': 0,
                'rechazados': 0,
                'filtrados': 0,
                'fallos_escritura': 0,
                'ultimo_recibido': None,
                'ultimo_commit': None,
            }
            for canal in ('lectura', 'hora', 'estado', 'ajustes', 'vivo')
        }
        self.mqtt_conectado = False

    def guardar_latido(self) -> None:
        with self.candado:
            carga = {
                'iniciado_en': self.iniciado_en,
                'latido_en': a_iso(ahora_utc()),
                'mqtt_conectado': self.mqtt_conectado,
                'canales': self.canales,
            }
        self.archivo.parent.mkdir(parents=True, exist_ok=True)
        temporal = self.archivo.with_suffix('.tmp')
        temporal.write_text(json.dumps(carga, ensure_ascii=False), encoding='utf-8')
        os.replace(temporal, self.archivo)


def _persistir_con_reintento(funcion, *args):
    try:
        return funcion(*args)
    except sqlite3.OperationalError as error:
        codigo = getattr(error, 'sqlite_errorcode', 0) & 0xFF
        if codigo not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            raise
        logger.warning('SQLite ocupado momentáneamente; se reintenta una vez')
        return funcion(*args)


def procesar_mensaje(
    topico: str,
    carga_bytes: bytes,
    *,
    config: Configuracion,
    almacen: AlmacenSQLite,
    estado: EstadoRecolector,
    publicar_acuse,
) -> bool:
    """Procesa un mensaje MQTT entrante. Devuelve True si quedó guardado."""
    partes = topico.split('/')
    if len(partes) != 4 or partes[0] != 'microalgas':
        return False
    punto, nodo_topico, canal = partes[1], partes[2].upper(), partes[3]
    if canal not in estado.canales:
        return False

    contadores = estado.canales[canal]
    with estado.candado:
        contadores['recibidos'] += 1
        contadores['ultimo_recibido'] = a_iso(ahora_utc())

    try:
        datos = json.loads(carga_bytes.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        with estado.candado:
            contadores['rechazados'] += 1
        logger.warning('JSON inválido en %s (%s)', topico, type(error).__name__)
        return False

    try:
        if canal == 'lectura':
            lectura = validar_lectura(datos, gateway_id=config.id_gateway)
            if not config.permite_nodo(lectura['nodo']):
                with estado.candado:
                    contadores['filtrados'] += 1
                return False
            _persistir_con_reintento(almacen.registrar_lectura, lectura)

        elif canal == 'hora':
            segmento = validar_hora_nodo(datos, gateway_id=config.id_gateway)
            if not config.permite_nodo(segmento['nodo']):
                with estado.candado:
                    contadores['filtrados'] += 1
                return False
            id_seg = _persistir_con_reintento(almacen.registrar_hora_nodo, segmento)
            topico_acuse = f'microalgas/{punto}/{nodo_topico}/acuse'
            acuse = json.dumps({'id': id_seg, 'estado': 'guardado'}, ensure_ascii=False)
            publicar_acuse(topico_acuse, acuse)

        elif canal == 'estado':
            estado_nodo = validar_estado_nodo(datos, gateway_id=config.id_gateway, nodo_id=nodo_topico)
            if not config.permite_nodo(estado_nodo['nodo']):
                with estado.candado:
                    contadores['filtrados'] += 1
                return False
            _persistir_con_reintento(almacen.registrar_estado_nodo, estado_nodo)

        elif canal in ('ajustes', 'vivo'):
            if not PATRON_ID.fullmatch(nodo_topico):
                raise ValueError('ID de nodo inválido')
            if not config.permite_nodo(nodo_topico):
                with estado.candado:
                    contadores['filtrados'] += 1
                return False
            registro = RegistroCalibracion(almacen, config.id_gateway, nodo_topico)
            if canal == 'ajustes':
                _persistir_con_reintento(registro.guardar_ajustes, validar_ajustes(datos))
            else:
                _persistir_con_reintento(registro.agregar_muestra, validar_muestra(datos))

    except ErrorDetallePodado:
        with estado.candado:
            contadores['rechazados'] += 1
        logger.warning('Lectura tardía rechazada en %s para proteger el resumen histórico', topico)
        return False
    except ValueError as error:
        with estado.candado:
            contadores['rechazados'] += 1
        logger.warning('Mensaje rechazado en %s: %s', topico, error)
        return False
    except sqlite3.Error as error:
        with estado.candado:
            contadores['fallos_escritura'] += 1
        logger.error('Error SQLite en %s (%s); NO se envió acuse', topico, type(error).__name__)
        return False

    with estado.candado:
        contadores['guardados'] += 1
        contadores['ultimo_commit'] = a_iso(ahora_utc())
    return True


def main() -> None:
    import paho.mqtt.client as mqtt

    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    config = cargar_configuracion()
    if config.modo_servidor != 'gateway':
        raise SystemExit('recolector.py solo corre con MODO_SERVIDOR=gateway')

    almacen = AlmacenSQLite(config.ruta_sqlite)
    sincronizador = SincronizadorAtlas(config)
    estado = EstadoRecolector(config.ruta_sqlite)
    detener = threading.Event()

    def manejar_senal(*_):
        detener.set()

    signal.signal(signal.SIGINT, manejar_senal)
    signal.signal(signal.SIGTERM, manejar_senal)

    cliente = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        client_id=f'recolector-{config.id_gateway}',
    )
    if config.mqtt_usuario:
        cliente.username_pw_set(config.mqtt_usuario, config.mqtt_clave)
    cliente.reconnect_delay_set(min_delay=1, max_delay=15)

    def al_conectar(cli, _userdata, _flags, reason_code, _properties):
        conectado = reason_code == 0
        with estado.candado:
            estado.mqtt_conectado = conectado
        if conectado:
            logger.info('Conectado a Mosquitto en %s:%s', config.mqtt_host, config.mqtt_puerto)
            cli.subscribe('microalgas/+/+/lectura', qos=1)
            cli.subscribe('microalgas/+/+/hora', qos=1)
            cli.subscribe('microalgas/+/+/estado', qos=1)
            cli.subscribe('microalgas/+/+/ajustes', qos=1)
            cli.subscribe('microalgas/+/+/vivo', qos=0)
        else:
            logger.warning('Conexión MQTT rechazada: %s', reason_code)

    def al_desconectar(_cli, _userdata, _flags, reason_code, _properties):
        with estado.candado:
            estado.mqtt_conectado = False
        if not detener.is_set():
            logger.warning('Desconectado de Mosquitto (%s); reintentando…', reason_code)

    def publicar_acuse(topico_acuse: str, carga: str) -> None:
        cliente.publish(topico_acuse, carga, qos=1, retain=False)

    def al_recibir(_cli, _userdata, mensaje):
        procesar_mensaje(
            mensaje.topic,
            mensaje.payload,
            config=config,
            almacen=almacen,
            estado=estado,
            publicar_acuse=publicar_acuse,
        )

    cliente.on_connect = al_conectar
    cliente.on_disconnect = al_desconectar
    cliente.on_message = al_recibir

    hilo_sync = threading.Thread(
        target=sincronizador.bucle_trabajador,
        args=(almacen, detener),
        daemon=True,
    )
    hilo_sync.start()

    try:
        cliente.connect_async(config.mqtt_host, config.mqtt_puerto, keepalive=30)
        cliente.loop_start()
        proxima_hora = 0.0
        while not detener.is_set():
            estado.guardar_latido()
            if time.monotonic() >= proxima_hora and estado.mqtt_conectado:
                ahora = ahora_utc()
                carga_hora = json.dumps(
                    {'hora_utc': a_iso(ahora), 'epoca_ms': int(ahora.timestamp() * 1000)},
                    ensure_ascii=False,
                )
                cliente.publish(TOPICO_HORA_SISTEMA, carga_hora, qos=0, retain=True)
                proxima_hora = time.monotonic() + config.segundos_publicar_hora
            detener.wait(SEGUNDOS_LATIDO)
    finally:
        detener.set()
        cliente.loop_stop()
        cliente.disconnect()
        hilo_sync.join(timeout=8)
        sincronizador.cerrar()


if __name__ == '__main__':
    main()
