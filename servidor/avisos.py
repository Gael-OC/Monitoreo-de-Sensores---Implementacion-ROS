"""Avisos por Telegram: nodos sin reportar, lecturas malas, recolector, disco y respaldos.

Corre una revisión y termina (lo llama un temporizador cada minuto), así sigue
avisando aunque el recolector se haya caído.

Uso:
  python -m servidor.avisos              # revisar y avisar lo que cambió
  python -m servidor.avisos chats        # ver a qué chats puede escribir el bot
  python -m servidor.avisos probar       # mandar un mensaje de prueba
"""

import argparse
from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import shutil
import urllib.error
import urllib.request

from .almacen import AlmacenSQLite
from .configuracion import Configuracion, cargar_configuracion
from .modelo import a_iso, ahora_utc, parsear_iso
from .recolector import leer_estado_recolector

HORAS_MAXIMAS_SIN_RESPALDO = 36
# Para avisar (o dar por resuelto) se miran los últimos minutos, no una sola lectura.
MINUTOS_REVISION_LECTURAS = 5
LECTURAS_MINIMAS = 3
CALIDADES_MALAS = frozenset({'sospechosa', 'invalida'})
NOMBRES_METRICAS = {
    'ph': 'pH', 'orp': 'ORP', 'tds': 'TDS', 'gravedad_especifica': 'gravedad específica',
}


class ErrorTelegram(Exception):
    """Falla al hablar con Telegram. Nunca incluye el token."""


def llamar_telegram(token: str, metodo: str, datos: dict | None = None):
    peticion = urllib.request.Request(
        f'https://api.telegram.org/bot{token}/{metodo}',
        data=json.dumps(datos or {}).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
    )
    try:
        with urllib.request.urlopen(peticion, timeout=15) as respuesta:
            return json.load(respuesta)['result']
    except urllib.error.HTTPError as error:
        raise ErrorTelegram(f'Telegram respondió {error.code} en {metodo}') from None
    except (OSError, ValueError, KeyError) as error:
        raise ErrorTelegram(f'Sin respuesta de Telegram ({type(error).__name__})') from None


def enviar(config: Configuracion, texto: str) -> None:
    llamar_telegram(config.telegram_token, 'sendMessage',
                    {'chat_id': config.telegram_chat_id, 'text': texto})


def _duracion(segundos: float) -> str:
    minutos = int(segundos // 60)
    if minutos < 120:
        return f'{minutos} min'
    horas = minutos // 60
    return f'{horas} h' if horas < 48 else f'{horas // 24} días'


def _revisar_lecturas(nombre: str, minutos: list[dict]) -> tuple[bool, dict | None]:
    """(se puede decidir, problema) según las lecturas recientes de un nodo.

    Hay problema si alguna métrica salió mala en todas. Si salió mala solo a
    ratos, no se decide: se mantiene lo ya avisado para no repetir mensajes.
    """
    if len(minutos) < LECTURAS_MINIMAS:
        return False, None
    malas = [
        {m: v for m, v in fila['mediciones'].items() if v.get('calidad') in CALIDADES_MALAS}
        for fila in minutos
    ]
    siempre = [m for m in malas[0] if all(m in fila for fila in malas)]
    if not siempre:
        return not any(malas), None
    metricas = ', '.join(NOMBRES_METRICAS.get(m, m) for m in siempre)
    errores = sorted({fila[m]['error'] for fila in malas for m in siempre if fila[m].get('error')})
    detalle = f' ({", ".join(errores)})' if errores else ''
    return True, {
        'aviso': f'🟠 {nombre} entrega lecturas malas de {metricas}{detalle}.',
        'resuelto': f'✅ {nombre} volvió a dar lecturas normales.',
    }


def detectar_problemas(config: Configuracion, anteriores: dict, ahora: datetime) -> dict:
    """Problemas vigentes como {clave: {'aviso': texto, 'resuelto': texto}}.

    `anteriores` permite conservar lo ya avisado cuando no se puede comprobar.
    """
    problemas: dict[str, dict] = {}
    plazo = config.avisos_minutos_sin_reporte * 60

    recolector = leer_estado_recolector(config.ruta_sqlite)
    recolector_bien = recolector.get('estado') == 'ejecutando' and recolector.get('mqtt_conectado')
    if not recolector_bien:
        problemas['recolector'] = {
            'aviso': '🔴 El recolector no está recibiendo datos (servicio detenido o sin Mosquitto).',
            'resuelto': '✅ El recolector volvió a funcionar.',
        }

    # Sin recolector, o recién arrancado, todos los nodos parecerían caídos.
    iniciado = recolector.get('iniciado_en')
    puede_juzgar_nodos = bool(
        recolector_bien and iniciado and (ahora - parsear_iso(iniciado)).total_seconds() >= plazo
    )
    if not puede_juzgar_nodos:
        problemas.update({k: v for k, v in anteriores.items() if k.startswith(('nodo:', 'lectura:'))})
    elif Path(config.ruta_sqlite).is_file():
        almacen = AlmacenSQLite(config.ruta_sqlite)
        propios = {'gateway_id': config.id_gateway}
        alias = {d.get('nodo'): d.get('alias') for d in almacen.documentos('equipos', propios)}
        for ultima in almacen.documentos('ultima_lectura', propios):
            nodo = ultima.get('nodo')
            if not ultima.get('recibido_en') or not config.permite_nodo(nodo):
                continue
            edad = (ahora - parsear_iso(ultima['recibido_en'])).total_seconds()
            nombre = alias.get(nodo) or nodo
            decidido, problema = _revisar_lecturas(nombre, almacen.documentos('minutos', {
                **propios, 'nodo': nodo, 'timestamp': {
                    '$gte': a_iso(ahora - timedelta(minutes=MINUTOS_REVISION_LECTURAS)),
                    '$lt': a_iso(ahora + timedelta(minutes=1)),
                },
            }))
            if not decidido:
                problema = anteriores.get(f'lectura:{nodo}')
            if problema:
                problemas[f'lectura:{nodo}'] = problema
            if edad > plazo:
                problemas[f'nodo:{nodo}'] = {
                    'aviso': f'🔴 {nombre} no reporta hace {_duracion(edad)}.',
                    'resuelto': f'✅ {nombre} volvió a reportar.',
                }

    carpeta_datos = Path(config.ruta_sqlite).parent
    if carpeta_datos.is_dir():
        libres = shutil.disk_usage(carpeta_datos).free / 1024**3
        if libres < config.gib_minimos_alerta_disco:
            problemas['disco'] = {
                'aviso': f'🟠 Queda poco disco en el servidor: {libres:.1f} GiB libres.',
                'resuelto': '✅ El disco del servidor volvió a tener espacio.',
            }

    # Solo se vigila si el respaldo diario está en uso (existe su carpeta).
    diarios = Path(config.ruta_respaldos) / 'diarios'
    if diarios.is_dir():
        completos = [d for d in diarios.glob('respaldo-*') if (d / 'SHA256SUMS.json').is_file()]
        ultimo = max((d.stat().st_mtime for d in completos), default=0)
        if ahora.timestamp() - ultimo > HORAS_MAXIMAS_SIN_RESPALDO * 3600:
            problemas['respaldo'] = {
                'aviso': f'🟠 No hay un respaldo correcto en las últimas {HORAS_MAXIMAS_SIN_RESPALDO} horas.',
                'resuelto': '✅ El respaldo volvió a funcionar.',
            }
    return problemas


def revisar(config: Configuracion, *, ahora: datetime | None = None, enviar_mensaje=enviar) -> str:
    """Avisa solo los cambios. Devuelve el texto enviado ('' si no hubo nada)."""
    archivo = Path(config.ruta_sqlite).with_suffix('.avisos.json')
    try:
        anteriores = json.loads(archivo.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        anteriores = {}
    actuales = detectar_problemas(config, anteriores, ahora or ahora_utc())

    lineas = [p['aviso'] for k, p in actuales.items() if k not in anteriores]
    lineas += [p['resuelto'] for k, p in anteriores.items() if k not in actuales]
    if not lineas:
        return ''
    texto = f'Microalgas · {config.id_gateway}\n' + '\n'.join(lineas)
    # Si el envío falla no se guarda el estado: se reintenta en la próxima revisión.
    enviar_mensaje(config, texto)
    archivo.parent.mkdir(parents=True, exist_ok=True)
    temporal = archivo.with_suffix('.tmp')
    temporal.write_text(json.dumps(actuales, ensure_ascii=False), encoding='utf-8')
    os.replace(temporal, archivo)
    return texto


def main() -> None:
    parser = argparse.ArgumentParser(description='Avisos por Telegram de Microalgas')
    parser.add_argument('comando', nargs='?', default='revisar', choices=['revisar', 'chats', 'probar'])
    comando = parser.parse_args().comando
    config = cargar_configuracion()
    if not config.telegram_token:
        print('Avisos sin configurar: falta TELEGRAM_BOT_TOKEN en config/local.env')
        return
    try:
        if comando == 'chats':
            chats = {}
            for novedad in llamar_telegram(config.telegram_token, 'getUpdates'):
                mensaje = novedad.get('message') or novedad.get('my_chat_member') or {}
                chat = mensaje.get('chat')
                if chat:
                    chats[chat['id']] = chat.get('title') or 'chat privado'
            for identificador, nombre in chats.items():
                print(f'TELEGRAM_CHAT_ID={identificador}   # {nombre}')
            if not chats:
                print('El bot no ha recibido mensajes: escríbele /start y repite.')
        elif not config.telegram_chat_id:
            print('Falta TELEGRAM_CHAT_ID en config/local.env (ver: python -m servidor.avisos chats)')
        elif comando == 'probar':
            enviar(config, f'Microalgas · {config.id_gateway}\nMensaje de prueba: los avisos funcionan.')
            print('Mensaje de prueba enviado.')
        elif config.modo_servidor == 'gateway':
            texto = revisar(config)
            if texto:
                print(texto)
    except ErrorTelegram as error:
        raise SystemExit(str(error))


if __name__ == '__main__':
    main()
