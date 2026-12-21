"""python -m monitoring.collector (requires the ROS 2 environment)."""
import logging
import sqlite3
import threading
from . import config
from .model import analog_adapter, iso, multiparam_adapter, utcnow
from .store import DetailPrunedError, Store
from .mongo import Central
from .progress import CollectorProgress, INTERVAL_SECONDS
from . import edge_hours


ADAPTERS = {'/sensor_data': analog_adapter, '/sensor_multiparam': multiparam_adapter}
EDGE_TOPIC = '/sensor_hour_v1'
EDGE_ACK = '/sensor_hour_ack_v1'


def persist(store, value):
    try:
        store.ingest(value)
    except sqlite3.OperationalError as error:
        code = getattr(error, 'sqlite_errorcode', 0) & 0xFF
        if code not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
            raise
        logging.warning('SQLite ocupado; se reintenta una vez la misma lectura')
        store.ingest(value)


def receive(message, *, adapter, store, stats):
    stats['received'] += 1
    stats['last_received_at'] = iso(utcnow())
    try:
        value = adapter(message.data, config.GATEWAY)
    except (ValueError, TypeError, KeyError) as error:
        stats['rejected'] += 1
        if stats['rejected'] == 1 or stats['rejected'] % 100 == 0:
            logging.warning('Trama rechazada (%s). Total del tópico: %s', type(error).__name__, stats['rejected'])
        return
    if not config.accepts_device(value['device_id']):
        stats['filtered'] += 1
        return
    try:
        persist(store, value)
    except DetailPrunedError:
        stats['rejected'] += 1
        logging.warning('Lectura tardía de %s rechazada para proteger el resumen histórico', value['device_id'])
        return
    except Exception as error:
        stats['write_failures'] += 1
        logging.error('Falló la escritura SQLite para %s (%s)', value['device_id'],
                      getattr(error, 'sqlite_errorname', type(error).__name__))
        raise
    stats['stored'] += 1
    stats['last_commit_at'] = iso(utcnow())


def main():
    import os
    from functools import partial
    os.environ.setdefault('ROS_AUTOMATIC_DISCOVERY_RANGE', 'LOCALHOST')
    import rclpy
    from rclpy.clock import Clock, ClockType
    from rclpy.executors import ExternalShutdownException
    from std_msgs.msg import Float32MultiArray, Float64MultiArray, String
    store = Store(config.SQLITE_PATH)
    central = Central()
    progress = CollectorProgress(config.SQLITE_PATH, (*ADAPTERS, EDGE_TOPIC))
    stop = threading.Event()
    thread = threading.Thread(target=central.worker, args=(store, stop), daemon=True)
    rclpy.init()
    node = rclpy.create_node('monitoring_collector_v1')
    for topic, adapter in ADAPTERS.items():
        node.create_subscription(Float32MultiArray, topic, partial(
            receive, adapter=adapter, store=store, stats=progress.topics[topic],
        ), 10)
    ack = node.create_publisher(String, EDGE_ACK, 10)

    def recover(message):
        stats = progress.topics[EDGE_TOPIC]
        stats['received'] += 1
        stats['last_received_at'] = iso(utcnow())
        try:
            frame = edge_hours.decode(message.data)
            if not config.DEVICE_IDS or not config.accepts_device(frame['device']):
                stats['filtered'] += 1
                return
            frame_id = edge_hours.persist(store, config.GATEWAY, frame)
        except ValueError as error:
            stats['rejected'] += 1
            logging.warning('Resumen ESP rechazado: %s', error)
            return
        except sqlite3.Error as error:
            stats['write_failures'] += 1
            logging.error('Resumen ESP conservado por el emisor: %s',
                          getattr(error, 'sqlite_errorname', type(error).__name__))
            return
        stats['stored'] += 1
        stats['last_commit_at'] = iso(utcnow())
        ack.publish(String(data=frame_id))

    node.create_subscription(Float64MultiArray, EDGE_TOPIC, recover, 10)
    node.create_timer(INTERVAL_SECONDS, progress.pulse, clock=Clock(clock_type=ClockType.STEADY_TIME))
    thread.start()
    try:
        progress.pulse()
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):
        pass
    finally:
        if any(stats['write_failures'] for stats in progress.topics.values()):
            progress.pulse()
        stop.set()
        thread.join(timeout=8)
        node.destroy_node()
        rclpy.try_shutdown()
        central.close()

if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO)
    main()
