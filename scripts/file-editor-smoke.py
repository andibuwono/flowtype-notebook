"""Exercise the Python file editor using the disposable JupyterLab fixture and synthetic responses."""
import json
import os
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

base = 'http://127.0.0.1:18889'
headers = {'Authorization': 'token ' + os.environ['FLOWTYPE_TEST_TOKEN']}
filename='invoice.sh' if os.environ.get('FLOWTYPE_SHELL')=='1' else 'helpers.py'
source = '# Calculate the invoice total\nprice = 4\ncount = 2\ntotal = pric'
shell=filename.endswith('.sh')
if shell:
    source='# Calculate the invoice total\nprice=4\ncount=2\ntotal=$pric'
target='total=$price' if shell else 'total = price'
replacement='total=$((price * count))' if shell else 'total = price * count'
suffix=' # unit price' if shell else ' * count'
with sync_playwright() as pw:
    browser = pw.chromium.launch(args=['--no-sandbox'])
    phone=os.environ.get('FLOWTYPE_PHONE')=='1'
    ctx=browser.new_context(viewport={'width':390,'height':844} if phone else {'width':1280,'height':720},has_touch=phone)
    api = ctx.request
    settings = {'provider':'openai-compatible','baseURL':base+'/file-test/v1','model':'synthetic',
                'enabled':True,'streaming':True,'piiEnabled':False}
    assert api.put(base+'/lab/api/settings/flowtype-notebook:plugin',headers=headers,data={'raw':json.dumps(settings)}).ok
    assert api.put(base+'/api/contents/'+filename,headers=headers,data={'type':'file','format':'text','content':source}).ok
    page = ctx.new_page()
    calls = []
    def answer(route):
        body = route.request.post_data_json
        content = body['messages'][1]['content']
        try: payload=json.loads(content)
        except ValueError: payload={}
        purpose=payload.get('purpose')
        if filename.endswith('.sh'):
            if purpose: assert payload['language']=='text/x-sh'
            else: assert 'text/x-sh' in body['messages'][0]['content']
        calls.append(purpose)
        if purpose in ['edit','explain']:
            if 'Explain the whole file.' in payload['instruction']:
                assert payload['selectedText']==source+'e'+following
            else:
                assert payload['selectedText']==target and 'invoice total' not in content
        text=suffix if not purpose else json.dumps({'replacement':replacement}) if purpose=='edit' else 'The line assigns the unit price to total.'
        delta=json.dumps({'choices':[{'delta':{'content':text}}]})
        route.fulfill(content_type='text/event-stream',body='data: '+delta+'\n\ndata: [DONE]\n\n')
    page.route('**/file-test/v1/chat/completions',answer)
    page.goto(base+'/lab/workspaces/file-smoke-'+uuid4().hex+'?token='+os.environ['FLOWTYPE_TEST_TOKEN'])
    page.wait_for_function("window.jupyterapp?.commands.hasCommand('flowtype:ask')",timeout=90000)
    page.evaluate("""async path=>{await jupyterapp.restored;window.file=await jupyterapp.commands.execute('docmanager:open',{path,factory:'Editor'});await file.content.ready;window.ed=file.content.editor;ed.setCursorPosition(ed.getPositionAt(ed.model.sharedModel.getSource().length));ed.focus();}""",filename)
    try: page.get_by_role('button',name='No',exact=True).click(timeout=1500)
    except Exception: pass
    if phone: page.evaluate('jupyterapp.shell.collapseLeft()')
    page.evaluate('ed.focus()')
    page.keyboard.type('e')
    ghost=page.locator('.ft-blank-line-ghost')
    expect(ghost).to_have_text(suffix,timeout=12000)
    page.keyboard.press('Tab')
    assert suffix not in page.evaluate('ed.model.sharedModel.getSource()')
    page.keyboard.press('Escape')
    page.evaluate("""s=>{ed.model.sharedModel.setSource(s);ed.setCursorPosition(ed.getPositionAt(s.length));ed.focus();}""",source)
    page.keyboard.type('e')
    expect(ghost).to_have_text(suffix)
    page.keyboard.press('Alt+Enter')
    assert page.evaluate('ed.model.sharedModel.getSource()')==source+'e'+suffix
    page.evaluate('ed.undo()')
    assert page.evaluate('ed.model.sharedModel.getSource()')==source+'e'
    following=('\n\necho "$total"' if shell else '\n\nprint(total)') + '\n# additional source' * 160
    page.evaluate('s=>ed.model.sharedModel.setSource(s)',source+'e'+following)
    for mode in ['Edit','Explain']:
        page.evaluate("""()=>{let s=ed.model.sharedModel.getSource(),p=s.lastIndexOf('price');ed.setSelection({start:ed.getPositionAt(p),end:ed.getPositionAt(p+5)});ed.focus();void jupyterapp.commands.execute('flowtype:ask');}""")
        dialog=page.get_by_role('region',name='FlowType Notebook Ask')
        if phone:
            assert dialog.evaluate("""node=>{const win=node.closest('.ft-ask-window');return win?.dataset.placement==='sheet' && !node.closest('.cm-content') && !!node.closest('.ft-ask-window-body')}""")
        else:
            assert dialog.evaluate("""node=>node.closest('.cm-content')!==null && !node.closest('.cm-panels')""")
        page.wait_for_function("!document.querySelector('.ft-ask-home')?.getAnimations().length")
        if not phone:
            assert dialog.evaluate("""(card,targetLine)=>{
              const rect=card.getBoundingClientRect();
              const rows=Array.from(ed.editor.contentDOM.querySelectorAll('.cm-line'));
              const target=rows.find(row=>row.textContent===targetLine);
              const next=rows.find(row=>['print(total)','echo "$total"'].includes(row.textContent));
              return target && next && target.getBoundingClientRect().bottom<=rect.top+1 && next.getBoundingClientRect().top>=rect.bottom-1;
            }""",target),'Review must sit between its target and the following source'
        dialog.get_by_role('tab',name='Ask' if mode=='Edit' else 'Explain',exact=True).click()
        page.evaluate('ed.editor.scrollDOM.scrollTop=ed.editor.scrollDOM.scrollHeight')
        if phone:
            sheet=page.locator('.ft-ask-window[data-placement=sheet]')
            expect(sheet).to_be_visible()
            ret=sheet.get_by_role('button',name='Return to lines',exact=True)
            expect(ret).to_be_visible()
            ret.click()
            page.wait_for_function("document.querySelector('.ft-ask-window')?.dataset.targetVisible==='true'")
        else:
            floating=page.locator('.ft-file-window[data-placement=floating]')
            expect(floating).to_be_visible()
            floating.get_by_role('button',name='Return to lines').click()
            expect(floating).to_have_count(0)
        expect(dialog.get_by_role('tab',name='Ask' if mode=='Edit' else 'Explain',exact=True)).to_have_attribute('aria-selected','true')
        dialog.get_by_role('textbox').fill('Calculate the total for all units.' if mode=='Edit' else 'What does this mean?')
        if mode=='Edit':
            if phone: dialog.get_by_role('button',name='More options',exact=True).click()
            dialog.get_by_role('button',name='Settings',exact=True).click()
            settings_dialog=page.get_by_role('dialog').filter(has=page.get_by_role('tab',name='Connection',exact=True))
            settings_dialog.get_by_role('button',name='Cancel',exact=True).click()
            expect(dialog.get_by_role('textbox')).to_have_value('Calculate the total for all units.')
        dialog.get_by_role('button',name='Ask' if mode=='Edit' else 'Explain',exact=True).click()
        if mode=='Edit':
            expect(page.locator('.ft-file-review .ft-managed-remove .ft-managed-code')).to_have_text(target)
            expect(page.locator('.ft-file-review .ft-managed-add .ft-managed-code')).to_have_text(replacement)
            assert page.evaluate('ed.model.sharedModel.getSource()')==source+'e'+following
            page.evaluate('ed.editor.scrollDOM.scrollTop=ed.editor.scrollDOM.scrollHeight')
            actions=page.locator('.ft-ask-window[data-placement=sheet] .ft-file-phone-actions' if phone else '.ft-file-window[data-placement=floating] .ft-file-phone-actions')
            expect(actions.get_by_role('button',name='Apply change',exact=True)).to_be_visible()
            if not phone:
                page.wait_for_function("!document.querySelector('.ft-ask-home') || document.querySelector('.ft-ask-home').getBoundingClientRect().height<1")
            actions.get_by_role('button',name='Apply change',exact=True).click()
            expect(dialog).to_have_count(0)
            assert page.evaluate('ed.model.sharedModel.getSource()').endswith(replacement+following)
            page.evaluate('ed.undo()')
        else:
            expect(dialog.locator('.ft-file-answer')).to_have_text('The line assigns the unit price to total.')
            expect(dialog.get_by_role('button',name='Apply',exact=True)).to_have_count(0)
            dialog.get_by_role('button',name='Close',exact=True).first.click()
            expect(dialog).to_have_count(0)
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
    print(f'PASS: {filename} inline, native Tab, docked Apply, Explain and undo.')
