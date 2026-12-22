"""Carga la configuración del servidor desde variables de entorno y config/local.env.

Se usa en modo 'gateway' (PC del laboratorio o Raspberry Pi) y en modo 'central'
(panel global que lee únicamente MongoDB Atlas).
"""

from dataclasses import dataclass, field
import os
from pathlib import Path
from dotenv import load_dotenv

RAIZ_PROYECTO = Path(__file__).resolve().parent.parent


def _entero(nombre: str, defecto: int, *, minimo: int = 0) -> int:
    crudo = os.getenv(nombre, '').strip()
    if not crudo:
        return defecto
    valor = int(crudo)
    if valor < minimo:
        raise ValueError(f'La variable {nombre} debe ser >= {minimo}, recibido: {valor}')
    return valor


@dataclass(frozen=True)
class Configuracion:
    id_gateway: str
    modo_servidor: str  # 'gateway' o 'central'
    ruta_sqlite: str
    dias_minutos_locales: int
    dias_minutos_emergencia: int
    gib_minimos_alerta_disco: float
    gib_minimos_critico_disco: float
    mqtt_host: str
    mqtt_puerto: int
    mqtt_usuario: str
    mqtt_clave: str
    segundos_publicar_hora: int
    nodos_permitidos: frozenset[str]
    mongo_uri: str
    mongo_bd: str
    prefijo_colecciones: str
    segundos_actualizar_ultima_remota: int
    host_web: str
    puerto_web: int
    zona_horaria: str
    ruta_respaldos: str = str(RAIZ_PROYECTO / 'respaldos')
    respaldos_a_conservar: int = 14
    telegram_token: str = field(default='', repr=False)
    telegram_chat_id: str = ''
    avisos_minutos_sin_reporte: int = 10

    def permite_nodo(self, nodo_id: str) -> bool:
        """Indica si este gateway acepta mensajes de un nodo dado."""
        if not self.nodos_permitidos:
            return True
        return nodo_id in self.nodos_permitidos


def cargar_configuracion(cargar_archivo: bool = True) -> Configuracion:
    """Construye la configuración respetando primero el entorno del proceso."""
    if cargar_archivo:
        archivo_env = RAIZ_PROYECTO / 'config' / 'local.env'
        if archivo_env.is_file():
            load_dotenv(archivo_env, override=False)

    modo = os.getenv('MODO_SERVIDOR', 'gateway').strip().lower()
    if modo not in {'gateway', 'central'}:
        raise ValueError("MODO_SERVIDOR debe ser 'gateway' o 'central'")

    permitidos = frozenset(
        parte.strip().upper()
        for parte in os.getenv('NODOS_PERMITIDOS', '').split(',')
        if parte.strip()
    )

    ruta_sqlite = os.getenv('RUTA_SQLITE', str(RAIZ_PROYECTO / 'datos' / 'microalgas.sqlite3')).strip()
    if ruta_sqlite and not os.path.isabs(ruta_sqlite):
        ruta_sqlite = str(RAIZ_PROYECTO / ruta_sqlite)

    ruta_respaldos = os.getenv('RUTA_RESPALDOS', '').strip() or 'respaldos'
    if not os.path.isabs(ruta_respaldos):
        ruta_respaldos = str(RAIZ_PROYECTO / ruta_respaldos)

    return Configuracion(
        id_gateway=os.getenv('ID_GATEWAY', 'lab-pc').strip() or 'lab-pc',
        modo_servidor=modo,
        ruta_sqlite=ruta_sqlite,
        dias_minutos_locales=_entero('DIAS_MINUTOS_LOCALES', 7, minimo=1),
        dias_minutos_emergencia=_entero('DIAS_MINUTOS_EMERGENCIA', 2, minimo=1),
        gib_minimos_alerta_disco=float(os.getenv('GIB_MINIMOS_ALERTA_DISCO', '5') or 5),
        gib_minimos_critico_disco=float(os.getenv('GIB_MINIMOS_CRITICO_DISCO', '2') or 2),
        mqtt_host=os.getenv('MQTT_HOST', '127.0.0.1').strip(),
        mqtt_puerto=_entero('MQTT_PUERTO', 1883, minimo=1),
        mqtt_usuario=os.getenv('MQTT_USUARIO', '').strip(),
        mqtt_clave=os.getenv('MQTT_CLAVE', ''),
        segundos_publicar_hora=_entero('SEGUNDOS_PUBLICAR_HORA', 15, minimo=5),
        nodos_permitidos=permitidos,
        mongo_uri=os.getenv('MONGO_URI', '').strip(),
        mongo_bd=os.getenv('MONGO_BD', 'Microalgas-lab').strip() or 'Microalgas-lab',
        prefijo_colecciones=os.getenv('PREFIJO_COLECCIONES', '').strip(),
        segundos_actualizar_ultima_remota=_entero('SEGUNDOS_ACTUALIZAR_ULTIMA_REMOTA', 120, minimo=10),
        host_web=os.getenv('HOST_WEB', '127.0.0.1').strip(),
        puerto_web=_entero('PUERTO_WEB', 8000, minimo=1),
        zona_horaria=os.getenv('ZONA_HORARIA', 'America/Santiago').strip() or 'America/Santiago',
        ruta_respaldos=ruta_respaldos,
        respaldos_a_conservar=_entero('RESPALDOS_A_CONSERVAR', 14, minimo=1),
        telegram_token=os.getenv('TELEGRAM_BOT_TOKEN', '').strip(),
        telegram_chat_id=os.getenv('TELEGRAM_CHAT_ID', '').strip(),
        avisos_minutos_sin_reporte=_entero('AVISOS_MINUTOS_SIN_REPORTE', 10, minimo=3),
    )
