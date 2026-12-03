import http.client
import json
from pathlib import Path
import secrets
import tempfile
import threading
import unittest

from trace_service import make_server

RID = 'run_' + 'a' * 32


class TraceTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / (RID + '.json')
        self.row = {'run_id': RID, 'status': 'completed', 'objective': 'private objective',
                    'caller_context': {'secret': 'hidden'}, 'execution_ledger': {'calls': []},
                    'first_pass': [{'seat_id': 's1', 'raw_output': 'useful text private objective',
                                    'error': 'hidden'}],
                    'result': {'answer': 'done https://private.internal/path token=hidden',
                               'provenance': {'hidden': True}}}
        self.save()
        self.token = secrets.token_hex(32)
        self.server = make_server(self.root, self.token, 0)
        self.addCleanup(self.server.server_close)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.shutdown)

    def save(self):
        self.source.write_text(json.dumps(self.row))
        self.source.chmod(0o600)

    def fetch(self, path='/runs/' + RID, auth=True):
        client = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        self.addCleanup(client.close)
        headers = {'Authorization': 'Bearer ' + self.token} if auth else {}
        client.request('GET', path, headers=headers)
        return client.getresponse()

    def test_requires_service_auth(self):
        for path in ['/runs', '/runs/' + RID, '/runs/' + RID + '/events']:
            self.assertEqual(self.fetch(path, False).status, 401)
        with self.assertRaises(ValueError):
            make_server(self.root, '', 0)

    def test_private_fields_removed_but_output_retained(self):
        raw = self.fetch().read().decode()
        for private in ['objective', 'private.internal', 'hidden', 'caller_context', 'provenance']:
            self.assertNotIn(private, raw)
        self.assertIn('useful text', raw)
        self.assertTrue(json.loads(raw)['done'])
        row = json.load(self.fetch('/runs'))['runs'][0]
        self.assertEqual(row['run_id'], RID)
        self.assertNotIn('result', row)

    def test_bad_paths_and_records(self):
        for path in ['/runs/../x', '/runs/' + RID + '?x', '/runs/%2e%2e']:
            self.assertEqual(self.fetch(path).status, 404)
        self.row['run_id'] = 'run_' + 'b' * 32
        self.save()
        self.assertEqual(self.fetch().status, 404)
        self.assertEqual(json.load(self.fetch('/runs'))['runs'], [])

    def test_only_known_provider_circuits_and_judge_fields(self):
        self.row['execution_ledger'] = {
            'calls': [{'provider': 'fleet_gate', 'error': 'hidden'}],
            'circuits': {'fleet_gate': {'opened_at': 42, 'private': 'hidden'},
                         'hidden': {'opened_at': 43}}}
        self.row['candidate'] = {'trinity_views': [
            {'seat_id': 'trinity_a', 'answer': 'verdict', 'weak_claims': ['claim', {'hidden': 1}]}]}
        self.save()
        result = json.load(self.fetch())
        self.assertNotIn('hidden', json.dumps(result))
        self.assertEqual(result['execution_ledger']['circuits'], {'fleet_gate': {'opened_at': 42}})
        self.assertEqual(result['candidate']['trinity_views'][0]['weak_claims'], ['claim'])

    def test_link_and_permissions(self):
        self.source.chmod(0o644)
        self.assertEqual(self.fetch().status, 404)
        self.source.chmod(0o600)
        other = self.source.rename(self.root / 'other')
        self.source.symlink_to(other)
        self.assertEqual(self.fetch().status, 404)
        self.assertEqual(json.load(self.fetch('/runs'))['runs'], [])

    def test_completed_event(self):
        response = self.fetch('/runs/' + RID + '/events')
        self.assertEqual(response.getheader('Content-Type'), 'text/event-stream')
        body = response.read().decode()
        self.assertEqual(body.count('event: trace\n'), 1)
        self.assertTrue(json.loads(body.split('data: ')[1])['done'])

    def test_live_change_only(self):
        self.row['status'] = 'running'
        self.save()
        response = self.fetch('/runs/' + RID + '/events')
        self.assertEqual(response.readline(), b'event: trace\n')
        self.assertFalse(json.loads(response.readline()[6:])['done'])
        self.row['status'] = 'completed'
        timer = threading.Timer(1.35, self.save)
        timer.start()
        self.addCleanup(timer.join)
        rest = response.read().decode()
        self.assertEqual(rest.count('event: trace\n'), 1)
        self.assertTrue(json.loads(rest.split('data: ')[1])['done'])

    def test_real_fixture_shapes(self):
        for rid, count, judges in [('run_1e8ba7dc0284491594f0ef0c24ab3ef0', 67, 2),
                                   ('run_2309803eeac9499b9b3b8c30611bbbaa', 70, 3)]:
            fixture = Path(__file__).parent / 'fixtures' / (rid + '.json')
            doc = json.loads(fixture.read_text())
            self.assertNotIn('objective', doc)
            self.assertEqual(len(doc['assignments']), 40)
            self.assertEqual(len(doc['execution_ledger']['calls']), count)
            self.assertEqual(len(doc['candidate']['trinity_views']), judges)
            self.assertEqual(len(doc['selected_trinity_ids']), 3)
            self.assertTrue(doc['done'])
            self.assertTrue(doc['fixture_redacted'])
