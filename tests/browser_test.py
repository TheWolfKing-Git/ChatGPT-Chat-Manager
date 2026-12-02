"""Portable browser integration checks. All ChatGPT traffic is mocked."""
import json
import os
import time
import unittest
import zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
IDS = [f'{index:08x}-1234-1234-1234-123456789abc' for index in range(1, 2001)]
MOCK = r"""() => {
  window.requests = []; window.active = 0; window.maxActive = 0;
  window.config = {delay: 0, sessionDelay: 0, rows: [], fail: null, archived: false, limited: false};
  window.chrome = {runtime: {
    getURL: name => 'https://chatgpt.com/__extension/' + name,
    onMessage: {addListener: fn => window.toggle = () => fn({type:'CBM_TOGGLE'}, null, () => {})}
  }};
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function() { return attach.call(this, {mode:'open'}); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.fetch = async (url, options = {}) => {
    const request = {url, method: options.method || 'GET', at: performance.now()};
    requests.push(request);
    if (url === '/api/auth/session') {
      await wait(config.sessionDelay);
      return new Response(JSON.stringify({accessToken:'mock', user:{id:'test'}, account:{id:'account'}}));
    }
    active++; maxActive = Math.max(maxActive, active);
    try {
      await wait(config.delay);
      if (config.limited && !window.didLimit) {
        window.didLimit = true; request.limited = true;
        return new Response('{}', {status:429, headers:{'Retry-After':'0.2'}});
      }
      if (config.fail && url.includes(config.fail.id)) return new Response('{}', {status:config.fail.status});
      if (url.startsWith('/backend-api/conversations?')) {
        const offset = Number(new URL('https://chatgpt.com' + url).searchParams.get('offset'));
        return new Response(JSON.stringify({items:config.rows.slice(offset, offset + 100), total:config.rows.length}));
      }
      if (options.method === 'PATCH' || options.method === 'DELETE') return new Response('{}');
      return new Response(JSON.stringify({is_archived:config.archived, current_node:'m', mapping:{m:{parent:null,
        message:{author:{role:'user'}, content:{parts:['Hello Ελληνικά 😀']}}}}}));
    } finally { active--; request.done = performance.now(); }
  };
}"""


class BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        options = {'headless': True}
        if os.environ.get('CBM_CHROMIUM'):
            options['executable_path'] = os.environ['CBM_CHROMIUM']
        cls.browser = cls.pw.chromium.launch(**options)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        self.page = self.browser.new_page(accept_downloads=True, viewport={'width': 1280, 'height': 1000})
        self.errors = []
        self.dialogs = []
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
        self.page.on('dialog', self.dialog)
        self.page.route('**/*', self.route)

    def tearDown(self):
        self.page.close()
        self.assertEqual(self.errors, [])

    def route(self, route):
        if route.request.url.endswith('/__extension/manager.css'):
            route.fulfill(content_type='text/css', body=(ROOT / 'manager.css').read_text(encoding='utf-8'))
        else:
            route.fulfill(content_type='text/html', body='<html><body></body></html>')

    def dialog(self, dialog):
        self.dialogs.append(dialog.message)
        if dialog.type == 'prompt':
            # The exact count appears in the prompt itself.
            dialog.accept(dialog.message.split('Type ')[1].split(' to confirm')[0])
        else:
            dialog.accept()

    def open(self, count=3, rows=None):
        self.page.goto('https://chatgpt.com/')
        names = ['Alpha', 'Beta', 'Gamma'] if count == 3 else [f'Chat {i}' for i in range(count)]
        self.page.evaluate('(items) => document.body.innerHTML = "<nav>" + items.map(([id,title]) => `<a href="/c/${id}">${title}</a>`).join("") + "</nav>"', list(zip(IDS[:count], names)))
        self.page.evaluate(MOCK)
        if rows is not None:
            self.page.evaluate('rows => config.rows = rows', rows)
        for name in ['core.js', 'network.js', 'operations.js', 'exporter.js', 'content.js']:
            self.page.add_script_tag(content=(ROOT / name).read_text(encoding='utf-8'))
        self.page.evaluate('toggle()')
        self.page.wait_for_function("document.querySelector('#cbm-manager-host').shadowRoot.querySelector('#close').disabled === false")
        self.page.wait_for_function('(count) => document.querySelectorAll(".cbm-sidebar-check").length === count', arg=count)
        self.page.wait_for_function('(count) => document.querySelector("#cbm-manager-host").shadowRoot.querySelector("#count").textContent.includes(count + " found")', arg=count)

    def speed(self, workers='4', pace='100'):
        self.page.get_by_text('Speed settings', exact=True).click()
        self.page.locator('#workers').select_option(workers)
        self.page.locator('#pace').select_option(pace)
        self.page.get_by_text('Speed settings', exact=True).click()

    def idle(self):
        self.page.wait_for_function("!document.querySelector('#cbm-manager-host').shadowRoot.querySelector('#close').disabled")

    def mutations(self):
        return self.page.evaluate("requests.filter(r => ['PATCH','DELETE'].includes(r.method))")

    def report(self):
        with self.page.expect_download() as downloaded:
            self.page.locator('#report').click()
        return json.loads(Path(downloaded.value.path()).read_text(encoding='utf-8'))

    def test_selection_filter_exact_targets_and_export(self):
        self.open()
        boxes = self.page.locator('.cbm-sidebar-check')
        boxes.nth(0).click(); boxes.nth(2).click(modifiers=['Shift'])
        self.assertTrue(self.page.locator('#count').inner_text().startswith('3 selected'))
        self.page.locator('#search').fill('Beta')
        self.assertIn('(2 hidden)', self.page.locator('#count').inner_text())
        self.page.locator('#none').click(); self.page.locator('#all').click()
        self.page.locator('#archive').click(); self.idle()
        self.assertEqual([r['url'] for r in self.mutations()], ['/backend-api/conversation/' + IDS[1]])
        self.page.locator('#search').fill('Gamma'); self.page.locator('#all').click()
        self.page.locator('#delete').click(); self.idle()
        self.assertEqual([r['url'] for r in self.mutations() if r['method'] == 'DELETE'],
                         ['/backend-api/conversation/id/' + IDS[2] + '?delete_generated_artifacts=true&delete_uploaded_artifacts=true'])
        self.page.locator('#search').fill('Alpha'); self.page.locator('#all').click()
        with self.page.expect_download() as downloaded:
            self.page.locator('#export').click()
        self.idle()
        with zipfile.ZipFile(downloaded.value.path()) as archive:
            self.assertIsNone(archive.testzip())
            manifest = json.loads(archive.read('EXPORT-MANIFEST.json'))
            self.assertEqual(manifest['results'][0]['id'], IDS[0])
            self.assertTrue(any(name.endswith('.md') for name in archive.namelist()))

    def test_parallel_requests_have_shared_pacing_and_bounded_concurrency(self):
        self.open(10); self.speed()
        self.page.evaluate('config.delay = 500')
        self.page.locator('#all').click(); self.page.locator('#archive').click(); self.idle()
        mutations = self.mutations()
        self.assertEqual(len(mutations), 10)
        self.assertEqual(len({r['url'] for r in mutations}), 10)
        self.assertGreaterEqual(self.page.evaluate('maxActive'), 3)
        self.assertLessEqual(self.page.evaluate('maxActive'), 4)
        for first, second in zip(mutations, mutations[1:]):
            self.assertGreaterEqual(second['at'] - first['at'], 85)

    def test_stop_during_authentication_dispatches_nothing_and_next_run_works(self):
        self.open(); self.page.locator('#all').click()
        self.page.evaluate('config.sessionDelay = 700')
        self.page.locator('#archive').click()
        self.page.wait_for_function("requests.filter(r => r.url === '/api/auth/session').length === 2")
        self.page.locator('#stop').click(); self.idle()
        self.page.wait_for_timeout(800)
        self.assertEqual(self.mutations(), [])
        self.assertTrue(all(row['status'] == 'not-attempted' for row in self.report()['results']))
        self.page.evaluate('config.sessionDelay = 0')
        self.page.locator('#archive').click(); self.idle()
        self.assertEqual(len(self.mutations()), 3)

    def test_stop_keeps_inflight_results_and_resume_only_sends_remaining(self):
        self.open(20); self.speed()
        self.page.evaluate('config.delay = 700')
        self.page.locator('#all').click(); self.page.locator('#archive').click()
        self.page.wait_for_function("requests.filter(r => r.method === 'PATCH').length === 4")
        self.page.locator('#stop').click(); self.idle()
        report = self.report()
        self.assertEqual(len(self.mutations()), 4)
        self.assertEqual(sum(r['status'] == 'completed' for r in report['results']), 4)
        self.assertEqual(sum(r['status'] == 'not-attempted' for r in report['results']), 16)
        self.page.evaluate('config.delay = 0')
        self.page.locator('#resume').click(); self.idle()
        self.assertEqual(len(self.mutations()), 20)
        self.assertEqual(len({r['url'] for r in self.mutations()}), 20)

    def test_partial_export_manifest_includes_all_selected_targets(self):
        self.open(20); self.speed(); self.page.evaluate('config.delay = 700')
        self.page.locator('#all').click(); self.page.locator('#export').click()
        self.page.wait_for_function("requests.filter(r => r.url.startsWith('/backend-api/conversation/')).length === 4")
        with self.page.expect_download() as downloaded:
            self.page.locator('#stop').click()
        self.idle()
        with zipfile.ZipFile(downloaded.value.path()) as archive:
            self.assertIsNone(archive.testzip())
            manifest = json.loads(archive.read('EXPORT-MANIFEST.json'))
            self.assertEqual(len(manifest['results']), 20)
            self.assertEqual(sum(r['status'] == 'completed' for r in manifest['results']), 4)
            self.assertEqual(sum(r['status'] == 'not-attempted' for r in manifest['results']), 16)

    def test_large_history_virtualization_range_and_filters(self):
        rows = [{'id': id, 'title': f'Loaded {index:04}', 'is_archived': False, 'update_time': 1700000000 + index} for index, id in enumerate(IDS)]
        self.open(3, rows); self.speed()
        self.page.locator('#filter').select_option('active')
        self.assertIn('0 shown', self.page.locator('#count').inner_text())
        self.page.locator('#load').click(); self.idle()
        self.assertIn('2000 shown', self.page.locator('#count').inner_text())
        self.assertLess(self.page.locator('.chat').count(), 30)
        self.page.locator('.chat input').first.click()
        self.page.locator('#list').evaluate('element => element.scrollTop = element.scrollHeight')
        self.page.wait_for_timeout(100)
        self.page.locator('.chat input').last.click(modifiers=['Shift'])
        self.assertTrue(self.page.locator('#count').inner_text().startswith('2000 selected'))
        self.page.locator('#before').fill('2020-01-01')
        self.assertIn('0 shown', self.page.locator('#count').inner_text())
        self.assertIn('(2000 hidden)', self.page.locator('#count').inner_text())

    def test_rate_limit_pauses_all_workers_and_retries_rejected_target(self):
        self.open(5); self.speed(); self.page.evaluate('config.limited = true')
        self.page.locator('#all').click(); self.page.locator('#archive').click(); self.idle()
        mutations = self.mutations()
        self.assertEqual(len(mutations), 6)
        limited = next(row for row in mutations if row.get('limited'))
        later = [row for row in mutations if row['at'] > limited['done']]
        self.assertTrue(later)
        self.assertGreaterEqual(min(row['at'] for row in later) - limited['done'], 180)
        self.assertEqual(sum(r['status'] == 'completed' for r in self.report()['results']), 5)

    def test_uncertain_mutations_are_not_retried_and_archive_can_be_verified(self):
        self.open(); self.speed()
        self.page.evaluate('(id) => config.fail = {id, status:503}', IDS[0])
        self.page.locator('#all').click(); self.page.locator('#archive').click(); self.idle()
        report = self.report()
        self.assertEqual(report['results'][0]['status'], 'uncertain')
        self.assertEqual(len(self.mutations()), 1)
        self.page.evaluate('config.fail = null; config.archived = true')
        self.page.locator('#verify').click(); self.idle()
        report = self.report()
        self.assertEqual(report['results'][0]['status'], 'completed')
        self.assertEqual(len(self.mutations()), 1)

    def test_workspace_switch_blocks_mutations(self):
        self.open(); self.page.locator('#all').click()
        self.page.evaluate("document.cookie = '_account=different; path=/'")
        self.page.locator('#archive').click(); self.idle()
        self.assertEqual(self.mutations(), [])
        self.assertIn('Account/workspace changed', self.page.locator('#status').inner_text())

    def test_sidebar_observer_ignores_streaming_and_its_own_controls(self):
        self.open()
        self.page.wait_for_timeout(300)
        self.page.evaluate('''() => {
          window.sidebarScans = 0;
          const query = document.querySelectorAll.bind(document);
          document.querySelectorAll = selector => {
            if (selector.startsWith('nav a[href]')) sidebarScans++;
            return query(selector);
          };
          const message = document.createElement('main'); document.body.append(message);
          for (let index=0; index<100; index++) message.append(document.createElement('span'));
        }''')
        self.page.wait_for_timeout(400)
        self.assertEqual(self.page.evaluate('sidebarScans'), 0)
        self.page.evaluate("document.querySelector('nav a').lastChild.textContent = 'Renamed chat'")
        self.page.wait_for_timeout(400)
        self.assertGreater(self.page.evaluate('sidebarScans'), 0)
        scans = self.page.evaluate('sidebarScans')
        self.page.wait_for_timeout(400)
        self.assertEqual(self.page.evaluate('sidebarScans'), scans)
        self.page.locator('#search').fill('Renamed chat')
        self.assertIn('1 shown', self.page.locator('#count').inner_text())


if __name__ == '__main__':
    unittest.main(verbosity=2)
