"""Contrato JSON v2 en español para lecturas, estados y resúmenes horarios.

Valida todo mensaje que entra desde un ESP32 antes de guardarlo en SQLite y
contiene la lógica pura para mezclar segmentos horarios sin duplicar muestras.
"""

from datetime import datetime, timedelta, timezone
import math
import re

VERSION_CONTRATO = 2

CONTEXTOS = frozenset({'cultivo', 'prueba_en_seco', 'calibracion', 'sin_definir'})
TIPOS_NODO = frozenset({'analogico', 'multiparametro', 'digital', 'simulado'})
ESTADOS_SONDA = frozenset({
    'en_agua',
    'fuera_del_agua',
    'enjuague',
    'reposo',
    'error',
    'sin_definir',
})
CALIDADES = frozenset({'valida', 'sin_calibrar', 'sospechosa', 'invalida'})

PATRON_ID = re.compile(r'^[A-Za-z0-9_.-]{1,80}$')
PATRON_METRICA = re.compile(r'^[a-z][a-z0-9_]{0,63}$')
PATRON_ERROR = re.compile(r'^[A-Z0-9_]{1,48}$')

MAXIMO_MASCARA_HORA = (1 << 60) - 1  # 60 minutos por hora (bit 0..59)
EPOCA_MINIMA_VALIDA = datetime(2023, 11, 14, tzinfo=timezone.utc)


def ahora_utc() -> datetime:
    """Devuelve la fecha y hora actual en UTC."""
    return datetime.now(timezone.utc)


def a_iso(fecha: datetime) -> str:
    """Convierte un datetime con zona horaria a texto ISO-8601 en UTC."""
    if fecha.tzinfo is None:
        raise ValueError('La fecha debe incluir zona horaria')
    return fecha.astimezone(timezone.utc).isoformat(timespec='milliseconds')


def parsear_iso(texto: str) -> datetime:
    """Convierte un texto ISO-8601 (incluyendo sufijo Z) a datetime UTC."""
    if not isinstance(texto, str) or not texto.strip():
        raise ValueError('Fecha inválida o vacía')
    limpio = texto.strip()
    if limpio.endswith('Z'):
        limpio = limpio[:-1] + '+00:00'
    fecha = datetime.fromisoformat(limpio)
    if fecha.tzinfo is None:
        raise ValueError('La fecha debe incluir zona horaria')
    return fecha.astimezone(timezone.utc)


def _validar_identidad(valor, etiqueta: str) -> str:
    if not isinstance(valor, str) or not PATRON_ID.fullmatch(valor):
        raise ValueError(f'{etiqueta} inválido')
    return valor


def _validar_entero_no_negativo(valor, etiqueta: str, *, maximo: int = 0xFFFFFFFF) -> int:
    if isinstance(valor, bool) or not isinstance(valor, int) or not (0 <= valor <= maximo):
        raise ValueError(f'{etiqueta} inválido')
    return valor


def _validar_codigo_error(valor) -> str | None:
    if valor is None or valor == '':
        return None
    if not isinstance(valor, str) or not PATRON_ERROR.fullmatch(valor):
        raise ValueError(f'Código de error inválido: {valor!r}')
    return valor


def _validar_mediciones(mediciones) -> dict:
    if not isinstance(mediciones, dict) or not mediciones:
        raise ValueError('El mensaje debe incluir al menos una medición')
    limpias = {}
    for nombre, item in mediciones.items():
        if not isinstance(nombre, str) or not PATRON_METRICA.fullmatch(nombre):
            raise ValueError(f'Nombre de medición inválido: {nombre!r}')
        if not isinstance(item, dict):
            raise ValueError(f'La medición {nombre} debe ser un objeto')
        calidad = item.get('calidad', 'sin_calibrar')
        if calidad not in CALIDADES:
            raise ValueError(f'Calidad inválida en {nombre}: {calidad!r}')
        valor = item.get('valor')
        if valor is None:
            if calidad != 'invalida':
                raise ValueError(f'La medición {nombre} sin valor debe marcarse como invalida')
        elif isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(valor):
            raise ValueError(f'Valor no numérico o no finito en {nombre}')
        else:
            valor = float(valor)
        unidad = str(item.get('unidad', ''))[:30]
        error = _validar_codigo_error(item.get('error'))
        limpias[nombre] = {
            'valor': valor,
            'unidad': unidad,
            'calidad': calidad,
            'error': error,
        }
    return limpias


def _validar_diagnostico(diagnostico) -> dict:
    if diagnostico is None:
        return {}
    if not isinstance(diagnostico, dict):
        raise ValueError('diagnostico debe ser un objeto')
    limpio = {}
    for clave, valor in diagnostico.items():
        if not isinstance(clave, str) or not PATRON_METRICA.fullmatch(clave):
            continue
        if valor is None or isinstance(valor, bool):
            limpio[clave] = valor
        elif isinstance(valor, (int, float)) and math.isfinite(valor):
            limpio[clave] = valor
        elif isinstance(valor, str):
            limpio[clave] = valor[:64]
    return limpio


def crear_lectura(
    *,
    gateway_id: str,
    nodo: str,
    mediciones: dict,
    tipo: str = 'analogico',
    arranque: str = 'manual',
    secuencia: int = 0,
    medido_en: datetime | None = None,
    reloj_confiable: bool = False,
    recibido_en: datetime | None = None,
    estado_sonda: str = 'sin_definir',
    contexto: str = 'sin_definir',
    firmware: str = '2.0.0',
    calibracion: str = 'sin_calibrar',
    diagnostico: dict | None = None,
) -> dict:
    """Construye y valida una lectura v2 lista para guardar en SQLite."""
    payload = {
        'version': VERSION_CONTRATO,
        'nodo': nodo,
        'tipo': tipo,
        'arranque': arranque,
        'secuencia': secuencia,
        'medido_en': a_iso(medido_en) if medido_en else None,
        'reloj_confiable': reloj_confiable,
        'estado_sonda': estado_sonda,
        'contexto': contexto,
        'firmware': firmware,
        'calibracion': calibracion,
        'mediciones': mediciones,
        'diagnostico': diagnostico or {},
    }
    return validar_lectura(payload, gateway_id=gateway_id, recibido_en=recibido_en)


def validar_lectura(datos: dict, *, gateway_id: str, recibido_en: datetime | None = None) -> dict:
    """Valida una lectura recibida por MQTT y devuelve su forma normalizada."""
    if not isinstance(datos, dict):
        raise ValueError('La lectura debe ser un objeto JSON')
    if datos.get('version') != VERSION_CONTRATO:
        raise ValueError(f'Versión de lectura no soportada: {datos.get("version")!r}')

    gateway = _validar_identidad(gateway_id, 'ID de gateway')
    nodo = _validar_identidad(datos.get('nodo'), 'ID de nodo').upper()
    tipo = datos.get('tipo', 'analogico')
    if tipo not in TIPOS_NODO:
        raise ValueError(f'Tipo de nodo desconocido: {tipo!r}')

    arranque = _validar_identidad(str(datos.get('arranque', '0')), 'ID de arranque')
    secuencia = _validar_entero_no_negativo(datos.get('secuencia', 0), 'secuencia')

    reloj_confiable = bool(datos.get('reloj_confiable', False))
    medido_en_txt = None
    if datos.get('medido_en') is not None:
        medido = parsear_iso(datos['medido_en'])
        if medido < EPOCA_MINIMA_VALIDA:
            reloj_confiable = False
        else:
            medido_en_txt = a_iso(medido)

    estado_sonda = datos.get('estado_sonda', 'sin_definir')
    if estado_sonda not in ESTADOS_SONDA:
        raise ValueError(f'Estado de sonda inválido: {estado_sonda!r}')

    contexto = datos.get('contexto', 'sin_definir')
    if contexto not in CONTEXTOS:
        raise ValueError(f'Contexto inválido: {contexto!r}')

    mediciones = _validar_mediciones(datos.get('mediciones'))
    diagnostico = _validar_diagnostico(datos.get('diagnostico'))
    instante_recepcion = recibido_en or ahora_utc()

    return {
        'version': VERSION_CONTRATO,
        'gateway_id': gateway,
        'nodo': nodo,
        'tipo': tipo,
        'arranque': arranque,
        'secuencia': secuencia,
        'id_evento': f'{nodo}:{arranque}:{secuencia}',
        'recibido_en': a_iso(instante_recepcion),
        'medido_en': medido_en_txt,
        'reloj_confiable': reloj_confiable,
        'estado_sonda': estado_sonda,
        'contexto': contexto,
        'firmware': str(datos.get('firmware', 'desconocido'))[:32],
        'calibracion': str(datos.get('calibracion', 'sin_calibrar'))[:48],
        'mediciones': mediciones,
        'diagnostico': diagnostico,
    }


def validar_hora_nodo(datos: dict, *, gateway_id: str, ahora: datetime | None = None) -> dict:
    """Valida un resumen horario cerrado enviado desde la cola NVS de un ESP32."""
    if not isinstance(datos, dict):
        raise ValueError('El resumen horario debe ser un objeto JSON')
    if datos.get('version') != VERSION_CONTRATO:
        raise ValueError(f'Versión de resumen no soportada: {datos.get("version")!r}')

    gateway = _validar_identidad(gateway_id, 'ID de gateway')
    nodo = _validar_identidad(datos.get('nodo'), 'ID de nodo').upper()
    arranque = _validar_identidad(str(datos.get('arranque', '')), 'ID de arranque')
    secuencia = _validar_entero_no_negativo(datos.get('secuencia'), 'secuencia')

    hora_raw = datos.get('hora_utc')
    hora_iso = None
    if hora_raw is not None:
        hora = parsear_iso(hora_raw)
        if hora < EPOCA_MINIMA_VALIDA or hora.minute != 0 or hora.second != 0 or hora.microsecond != 0:
            raise ValueError('hora_utc debe ser una fecha válida alineada a hora exacta en UTC')
        referencia = ahora or ahora_utc()
        # Aceptamos fragmentos de la hora en curso (ej. tras un reinicio a mitad de hora)
        # para no bloquear la cola FIFO del ESP32; Atlas sigue esperando al cierre horario.
        if hora > referencia + timedelta(minutes=2):
            raise ValueError('No se acepta un resumen de una hora futura')
        hora_iso = a_iso(hora)

    mascara = _validar_entero_no_negativo(
        datos.get('mascara_minutos'), 'mascara_minutos', maximo=MAXIMO_MASCARA_HORA,
    )
    intentos = mascara.bit_count()
    if intentos == 0:
        raise ValueError('El resumen horario no contiene minutos medidos')

    descartadas = _validar_entero_no_negativo(datos.get('horas_descartadas', 0), 'horas_descartadas')
    contexto = datos.get('contexto')
    if contexto is not None and contexto not in CONTEXTOS:
        raise ValueError(f'Contexto inválido en resumen: {contexto!r}')
    estado_sonda = datos.get('estado_sonda', 'sin_definir')
    if estado_sonda not in ESTADOS_SONDA:
        raise ValueError(f'Estado de sonda inválido en resumen: {estado_sonda!r}')

    estadisticos_raw = datos.get('estadisticos')
    if not isinstance(estadisticos_raw, dict):
        raise ValueError('estadisticos debe ser un objeto')

    estadisticos = {}
    for nombre, item in estadisticos_raw.items():
        if not isinstance(nombre, str) or not PATRON_METRICA.fullmatch(nombre):
            raise ValueError(f'Nombre de métrica inválido: {nombre!r}')
        if not isinstance(item, dict):
            raise ValueError(f'Estadístico inválido para {nombre}')
        conteo = _validar_entero_no_negativo(item.get('conteo', 0), f'conteo de {nombre}', maximo=intentos)
        errores = _validar_entero_no_negativo(item.get('errores', 0), f'errores de {nombre}', maximo=intentos)
        unidad = str(item.get('unidad', ''))[:30]
        if conteo > 0:
            suma = float(item['suma'])
            minimo = float(item['minimo'])
            maximo = float(item['maximo'])
            if not all(math.isfinite(x) for x in (suma, minimo, maximo)):
                raise ValueError(f'Estadísticos no finitos en {nombre}')
            if minimo > maximo or not (minimo - 1e-4 <= suma / conteo <= maximo + 1e-4):
                raise ValueError(f'Estadísticos incoherentes en {nombre}')
            estadisticos[nombre] = {
                'suma': suma,
                'minimo': minimo,
                'maximo': maximo,
                'conteo': conteo,
                'errores': errores,
                'unidad': unidad,
            }
        elif errores > 0:
            estadisticos[nombre] = {
                'suma': 0.0,
                'minimo': None,
                'maximo': None,
                'conteo': 0,
                'errores': errores,
                'unidad': unidad,
            }

    id_segmento = f'{nodo}:{arranque}:{secuencia}'
    return {
        'id': id_segmento,
        'gateway_id': gateway,
        'nodo': nodo,
        'hora_utc': hora_iso,
        'mascara_minutos': mascara,
        'horas_descartadas': descartadas,
        'contexto': contexto,
        'estado_sonda': estado_sonda,
        'estadisticos': estadisticos,
    }


def validar_estado_nodo(datos: dict, *, gateway_id: str, nodo_id: str, recibido_en: datetime | None = None) -> dict:
    """Valida el mensaje de estado/presencia (incluye Last Will offline)."""
    if not isinstance(datos, dict):
        raise ValueError('El estado debe ser un objeto JSON')
    nodo = _validar_identidad(nodo_id, 'ID de nodo').upper()
    gateway = _validar_identidad(gateway_id, 'ID de gateway')
    conectado = datos.get('conectado')
    if not isinstance(conectado, bool):
        raise ValueError('El campo conectado debe ser booleano')
    resultado = {
        'gateway_id': gateway,
        'nodo': nodo,
        'conectado': conectado,
        'actualizado_en': a_iso(recibido_en or ahora_utc()),
    }
    for campo in ('firmware', 'calibracion', 'estado_sonda', 'motivo'):
        if campo in datos and datos[campo] is not None:
            resultado[campo] = str(datos[campo])[:48]
    for campo in ('rssi_dbm', 'cola_pendiente', 'horas_descartadas'):
        val = datos.get(campo)
        if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val):
            resultado[campo] = val
    return resultado


def excluir_de_promedio(metrica: str, medicion: dict, *, contexto: str, estado_sonda: str) -> bool:
    """Determina si una muestra debe excluirse del promedio horario.

    - Siempre se excluyen lecturas con calidad 'invalida' o sin valor.
    - En contexto 'cultivo', el pH tomado explícitamente fuera del agua
      (ej. enjuague o reposo) no debe contaminar el promedio del estanque.
    """
    if medicion.get('calidad') == 'invalida' or medicion.get('valor') is None:
        return True
    if (
        metrica == 'ph'
        and contexto == 'cultivo'
        and estado_sonda not in {'en_agua', 'sin_definir'}
    ):
        return True
    return False


def mezclar_hora(segmentos: list[dict], minutos: list[dict] | tuple = (), *, contexto: str = 'sin_definir'):
    """Combina segmentos enviados por el ESP32 y minutos locales sin solapar.

    Devuelve: (resumen_por_metrica, total_minutos, segmentos_solapados, excluidas).
    """
    mascara = 0
    solapados = 0
    acumulado: dict[str, dict] = {}
    excluidas = 0

    for seg in sorted(segmentos, key=lambda s: (-s['mascara_minutos'].bit_count(), s['id'])):
        if seg['mascara_minutos'] & mascara:
            solapados += 1
            continue
        mascara |= seg['mascara_minutos']
        for nombre, stat in seg['estadisticos'].items():
            item = acumulado.setdefault(nombre, {
                'suma': 0.0,
                'minimo': None,
                'maximo': None,
                'conteo': 0,
                'errores': 0,
                'unidad': stat['unidad'],
                'calidad': 'sin_calibrar',
            })
            item['errores'] += stat.get('errores', 0)
            if stat['conteo'] > 0 and item['unidad'] == stat['unidad']:
                item['suma'] += stat['suma']
                item['conteo'] += stat['conteo']
                item['minimo'] = stat['minimo'] if item['minimo'] is None else min(item['minimo'], stat['minimo'])
                item['maximo'] = stat['maximo'] if item['maximo'] is None else max(item['maximo'], stat['maximo'])

    for fila in minutos:
        minuto = parsear_iso(fila['timestamp']).minute
        if mascara & (1 << minuto):
            continue
        mascara |= 1 << minuto
        estado_sonda = fila.get('estado_sonda', 'sin_definir')
        for nombre, med in fila['mediciones'].items():
            if excluir_de_promedio(nombre, med, contexto=contexto, estado_sonda=estado_sonda):
                excluidas += 1
                item = acumulado.setdefault(nombre, {
                    'suma': 0.0,
                    'minimo': None,
                    'maximo': None,
                    'conteo': 0,
                    'errores': 0,
                    'unidad': med['unidad'],
                    'calidad': med['calidad'],
                })
                item['errores'] += 1
                continue
            valor = med['valor']
            item = acumulado.setdefault(nombre, {
                'suma': 0.0,
                'minimo': valor,
                'maximo': valor,
                'conteo': 0,
                'errores': 0,
                'unidad': med['unidad'],
                'calidad': 'valida' if med['calidad'] == 'valida' else med['calidad'],
            })
            if item['unidad'] != med['unidad']:
                continue
            if item['conteo'] == 0:
                item['minimo'] = valor
                item['maximo'] = valor
            else:
                item['minimo'] = min(item['minimo'], valor)
                item['maximo'] = max(item['maximo'], valor)
            item['suma'] += valor
            item['conteo'] += 1
            if med['calidad'] != 'valida':
                item['calidad'] = med['calidad']

    resumen = {}
    for nombre, item in acumulado.items():
        if item['conteo'] > 0:
            resumen[nombre] = {
                'promedio': item['suma'] / item['conteo'],
                'minimo': item['minimo'],
                'maximo': item['maximo'],
                'conteo': item['conteo'],
                'errores': item['errores'],
                'unidad': item['unidad'],
                'calidad': item['calidad'],
            }
        elif item['errores'] > 0:
            resumen[nombre] = {
                'promedio': None,
                'minimo': None,
                'maximo': None,
                'conteo': 0,
                'errores': item['errores'],
                'unidad': item['unidad'],
                'calidad': 'invalida',
            }
    return resumen, mascara.bit_count(), solapados, excluidas
