import {describe,expect,it} from 'vitest';
import {inlineCandidate} from '../src/inline';
import {notebookCompletionRequest} from '../src/completion/NotebookCompletionRequest';

const doc='def f(names):\n    """Doc."""\n';
const fit=(raw:string,{before=doc,after='\n',indent='    ',final=true,mime='text/x-python'}={})=>
  inlineCandidate({raw,type:'code',prefix:before,suffix:after,source:before+after,cursor:before.length,mime,indent},final);

describe('indentation on a blank line',()=>{
  it('restores a first line that started at the caret',()=>{
    expect(fit('total = 1\n    size = 2\n    return total')).toBe('    total = 1\n    size = 2\n    return total');
    expect(fit('cleaned = names')).toBe('    cleaned = names');
    expect(fit('if not names:\n        return 0\n    return 1')).toBe('    if not names:\n        return 0\n    return 1');
  });
  it('shifts a whole reply written relative to the caret',()=>{
    expect(fit('for name in names:\n    print(name)\nreturn names')).toBe('    for name in names:\n        print(name)\n    return names');
  });
  it('keeps complete and nested indentation',()=>{
    expect(fit('    return names')).toBe('    return names');
    expect(fit('        y = 1',{before:'if x:\n    if z:\n'})).toBe('        y = 1');
  });
  it('keeps an intentional dedent',()=>{
    expect(fit('def g():\n    return 1')).toBe('def g():\n    return 1');
    expect(fit('result = f([])',{before:'def f(names):\n    return names\n'})).toBe('result = f([])');
    expect(fit('else:\n    y = 2',{before:'if x:\n    y = 1\n'})).toBe('else:\n    y = 2');
  });
  it('continues after a deeper return that already closed its block',()=>{
    expect(fit('return 1',{before:'def f(x):\n    if x:\n        return 0\n'})).toBe('    return 1');
  });
  it('ignores a caret that is part-way through the whitespace',()=>{
    const before='def compute():\n    if True:\n        pass\n';
    expect(fit('result = 42',{before,indent:' '})).toBe('result = 42');
    expect(fit('x = 42',{before,indent:'    '})).toBe('    x = 42');
  });
  it('holds a streamed fragment that may become a dedent keyword',()=>{
    expect(fit('el',{final:false})).toBe('');expect(fit('element = 1',{final:false})).toBe('    element = 1');
  });
  it('leaves other languages and unindented lines alone',()=>{
    expect(fit('x <- 1',{mime:'text/x-r'})).toBe('x <- 1');expect(fit('y = 1',{before:'x = 1\n',indent:''})).toBe('y = 1');
  });
  it('gives the model one consistent rule',()=>{
    const ask=(blankLine:boolean)=>notebookCompletionRequest({source:doc+'\n',cursor:doc.length,type:'code',mime:'text/x-python',before:2000,after:300,maxTokens:1024,blankLine,indent:blankLine?'    ':undefined}).systemPrompt;
    expect(ask(true)).not.toContain('do not repeat indentation already before the cursor');
    expect(ask(true)).toContain('The caret was indented by "    "');
    expect(ask(false)).toContain('do not repeat indentation already before the cursor');
  });
});
