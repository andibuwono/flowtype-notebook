"""Exercise visible streaming before HTTP EOF; synthetic API and notebook only."""
import json
import os
import re
import time
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.cookiejar import CookieJar
from playwright.sync_api import sync_playwright, expect

BASE='http://127.0.0.1:18889'; TOKEN=os.environ['FLOWTYPE_TEST_TOKEN']
jar=CookieJar(); opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
with opener.open(f'{BASE}/lab?token={TOKEN}') as response: response.read()
xsrf=next(cookie.value for cookie in jar if cookie.name=='_xsrf')
release=threading.Event(); done=threading.Event(); mode=['edit']; protocol=['plain']
long_test=os.environ.get('FLOWTYPE_LONG_STREAM')=='1'; long_started=[False]
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args): pass
 def do_OPTIONS(self):
  self.send_response(204); self.send_header('Access-Control-Allow-Origin','*'); self.send_header('Access-Control-Allow-Methods','POST,OPTIONS'); self.send_header('Access-Control-Allow-Headers','Authorization,Content-Type'); self.end_headers()
 def do_POST(self):
  body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  user=next(row['content'] for row in body['messages'] if row['role']=='user')
  prompt=json.loads(user if isinstance(user,str) else ''.join(part.get('text','') for part in user))
  kind=mode[0]; tool=protocol[0]=='tool'
  if kind in ['markdown','markdown-unsafe']:
   source='# Updated\n\n**Strong**' if kind=='markdown' else '# Updated\n\n![private](https://flowtype-audit.invalid/collect?owner=synthetic)'
   first='{"edits":[{"id":'+json.dumps(prompt['targets'][0]['id'])+',"source":'+json.dumps(source)[:-1]
   last=' text."}]}';name='propose_edits'
  elif kind in ['edit','invalid']:
   first='{"edits":[{"id":'+json.dumps(prompt['targets'][0]['id'])+',"source":"value = 2\\n'
   last='result = value + 1"}]}' if kind=='edit' else 'malformed'
   name='propose_edits'
  else:
   first='## Summary\n\nUses **value**.'
   if kind=='unsafe': first+='\n\n![private](https://flowtype-audit.invalid/collect?owner=synthetic)'
   last='\n\nThe result is used by the next cell.'; name='finish_answer'
   if tool: first='{"answer":'+json.dumps(first)[:-1]; last='\\n\\nThe result is used by the next cell."}'
  slow=long_test and not long_started[0]
  if slow: long_started[0]=True;time.sleep(35)
  self.send_response(200); self.send_header('Access-Control-Allow-Origin','*'); self.send_header('Content-Type','text/event-stream'); self.send_header('Cache-Control','no-cache'); self.end_headers()
  def send(delta,finish=None):
   packet={'choices':[{'index':0,'delta':delta,'finish_reason':finish}]}
   self.wfile.write(('data: '+json.dumps(packet)+'\n\n').encode()); self.wfile.flush()
  try:
   if tool: send({'role':'assistant','tool_calls':[{'index':0,'id':'synthetic-call','type':'function','function':{'name':name,'arguments':first}}]})
   else: send({'role':'assistant','content':first})
   if slow:
    for _ in range(30):
     if release.wait(5):break
     self.wfile.write(b': keepalive\n\n');self.wfile.flush()
    else:raise AssertionError('Test never released long stream')
   else: assert release.wait(20),'Test never released stream'
   if tool: send({'tool_calls':[{'index':0,'function':{'arguments':last}}]})
   else: send({'content':last})
   send({},'tool_calls' if tool else 'stop'); self.wfile.write(b'data: [DONE]\n\n'); self.wfile.flush()
  except (BrokenPipeError,ConnectionResetError): pass
  finally: done.set()
server=ThreadingHTTPServer(('127.0.0.1',18993),Handler); server.daemon_threads=True
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
 with sync_playwright() as p:
  browser=p.chromium.launch(headless=True,args=['--no-sandbox'])
  for engine,wire,mobile in ([('pi','tool',False)] if long_test else [('direct','plain',False),('pi','plain',False),('pi','tool',False),('direct','plain',True),('pi','tool',True)]):
   settings={'provider':'openai-compatible','baseURL':'http://127.0.0.1:18993/v1','model':'synthetic','askEngine':engine,'streaming':True,'piiEnabled':False,'maxTokens':2048}
   request=urllib.request.Request(f'{BASE}/lab/api/settings/flowtype-notebook:plugin?token={TOKEN}',data=json.dumps({'raw':json.dumps(settings)}).encode(),method='PUT',headers={'Content-Type':'application/json','X-XSRFToken':xsrf})
   with opener.open(request) as response: assert response.status==204
   context=browser.new_context(viewport={'width':390,'height':844} if mobile else {'width':1440,'height':1000},is_mobile=mobile,has_touch=mobile); page=context.new_page(); errors=[]; beacons=[]
   page.on('pageerror',lambda error:errors.append(str(error)))
   def outbound(route): beacons.append(route.request.url); route.fulfill(status=204,body='')
   page.route('https://flowtype-audit.invalid/**',outbound)
   page.goto(f'{BASE}/lab?token={TOKEN}&flowtypeMock=0')
   page.wait_for_function("window.jupyterapp?.commands.hasCommand('flowtype:ask')",timeout=90000)
   page.evaluate("""async()=>{await jupyterapp.restored;window.panel=await jupyterapp.commands.execute('docmanager:open',{path:'Synthetic.ipynb',factory:'Notebook'});await panel.context.ready;await panel.revealed;jupyterapp.shell.collapseLeft();}""")
   try: page.get_by_role('dialog').get_by_role('button',name='No Kernel',exact=True).click(timeout=3000)
   except Exception: pass
   page.keyboard.press('Escape');page.keyboard.press('Escape')
   try: page.get_by_role('button',name='No',exact=True).click(timeout=1000)
   except Exception: pass
   page.evaluate("()=>{const n=panel.content;n.mode='command';n.activeCellIndex=0;n.deselectAll();n.widgets[0].model.sharedModel.setSource('value = 1');void jupyterapp.commands.execute('flowtype:ask');}")
   protocol[0]=wire
   def switch_task(name):
    page.get_by_role('tab',name=name,exact=True).click()
   def start(kind):
    mode[0]=kind;release.clear();done.clear()
    if page.locator('.ft-managed-bar[data-reading=true]').count():page.locator('.ft-managed-generate').click()
    box=page.get_by_role('textbox',name='Ask FlowType Notebook',exact=True)
    if not box.is_visible():
        close=page.locator('.ft-task-close:visible')
        if close.count(): close.first.click();page.wait_for_timeout(300)
        page.evaluate("()=>{const n=panel.content;n.mode='command';n.deselectAll();n.select(n.activeCell);void jupyterapp.commands.execute('flowtype:ask');}")
        page.wait_for_selector('.ft-ask-window',timeout=5000);page.wait_for_timeout(300)
        box=page.get_by_role('textbox',name='Ask FlowType Notebook',exact=True)
    box.fill('Explain value' if kind in ['explain','unsafe'] else 'Change value to 2')
    page.locator('.ft-managed-generate').click()
   def unchanged():
    assert page.evaluate('panel.content.widgets[0].model.sharedModel.getSource()')=='value = 1'
    assert page.evaluate('()=>{const cell=panel.content.widgets[0];const preview=cell.node.querySelector(":scope > .ft-cell-proposal");const hidden=getComputedStyle(cell.node.querySelector(".jp-Cell-inputWrapper")).visibility==="hidden";return hidden===!!preview&&(!preview||Math.abs(preview.getBoundingClientRect().width-cell.node.querySelector(".jp-InputArea-editor").getBoundingClientRect().width)<2);}')
   start('edit')
   expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('value = 2',timeout=60000 if long_test else 15000)
   page.wait_for_timeout(1200)
   expect(page.locator('.ft-managed-elapsed')).to_have_text(re.compile(r'(?:Request \d+/\d+ · )?(?:[1-9]\d*s|\d+m \d+s)'))
   expect(page.locator('.ft-managed-activity-list')).to_be_hidden()
   expect(page.locator('.ft-task-title')).to_have_text('Writing cell 1')
   page.locator('.ft-managed-activity summary').click()
   expect(page.locator('.ft-managed-activity-list')).to_contain_text('Reading cells')
   if engine=='pi':expect(page.locator('.ft-managed-activity-list')).to_contain_text('Request 1/10')
   if mobile and engine=='pi':page.locator('.ft-managed-bar').screenshot(path='dist/pi-activity-touch.png')
   if long_test:
    print('PASS: Pi waited beyond 30 seconds for headers; visible changes received',flush=True)
    page.wait_for_timeout(35000)
    expect(page.get_by_role('button',name='Stop',exact=True)).to_be_visible();expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('value = 2')
    print('PASS: active Pi stream remained live beyond the old 60-second deadline',flush=True)
   assert not done.is_set();expect(page.locator('.ft-managed-accept:visible')).to_have_count(0);unchanged()
   page.get_by_role('textbox',name='Ask FlowType Notebook',exact=True).focus();page.keyboard.press('Control+Shift+Enter');unchanged()
   release.set();expect(page.locator('.ft-managed-accept:visible')).to_be_enabled(timeout=15000)
   expect(page.locator('[data-streaming]')).to_have_count(0);expect(page.locator('.ft-managed-diff')).to_contain_text('result = value + 1');unchanged()
   switch_task('Explain');start('explain')
   expect(page.locator('.ft-managed-md strong')).to_have_text('value',timeout=15000)
   expect(page.locator('.ft-task-title')).to_have_text('Writing the explanation')
   expect(page.get_by_role('button',name='Copy',exact=True)).to_have_count(0)
   assert not done.is_set();expect(page.locator('[data-streaming]')).to_have_count(1);unchanged()
   release.set();expect(page.locator('.ft-managed-status')).to_have_text('',timeout=15000)
   expect(page.locator('.ft-managed-md')).to_contain_text('The result is used by the next cell.');expect(page.locator('[data-streaming]')).to_have_count(0)
   start('unsafe');expect(page.locator('.ft-managed-md')).to_contain_text('flowtype-audit.invalid',timeout=15000)
   assert not beacons,beacons;expect(page.locator('.ft-managed-md img')).to_have_count(0)
   page.get_by_role('button',name='Stop',exact=True).click();release.set()
   expect(page.locator('.ft-managed-status')).to_have_text('Stopped. Nothing was applied.',timeout=15000);expect(page.locator('[data-streaming]')).to_have_count(0);unchanged()
   switch_task('Ask');start('edit')
   expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('value = 2',timeout=15000)
   switch_task('Explain');release.set();page.wait_for_timeout(150)
   expect(page.locator('[data-streaming]')).to_have_count(0);unchanged()
   if engine=='direct':
    switch_task('Ask');start('invalid')
    expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('value = 2',timeout=15000);release.set()
    expect(page.locator('.ft-managed-bar .errorbox')).to_contain_text('malformed',timeout=15000)
    expect(page.locator('[data-streaming]')).to_have_count(0);expect(page.locator('.ft-managed-accept:visible')).to_have_count(1);expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('value = 2');unchanged()
   if engine=='direct' and not mobile:
    # The cell stays natively rendered while its source changes stream; the formatted view follows.
    page.locator('.ft-task-close').click()
    page.evaluate("()=>{const n=panel.content;n.activeCellIndex=2;n.deselectAll();window.markdownCell=n.widgets[2];markdownCell.model.sharedModel.setSource('# Draft\\nOriginal paragraph');markdownCell.rendered=true;markdownCell.update();window.markdownId=markdownCell.model.id;void jupyterapp.commands.execute('flowtype:ask');}")
    start('markdown')
    expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('**Strong**',timeout=15000)
    assert not done.is_set()
    expect(page.get_by_role('button',name='Formatted',exact=True)).to_have_count(0)
    assert page.evaluate("getComputedStyle(markdownCell.node.querySelector('.jp-Cell-inputWrapper')).visibility==='hidden'")
    assert page.evaluate("markdownCell.rendered&&markdownCell.model.id===markdownId&&markdownCell.model.sharedModel.getSource()==='# Draft\\nOriginal paragraph'")
    expect(page.locator('.ft-managed-accept:visible')).to_have_count(0)
    release.set();expect(page.locator('.ft-managed-accept:visible')).to_be_enabled(timeout=15000)
    page.get_by_role('button',name='Formatted',exact=True).click()
    expect(page.locator('.ft-markdown-proposal h1')).to_contain_text('Updated')
    expect(page.locator('.ft-markdown-proposal strong')).to_have_text('Strong')
    expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_be_hidden()
    assert page.evaluate('panel.content.widgets[2]===markdownCell&&markdownCell.rendered')
    start('markdown-unsafe')
    expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('**Strong**')
    assert not done.is_set();expect(page.locator('[data-streaming]')).to_have_count(0)
    expect(page.get_by_role('button',name='Stop',exact=True)).to_be_visible()
    page.get_by_role('button',name='Stop',exact=True).click();release.set()
    expect(page.locator('[data-streaming]')).to_have_count(0)
    expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('**Strong**')
    assert not beacons
    start('markdown-unsafe');release.set()
    expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('flowtype-audit.invalid',timeout=15000)
    page.get_by_role('button',name='Formatted',exact=True).click()
    expect(page.locator('.ft-markdown-proposal')).to_contain_text('flowtype-audit.invalid')
    expect(page.locator('.ft-markdown-proposal img')).to_have_count(0);assert not beacons
    page.locator('.ft-managed-cancel:visible').click()
    expect(page.locator('.ft-ask-window')).to_have_count(0);expect(page.locator('.ft-cell-proposal')).to_have_count(0)
    assert page.evaluate('panel.content.widgets[2]===markdownCell&&markdownCell.rendered')
    assert page.evaluate("getComputedStyle(markdownCell.node.querySelector('.jp-Cell-inputWrapper')).visibility!=='hidden'")
    print('PASS: Markdown source and native rendered cell preserved, source changes before HTTP EOF and formatted view after validation; hostile image inert',flush=True)
    expect(page.locator('.ft-ask-window')).to_have_count(0)
    page.evaluate(r"""()=>{const n=panel.content;n.activeCellIndex=0;n.deselectAll();const c=n.widgets[0];c.model.sharedModel.setSource('# before\nvalue = 1\n# after');c.editor.setSelection({start:{line:1,column:0},end:{line:1,column:9}});void jupyterapp.commands.execute('flowtype:ask');}""")
    start('edit')
    expect(page.locator('.ft-cell-proposal .ft-managed-diff')).to_contain_text('# before')
    release.set();expect(page.locator('.ft-managed-accept:visible')).to_be_enabled(timeout=15000)
    expect(page.locator('.ft-managed-diff .ft-managed-same .ft-managed-code')).to_have_text(['# before','# after'])
    page.locator('.ft-managed-accept').click()
    expect(page.locator('.ft-ask-window')).to_have_count(0)
    assert page.evaluate('panel.content.widgets[0].model.sharedModel.getSource()')=='# before\nvalue = 2\nresult = value + 1\n# after'
   assert not errors,errors;assert not beacons,beacons
   print('PASS:',engine,wire,'touch' if mobile else 'desktop','visible before HTTP EOF; final validated diff, safe Markdown, Stop, mode switch, no automatic writes')
   context.close()
  browser.close()
finally:
 release.set();server.shutdown();server.server_close()
