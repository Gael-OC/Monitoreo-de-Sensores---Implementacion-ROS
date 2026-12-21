import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from monitoring import config, edge_hours
from monitoring.model import reading
from monitoring.store import Store


class EdgeHoursTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = Store(Path(self.tmp.name) / 'edge.sqlite3')
        self.start = datetime(2026, 12, 1, tzinfo=timezone.utc)

    def frame(self, *, hour=None, boot=1, seq=1, mask=7):
        start = int((hour or self.start).timestamp())
        count = mask.bit_count()
        return edge_hours.decode([1, 1, 0xAABBCC, 0x123456, boot, seq, start,
                                  mask & 0xffffffff, mask >> 32, 0,
                                  22 * count, 22, 22, count, 7 * count, 7, 7, count])

    def test_retries_are_idempotent_and_replace_gateway_hour(self):
        for i in range(2):
            self.store.ingest(reading('lab', 'AABBCC123456', {'temperatura': {'value': 15}},
                                      received_at=self.start + timedelta(minutes=i)))
        frame = self.frame()
        ack = edge_hours.persist(self.store, 'lab', frame)
        snapshot = self.store.documents('hours')
        self.assertEqual(ack, edge_hours.persist(Store(self.store.path), 'lab', frame))
        self.assertEqual(self.store.documents('hours'), snapshot)
        self.assertEqual(len(snapshot), 1)
        self.assertEqual(snapshot[0]['sample_count'], 3)
        self.assertEqual(snapshot[0]['summary']['temperatura']['mean'], 22)
        self.store.ingest(reading('lab', 'AABBCC123456', {'temperatura': {'value': 12}},
                                  received_at=self.start + timedelta(minutes=10)))
        self.assertEqual(self.store.documents('hours'), snapshot)

    def test_reboot_merges_disjoint_segments_and_flags_overlap(self):
        edge_hours.persist(self.store, 'lab', self.frame(boot=1, mask=7))
        edge_hours.persist(self.store, 'lab', self.frame(boot=2, mask=28))
        edge_hours.persist(self.store, 'lab', self.frame(boot=3, mask=0x7000))
        row = self.store.documents('hours')[0]
        self.assertEqual(row['sample_count'], 6)
        self.assertEqual(row['overlap_segments'], 1)
        self.assertEqual(row['summary']['ph']['count'], 6)

    def test_hour_keeps_gateway_minutes_before_firmware_cutover(self):
        self.store.ingest(reading('lab', 'AABBCC123456', {'temperatura': {'value': 12, 'unit': '°C'}},
                                  received_at=self.start))
        self.store.ingest(reading('lab', 'AABBCC123456', {'temperatura': {'value': 99, 'unit': '°C'}},
                                  received_at=self.start + timedelta(minutes=45)))
        edge_hours.persist(self.store, 'lab', self.frame(mask=7 << 45))
        hour = self.store.documents('hours')[0]
        self.assertEqual(hour['sample_count'], 4)
        self.assertEqual(hour['summary']['temperatura']['mean'], 19.5)

    def test_late_partial_recovery_cannot_reduce_coverage_after_pruning(self):
        with patch.object(config, 'HOURLY_ONLY', True):
            for m in range(8):
                self.store.ingest(reading('lab', 'AABBCC123456', {'ph': {'value': 7, 'unit': 'pH'}},
                                          received_at=self.start + timedelta(minutes=m)))
            self.store.prune()
        self.assertEqual(self.store.documents('minutes'), [])
        edge_hours.persist(self.store, 'lab', self.frame())
        hour = self.store.documents('hours')[0]
        self.assertEqual(hour['sample_count'], 8)
        self.assertEqual(hour['recovered_sample_count'], 3)
        self.assertTrue(hour['reconciliation_required'])

    def test_offline_week_backfills_once_and_keeps_latest_live(self):
        for i in range(7 * 24):
            f = self.frame(hour=self.start + timedelta(hours=i), seq=i + 1)
            self.assertEqual(edge_hours.persist(self.store, 'lab', f), f['id'])
        self.assertEqual(len(self.store.documents('hours')), 168)
        self.assertEqual(self.store.documents('latest'), [])
        self.assertEqual(len(self.store.pending()), 168)
        with self.store.connect() as db:
            self.assertEqual(db.execute('PRAGMA quick_check').fetchone()[0], 'ok')

    def test_unsynced_clock_preserves_aggregate_without_inventing_a_time(self):
        frame = self.frame()
        frame['hour'] = None
        self.assertEqual(edge_hours.persist(self.store, 'lab', frame), frame['id'])
        self.assertEqual(self.store.documents('hours'), [])
        self.assertIsNone(self.store.documents('unplaced_hours')[0]['timestamp'])

    def test_hour_only_prunes_local_detail_before_mongo_ack(self):
        with patch.object(config, 'HOURLY_ONLY', True):
            self.store.ingest(reading('lab', 'AABBCC123456', {'ph': {'value': 7}}, received_at=self.start))
            with patch('monitoring.store.utcnow', return_value=self.start + timedelta(minutes=53)):
                self.assertEqual({r[0] for r in self.store.pending()}, {'devices'})
            with patch('monitoring.store.utcnow', return_value=self.start + timedelta(hours=25)):
                self.assertEqual({r[0] for r in self.store.pending()}, {'devices', 'hours'})
                self.store.prune()
        self.assertEqual(self.store.documents('minutes'), [])
        self.assertEqual(len(self.store.documents('hours')), 1)
        self.assertEqual(len(self.store.documents('latest')), 1)

    def test_reused_id_with_different_content_refuses_ack(self):
        frame = self.frame()
        edge_hours.persist(self.store, 'lab', frame)
        changed = json.loads(json.dumps(frame))
        changed['lost'] = 1
        with self.assertRaises(ValueError):
            edge_hours.persist(self.store, 'lab', changed)
