"""Operational heartbeat written from the collector's ROS executor."""

import json
import logging
import os
import socket
from datetime import datetime
from pathlib import Path

from .model import iso, utcnow


INTERVAL_SECONDS = 5
STALE_SECONDS = 20


def status_path(sqlite_path):
    return Path(str(sqlite_path) + '.collector.json')


def read_progress(sqlite_path):
    try:
        status = json.loads(status_path(sqlite_path).read_text())
        age = (utcnow() - datetime.fromisoformat(status['heartbeat_at'])).total_seconds()
    except (OSError, KeyError, TypeError, ValueError):
        return {'state': 'unknown'}
    return dict(status, state='running' if -INTERVAL_SECONDS <= age <= STALE_SECONDS else 'stale',
                heartbeat_age_seconds=max(0, age))


class CollectorProgress:
    def __init__(self, sqlite_path, topics):
        self.path = status_path(sqlite_path)
        self.temp_path = self.path.with_name(self.path.name + f'.{os.getpid()}.tmp')
        self.started_at = iso(utcnow())
        self.topics = {
            topic: dict(received=0, stored=0, rejected=0, filtered=0, write_failures=0,
                        last_received_at=None, last_commit_at=None)
            for topic in topics
        }
        self.write_failed = False
        self.notify_failed = False

    def pulse(self):
        try:
            self.temp_path.write_text(json.dumps(dict(
                started_at=self.started_at, heartbeat_at=iso(utcnow()), topics=self.topics,
            )))
            self.temp_path.replace(self.path)
        except OSError as error:
            if not self.write_failed:
                logging.error('No se pudo escribir el estado del colector (errno=%s)', error.errno)
            self.write_failed = True
        else:
            self.write_failed = False

        address = os.getenv('NOTIFY_SOCKET')
        if not address:
            return
        if address.startswith('@'):
            address = '\0' + address[1:]
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as client:
                client.settimeout(0.2)
                client.sendto(b'WATCHDOG=1', address)
        except OSError as error:
            if not self.notify_failed:
                logging.warning('No se pudo notificar al supervisor (errno=%s)', error.errno)
            self.notify_failed = True
        else:
            self.notify_failed = False
