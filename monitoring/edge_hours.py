"""Durable receipt for minute samples aggregated on a sensor node."""

import json
import math
from datetime import datetime, timedelta, timezone

from .model import iso, utcnow


METRICS = {
    1: (('temperatura', '°C'), ('ph', 'pH')),
    2: (('temperatura', '°C'), ('ph', 'pH'), ('tds', 'ppm'), ('orp', 'mV'),
        ('salinidad', 'ppt'), ('gravedad_especifica', ''), ('conductividad', 'µS/cm')),
}


def decode(values):
    if len(values) < 10 or any(not math.isfinite(value) for value in values):
        raise ValueError('Resumen ESP inválido')
    limits = (1, 2, 0xffffff, 0xffffff, 0xffffffff, 0xffffffff, 4_102_444_800,
              0xffffffff, 0x0fffffff, 0xffffffff)
    if any(value != int(value) or not 0 <= value <= limit for value, limit in zip(values, limits)):
        raise ValueError('Cabecera de resumen inválida')
    version, profile, high, low, boot, sequence, epoch, low_mask, high_mask, lost = map(int, values[:10])
    metrics = METRICS.get(profile)
    if version != 1 or metrics is None or len(values) != 10 + 4 * len(metrics):
        raise ValueError('Versión o perfil de resumen desconocido')
    if epoch and (epoch < 1_700_000_000 or epoch % 3600):
        raise ValueError('La hora del resumen debe ser UTC y estar alineada')
    hour = datetime.fromtimestamp(epoch, timezone.utc) if epoch else None
    if hour and hour + timedelta(hours=1) > utcnow() + timedelta(minutes=2):
        raise ValueError('La hora del resumen no ha terminado')
    mask = low_mask | (high_mask << 32)
    attempts = mask.bit_count()
    if not attempts:
        raise ValueError('Resumen sin intentos de lectura')
    summary = {}
    for i, (name, unit) in enumerate(metrics):
        total, minimum, maximum, count = values[10 + i * 4:14 + i * 4]
        if count != int(count) or not 0 <= count <= attempts:
            raise ValueError('Conteo de mediciones inválido')
        if count:
            if minimum > maximum or not minimum - 1e-5 <= total / count <= maximum + 1e-5:
                raise ValueError('Estadísticos de medición inválidos')
            summary[name] = dict(sum=total, min=minimum, max=maximum, count=int(count), unit=unit)
    device = f'{high:06X}{low:06X}'
    return dict(id=f'{device}:{boot:08X}:{sequence:08X}', device=device,
                hour=iso(hour) if hour else None, profile=profile, mask=mask, lost=lost, metrics=summary)


def aggregate(frames, minutes=()):
    """A reboot can overlap a minute. Keep the best non-overlapping segments."""
    mask = 0
    overlaps = 0
    summary = {}
    for frame in sorted(frames, key=lambda f: (-f['mask'].bit_count(), f['id'])):
        if frame['mask'] & mask:
            overlaps += 1
            continue
        mask |= frame['mask']
        for name, value in frame['metrics'].items():
            item = summary.get(name)
            if item is None:
                summary[name] = dict(value, quality='unverified')
                continue
            item['count'] += value['count']
            item['sum'] += value['sum']
            item['min'] = min(item['min'], value['min'])
            item['max'] = max(item['max'], value['max'])
    # Keep minutes from before the firmware cutover or outside an ESP fragment.
    for row in minutes:
        minute = datetime.fromisoformat(row['timestamp']).minute
        if mask & (1 << minute):
            continue
        mask |= 1 << minute
        for name, value in row['measurements'].items():
            if value['quality'] == 'invalid':
                continue
            number = value['value']
            item = summary.setdefault(name, dict(sum=0, count=0, min=number, max=number,
                                                 unit=value['unit'], quality='unverified'))
            if item['unit'] != value['unit']:
                continue
            item['sum'] += number
            item['count'] += 1
            item['min'] = min(item['min'], number)
            item['max'] = max(item['max'], number)
    for item in summary.values():
        item['mean'] = item['sum'] / item['count']
    return summary, mask.bit_count(), overlaps


def persist(store, gateway, frame):
    device, hour, frame_id = frame['device'], frame['hour'], frame['id']
    content = json.dumps(frame, sort_keys=True, allow_nan=False)
    with store.connect(write=True) as db:
        prior = db.execute('SELECT frame FROM edge_hours WHERE id=?', (frame_id,)).fetchone()
        if prior:
            if prior[0] != content:
                raise ValueError('El ESP reutilizó el ID con contenido diferente')
            return frame_id
        db.execute('INSERT INTO edge_hours VALUES (?,?,?,?)', (frame_id, hour, device, content))
        frames = [frame]
        if hour:
            frames = [json.loads(row[0]) for row in db.execute(
                'SELECT frame FROM edge_hours WHERE device=? AND hour=?', (device, hour),
            )]
        metadata = store.device(gateway, device, connection=db)
        context = metadata['context'] if hour and metadata.get('updated_at', '') <= hour else 'unknown'
        if hour:
            recorded = db.execute(
                "SELECT document FROM records WHERE kind='hours' AND json_extract(document,'$.device_id')=? "
                "AND json_extract(document,'$.gateway_id')=? AND json_extract(document,'$.timestamp')=? "
                "AND json_extract(document,'$.source')='esp_hour_v1'",
                (device, gateway, hour),
            ).fetchone()
            if recorded:
                context = json.loads(recorded[0])['context']
        minutes = []
        if hour:
            query = db.execute("""SELECT document FROM records WHERE kind='minutes'
                AND json_extract(document,'$.hour')=? AND json_extract(document,'$.gateway_id')=?
                AND json_extract(document,'$.device_id')=? AND json_extract(document,'$.context')=?""",
                               (hour, gateway, device, context))
            minutes = [json.loads(row[0]) for row in query]
        summary, sample_count, overlaps = aggregate(frames, minutes)
        key = f'{gateway}:{device}:{hour}:{context}' if hour else f'{gateway}:{frame_id}'
        document = dict(
            _id=key, gateway_id=gateway, device_id=device, timestamp=hour, context=context,
            schema_version=1, source='esp_hour_v1', summary=summary, sample_count=sample_count,
            point=None, point_received_at=None, overlap_segments=overlaps,
            queue_drops=max(f['lost'] for f in frames),
        )
        if hour:
            previous = db.execute("SELECT document FROM records WHERE kind='hours' AND id=?", (key,)).fetchone()
            if previous:
                old = json.loads(previous[0])
                document['point'] = old.get('point')
                document['point_received_at'] = old.get('point_received_at')
                if (datetime.fromisoformat(hour) < utcnow() - timedelta(days=1)
                        and old['sample_count'] > sample_count):
                    document['reconciliation_required'] = True
                    document['recovered_summary'] = summary
                    document['recovered_sample_count'] = sample_count
                    document['summary'] = old['summary']
                    document['sample_count'] = old['sample_count']
        store.put(db, 'hours' if hour else 'unplaced_hours', document)
    return frame_id
