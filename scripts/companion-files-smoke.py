"""Review, apply and undo a synthetic extraction on the disposable serve-test fixture."""
import json
import os
from urllib.parse import quote
from uuid import uuid4
from playwright.sync_api import sync_playwright, expect

base = os.environ.get('FLOWTYPE_BASE', 'http://127.0.0.1:18889')
headers = {'Authorization': 'token ' + os.environ['FLOWTYPE_TEST_TOKEN']}
source = 'def clean(value):\n    return value.strip()\n\nclean(" test ")'
module = 'import pandas as pd\n\ndef clean(value):\n    return pd.Series([value]).str.strip()[0]\n'
replacement = 'from helpers import clean\n\nclean(" test ")'

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(args=['--no-sandbox'])
    context = browser.new_context()
    api = context.request
    catalog = base + '/api/contents/'
    for leftover in ['helpers.py', 'requirements.txt']:
        api.delete(catalog+leftover, headers=headers)
    assert api.get(catalog+'helpers.py', headers=headers).status == 404
    assert api.get(catalog+'requirements.txt', headers=headers).status == 404
    initial = '# Keep this pin\nnumpy==2.1.0\n'
    assert api.put(catalog+'requirements.txt',headers=headers,data={'type':'file','format':'text','content':initial}).ok
    settings = {'provider':'openai-compatible','baseURL':base+'/synthetic/v1','model':'synthetic',
                'askEngine':'pi','enabled':False,'streaming':True}
    assert api.put(base+'/lab/api/settings/flowtype-notebook:plugin', headers=headers, data={'raw':json.dumps(settings)}).ok
    page = context.new_page()
    def answer(route):
        prompt=json.loads(route.request.post_data_json['messages'][1]['content'])
        assert prompt['fileRequest']=={'module':'helpers.py','requirements':True}
        assert initial not in json.dumps(prompt)
        payload={'edits':[{'id':prompt['targets'][0]['id'],'source':replacement}], 'moduleSource':module,
                 'packages':[{'importName':'pandas','distribution':'pandas'}]}
        data=json.dumps({'choices':[{'delta':{'content':json.dumps(payload)}}]})
        route.fulfill(content_type='text/event-stream',body=f'data: {data}\n\ndata: [DONE]\n\n')
    page.route('**/synthetic/v1/chat/completions',answer)
    page.goto(base+'/lab/workspaces/companion-smoke-'+uuid4().hex+'?token='+quote(os.environ['FLOWTYPE_TEST_TOKEN']))
    page.wait_for_function("window.jupyterapp?.commands.hasCommand('flowtype:ask')",timeout=90000)
    page.evaluate("""async()=>{await jupyterapp.restored;window.panel=await jupyterapp.commands.execute('docmanager:open',{path:'Synthetic.ipynb',factory:'Notebook'});await panel.context.ready;await panel.revealed;}""")
    try: page.get_by_role('button', name='No Kernel', exact=True).click(timeout=2500)
    except Exception: pass
    page.keyboard.press('Escape')
    try: page.get_by_role('button',name='No',exact=True).click(timeout=1800)
    except Exception: pass
    page.evaluate("""s=>{panel.content.mode='command';panel.content.activeCellIndex=0;panel.content.deselectAll();panel.content.widgets[0].model.sharedModel.setSource(s);void jupyterapp.commands.execute('flowtype:ask');}""",source)
    prompt=page.get_by_role('textbox',name='Ask FlowType Notebook',exact=True)
    prompt.fill('Move clean into helpers.py and update requirements.txt')
    def generate():
        for popup in page.get_by_role('dialog').all():
            for label in ['No','No Kernel','Cancel','Dismiss']:
                button=popup.get_by_role('button',name=label,exact=True)
                if button.count() and button.is_visible():
                    button.click();break
        page.locator('.ft-managed-generate').click()
        dialog=page.locator('.ft-companion-review')
        expect(dialog).to_be_visible(timeout=20000)
        for title in ['helpers.py','requirements.txt','Cell 1 · Synthetic.ipynb']:
            expect(dialog.get_by_text(title,exact=True)).to_be_visible()
        assert api.get(catalog+'helpers.py',headers=headers).status==404
        assert page.evaluate('panel.content.widgets[0].model.sharedModel.getSource()')==source
        return dialog
    def review_in_editor(title, virtual=False):
        companion = page.locator('.ft-companion-review')
        row = companion.locator('.comprow').filter(has_text=title)
        row.get_by_role('button', name='Open', exact=True).click()
        if virtual:
            review = page.locator('.ft-companion-file-view .ft-companion-file-review')
        else:
            review = page.locator('.jp-FileEditor .ft-companion-file-review')
        expect(review).to_be_visible(timeout=10000)
        path = 'helpers.py' if virtual else 'requirements.txt'
        panel = review.locator('.ft-companion-file-panel')
        expect(panel.locator('.ft-head')).to_contain_text('Line')
        expect(panel.locator('.ft-changeinfo')).to_contain_text(path.split('/')[-1] if virtual else 'Line')
        expect(panel.locator('.ft-changeinfo .ft-diffstat')).to_be_visible()
        expect(review.locator('.ft-hunkbar')).to_have_count(0)
        expect(panel.get_by_role('button', name='Back to review', exact=True)).to_be_visible()
        expect(panel.get_by_role('button', name='Discard change', exact=True)).to_be_visible()
        expect(panel.get_by_role('button', name='Apply change', exact=True)).to_be_visible()
        if virtual:
            assert api.get(catalog+'helpers.py', headers=headers).status == 404
        else:
            assert review.evaluate("node=>!!node.closest('.jp-FileEditor')")
        return review

    def back_to_review(review):
        review.get_by_role('button', name='Back to review', exact=True).click()
        expect(review).to_have_count(0)
        expect(page.locator('.ft-companion-review')).to_be_visible()
        assert page.evaluate("()=>panel.node.getBoundingClientRect().width>0")

    # Main card summary: open existing and new companion files, then return to the card.
    first = generate()
    back_to_review(review_in_editor('requirements.txt'))
    back_to_review(review_in_editor('helpers.py', virtual=True))
    assert api.get(catalog+'requirements.txt', headers=headers).json()['content'] == initial
    assert api.get(catalog+'helpers.py', headers=headers).status == 404
    first.get_by_role('button', name='Discard all').click()

    # File review Discard change uses the same atomic discard flow.
    second = generate()
    review = review_in_editor('helpers.py', virtual=True)
    review.get_by_role('button', name='Discard change', exact=True).click()
    expect(page.locator('.ft-companion-file-review')).to_have_count(0)
    assert api.get(catalog+'helpers.py', headers=headers).status == 404
    assert page.evaluate('panel.content.widgets[0].model.sharedModel.getSource()') == source

    # Main card Apply all and undo apply the cell and both files together.
    third = generate()
    third.get_by_role('button', name='Apply all', exact=True).click()
    page.wait_for_function('s=>panel.content.widgets[0].model.sharedModel.getSource()===s',arg=replacement)
    assert api.get(catalog+'helpers.py',headers=headers).json()['content']==module
    assert api.get(catalog+'requirements.txt',headers=headers).json()['content']==initial+'pandas\n'
    expect(page.locator('.ft-managed-bar')).to_have_count(0, timeout=10000)
    page.evaluate("()=>jupyterapp.commands.execute('flowtype:undo-ask')")
    assert page.evaluate('panel.content.widgets[0].model.sharedModel.getSource()')==source
    assert api.get(catalog+'helpers.py',headers=headers).status==404
    assert api.get(catalog+'requirements.txt',headers=headers).json()['content']==initial

    # Reopen Ask after applied cards close, then apply from the file review.
    page.evaluate("""()=>{panel.content.mode='command';panel.content.activeCellIndex=0;panel.content.deselectAll();void jupyterapp.commands.execute('flowtype:ask');}""")
    reopened=page.get_by_role('textbox',name='Ask FlowType Notebook',exact=True)
    expect(reopened).to_be_visible(timeout=10000)
    reopened.fill('Move clean into helpers.py and update requirements.txt')
    fourth = generate()
    review = review_in_editor('requirements.txt')
    review.get_by_role('button', name='Apply change', exact=True).click()
    page.wait_for_function('s=>panel.content.widgets[0].model.sharedModel.getSource()===s',arg=replacement)
    assert api.get(catalog+'helpers.py',headers=headers).json()['content']==module
    assert api.get(catalog+'requirements.txt',headers=headers).json()['content']==initial+'pandas\n'
    expect(page.locator('.ft-companion-file-review')).to_have_count(0)
    page.evaluate("()=>jupyterapp.commands.execute('flowtype:undo-ask')")
    assert page.evaluate('panel.content.widgets[0].model.sharedModel.getSource()')==source
    assert api.get(catalog+'helpers.py',headers=headers).status==404
    assert api.get(catalog+'requirements.txt',headers=headers).json()['content']==initial
    browser.close()
    print('PASS: reviewed companion files in place, returned to the card, discarded, applied and undid module, requirements and cell changes.')
