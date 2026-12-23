"""Actualiza el firmware de un ESP32 por Wi-Fi (o Tailscale), sin cable USB.

Uso:
  python -m servidor.actualizar_nodo <nodo> <archivo.bin>

El nodo pide el archivo por bloques, comprueba su SHA-256 y solo entonces cambia
de versión. Si la nueva no logra conectarse, vuelve sola a la anterior.
"""

import argparse
import hashlib
import json
from pathlib import Path
import queue
import re
import struct
import time

from .configuracion import cargar_configuracion

TAM_BLOQUE = 2048
SEGUNDOS_SIN_RESPUESTA = 30
SEGUNDOS_REINICIO = 180
MARCA = re.compile(rb'MICROALGAS_FW\|([a-z0-9_]{1,48})\|([0-9A-Za-z.\-]{1,31})\|')


class ErrorActualizacion(Exception):
    """La actualización no se completó; el nodo sigue con su versión anterior."""


def leer_firmware(ruta: Path) -> tuple[bytes, str, str]:
    """(contenido, perfil, versión). Rechaza archivos que no sean de este proyecto."""
    contenido = ruta.read_bytes()
    marca = MARCA.search(contenido)
    if contenido[:1] != b'\xe9' or not marca:
        raise ErrorActualizacion('Ese archivo no es un firmware de Microalgas 2.2.0 o posterior')
    if b'CAMBIAR_' in contenido or b'nodo_cambiar' in contenido:
        raise ErrorActualizacion('El firmware se compiló con las credenciales de ejemplo')
    return contenido, marca[1].decode(), marca[2].decode()


def bloque(contenido: bytes, posicion: int) -> bytes:
    return struct.pack('<I', posicion) + contenido[posicion:posicion + TAM_BLOQUE]


def actualizar(cliente, base: str, mensajes: queue.Queue, contenido: bytes, perfil: str, version: str, avisar=print) -> None:
    """Conversa con el nodo hasta que confirma que arrancó con la versión nueva."""
    def siguiente(plazo: float):
        try:
            tema, carga = mensajes.get(timeout=plazo)
            return tema.rsplit('/', 1)[-1], json.loads(carga)
        except queue.Empty:
            return None, None

    canal, ajustes = siguiente(10)
    while canal not in (None, 'ajustes'):
        canal, ajustes = siguiente(10)
    if not ajustes:
        raise ErrorActualizacion('El nodo no ha informado sus ajustes: revisa que esté conectado y tenga firmware 2.2.0 o posterior')
    if ajustes.get('perfil') != perfil:
        raise ErrorActualizacion(f'El firmware es para {perfil} y el nodo es {ajustes.get("perfil")}')
    avisar(f'Versión actual {ajustes.get("firmware")}; se enviará {version} ({len(contenido) // 1024} KB)')

    orden = {'accion': 'actualizar', 'perfil': perfil, 'version': version, 'tam': len(contenido),
             'sha256': hashlib.sha256(contenido).hexdigest(), 'id_orden': f'act-{int(time.time())}'}
    cliente.publish(f'{base}/orden', json.dumps(orden), qos=1)

    ultimo_aviso = -10
    while True:
        canal, datos = siguiente(SEGUNDOS_SIN_RESPUESTA)
        if canal is None:
            raise ErrorActualizacion('El nodo dejó de responder; sigue con su versión anterior')
        if canal == 'ajustes':
            respuesta = datos.get('respuesta') or {}
            if respuesta.get('id') == orden['id_orden'] and respuesta.get('error'):
                raise ErrorActualizacion(f'El nodo rechazó la actualización: {respuesta["error"]}')
            continue
        if canal != 'actualizacion':
            continue
        if datos.get('estado') == 'error':
            raise ErrorActualizacion(f'El nodo canceló la actualización: {datos.get("detalle")}')
        if datos.get('estado') == 'lista':
            break
        posicion = int(datos.get('pide', 0))
        if 0 <= posicion < len(contenido):
            cliente.publish(f'{base}/bloque', bloque(contenido, posicion), qos=0)
            avance = 100 * posicion // len(contenido)
            if avance >= ultimo_aviso + 10:
                ultimo_aviso = avance
                avisar(f'  {avance} %')

    avisar('Archivo recibido y verificado. El nodo se está reiniciando…')
    limite = time.monotonic() + SEGUNDOS_REINICIO
    enviado = time.time()
    while time.monotonic() < limite:
        canal, datos = siguiente(5)
        if canal == 'ajustes' and time.time() - enviado > 1:
            if datos.get('firmware') == version:
                avisar(f'Listo: el nodo ya funciona con la versión {version}')
                return
    raise ErrorActualizacion('El nodo no volvió con la versión nueva; en 10 minutos regresa solo a la anterior')


def main() -> None:
    import paho.mqtt.client as mqtt

    parser = argparse.ArgumentParser(description='Actualiza un ESP32 por Wi-Fi')
    parser.add_argument('nodo', help='MAC del nodo, ej. A842E3484AC0')
    parser.add_argument('archivo', type=Path)
    args = parser.parse_args()
    config = cargar_configuracion()
    nodo = args.nodo.upper().replace(':', '')
    if not re.fullmatch(r'[0-9A-F]{12}', nodo):
        raise SystemExit('El nodo debe ser una MAC de 12 caracteres')
    base = f'microalgas/{config.id_gateway}/{nodo}'
    mensajes: queue.Queue = queue.Queue()

    cliente = mqtt.Client(callback_api_version=mqtt.CallbackAPIVersion.VERSION2, client_id=f'actualizar-{nodo}')
    if config.mqtt_usuario:
        cliente.username_pw_set(config.mqtt_usuario, config.mqtt_clave)
    cliente.on_connect = lambda c, *_: c.subscribe([(f'{base}/ajustes', 1), (f'{base}/actualizacion', 0)])
    cliente.on_message = lambda _c, _u, m: mensajes.put((m.topic, m.payload))
    try:
        contenido, perfil, version = leer_firmware(args.archivo)
        cliente.connect(config.mqtt_host, config.mqtt_puerto, keepalive=30)
        cliente.loop_start()
        actualizar(cliente, base, mensajes, contenido, perfil, version)
    except (ErrorActualizacion, OSError) as error:
        raise SystemExit(f'No se actualizó: {error}')
    finally:
        cliente.loop_stop()
        cliente.disconnect()


if __name__ == '__main__':
    main()
