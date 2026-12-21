"""Central replica. Errors never acknowledge the local spool."""
import logging
import threading
from datetime import datetime, timezone
from pymongo import MongoClient, ReplaceOne
from pymongo.errors import DuplicateKeyError, BulkWriteError, PyMongoError
import time
from . import config

class Central:
    def __init__(self):
        self.uri = config.MONGO_URI
        self.client = None
        self.db = None
        self.connection_lock = threading.Lock()
        self.next_read_warning = 0.0
        self.online = False

    def connect(self):
        if self.db is not None or not self.uri:
            return
        with self.connection_lock:
            if self.db is None:
                client = MongoClient(
                    self.uri, serverSelectionTimeoutMS=2000, connectTimeoutMS=2000,
                    socketTimeoutMS=4000, timeoutMS=5000,
                )
                try:
                    self.db = client[config.MONGO_DB]
                except Exception:
                    client.close()
                    raise
                self.client = client

    def close(self):
        with self.connection_lock:
            if self.client is not None:
                self.client.close()
            self.client = None
            self.db = None
            self.online = False

    def collection(self, kind):
        return self.db[config.PREFIX+kind]

    def indexes(self):
        self.connect()
        if self.db is None:
            return
        for kind in ('minutes','hours'):
            self.collection(kind).create_index([('gateway_id',1),('device_id',1),('timestamp',1)])
            self.collection(kind).create_index('timestamp')
        # TTL requires BSON dates; the portable JSON timestamp remains available for queries.
        self.collection('minutes').create_index('expires_at', expireAfterSeconds=0)

    def prepare(self, kind, doc):
        document=dict(doc)
        if kind=='minutes':
            from datetime import timedelta
            document['expires_at']=datetime.fromisoformat(doc['timestamp'])+timedelta(days=7)
        revision=document.setdefault('_replica_revision',f'{time.time_ns():020d}')
        query={'_id':doc['_id'], '$or':[
            {'_replica_revision':{'$lte':revision}},
            {'_replica_revision':{'$exists':False}}]}
        return query,document

    def push(self, kind, doc):
        self.connect()
        if self.db is None:
            raise ConnectionError('MongoDB no configurado')
        query,document=self.prepare(kind,doc)
        try:
            self.collection(kind).replace_one(query,document,upsert=True)
        except DuplicateKeyError:
            pass  # A newer replica won the race.

    def read(self, kind, query=None, raise_on_failure=False):
        try:
            self.connect()
            if self.db is None:
                return []
            rows=list(self.collection(kind).find(query or {}, {'expires_at':0}).limit(50000).max_time_ms(3000))
            self.online=True
            return rows
        except PyMongoError as error:
            self.online=False
            if raise_on_failure:
                raise
            if time.monotonic() >= self.next_read_warning:
                logging.warning('Lectura central no disponible (%s); se usa la copia local', type(error).__name__)
                self.next_read_warning = time.monotonic() + 300
            return []

    def sync_once(self, store):
        self.connect()
        if self.db is not None:
            # Configuration changed in the central panel is applied by its gateway.
            for remote in self.read('devices', {'gateway_id':config.GATEWAY}, True):
                stored = store.device(remote['gateway_id'], remote['device_id'])
                if remote.get('updated_at', '') <= stored.get('updated_at', ''):
                    continue
                with store.connect(write=True) as connection:
                    local=store.device(remote['gateway_id'],remote['device_id'],connection=connection)
                    if remote.get('updated_at','') > local.get('updated_at',''):
                        store.put(connection,'devices',remote)
        batch=store.pending()
        if self.db is None:
            for kind,key,doc,version in batch:
                self.push(kind,doc)
                store.acknowledge(kind,key,version)
        else:
            # Batch network writes; local persistence remains one transaction per sample.
            for kind in {r[0] for r in batch}:
                rows=[r for r in batch if r[0]==kind]
                operations=[ReplaceOne(*self.prepare(kind,r[2]),upsert=True) for r in rows]
                try:
                    self.collection(kind).bulk_write(operations,ordered=False)
                except BulkWriteError as error:
                    details=error.details
                    if details.get('writeConcernErrors') or any(e['code']!=11000 for e in details.get('writeErrors',[])):
                        raise
                store.acknowledge_many([(kind,key,version) for _,key,_,version in rows])
        self.online=True

    def worker(self, store, stop):
        indexed=False
        next_warning = 0.0
        next_prune = 0.0
        while not stop.is_set():
            if time.monotonic() >= next_prune:
                next_prune = time.monotonic() + 60
                try:
                    store.prune()
                except Exception as error:
                    logging.warning('Limpieza local diferida (%s)', type(error).__name__)
            if not self.uri:
                stop.wait(10)
                continue
            stage = 'réplica'
            try:
                if not indexed:
                    stage = 'índices'
                    self.indexes()
                    indexed=True
                    stage = 'réplica'
                self.sync_once(store)
            except Exception as error:
                self.online=False
                if time.monotonic() >= next_warning:
                    logging.warning('Sin sincronización central en %s (%s); revisar conexión y pendientes',
                                    stage, type(error).__name__)
                    next_warning = time.monotonic() + 300
            else:
                if next_warning:
                    logging.info('Sincronización central recuperada')
                    next_warning = 0.0
            stop.wait(10)
