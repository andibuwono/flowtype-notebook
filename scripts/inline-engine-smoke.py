"""Production inline provider in native JupyterLab; synthetic intercepted API only.

Run against scripts/serve-test.py. Does not use FlowType Notebook's mock replacement path,
real credentials, real notebooks, or a kernel.
"""
import json
import os
import urllib.request
from http.cookiejar import CookieJar
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE='http://127.0.0.1:18889'
TOKEN=os.environ['FLOWTYPE_TEST_TOKEN']
jar=CookieJar()
opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
with opener.open(f'{BASE}/lab?token={TOKEN}') as response: response.read()
xsrf=next(cookie.value for cookie in jar if cookie.name=='_xsrf')
settings={'provider':'openai-compatible','baseURL':BASE+'/flowtype-synthetic/v1','model':'synthetic',
          'delay':100,'minimumCharacters':0,'piiEnabled':False,'askEngine':'pi'}
request=urllib.request.Request(f'{BASE}/lab/api/settings/flowtype-notebook:plugin?token={TOKEN}',
    data=json.dumps({'raw':json.dumps(settings)}).encode(),method='PUT',
    headers={'Content-Type':'application/json','X-XSRFToken':xsrf})
with opener.open(request) as response: assert response.status==204

artifacts=Path('ui-artifacts');artifacts.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--no-sandbox'])
    for touch in [False,True]:
        context=browser.new_context(viewport={'width':390 if touch else 1440,'height':844 if touch else 1000},has_touch=touch,is_mobile=touch)
        page=context.new_page();errors=[];requests=[];response_text=['42']
        page.on('pageerror',lambda error:errors.append(str(error)))
        def respond(route):
            body=route.request.post_data_json;requests.append(body)
            stream='data: '+json.dumps({'choices':[{'delta':{'content':response_text[0]}}]})+'\n\ndata: [DONE]\n\n'
            route.fulfill(status=200,content_type='text/event-stream',body=stream)
        page.route('**/flowtype-synthetic/v1/chat/completions',respond)
        page.goto(f'{BASE}/lab?token={TOKEN}&flowtypeMock=0')
        page.wait_for_function("window.jupyterapp?.commands.hasCommand('flowtype:ask')",timeout=90000)
        page.evaluate("""async()=>{
          await jupyterapp.restored;
          window.panel=await jupyterapp.commands.execute('docmanager:open',{path:'Synthetic.ipynb',factory:'Notebook'});
          await panel.context.ready;await panel.revealed;jupyterapp.shell.collapseLeft();
          window.ranCell=false;jupyterapp.commands.commandExecuted.connect((_s,e)=>{if(e.id.startsWith('notebook:run'))window.ranCell=true;});
        }""")
        # Enable a deterministic second provider and count its fetches in the real host.
        page.evaluate("""async()=>{
          const registry=jupyterapp.pluginRegistry._plugins;
          const manager=registry.get('@jupyterlab/completer-extension:manager').service;
          manager.setSuppressIfInlineCompleterActive(false);
          const history=manager._inlineProviders.get('@jupyterlab/inline-completer:history');
          window.otherInlineCalls=0;
          history.fetch=async()=>{window.otherInlineCalls++;return {items:[]};};
          await manager.inline.configure({...manager._inlineCompleterSettings,providers:{
            ...manager._inlineCompleterSettings.providers,
            [history.identifier]:{enabled:true,debouncerDelay:0,timeout:1000,autoFillInMiddle:true}
          }});
        }""")
        try: page.get_by_role('dialog').get_by_role('button',name='No Kernel',exact=True).click(timeout=3000)
        except Exception: pass
        page.keyboard.press('Escape');page.keyboard.press('Escape')
        try:page.get_by_role('button',name='No',exact=True).click(timeout=1000)
        except Exception:pass
        assert page.locator('html').evaluate("n=>n.classList.contains('ft-native-skin')")
        def prepare(source,cursor=None):
            page.keyboard.press('Escape')
            page.evaluate("""([source,cursor])=>{
              const n=panel.content;n.activeCellIndex=0;n.mode='edit';const e=n.activeCell.editor;
              e.model.mimeType='text/x-python';e.model.sharedModel.setSource(source);e.setCursorPosition(e.getPositionAt(cursor??source.length));e.focus();
            }""",[source,cursor])
        def source():return page.evaluate('panel.content.activeCell.model.sharedModel.getSource()')
        page.evaluate("()=>jupyterapp.commands.execute('notebook:change-cell-to-code')")
        # Ordinary typing pause triggers the actual API provider once.
        prepare('answer =');start=len(requests);page.keyboard.type(' ')
        if touch:
            expect(page.locator('.jp-GhostText').first).to_be_visible(timeout=15000)
            assert source()=='answer = '
            page.locator('.ft-cursor-cue button',has_text='Accept').click()
        else:
            expect(page.locator('.jp-GhostText').first).to_be_visible(timeout=15000)
            assert source()=='answer = '
            page.keyboard.press('Alt+Enter')
        assert source()=='answer = 42',(touch,source(),errors,page.locator('.ft-cursor-cue').inner_text(),page.evaluate('document.activeElement.className'))
        assert len(requests)-start==1
        assert 'BEFORE_CURSOR' in json.loads(requests[-1]['messages'][1]['content'])
        assert requests[-1]['stream'] is True
        # JupyterLab owns the menu shortcut; exercise its command independently
        # of the shortcut a profile assigns. Use local context menu candidates.
        prepare('sample_first = 1\nsample_second = 2\nsample')
        response_text[0]='first';page.keyboard.type('_')
        ready=page.locator('.ft-cursor-cue[data-phase=ready]')
        native=page.locator('.jp-GhostText[data-provided-by=flowtype]').first
        expect(ready).to_be_visible()
        native_menu=page.locator('.jp-Completer:visible')
        page.evaluate("()=>jupyterapp.commands.execute('completer:invoke-notebook')")
        expect(native_menu.first).to_be_visible()
        page.keyboard.press('Escape')
        expect(native_menu).to_have_count(0)
        expect(native).to_be_visible()
        expect(ready).to_be_visible()
        if touch:ready.get_by_role('button',name='Accept').click()
        else:page.keyboard.press('Alt+Enter')
        assert source()=='sample_first = 1\nsample_second = 2\nsample_first'
        assert not page.evaluate('window.ranCell')
        # Physical separators after the caret survive acceptance exactly once.
        for suffix, suggestion in [(' ', ' 42 '), ('\n# next', ' 42\n')]:
            head='# compute total\nanswer '
            prepare(head+suffix,len(head));response_text[0]=suggestion;start=len(requests)
            page.keyboard.type('=')
            expect(page.locator('.jp-GhostText[data-provided-by=flowtype]').first).to_be_visible(timeout=15000)
            page.keyboard.press('Alt+Enter')
            assert source()==head+'= 42'+suffix
            assert len(requests)-start==1
        # CodeMirror may handle Enter without a browser input event.
        prepare('def total():');response_text[0]='    return 42';start=len(requests)
        page.keyboard.press('Enter')
        expect(page.locator('.ft-blank-line-ghost')).to_contain_text('return 42',timeout=15000)
        page.keyboard.press('Alt+Enter')
        assert source()=='def total():\n    return 42'
        assert len(requests)-start==1
        # Pausing after a letter inside an identifier works without Space or manual invoke.
        prepare('result = colame',len('result = col'))
        response_text[0]='mn_n';start=len(requests);page.keyboard.type('u')
        expect(page.locator('.jp-GhostText[data-provided-by=flowtype]').first).to_be_visible(timeout=15000)
        assert len(requests)-start==1
        context_sent=json.loads(requests[-1]['messages'][1]['content'])
        assert context_sent['BEFORE_CURSOR'].endswith('colu') and context_sent['AFTER_CURSOR']=='ame'
        if touch:page.locator('.ft-cursor-cue button',has_text='Accept').click()
        else:page.keyboard.press('Alt+Enter')
        assert source()=='result = column_name'
        # A broken result must not remain available for acceptance.
        response_text[0]='sum(';prepare('broken =');start=len(requests);page.keyboard.type(' ')
        page.wait_for_timeout(800)
        assert len(requests)-start==1
        expect(page.locator('.jp-GhostText')).to_have_count(0)
        expect(page.locator('.ft-inline-edit')).to_be_hidden()
        assert source()=='broken = '
        # Escape must cancel the blank-line debounce before it sends a request.
        prepare('def cancelled(values):\n   ');start=len(requests);page.keyboard.type(' ');page.keyboard.press('Escape');page.wait_for_timeout(400)
        assert len(requests)==start
        # A complete function uses the existing preview and explicit Apply.
        response_text[0]='    total = sum(values)\n    return total'
        prefix='def total(values):\n   ';prepare(prefix);start=len(requests)
        other_start=page.evaluate('otherInlineCalls')
        if touch:page.keyboard.insert_text(' ')
        else:page.keyboard.type(' ')
        before=prefix+' '
        ghost=page.locator('.ft-blank-line-ghost')
        expect(ghost).to_contain_text('return total',timeout=15000)
        assert source()==before
        assert len(requests)-start==1
        assert page.evaluate('otherInlineCalls')==other_start
        page.keyboard.press('ArrowLeft')
        expect(ghost).to_have_count(0)
        assert source()==before
        prepare(prefix);page.keyboard.type(' ')
        expect(ghost).to_contain_text('return total',timeout=15000)
        if touch:page.locator('.ft-cursor-cue button',has_text='Accept').click()
        else:page.keyboard.press('Alt+Enter')
        assert source()==before+'total = sum(values)\n    return total'
        page.keyboard.press('Control+z')
        assert source()==before,(touch,source(),before,errors)
        # Replace indentation on both sides of the caret, including a dedent to column zero.
        for original,replacement in [('        ','    return 42'),('  ','        return 42'),('    ','result = 42')]:
            head='def compute():\n    if True:\n        pass\n'
            tail='\n# Keep this next line.'
            before=head+original+tail
            response_text[0]=replacement
            prepare(before,len(head)+1)
            page.evaluate("()=>jupyterapp.commands.execute('inline-completer:invoke')")
            expect(ghost).to_have_text(replacement,timeout=15000)
            assert source()==before
            if touch:page.locator('.ft-cursor-cue button',has_text='Accept').click()
            else:page.keyboard.press('Alt+Enter')
            assert source()==head+replacement+tail,(touch,source())
            page.keyboard.press('Control+z')
            assert source()==before
        prepare('def identity(value):');response_text[0]='    return value'
        page.evaluate("()=>jupyterapp.commands.execute('inline-completer:invoke')")
        native=page.locator('.jp-GhostText[data-provided-by=flowtype]').first
        expect(native).to_be_visible(timeout=15000)
        assert source()=='def identity(value):'
        if touch:page.locator('.ft-cursor-cue button',has_text='Accept').click()
        else:page.keyboard.press('Alt+Enter')
        assert source()=='def identity(value):\n    return value'
        # Markdown takes absolute indentation too; a line with existing text is insertion-only.
        page.evaluate("()=>jupyterapp.commands.execute('notebook:change-cell-to-markdown')")
        # The shared model may update before the replacement Markdown view mounts.
        prefix='## Checklist\nRun these checks in order: schema, nulls, duplicates.\n\n- Check schema.'
        suffix='\n- Check duplicates.'
        prepare(prefix[:-1]+suffix)
        page.wait_for_function("s=>panel.content.activeCell.editor.editor.state.doc.toString()===s",arg=prefix[:-1]+suffix)
        page.evaluate("pos=>{const e=panel.content.activeCell.editor;e.focus();e.setCursorPosition(e.getPositionAt(pos));}",len(prefix)-1)
        page.wait_for_timeout(200)
        def caret():return page.evaluate('()=>{const e=panel.content.activeCell.editor;return e.getOffsetAt(e.getCursorPosition())}')
        assert caret()==len(prefix)-1
        response_text[0]='- Check nulls.';page.keyboard.type('.')
        expect(native).to_be_visible(timeout=15000)
        prompt=json.loads(requests[-1]['messages'][1]['content'])
        assert prompt['BEFORE_CURSOR']==prefix and prompt['AFTER_CURSOR']==suffix
        assert caret()==len(prefix)
        page.keyboard.press('ArrowLeft')
        expect(native).to_have_count(0)
        assert source()==prefix+suffix
        page.keyboard.press('ArrowRight')
        page.evaluate("()=>jupyterapp.commands.execute('inline-completer:invoke')")
        expect(native).to_be_visible(timeout=15000)
        assert caret()==len(prefix)
        if touch:page.locator('.ft-cursor-cue button',has_text='Accept').click()
        else:page.keyboard.press('Alt+Enter')
        assert source()==prefix+'\n- Check nulls.'+suffix
        head='- Parent item\n';tail='\n- Next item'
        original=head+'\t\t'+tail
        prepare(original,len(head)+1);response_text[0]='  - Child item'
        page.evaluate("()=>jupyterapp.commands.execute('inline-completer:invoke')")
        expect(ghost).to_contain_text('Child item',timeout=15000)
        assert source()==original
        if touch:page.locator('.ft-cursor-cue button',has_text='Accept').click()
        else:page.keyboard.press('Alt+Enter')
        assert source()==head+'  - Child item'+tail
        prepare('  existing paragraph',1);response_text[0]='new'
        page.evaluate("()=>jupyterapp.commands.execute('inline-completer:invoke')")
        expect(page.locator('.jp-GhostText[data-provided-by=flowtype]').first).to_be_visible(timeout=15000)
        if touch:page.locator('.ft-cursor-cue button',has_text='Accept').click()
        else:page.keyboard.press('Alt+Enter')
        assert source()==' new existing paragraph'
        prepare('- East\n- West',len('- East'));response_text[0]='\n- North'
        page.evaluate("()=>jupyterapp.commands.execute('inline-completer:invoke')")
        expect(native).to_be_visible(timeout=15000)
        assert source()=='- East\n- West'
        if touch:page.locator('.ft-cursor-cue button',has_text='Accept').click()
        else:page.keyboard.press('Alt+Enter')
        assert source()=='- East\n- North\n- West'
        field='The vendor has not provided the production endpoint.\n\nProduction URL: '
        prepare(field);response_text[0]='Empty text: the production endpoint is explicitly unknown.'
        start=len(requests)
        page.evaluate("()=>jupyterapp.commands.execute('inline-completer:invoke')")
        expect(page.locator('.ft-cursor-cue[data-phase=empty]')).to_be_visible(timeout=15000)
        expect(native).to_have_count(0)
        assert len(requests)==start and source()==field
        assert not page.evaluate('window.ranCell')
        assert not errors,errors
        context.close()
    browser.close()
print('PASS: production provider, typing-pause trigger, one request, stable desktop/touch ghosts, syntax rejection, multiline fitting, provider isolation, explicit acceptance and Undo; no kernel execution or page errors')
