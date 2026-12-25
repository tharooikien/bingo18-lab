import json
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

_OPENER = build_opener(ProxyHandler({}))

import server
import storage
import xsmt

CLIENT_A = 'a' * 32
CLIENT_B = 'b' * 32


def sample_html(pending_id='0001002'):
    return f'''
    <article class="vkt-bingo18 vk-tt">
      <div class="vk-kyve">Kỳ vé #{pending_id} ngày 23/12/2026</div>
      <ul class="vk-bong"><li></li><li></li><li></li></ul>
    </article>
    <article class="vkt-bingo18">
      <div class="vk-kyve">Kỳ vé #0001001 ngày 23/12/2026</div>
      <ul class="vk-bong"><li>2</li><li>4</li><li>6</li></ul>
      <div>Tổng 3 số: 12</div>
    </article>
    <article class="vkt-bingo18">
      <div class="vk-kyve">Kỳ vé #1001 ngày 23/12/2026</div>
      <ul class="vk-bong"><li>2</li><li>4</li><li>6</li></ul>
    </article>
    <article class="vkt-bingo18">
      <div class="vk-kyve">Kỳ vé #0001000 ngày 23/12/2026</div>
      <ul class="vk-bong"><li>1</li><li>3</li><li>5</li></ul>
    </article>
    '''


class StorageTests(unittest.TestCase):
    def test_sqlite_persists_across_reopen_and_ignores_conflicts(self):
        with tempfile.TemporaryDirectory() as tmp:
            s1 = storage.Store(url='', data_dir=tmp)
            self.assertEqual(s1.kind, 'sqlite')
            self.assertFalse(s1.durable)
            draws = [
                {'id': '0001001', 'date': '23/12/2026', 'nums': [2, 4, 6], 'sum': 12, 'source': 'src'},
                {'id': '0001002', 'date': '23/12/2026', 'nums': [1, 1, 2], 'sum': 4, 'source': 'src'},
            ]
            s1.save_draws(draws, '2026-12-23T00:00:00Z')
            # Conflicting row must not overwrite existing record.
            s1.save_draws([{'id': '0001001', 'date': '23/12/2026', 'nums': [6, 6, 6], 'sum': 18, 'source': 'bad'}], '2026-12-23T00:01:00Z')
            s1.save_xsmt([{'date': '23/12/2026', 'province': 'xsdng', 'eighth': '05', 'special': '001234'}], '2026-12-23T00:00:00Z')
            r = {'target_id': '0001003', 'base_id': '0001002', 'nums': [3, 4, 5], 'sum': 12,
                 'saved_at': '2026-12-23T00:00:00Z', 'source_checked_at': '2026-12-23T00:00:00Z',
                 'source_url': 'https://example', 'nonce': 'abc', 'fingerprint': 'def'}
            first = s1.save_receipt(CLIENT_A, r)
            dup = s1.save_receipt(CLIENT_A, dict(r, nums=[1, 2, 3], sum=6))
            self.assertEqual(first['nums'], [3, 4, 5])
            self.assertEqual(dup['nums'], [3, 4, 5])
            s1.conn.close()

            s2 = storage.Store(url='', data_dir=tmp)
            loaded = s2.load_draws()
            self.assertEqual([d['id'] for d in loaded], ['0001002', '0001001'])
            self.assertEqual(loaded[1]['nums'], [2, 4, 6])
            self.assertEqual(s2.load_draws(limit=1, before='0001002')[0]['id'], '0001001')
            self.assertEqual(s2.count_draws(), 2)
            self.assertEqual(len(s2.load_xsmt()), 1)
            self.assertEqual(s2.list_receipts(CLIENT_A)[0]['target_id'], '0001003')
            self.assertEqual(s2.list_receipts(CLIENT_B), [])
            s2.conn.close()

    def test_memory_store_pagination(self):
        m = storage.Store(mode='memory')
        m.save_draws([{'id': f'{i:07d}', 'date': '', 'nums': [1, 2, 3], 'sum': 6, 'source': ''} for i in range(1, 6)], 't')
        page = m.load_draws(limit=2, before='0000005')
        self.assertEqual([r['id'] for r in page], ['0000004', '0000003'])


class ServerLogicTests(unittest.TestCase):
    def setUp(self):
        self.store = storage.Store(mode='memory')
        self.prev_store = server.STORE
        server.STORE = self.store
        server._RECEIPTS.clear()
        server._CACHE.update({
            'rows': [], 'fetched_at': None, 'source': None, 'error': 'init',
            'last_attempt': 0, 'pending_id': None, 'latest_changed_at': None,
            'source_checks': {}, 'conflicts': [],
        })

    def tearDown(self):
        server.STORE = self.prev_store

    def test_parse_results_normalizes_leading_zeros(self):
        # '1001' is 4 digits (ignored by pattern); use 5+ digits to test leading-zero dedup.
        html = '''
        <article class="vkt-bingo18"><div class="vk-kyve">Kỳ vé #0012345 ngày 23/12/2026</div>
        <ul class="vk-bong"><li>1</li><li>2</li><li>3</li></ul></article>
        <article class="vkt-bingo18"><div class="vk-kyve">Kỳ vé #12345 ngày 23/12/2026</div>
        <ul class="vk-bong"><li>1</li><li>2</li><li>3</li></ul></article>
        '''
        rows = server.parse_results(html)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['id'], '0012345')

    def test_parse_vietlott_table_and_total_check(self):
        html = '''
        <table>
          <tr><td>Kỳ quay</td><td>0202410</td><td>0202411</td></tr>
          <tr><td rowspan="3">Số kết quả</td><td>6</td><td>4</td></tr>
          <tr><td>5</td><td>4</td></tr>
          <tr><td>6</td><td>4</td></tr>
          <tr><td>Tổng</td><td>17</td><td>12</td></tr>
          <tr><td>Lớn/Hòa/Nhỏ</td><td>Lớn</td><td>Lớn</td></tr>
        </table>
        '''
        rows = server.parse_vietlott(html)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0], {'id': '0202411', 'date': '', 'nums': [4, 4, 4], 'sum': 12, 'source': 'Vietlott'})
        self.assertEqual(rows[1]['nums'], [6, 5, 6])
        with self.assertRaisesRegex(ValueError, 'Vietlott'):
            server.parse_vietlott(html.replace('<td>12</td>', '<td>13</td>'))

    def test_fetch_live_prefers_vietlott_and_falls_back(self):
        api_json = {
            'live_ky': '0202734', 'live_date': '2026-12-25 00:00:00',
            'next_ky': '0202735', 'next_date': '2026-12-25 21:54:00',
            'lastResult': {'ky': '0202734', 'date': '2026-12-25 00:00:00', 'kq': ['4', '1', '6'], 'total': 11},
        }
        week_html = '''
        <b data-bg-next-code>#0202735</b>
        <div class="btk-week__head"><span>Thời gian</span><span><em>Ngày 24/12</em><b>Tổng</b></span><span><em>Hôm nay</em><b>Tổng</b></span></div>
        <div class="btk-week__row"><span class="btk-week__t">21:53</span>
          <span><span class="btk-ball">2</span><span class="btk-ball">3</span><span class="btk-ball">5</span><b class="btk-wsum" title="#0202575">10</b></span>
          <span><span class="btk-ball">1</span><span class="btk-ball">4</span><span class="btk-ball">6</span><b class="btk-wsum" title="#0202734">11</b></span>
        </div>
        <!-- 25/12/2026 -->
        '''
        class Resp:
            def __init__(self, text='', payload=None):
                self.text = text
                self._payload = payload
            def raise_for_status(self): pass
            def json(self): return self._payload

        def vl_both(url, **kwargs):
            if url == server.VIETLOTT_API:
                return Resp(payload=api_json)
            if url == server.VIETLOTT_STATS_URL:
                return Resp(text=week_html)
            raise RuntimeError('unexpected ' + url)

        with patch.object(server.requests, 'get', side_effect=vl_both):
            rows, url, err, checks = server.fetch_live(need_week=True)
        self.assertIsNone(err)
        self.assertEqual(url, server.VIETLOTT_API)
        self.assertEqual(len(rows), 2)
        # Original ball order from JSON API is preserved over sorted weekly HTML!
        self.assertEqual(rows[0]['id'], '0202734')
        self.assertEqual(rows[0]['nums'], [4, 1, 6])
        self.assertEqual(rows[0]['date'], '25/12/2026')
        self.assertEqual(rows[1]['date'], '24/12/2026')
        self.assertEqual(checks['pending_id'], '0202735')
        self.assertTrue(checks['week_loaded'])

        # Multiset equality avoids false conflicts between sorted Vietlott and unsorted Minh Ngoc.
        server._CACHE['rows'] = [{'id': '0202734', 'date': '', 'nums': [1, 4, 6], 'sum': 11, 'source': 'Vietlott'}]
        server._CACHE['last_attempt'] = 0
        with patch.object(server, 'fetch_live', return_value=([{'id': '0202734', 'date': '25/12/2026', 'nums': [4, 1, 6], 'sum': 11, 'source': 'Xổ Số Minh Ngọc'}], server.SOURCES[-1], None, {'pending_id': '0202735'})):
            state = server.refresh()
        self.assertIsNone(state['error'])
        self.assertEqual(state['conflicts'], [])
        self.assertEqual(state['rows'][0]['nums'], [4, 1, 6])
        self.assertEqual(state['rows'][0]['date'], '25/12/2026')

        # Fallback to Minh Ngoc when all Vietlott URLs fail.
        def side_effect(url, **kwargs):
            if 'vietlott.vn' in url:
                raise RuntimeError('blocked')
            return Resp(text=sample_html('0001002'))
        with patch.object(server.requests, 'get', side_effect=side_effect):
            rows, url, err, checks = server.fetch_live()
        self.assertIsNone(err)
        self.assertIn('xosominhngoc.net.vn', url)
        self.assertEqual(checks['pending_id'], '0001002')

    def test_parse_vietlott_results_page_and_year_rollover(self):
        kq_html = '''<table><tr><th>#0202734</th><td>Thứ 6 Ngày 25.12.2026 21h:53</td>
        <td><span class="bgs-ball">1</span><span class="bgs-ball">4</span><span class="bgs-ball">6</span> HÒA TỔNG 11</td></tr></table>'''
        rows = server.parse_vietlott_results_page(kq_html)
        self.assertEqual(rows, [{'id': '0202734', 'date': '25/12/2026', 'nums': [1, 4, 6], 'sum': 11, 'source': 'Vietlott'}])
        import datetime
        dates = server._resolve_week_dates(['Ngày 30/12', 'Ngày 31/12', 'Ngày 01/01', 'Hôm nay'], ref_date=datetime.date(2027, 1, 2))
        self.assertEqual(dates, ['30/12/2026', '31/12/2026', '01/01/2027', '02/01/2027'])

    def test_parse_results_rejects_mismatched_total(self):
        bad = sample_html().replace('Tổng 3 số: 12', 'Tổng 3 số: 13')
        with self.assertRaisesRegex(ValueError, 'Tổng'):
            server.parse_results(bad)

    def test_source_checks_finds_pending_id(self):
        checks = server.source_checks(sample_html('0001002'))
        self.assertEqual(checks['pending_id'], '0001002')
        self.assertEqual(checks['incomplete'], 1)

    def test_make_receipt_and_sync_across_cache_clear(self):
        rows = server.parse_results(sample_html('0001002'))
        checks = server.source_checks(sample_html('0001002'))
        with patch.object(server, 'fetch_live', return_value=(rows, server.SOURCES[0], None, checks)):
            r1 = server.make_receipt({'client_id': CLIENT_A, 'base_id': '0001001', 'nums': [1, 2, 3]})
            self.assertEqual(r1['target_id'], '0001002')
            # Simulate server restart wiping RAM cache while persistent store survives.
            server._RECEIPTS.clear()
            r2 = server.make_receipt({'client_id': CLIENT_A, 'base_id': '0001001', 'nums': [6, 6, 6]})
            self.assertEqual(r2['nums'], [1, 2, 3])
            listed = server.receipts_payload({'client_id': CLIENT_A})
            self.assertEqual(listed['count'], 1)
            self.assertEqual(listed['receipts'][0]['target_id'], '0001002')

    def test_history_payload_validation(self):
        with self.assertRaises(ValueError):
            server.history_payload({'before': ['abc']})
        self.store.save_draws([{'id': f'{i:07d}', 'date': '', 'nums': [1, 2, 3], 'sum': 6, 'source': ''} for i in range(1, 5)], 't')
        server.init_store(self.store)
        res = server.history_payload({'limit': ['2']})
        self.assertEqual(res['count'], 2)
        self.assertEqual(res['total'], 4)
        self.assertEqual(res['rows'][0]['id'], '0000004')


class HttpSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.prev_store = server.STORE
        server.init_store(storage.Store(mode='memory'))
        cls.httpd = ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        server.STORE = cls.prev_store

    def url(self, path):
        return f'http://127.0.0.1:{self.port}{path}'

    def test_healthz_and_security_headers(self):
        with _OPENER.open(self.url('/healthz')) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(json.loads(resp.read()), {'ok': True})
            self.assertEqual(resp.headers.get('X-Content-Type-Options'), 'nosniff')
            self.assertEqual(resp.headers.get('X-Frame-Options'), 'DENY')
            self.assertIn("default-src 'self'", resp.headers.get('Content-Security-Policy', ''))

    def test_static_whitelist_blocks_python_sources(self):
        for forbidden in ('/server.py', '/storage.py', '/data/bingo18.sqlite3', '/.gitignore'):
            with self.assertRaises(HTTPError) as ctx:
                _OPENER.open(self.url(forbidden))
            self.assertEqual(ctx.exception.code, 404)
            ctx.exception.close()
        with _OPENER.open(self.url('/stats.js')) as resp:
            self.assertEqual(resp.status, 200)
            self.assertEqual(resp.headers.get('Cache-Control'), 'no-cache')

    def test_post_rejects_missing_or_cross_origin(self):
        req = Request(self.url('/api/receipts'), data=json.dumps({'client_id': CLIENT_A}).encode(),
                      headers={'Content-Type': 'application/json', 'Origin': 'https://evil.example'})
        with self.assertRaises(HTTPError) as ctx:
            _OPENER.open(req)
        self.assertEqual(ctx.exception.code, 403)
        ctx.exception.close()

    def test_api_storage_endpoint(self):
        with _OPENER.open(self.url('/api/storage')) as resp:
            data = json.loads(resp.read())
            self.assertEqual(data['version'], server.VERSION)
            self.assertEqual(data['backend'], 'memory')


class XsmtStoreTests(unittest.TestCase):
    def test_attach_store_warms_cache(self):
        store = storage.Store(mode='memory')
        store.save_xsmt([{'date': '05/11/2026', 'province': 'xsbdi', 'eighth': '03', 'special': '055600'}], 't')
        prev_store = xsmt._store
        try:
            with patch.dict(xsmt._cache, {'rows': [], 'last_attempt': time.time(), 'sources_ok': [], 'error': None, 'fetched_at': None}):
                xsmt.attach_store(store)
                self.assertEqual(len(xsmt._cache['rows']), 1)
                self.assertEqual(xsmt._cache['rows'][0]['tail'], '00')
        finally:
            xsmt._store = prev_store


if __name__ == '__main__':
    unittest.main()
