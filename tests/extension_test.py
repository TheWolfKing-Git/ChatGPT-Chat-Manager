"""Load the real MV3 extension in Chromium, with every remote request mocked."""
import json
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
IDS = ['11111111-1234-1234-1234-123456789abc', '22222222-1234-1234-1234-123456789abc']


with tempfile.TemporaryDirectory(prefix='cbm-extension-', ignore_cleanup_errors=True) as profile, sync_playwright() as pw:
    context = pw.chromium.launch_persistent_context(profile, channel='chromium', headless=True, args=[
        '--disable-extensions-except=' + str(ROOT), '--load-extension=' + str(ROOT)])
    requests = []

    def route(request_route):
        request = request_route.request
        if request.url.startswith('chrome-extension://'):
            request_route.continue_()
        elif request.url.endswith('/api/auth/session'):
            request_route.fulfill(json={'accessToken': 'mock', 'user': {'id': 'test'}, 'account': {'id': 'mock'}})
        elif '/backend-api/' in request.url:
            requests.append((request.url, request.method))
            request_route.fulfill(json={})
        else:
            links = ''.join(f'<a href="/c/{id}">Chat {index}</a>' for index, id in enumerate(IDS))
            request_route.fulfill(content_type='text/html', body=f'<html><body><nav>{links}</nav></body></html>')

    context.route('**/*', route)
    page = context.pages[0]
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    cdp = context.new_cdp_session(page)
    worlds = []
    cdp.on('Runtime.executionContextCreated', lambda event: worlds.append(event['context']))
    cdp.on('Runtime.executionContextsCleared', lambda _event: worlds.clear())
    cdp.send('Runtime.enable')
    page.goto('https://chatgpt.com/')
    extension_id = None
    for world in reversed(worlds):
        result = cdp.send('Runtime.evaluate', {'expression': 'typeof chrome !== "undefined" && chrome.runtime?.id', 'contextId': world['id'], 'returnByValue': True})
        value = result.get('result', {}).get('value')
        if value:
            extension_id = value
            break
    assert extension_id, 'Content script did not load from the manifest'
    popup = context.new_page()
    popup.goto(f'chrome-extension://{extension_id}/popup.html')
    popup.evaluate("""async () => {
      const current = await chrome.tabs.getCurrent();
      const tab = (await chrome.tabs.query({})).find(tab => tab.id !== current.id);
      await chrome.tabs.sendMessage(tab.id, {type:'CBM_TOGGLE'});
    }""")
    page.locator('#cbm-manager-host').wait_for()
    assert page.evaluate('document.querySelector("#cbm-manager-host").shadowRoot === null')
    page.wait_for_function('document.querySelectorAll(".cbm-sidebar-check").length === 2')

    def find(node, id):
        attributes = node.get('attributes', [])
        if any(attributes[index:index + 2] == ['id', id] for index in range(0, len(attributes), 2)):
            return node
        for child in node.get('children', []) + node.get('shadowRoots', []):
            result = find(child, id)
            if result:
                return result

    tree = cdp.send('DOM.getDocument', {'depth': -1, 'pierce': True})['root']
    count = find(tree, 'count')
    assert count
    object_id = cdp.send('DOM.resolveNode', {'nodeId': count['nodeId']})['object']['objectId']

    def panel(code):
        result = cdp.send('Runtime.callFunctionOn', {'objectId': object_id,
            'functionDeclaration': 'function(){const root=this.getRootNode();' + code + '}', 'returnByValue': True})
        assert 'exceptionDetails' not in result, result
        return result['result'].get('value')

    for _ in range(100):
        if panel('const row=root.querySelector(".chat"); return row && getComputedStyle(row).height') == '52px':
            break
        page.wait_for_timeout(50)
    assert panel('return getComputedStyle(root.querySelector(".chat")).height') == '52px', 'Extension stylesheet did not load'
    page.locator('.cbm-sidebar-check').nth(0).click()
    page.locator('.cbm-sidebar-check').nth(1).click()
    assert panel('return this.textContent').startswith('2 selected')
    panel('root.getElementById("workers").value="2"; root.getElementById("pace").value="100"; root.getElementById("archive").click();')
    for _ in range(100):
        if panel('return !root.getElementById("close").disabled'):
            break
        page.wait_for_timeout(50)
    assert panel('return root.getElementById("status").textContent').startswith('Run ended. 2/2 archived')
    assert sorted(url.split('/conversation/')[1] for url, method in requests if method == 'PATCH') == sorted(IDS)
    assert not errors, errors
    print('Real extension smoke test passed: manifest injection, isolated world, popup messaging, closed shadow styles, exact archive targets')
    context.close()
