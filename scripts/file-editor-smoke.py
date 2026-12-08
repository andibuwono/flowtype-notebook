"""Exercise the Python file editor using the disposable JupyterLab fixture and synthetic responses."""
import json
import os
from playwright.sync_api import sync_playwright, expect

base = 'http://127.0.0.1:18889'
headers = {'Authorization': 'token ' + os.environ['FLOWTYPE_TEST_TOKEN']}
source = '# Calculate the invoice total\nprice = 4\ncount = 2\ntotal = pric'
with sync_playwright() as pw:
    browser = pw.chromium.launch(args=['--no-sandbox'])
    phone=os.environ.get('FLOWTYPE_PHONE')=='1'
    ctx=browser.new_context(viewport={'width':390,'height':844} if phone else {'width':1280,'height':720},has_touch=phone)
    api = ctx.request
    settings = {'provider':'openai-compatible','baseURL':base+'/file-test/v1','model':'synthetic',
                'enabled':True,'streaming':True,'piiEnabled':False}
    assert api.put(base+'/lab/api/settings/flowtype-notebook:plugin',headers=headers,data={'raw':json.dumps(settings)}).ok
    assert api.put(base+'/api/contents/helpers.py',headers=headers,data={'type':'file','format':'text','content':source}).ok
    page = ctx.new_page()
    calls = []
    def answer(route):
        body = route.request.post_data_json
        content = body['messages'][1]['content']
        try: payload=json.loads(content)
        except ValueError: payload={}
        purpose=payload.get('purpose')
        calls.append(purpose)
        if purpose in ['edit','explain']:
            if 'Explain the whole file.' in payload['instruction']:
                assert payload['selectedText']==source+'e'+following
            else:
                assert payload['selectedText']=='total = price' and 'invoice total' not in content
        text=' * count' if not purpose else json.dumps({'replacement':'total = price * count'}) if purpose=='edit' else 'The line assigns the unit price to total.'
        delta=json.dumps({'choices':[{'delta':{'content':text}}]})
        route.fulfill(content_type='text/event-stream',body='data: '+delta+'\n\ndata: [DONE]\n\n')
    page.route('**/file-test/v1/chat/completions',answer)
    page.goto(base+'/lab?token='+os.environ['FLOWTYPE_TEST_TOKEN'])
    page.wait_for_function("window.jupyterapp?.commands.hasCommand('flowtype:ask')",timeout=90000)
    page.evaluate("""async()=>{await jupyterapp.restored;window.file=await jupyterapp.commands.execute('docmanager:open',{path:'helpers.py',factory:'Editor'});await file.content.ready;window.ed=file.content.editor;ed.setCursorPosition(ed.getPositionAt(ed.model.sharedModel.getSource().length));ed.focus();}""")
    try: page.get_by_role('button',name='No',exact=True).click(timeout=1500)
    except Exception: pass
    if phone: page.evaluate('jupyterapp.shell.collapseLeft()')
    page.evaluate('ed.focus()')
    page.keyboard.type('e')
    ghost=page.locator('.ft-blank-line-ghost')
    expect(ghost).to_have_text(' * count',timeout=12000)
    page.keyboard.press('Tab')
    assert '* count' not in page.evaluate('ed.model.sharedModel.getSource()')
    page.keyboard.press('Escape')
    page.evaluate("""s=>{ed.model.sharedModel.setSource(s);ed.setCursorPosition(ed.getPositionAt(s.length));ed.focus();}""",source)
    page.keyboard.type('e')
    expect(ghost).to_have_text(' * count')
    page.keyboard.press('Alt+Enter')
    assert page.evaluate('ed.model.sharedModel.getSource()')==source+'e * count'
    page.evaluate('ed.undo()')
    assert page.evaluate('ed.model.sharedModel.getSource()')==source+'e'
    following='\n\nprint(total)' + '\n# additional source' * 160
    page.evaluate('s=>ed.model.sharedModel.setSource(s)',source+'e'+following)
    for mode in ['Edit','Explain']:
        page.evaluate("""()=>{let s=ed.model.sharedModel.getSource(),p=s.lastIndexOf('price');ed.setSelection({start:ed.getPositionAt(p),end:ed.getPositionAt(p+5)});ed.focus();void jupyterapp.commands.execute('flowtype:ask');}""")
        dialog=page.get_by_role('region',name='FlowType Notebook Ask')
        assert dialog.evaluate("""node=>node.closest('.cm-content')!==null && !node.closest('.cm-panels')""")
        assert dialog.evaluate("""card=>{
          const rect=card.getBoundingClientRect();
          const rows=Array.from(ed.editor.contentDOM.querySelectorAll('.cm-line'));
          const target=rows.find(row=>row.textContent==='total = price');
          const next=rows.find(row=>row.textContent==='print(total)');
          return target && next && target.getBoundingClientRect().bottom<=rect.top+1 && next.getBoundingClientRect().top>=rect.bottom-1;
        }"""),'Review must sit between its target and the following source'
        dialog.get_by_role('tab',name='Ask' if mode=='Edit' else 'Explain',exact=True).click()
        page.evaluate('ed.editor.scrollDOM.scrollTop=ed.editor.scrollDOM.scrollHeight')
        if phone:
            dock=page.locator('.ft-file-phone-actions.ft-phone-docked')
            expect(dock).to_be_visible()
            dock.get_by_role('button',name='Return to task').click()
            expect(dock).to_have_count(0)
        else:
            floating=page.locator('.ft-file-window[data-placement=floating]')
            expect(floating).to_be_visible()
            floating.get_by_role('button',name='Return to lines').click()
            expect(floating).to_have_count(0)
        expect(dialog.get_by_role('tab',name='Ask' if mode=='Edit' else 'Explain',exact=True)).to_have_attribute('aria-selected','true')
        dialog.get_by_role('textbox').fill('Calculate the total for all units.' if mode=='Edit' else 'What does this mean?')
        if mode=='Edit':
            dialog.get_by_role('button',name='FlowType settings').click()
            settings_dialog=page.get_by_role('dialog').filter(has=page.get_by_text('FlowType Notebook settings',exact=True))
            settings_dialog.get_by_role('button',name='Cancel',exact=True).click()
            expect(dialog.get_by_role('textbox')).to_have_value('Calculate the total for all units.')
        dialog.get_by_role('button',name='Generate' if mode=='Edit' else 'Explain',exact=True).click()
        if mode=='Edit':
            expect(dialog.locator('.ft-managed-remove .ft-managed-code')).to_have_text('total = price')
            expect(dialog.locator('.ft-managed-add .ft-managed-code')).to_have_text('total = price * count')
            assert page.evaluate('ed.model.sharedModel.getSource()')==source+'e'+following
            dialog.get_by_role('button',name='Apply',exact=True).click()
            assert page.evaluate('ed.model.sharedModel.getSource()').endswith('total = price * count'+following)
            page.evaluate('ed.undo()')
        else:
            expect(dialog.locator('.ft-file-answer')).to_have_text('The line assigns the unit price to total.')
            expect(dialog.get_by_role('button',name='Apply',exact=True)).to_have_count(0)
            dialog.get_by_role('button',name='Close',exact=True).click()
    assert page.evaluate('ed.model.sharedModel.getSource()')==source+'e'+following
    page.evaluate("""()=>{ed.setCursorPosition({line:3,column:4});ed.focus();void jupyterapp.commands.execute('flowtype:ask');}""")
    whole=page.get_by_role('region',name='FlowType Notebook Ask')
    expect(whole.locator('.ft-file-scope')).to_contain_text('Whole file')
    whole.get_by_role('tab',name='Explain').click()
    whole.get_by_role('textbox').fill('Explain the whole file.')
    whole.get_by_role('button',name='Explain',exact=True).click()
    expect(whole.locator('.ft-file-answer')).to_have_text('The line assigns the unit price to total.')
    whole.get_by_role('button',name='Close',exact=True).click()
    assert 'edit' in calls and 'explain' in calls
    browser.close()
    print('PASS: Python file inline, native Tab, acceptance, Ask edit, Explain and undo.')
