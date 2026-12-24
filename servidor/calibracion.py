"""Calibración desde el panel: cuentas, estabilidad de la sonda e historial.

El ESP32 guarda en su memoria la recta `valor = pendiente × crudo + intercepto`
de cada medida. Aquí se calcula esa recta a partir de soluciones de referencia,
se registra cómo se obtuvo y se comprueba que el nodo la haya aceptado.
"""

from datetime import datetime, timedelta, timezone
import math

from .almacen import AlmacenSQLite
from .modelo import a_iso, ahora_utc, parsear_iso

MAXIMO_MUESTRAS = 60
MAXIMO_HISTORIAL = 200
MUESTRAS_ESTABLE = 6          # 12 segundos a una muestra cada 2 s
SEGUNDOS_VIVO = 12            # Sin muestras en este tiempo, el nodo ya no está calibrando
R2_MINIMO = 0.99
DIAS_RECORDATORIO = 30        # Si nadie eligió otro plazo; 0 = no recordar
FORMATO_ID = 'cal-%Y%m%d-%H%M%S'

# Cuánto puede moverse el valor para darlo por quieto, y diferencia aceptable al ajustar.
TOLERANCIAS = {
    'ph': (0.03, 0.15),
    'temperatura': (0.2, 0.8),
    'orp': (3.0, 15.0),
}
# Estas parten de cero: con un solo punto se corrige la escala, no se suma una diferencia.
DE_ESCALA = frozenset({'conductividad', 'tds', 'salinidad', 'gravedad_especifica'})


def _numero(valor) -> float | None:
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(valor):
        return None
    return float(valor)


def _tolerancias(metrica: str, valor: float) -> tuple[float, float]:
    if metrica in TOLERANCIAS:
        return TOLERANCIAS[metrica]
    escala = max(abs(valor), 1.0)
    return 0.01 * escala, 0.05 * escala


def calcular(metrica: str, puntos: list[dict], vigente: dict) -> dict:
    """Recta que mejor pasa por los puntos, con su calidad y sus advertencias.

    `puntos`: [{'crudo': lectura del sensor, 'referencia': valor verdadero}, ...]
    `vigente`: calibración actual del nodo (aporta la pendiente si hay un solo punto).
    """
    limpios = [(_numero(p.get('crudo')), _numero(p.get('referencia'))) for p in puntos]
    if not limpios or any(c is None or r is None for c, r in limpios):
        raise ValueError('Falta capturar algún punto')
    if metrica == 'ph' and any(not 0 <= r <= 14 for _, r in limpios):
        raise ValueError('El pH de la solución debe estar entre 0 y 14')

    advertencias = []
    if len(limpios) == 1:
        crudo, referencia = limpios[0]
        if metrica in DE_ESCALA:
            if abs(crudo) < 1e-6 or abs(referencia) < 1e-6:
                raise ValueError('Con un solo punto se necesita una solución distinta de cero y que el sensor la detecte')
            pendiente, intercepto = referencia / crudo, 0.0
        else:
            pendiente = float(vigente['pendiente'])
            intercepto = referencia - pendiente * crudo
        r2 = None
    else:
        n = len(limpios)
        media_c = sum(c for c, _ in limpios) / n
        media_r = sum(r for _, r in limpios) / n
        scc = sum((c - media_c) ** 2 for c, _ in limpios)
        srr = sum((r - media_r) ** 2 for _, r in limpios)
        scr = sum((c - media_c) * (r - media_r) for c, r in limpios)
        if srr < 1e-9:
            raise ValueError('Las soluciones deben tener valores distintos entre sí')
        movimiento = max(c for c, _ in limpios) - min(c for c, _ in limpios)
        salto = max(r for _, r in limpios) - min(r for _, r in limpios)
        # Si el sensor casi no se movió entre soluciones, está desconectado o en mal estado.
        if scc < 1e-9 or abs(float(vigente['pendiente'])) * movimiento < 0.1 * salto:
            raise ValueError('El sensor marcó casi lo mismo en todas las soluciones: revisa la sonda y su conexión')
        pendiente = scr / scc
        intercepto = media_r - pendiente * media_c
        r2 = scr * scr / (scc * srr)

    detalle = []
    for crudo, referencia in limpios:
        valor = pendiente * crudo + intercepto
        detalle.append({
            'crudo': crudo, 'referencia': referencia,
            'valor': valor, 'diferencia': valor - referencia,
        })
    peor = max(abs(p['diferencia']) for p in detalle)
    limite = _tolerancias(metrica, max(abs(r) for _, r in limpios))[1]

    valida = True
    if r2 is not None and (r2 < R2_MINIMO or peor > limite):
        valida = False
        advertencias.append('Los puntos no quedan bien alineados: conviene enjuagar la sonda y repetir')
    if metrica == 'ph' and len(limpios) == 1:
        valida = bool(vigente.get('valida'))
        advertencias.append('Con una sola solución solo se corrige la diferencia; para dejar el pH calibrado usa dos o más')
    if metrica == 'ph' and len(limpios) > 1 and max(r for _, r in limpios) - min(r for _, r in limpios) < 2:
        valida = False
        advertencias.append('Las soluciones son muy parecidas: usa al menos dos separadas por 2 puntos de pH')
    return {
        'metrica': metrica, 'pendiente': pendiente, 'intercepto': intercepto,
        'r2': r2, 'peor_diferencia': peor, 'valida': valida,
        'puntos': detalle, 'advertencias': advertencias,
    }


def resumir_vivo(vivo: dict | None, *, ahora: datetime | None = None) -> dict:
    """Estado de cada medida ahora mismo: lectura, promedio reciente y si ya está quieta."""
    muestras = (vivo or {}).get('muestras') or []
    if not muestras:
        return {'activo': False, 'medidas': {}}
    edad = ((ahora or ahora_utc()) - parsear_iso(muestras[-1]['recibido_en'])).total_seconds()
    activo = edad <= SEGUNDOS_VIVO and not (vivo or {}).get('terminado')
    recientes = muestras[-MUESTRAS_ESTABLE:]
    medidas = {}
    for metrica, ultima in muestras[-1]['mediciones'].items():
        serie = [m['mediciones'].get(metrica) or {} for m in recientes]
        crudos = [s['crudo'] for s in serie if s.get('crudo') is not None]
        valores = [s['valor'] for s in serie if s.get('valor') is not None]
        completa = len(crudos) == MUESTRAS_ESTABLE and len(valores) == MUESTRAS_ESTABLE
        quieto = completa and max(valores) - min(valores) <= _tolerancias(metrica, valores[-1])[0]
        medidas[metrica] = {
            'crudo': ultima.get('crudo'), 'valor': ultima.get('valor'), 'error': ultima.get('error'),
            'promedio_crudo': sum(crudos) / len(crudos) if crudos else None,
            'estable': bool(quieto),
            'serie': [(m['mediciones'].get(metrica) or {}).get('valor') for m in muestras],
        }
    return {'activo': activo, 'restan_seg': muestras[-1].get('restan_seg'), 'medidas': medidas}


def fecha_de_calibracion(identificador: str) -> datetime | None:
    """Cuándo se hizo una calibración: su identificador es la fecha en UTC."""
    try:
        return datetime.strptime(identificador, FORMATO_ID).replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def resumir_calibraciones(ajustes: dict | None) -> dict | None:
    """Qué tan al día está cada medida. None: el nodo no se puede calibrar desde el panel."""
    if not ajustes or not ajustes.get('calibraciones'):
        return None
    resumen = {}
    for metrica, c in ajustes['calibraciones'].items():
        fecha = fecha_de_calibracion(c['id'])
        resumen[metrica] = {
            'calibrada': bool(c['id']), 'valida': c['valida'], 'fecha': a_iso(fecha) if fecha else None,
        }
    return resumen


def calibraciones_vencidas(equipo: dict, ajustes: dict | None, ahora: datetime) -> dict[str, int]:
    """{medida: días desde que se calibró}, solo de las que ya pasaron su plazo de recordatorio."""
    plazos, vencidas = equipo.get('recordar_calibracion') or {}, {}
    for metrica, c in (resumir_calibraciones(ajustes) or {}).items():
        plazo = plazos.get(metrica, DIAS_RECORDATORIO)
        dias = (ahora - parsear_iso(c['fecha'])).days if c['fecha'] else None
        if plazo and dias is not None and dias >= plazo:
            vencidas[metrica] = dias
    return vencidas


def validar_ajustes(datos: dict) -> dict:
    """Limpia lo que el nodo informa sobre sus calibraciones vigentes."""
    if not isinstance(datos, dict) or not isinstance(datos.get('calibraciones'), dict):
        raise ValueError('Ajustes del nodo inválidos')
    calibraciones = {}
    for metrica, c in list(datos['calibraciones'].items())[:16]:
        pendiente, intercepto = _numero(c.get('pendiente')), _numero(c.get('intercepto'))
        if pendiente is None or intercepto is None:
            raise ValueError(f'Calibración inválida en {metrica}')
        calibraciones[str(metrica)[:64]] = {
            'unidad': str(c.get('unidad', ''))[:30], 'unidad_cruda': str(c.get('crudo', ''))[:30],
            'pendiente': pendiente, 'intercepto': intercepto,
            'valida': c.get('valida') is True, 'id': str(c.get('id', ''))[:24],
        }
    respuesta = datos.get('respuesta') if isinstance(datos.get('respuesta'), dict) else {}
    error = respuesta.get('error')
    return {
        'perfil': str(datos.get('perfil', ''))[:48], 'firmware': str(datos.get('firmware', ''))[:32],
        'intervalo_seg': int(_numero(datos.get('intervalo_seg')) or 0),
        'calibrando_seg': int(_numero(datos.get('calibrando_seg')) or 0),
        'respuesta': {'id': str(respuesta.get('id', ''))[:24], 'error': str(error)[:48] if error else None},
        'calibraciones': calibraciones,
        'recibido_en': a_iso(ahora_utc()),
    }


def validar_muestra(datos: dict) -> dict:
    """Limpia una muestra rápida del modo de calibración."""
    if not isinstance(datos, dict) or not isinstance(datos.get('mediciones'), dict) or not datos['mediciones']:
        raise ValueError('Muestra de calibración inválida')
    mediciones = {}
    for metrica, m in list(datos['mediciones'].items())[:16]:
        if not isinstance(m, dict):
            raise ValueError('Muestra de calibración inválida')
        mediciones[str(metrica)[:64]] = {
            'crudo': _numero(m.get('crudo')), 'valor': _numero(m.get('valor')),
            'error': str(m['error'])[:48] if m.get('error') else None,
        }
    return {
        'recibido_en': a_iso(ahora_utc()),
        'restan_seg': int(_numero(datos.get('restan_seg')) or 0),
        'mediciones': mediciones,
    }


class RegistroCalibracion:
    """Lo que el servidor recuerda de las calibraciones de un nodo (en SQLite)."""

    def __init__(self, almacen: AlmacenSQLite, gateway: str, nodo: str):
        self.almacen, self.gateway, self.nodo = almacen, gateway, nodo
        self.sufijo = f'{gateway}:{nodo}'

    def ajustes(self) -> dict | None:
        return self.almacen.leer_estado(f'ajustes:{self.sufijo}')

    def guardar_ajustes(self, ajustes: dict) -> None:
        self.almacen.guardar_estado(f'ajustes:{self.sufijo}', ajustes)

    def vivo(self) -> dict | None:
        return self.almacen.leer_estado(f'vivo:{self.sufijo}')

    def agregar_muestra(self, muestra: dict) -> None:
        previo = self.vivo() or {}
        muestras = previo.get('muestras') or []
        # Una pausa larga es otra sesión: no mezclar sus muestras.
        if muestras:
            pausa = parsear_iso(muestra['recibido_en']) - parsear_iso(muestras[-1]['recibido_en'])
            if pausa > timedelta(seconds=SEGUNDOS_VIVO):
                muestras = []
        self.almacen.guardar_estado(f'vivo:{self.sufijo}', {'muestras': (muestras + [muestra])[-MAXIMO_MUESTRAS:]})
        self.almacen.marcar_senal(self.gateway, self.nodo, muestra['recibido_en'])

    def terminar_vivo(self) -> None:
        self.almacen.guardar_estado(f'vivo:{self.sufijo}', {'muestras': [], 'terminado': True})

    def reiniciar_serie(self) -> None:
        """Tras cambiar la recta, los valores anteriores ya no son comparables."""
        self.terminar_vivo()

    def historial(self) -> list[dict]:
        return (self.almacen.leer_estado(f'calibraciones:{self.sufijo}') or {}).get('lista', [])

    def anotar(self, registro: dict) -> None:
        lista = [registro] + [r for r in self.historial() if r['id'] != registro['id']]
        self.almacen.guardar_estado(f'calibraciones:{self.sufijo}', {'lista': lista[:MAXIMO_HISTORIAL]})
