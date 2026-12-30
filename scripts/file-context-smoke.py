"""File Ask sends other file text only after the person picks it. Run against the scripts/serve-test.py fixture."""
import json,os
from uuid import uuid4
from playwright.sync_api import sync_playwright,expect

base='http://127.0.0.1:18889';token=os.environ['FLOWTYPE_TEST_TOKEN'];phone=os.environ.get('FLOWTYPE_PHONE')=='1'
headers={'Authorization':'token '+token}
source='RESERVE = 5\n\ndef available(stock):\n    return max(0, stock - RESERVE)\n\nprint(available(8))\n'
settings=dict(provider='openai-compatible',baseURL=base+'/file-test/v1',model='synthetic',enabled=False,piiEnabled=True)
with sync_playwright() as p:
    browser=p.chromium.launch(args=['--no-sandbox'])
    context=browser.new_context(viewport={'width':390,'height':844} if phone else {'width':1280,'height':900},has_touch=phone,is_mobile=phone)
    api=context.request
    api.get(base+'/lab?token='+token);xsrf=next(c['value'] for c in context.cookies() if c['name']=='_xsrf')
    assert api.put(base+'/lab/api/settings/flowtype-notebook:plugin',headers={**headers,'X-XSRFToken':xsrf},data={'raw':json.dumps(settings)}).ok
    assert api.put(base+'/api/contents/stock.py',headers={**headers,'X-XSRFToken':xsrf},data={'type':'file','format':'text','content':source}).ok
    page=context.new_page();sent=[];errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
    def answer(route):
        sent.append(json.loads(route.request.post_data_json['messages'][1]['content']))
        route.fulfill(content_type='text/event-stream',body='data: '+json.dumps({'choices':[{'delta':{'content':'It returns the free stock.'}}]})+'\n\ndata: [DONE]\n\n')
    page.route('**/file-test/v1/chat/completions',answer)
    page.goto(base+'/lab/workspaces/file-context-'+uuid4().hex+'?token='+token)
    page.wait_for_function("window.jupyterapp?.commands.hasCommand('flowtype:ask')",timeout=90000)
    page.evaluate("async()=>{await jupyterapp.restored;window.file=await jupyterapp.commands.execute('docmanager:open',{path:'stock.py',factory:'Editor'});await file.content.ready;window.ed=file.content.editor;}")
    try:page.get_by_role('button',name='No',exact=True).click(timeout=4000)
    except Exception:pass
    if phone:page.evaluate('jupyterapp.shell.collapseLeft()')
    page.evaluate("()=>{const s=ed.model.sharedModel.getSource(),a=s.indexOf('def '),b=s.indexOf('\\n\\nprint');ed.setSelection({start:ed.getPositionAt(a),end:ed.getPositionAt(b)});ed.focus();void jupyterapp.commands.execute('flowtype:ask');}")
    card=page.get_by_role('region',name='FlowType Notebook Ask')
    card.get_by_role('tab',name='Explain',exact=True).click()
    def ask(text):
        card.get_by_role('textbox').fill(text);card.locator('.ft-managed-generate').click()
        for _ in range(100):
            if sent and text in sent[-1]['instruction']:break
            page.wait_for_timeout(50)
        expect(card.locator('.ft-file-answer')).to_contain_text('free stock',timeout=8000)
        return sent[-1]
    first=ask('What does it return?')
    assert 'fileContext' not in first and 'RESERVE = 5' not in json.dumps(first),first
    if phone:card.locator('.ft-managed-more').click()
    picker=card.get_by_role('combobox',name='Text FlowType can read');expect(picker).to_contain_text('Selected lines only')
    picker.click()
    if os.environ.get('FLOWTYPE_SHOTS'):page.screenshot(path=os.environ['FLOWTYPE_SHOTS'])
    page.get_by_role('option',name='Whole file',exact=True).click();expect(picker).to_contain_text('Whole file')
    if phone:card.locator('.ft-managed-more').click()
    second=ask('And why?')
    assert second['fileContext']=={'before':'RESERVE = 5\n\n','after':'\n\nprint(available(8))\n','limited':False},second.get('fileContext')
    assert second['selectedText']==first['selectedText'] and page.evaluate('ed.model.sharedModel.getSource()')==source and not errors,errors
    browser.close()
print('PASS: file context follows the switch',{'phone':phone})
