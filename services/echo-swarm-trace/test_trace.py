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
        row = json.load(self.fetch('/runs?ids=' + RID))['runs'][0]
        self.assertEqual(row['run_id'], RID)
        self.assertNotIn('result', row)

    def test_bad_paths_and_records(self):
        for path in ['/runs/../x', '/runs/' + RID + '?x', '/runs/%2e%2e']:
            self.assertEqual(self.fetch(path).status, 404)
        self.row['run_id'] = 'run_' + 'b' * 32
        self.save()
        self.assertEqual(self.fetch().status, 404)
        self.assertEqual(json.load(self.fetch('/runs?ids=' + RID))['runs'], [])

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

    def test_prompt_filter_preserves_identity_and_scrubs_attributed_evidence(self):
        self.row['objective'] = 'a'
        self.row['assignments'] = [{'id': 'seat_01', 'model': 'alpha', 'provider': 'fleet_gate'}]
        self.row['finding_bus'] = [{'finding_id': 'fact_a', 'claim': 'a',
                                    'evidence': ['a', 'https://private.internal', {'raw': 'hidden'}]}]
        self.save()
        result = json.load(self.fetch())
        self.assertEqual(result['assignments'], self.row['assignments'])
        finding = result['finding_bus'][0]
        self.assertEqual(finding['finding_id'], 'fact_a')
        self.assertEqual(finding['claim'], '[prompt withheld]')
        self.assertEqual(finding['evidence'], ['[prompt withheld]', '[redacted]'])

    def test_minimal_record_has_empty_selection_lists(self):
        result = json.load(self.fetch())
        self.assertEqual(result['selected_trinity_ids'], [])
        self.assertEqual(result['selected_seat_ids'], [])

    def test_prompt_with_url_is_withheld_after_redaction(self):
        prompt = 'summarize https://secret.example/q?id=7 for the board'
        self.row['objective'] = prompt
        self.row['first_pass'] = [{'seat_id': 's1', 'raw_output': 'You asked: ' + prompt + '. Answer: ok'}]
        self.save()
        snapshot = self.fetch().read().decode()
        events = self.fetch('/runs/' + RID + '/events').read().decode()  # completed run: one event, then close
        self.assertEqual(events.count('event: trace\n'), 1)
        live = events.split('data: ')[1]
        for body in (snapshot, live):
            output = json.loads(body)['first_pass'][0]['raw_output']
            self.assertEqual(output, 'You asked: [prompt withheld]. Answer: ok')
            self.assertNotIn('for the board', body)

    def test_prompt_echo_is_withheld_across_case_and_spacing(self):
        prompt = 'summarize https://secret.example/q?id=7 for the board'
        self.row['objective'] = prompt
        echoes = ['Summarize https://secret.example/q?id=7 for the board',
                  'summarize https://secret.example/q?id=7 for\nthe  board',
                  'SUMMARIZE HTTPS://SECRET.EXAMPLE/q?id=7 FOR THE BOARD']
        for echo in echoes:
            self.row['first_pass'] = [{'seat_id': 's1', 'raw_output': 'You asked: ' + echo + '. ok'}]
            self.save()
            body = self.fetch().read().decode()
            self.assertEqual(json.loads(body)['first_pass'][0]['raw_output'], 'You asked: [prompt withheld]. ok')

    def test_history_reads_only_the_requested_runs(self):
        import trace_service
        other = 'run_' + 'c' * 32
        (self.root / (other + '.json')).write_text(json.dumps(dict(self.row, run_id=other)))
        (self.root / (other + '.json')).chmod(0o600)
        opened = []
        original = trace_service.read_run
        def spy(directory, rid):
            opened.append(rid)
            return original(directory, rid)
        trace_service.read_run = spy
        self.addCleanup(setattr, trace_service, 'read_run', original)
        rows = json.load(self.fetch('/runs?ids=' + RID))['runs']
        self.assertEqual([r['run_id'] for r in rows], [RID])
        self.assertEqual(opened, [RID])
        missing = 'run_' + 'd' * 32
        self.assertEqual(json.load(self.fetch('/runs?ids=' + missing + ',' + RID))['runs'][0]['run_id'], RID)
        for path in ['/runs', '/runs?ids=', '/runs?ids=../x', '/runs?ids=' + ','.join([RID] * 513), '/runs?x=' + RID]:
            self.assertEqual(self.fetch(path).status, 400, path)

    def test_link_and_permissions(self):
        self.source.chmod(0o644)
        self.assertEqual(self.fetch().status, 404)
        self.source.chmod(0o600)
        other = self.source.rename(self.root / 'other')
        self.source.symlink_to(other)
        self.assertEqual(self.fetch().status, 404)
        self.assertEqual(json.load(self.fetch('/runs?ids=' + RID))['runs'], [])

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
            findings = {r['finding_id']: r['claim'] for r in doc['finding_bus']}
            for cluster in doc['claim_clusters']:
                matches = cluster['matching_finding_ids']
                self.assertTrue(matches)
                self.assertTrue(all(findings[i] == cluster['canonical_claim'] for i in matches))
            for pair in doc['contradictions']:
                for claim in pair['supporting_claims'] + pair['opposing_claims']:
                    self.assertIn(claim, findings.values())
