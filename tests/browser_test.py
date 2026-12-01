from playwright.sync_api import sync_playwright
from pathlib import Path
p=Path(__file__).resolve().parents[1]
a='12345678-1234-1234-1234-123456789abc'; b='22345678-1234-1234-1234-123456789abc'; c='32345678-1234-1234-1234-123456789abc'
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 page=browser.new_page(accept_downloads=True)
 page.set_content(f'<nav><a href="https://chatgpt.com/c/{a}">Alpha</a><a href="https://chatgpt.com/c/{b}">Beta</a><a href="https://chatgpt.com/c/{c}">Gamma</a></nav>')
 page.evaluate('''() => {window.requests=[];window.chrome={runtime:{onMessage:{addListener:fn=>window.toggle=()=>fn({type:'CBM_TOGGLE'},null,()=>{})}}};let original=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){return original.call(this,{mode:'open'})};window.fetch=async (url,options)=>{requests.push([url,options.method]);if(url==='/api/auth/session')return new Response(JSON.stringify({accessToken:'mock',user:{id:'test'},account:{id:'mock-account'}}));if(url.startsWith('/backend-api/conversations?'))return new Response(JSON.stringify({items:[],total:0}));if(options.method==='PATCH'||options.method==='DELETE')return new Response('{}');return new Response(JSON.stringify({current_node:'m',mapping:{m:{parent:null,message:{author:{role:'user'},content:{parts:['hello']}}}}}));};}''')
 for name in ['core.js','content.js']: page.add_script_tag(content=(p/name).read_text().replace('location.origin', '"https://chatgpt.com"'))
 page.evaluate('toggle()'); page.locator('#cbm-manager-host #count').wait_for(); page.wait_for_function("document.querySelectorAll('.cbm-sidebar-check').length===3")
 boxes=page.locator('.cbm-sidebar-check'); boxes.nth(0).click();boxes.nth(2).click(modifiers=['Shift']);page.wait_for_timeout(200)
 assert page.locator('#count').inner_text().startswith('3 selected'),page.locator('#count').inner_text()
 page.locator('#search').fill('Beta');assert '1 shown' in page.locator('#count').inner_text();page.locator('#none').click();page.locator('#all').click();assert page.locator('#count').inner_text().startswith('1 selected')
 # Archive the exact selected ID, using a mocked fetch only.
 page.on('dialog',lambda dialog:dialog.accept('DELETE 1') if dialog.type=='prompt' else dialog.accept())
 page.locator('#archive').click();page.wait_for_function("document.querySelector('#cbm-manager-host').shadowRoot.querySelector('#status').textContent.includes('1/1 archived')")
 assert page.evaluate('requests.some(r=>r[0]==="/backend-api/conversation/'+b+'"&&r[1]==="PATCH")')
 page.locator('#search').fill('Gamma');page.locator('#all').click();page.locator('#delete').click();page.wait_for_function("document.querySelector('#cbm-manager-host').shadowRoot.querySelector('#status').textContent.includes('1/1 deleted')")
 assert page.evaluate('requests.filter(r=>r[1]==="DELETE").length')==1
 assert page.evaluate('requests.some(r=>r[0].includes("'+c+'")&&r[1]==="DELETE")')
 page.locator('#search').fill('Alpha');page.locator('#all').click()
 with page.expect_download() as di:page.locator('#export').click()
 import zipfile
 with zipfile.ZipFile(di.value.path()) as z:assert any(x.endswith('.md') for x in z.namelist());assert z.testzip() is None
 print('Mock browser checks passed: sidebar range, search, archive/delete exact IDs, export download')
 browser.close()
