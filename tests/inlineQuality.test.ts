import {describe,it,expect} from 'vitest';
import {fitInline,inlineSyntax} from '../src/completion/InlineQuality';
import {notebookCompletionRequest} from '../src/completion/NotebookCompletionRequest';
import {notebookContext} from '../src/NotebookContext';
import {notebookCompletionCases} from './fixtures/notebookCompletions';

describe('realistic notebook insertions',()=>{
  for(const fixture of notebookCompletionCases)it(fixture.id,()=>{
    const {prefix,suffix,type}=fixture,source=prefix+suffix;
    const output=fitInline(fixture.completion,type,suffix,true,prefix);
    for(const pattern of fixture.required)expect(output).toMatch(pattern);
    for(const pattern of fixture.forbidden??[])expect(output).not.toMatch(pattern);
    expect(inlineSyntax(source,prefix.length,output,type,'text/x-python').allowed).toBe(true);
    const request=notebookCompletionRequest({source,cursor:prefix.length,type,mime:type==='code'?'text/x-python':'text/markdown',before:2000,after:300,maxTokens:4096,
      context:notebookContext(fixture.cells,fixture.cells.length,8000,prefix)});
    expect(request.prefix).toBe(prefix);expect(request.suffix).toBe(suffix);
    expect(request.systemPrompt).toContain('Return only the insertion');
    expect(request.maxTokens).toBeLessThanOrEqual(4096);
    for(const cell of fixture.cells)expect(request.prompt).toContain(JSON.stringify(cell.source).slice(1,-1));
  });
});
it('rejects broken generated Python and permits source-order unknown names',()=>{
  expect(inlineSyntax('answer = ',9,'sum(values','code','text/x-python').allowed).toBe(false);
  expect(inlineSyntax('answer = ',9,'sum(values)','code','text/x-python').allowed).toBe(true);
  expect(inlineSyntax('def f():\n    ',13,'x = (\n    return x','code','text/x-python').allowed).toBe(false);
});
it('does not reject an inherited error on an unrelated line',()=>{
  const prefix='broken = )\nanswer = ';
  expect(inlineSyntax(prefix,prefix.length,'42','code','text/x-python').allowed).toBe(true);
});
it('does not pretend to check non-Python, cell magics or huge cells',()=>{
  for(const [source,mime] of [['const x = ','text/javascript'],['%%bash\necho hi','text/x-python'],['x'.repeat(128001),'text/x-python']])
    expect(inlineSyntax(source,source.length,'(','code',mime).checked).toBe(false);
});
it('fits multiline closing delimiters and exact suffix blocks without deleting word fragments',()=>{
  expect(fitInline('name.strip()\n    )','code','\n    )',true,'items = (\n    ')).toBe('name.strip()');
  expect(fitInline('preparation','markdown','ration is useful',true)).toBe('preparation');
  expect(fitInline('a\n    return cleaned\n\nprint("ready")','code','\n    return cleaned\n\nprint("ready")\n',true)).toBe('a');
});
it('never raises the configured generation cap to a provider minimum',()=>{
  const request=notebookCompletionRequest({source:'answer = ',cursor:9,type:'code',before:2000,after:300,maxTokens:80,minimumOutputTokens:1024});
  expect(request.maxTokens).toBe(80);
});

import {pythonSuiteAt,fitPythonSuite} from '../src/completion/InlineQuality';
it.each([
 ['def double(value):','    return value * 2','\n    return value * 2'],
 ['def positives(values):\n    kept = []\n    for value in values:\n        if value > 0:\n','        kept.append(value)','            kept.append(value)'],
 ['def total(values):\n    result = 0\n    for value in values:\n        result += value\n','    return result','    return result'],
 ['if ok:\n  if ready:\n','  process()','    process()'],
 ['if ready:\n\tif ok:\n','\tprocess()','\t\tprocess()'],
 ['if ready:\n','    if ok:\n        use()','    if ok:\n        use()'],
 ['data = {"key":','    42','    42'],
 ['text = """\nif ready:',' literal',' literal']
])('fits first suite statement at %j',(prefix,raw,expected)=>{
 expect(fitPythonSuite(raw,pythonSuiteAt(prefix,prefix.length,'code','text/x-python'))).toBe(expected);
});

it('places a generated checklist sibling on its own line at the exact cursor',()=>{
 const prefix='## Checklist\n- Check schema.',suffix='\n- Check duplicates.';
 expect(fitInline('- Check nulls.','markdown',suffix,true,prefix)).toBe('\n- Check nulls.');
 expect(fitInline('\n- Check nulls.','markdown',suffix,true,prefix)).toBe('\n- Check nulls.');
 expect(fitInline('with care','markdown','ing',true,'- Check nam')).toBe('with care');
});
it('hides streamed no-insertion commentary at an empty Markdown field',()=>{
 const raw='Empty text: the production endpoint is explicitly unknown.\n\n(No insertion returned.)';
 for(let i=1;i<=raw.length;i++)expect(fitInline(raw.slice(0,i),'markdown','',false,'Production URL: ')).toBe('');
 expect(fitInline(raw,'markdown','',true,'Production URL: ')).toBe('');
 const missing='The vendor has not provided the production endpoint.\n\nProduction URL: ';
 expect(fitInline('`TBD (pending vendor confirmation)`','markdown','',true,missing)).toBe('');
 expect(fitInline('https://example.org','markdown','',true,'Production URL: ')).toBe('https://example.org');
 expect(fitInline('Empty text fields','markdown','',true,'Example: ')).toBe('Empty text fields');
});

it.each([
 [' 42 ', ' ', ' 42'],
 [' 42\n', '\n# next', ' 42'],
 ['first\nsecond\n', '\n# next', 'first\nsecond'],
 [' 42\n\n', '\n# next', ' 42\n'],
 [' 42', ' ', ' 42'],
 ['\n    return 42', '\n# next', '\n    return 42']
])('fits an already-present whitespace separator for %j', (raw,suffix,expected)=>{
 for(const final of [false,true])expect(fitInline(raw,'code',suffix,final,'answer =')).toBe(expected);
});
