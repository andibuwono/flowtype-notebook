"""Ask and Explain use real IPython completion data with a synthetic LLM response.
Run against the disposable scripts/serve-test.py instance.
"""
import json
import os
import urllib.request
from http.cookiejar import CookieJar
from playwright.sync_api import sync_playwright, expect

base = 'http://127.0.0.1:18889'
token = os.environ['FLOWTYPE_TEST_TOKEN']
jar = CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
opener.open(f'{base}/lab?token={token}').close()
settings = dict(provider='openai-compatible', baseURL=base + '/synthetic/v1', model='synthetic',
                askEngine='direct', kernelHints=True, enabled=False, piiEnabled=True)
request = urllib.request.Request(base + '/lab/api/settings/flowtype-notebook:plugin',
    data=json.dumps({'raw': json.dumps(settings)}).encode(), method='PUT',
    headers={'Content-Type':'application/json','X-XSRFToken':next(c.value for c in jar if c.name=='_xsrf')})
opener.open(request).close()

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(args=['--no-sandbox'])
    page = browser.new_page()
    payloads = []
    def respond(route):
        payload = json.loads(route.request.post_data_json['messages'][1]['content'])
        payloads.append(payload)
        if payload['purpose'] == 'edit':
            answer = json.dumps({'edits':[{'id':payload['targets'][0]['id'],'source':'client.read_sample()'}]})
        else:
            answer = 'The current kernel lists read_sample.'
        route.fulfill(content_type='text/event-stream',body='data: '+json.dumps({'choices':[{'delta':{'content':answer}}]})+'\n\ndata: [DONE]\n\n')
    page.route('**/synthetic/v1/chat/completions', respond)
    page.goto(f'{base}/lab?token={token}')
    page.wait_for_function("window.jupyterapp?.commands.hasCommand('flowtype:ask')")
    page.evaluate("""async()=>{
      await jupyterapp.restored;
      window.panel=await jupyterapp.commands.execute('docmanager:open',{path:'Synthetic.ipynb',factory:'Notebook'});
      await panel.context.ready;await panel.revealed;
    }""")
    # JupyterLab asks for a kernel first; its dialog would cover the card.
    page.locator('.jp-Dialog-footer button',has_text='No Kernel').click(timeout=15000)
    page.evaluate("""async()=>{
      await panel.sessionContext.changeKernel({name:'python3'});
      const kernel=panel.sessionContext.session.kernel;
      const reply=await kernel.requestExecute({code:'class SampleClient:\\n    def read_sample(self): return 42\\nclient = SampleClient()'}).done;
      if(reply.content.status!=='ok')throw Error('Synthetic kernel setup failed');
      const cell=panel.content.widgets[0];cell.model.sharedModel.setSource('client.read()');
      panel.content.mode='command';panel.content.activeCellIndex=0;
      // Warm up IPython's completion engine in this new process.
      await kernel.requestComplete({code:'client.',cursor_pos:7});
      void jupyterapp.commands.execute('flowtype:ask');
    }""")
    for dialog in page.get_by_role('dialog').all():
        if dialog.is_visible():page.keyboard.press('Escape')
    for purpose, question in [('edit','Use the sample method on client.'),('explain','Which methods are available on client?')]:
        page.get_by_role('tab',name='Ask' if purpose=='edit' else 'Explain',exact=True).click()
        page.get_by_role('textbox',name='Ask FlowType Notebook',exact=True).fill(question)
        page.locator('.ft-managed-generate').click()
        expect(page.locator('.ft-managed-diff' if purpose=='edit' else '.ft-managed-md').first).to_contain_text('read_sample',timeout=15000)
        hints=payloads[-1]['readOnlyCurrentKernelMembers']
        assert len(hints['members'])<=12 and 'read_sample' in hints['members'] and hints['receiver']=='client', hints
        assert payloads[-1]['purpose']==purpose
    assert len(payloads)==2
    assert page.evaluate('panel.content.widgets[0].model.sharedModel.getSource()')=='client.read()'
    page.evaluate('()=>panel.sessionContext.shutdown()')
    browser.close()
print('PASS: Direct Ask and Explain forwarded real kernel member names to a synthetic provider.')
