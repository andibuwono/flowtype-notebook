import {it,expect} from 'vitest';
import {FILE_SCOPES,fileAskPrompt,fileAskSystem,notebookAskSystem} from '../src/AskPrompts';
import {refineInstruction} from '../src/AskSidekick';
import {fileContext} from '../src/FileContext';
import {askPrompt,captureTargets,parseEdits,partialEdits} from '../src/notebookEdits';
const cells=[{id:'a',type:'code',source:'x = 1'},{id:'b',type:'code',source:'y = x\nz = y'}];
const both=()=>captureTargets(cells,[0,1]),one=()=>captureTargets(cells,[1]);
const parse=(edits:unknown,targets=both())=>parseEdits(JSON.stringify({edits}),targets);
it('gives Direct a JSON reply and Pi a tool, never both',()=>{
 const direct=notebookAskSystem('edit',both(),'direct'),pi=notebookAskSystem('edit',both(),'pi');
 expect(direct).toContain('one JSON object');expect(direct).not.toContain('propose_edits');
 expect(pi).toContain('propose_edits');expect(pi).not.toContain('one JSON object');
});
it('leaves a selected cell alone when the reply leaves it out',()=>{
 expect(parse([{id:'a',source:'x = 2'}])).toEqual([{id:'a',source:'x = 2'}]);expect(parse([])).toEqual([]);
});
it('ignores empty insert lists and notes on new cells, and still rejects unknown fields',()=>{
 expect(parse([{id:'b',source:'y = x',insertAfter:[{type:'code',source:'z = y',insertAfter:[],note:'Moved'}],insertBefore:[]}],one())).toEqual([{id:'b',source:'y = x',insertAfter:[{type:'code',source:'z = y'}]}]);
 expect(()=>parse([{id:'b',insertAfter:[{type:'code',source:'z',id:'mine'}]}],one())).toThrow();
});
it('joins two entries for one cell only when they do not compete',()=>{
 const after=[{type:'code',source:'z'}];
 expect(parse([{id:'b',source:'y'},{insertAfter:after}],one())).toEqual([{id:'b',source:'y',insertAfter:after}]);
 expect(parse([{id:'b',source:'y'},{id:'b',source:'y',insertAfter:after}],one())).toEqual([{id:'b',source:'y',insertAfter:after}]);
 expect(()=>parse([{id:'b',source:'y'},{id:'b',source:'other',insertAfter:after}],one())).toThrow();
 expect(()=>parse([{id:'a',source:'y'},{source:'z'}])).toThrow();
});
it('keeps a short note, drops an added final newline and strips copied cell markers',()=>{
 expect(parse([{id:'a',source:'x = 1\n',note:' Same\n text '}])).toEqual([{id:'a',source:'x = 1',note:'Same text'}]);
 expect(parse([{id:'a',source:'<!-- flowtype-cell v {"id":"a"} -->\nx = 2\n<!-- end-flowtype-cell v -->'}])[0].source).toBe('x = 2');
 const selection=captureTargets(cells,[1],{from:0,to:5});expect(parse([{id:'b',source:'y = 2\n'}],selection)[0].source).toBe('y = 2\n');
});
it('streams every cell when notes sit between them',()=>{
 expect(partialEdits('{"edits":[{"id":"a","source":"x = 2","note":"Why"},{"id":"b","source":"y =',both())).toEqual([{id:'a',source:'x = 2'},{id:'b',source:'y ='}]);
});
it('sends the proposal under review when refining, and only changed lines for a long cell',()=>{
 const text=refineInstruction('Earlier','Now',[{original:'x = 1',edit:{id:'a',source:'x = 2',note:'private to the review'}}]);
 expect(text).toContain('"source":"x = 2"');expect(text).not.toContain('private to the review');
 const long='keep\n'.repeat(3000),large=refineInstruction('Earlier','Now',[{original:long+'old',edit:{id:'a',source:long+'new'}}]);
 expect(large).toContain('["- old","+ new"]');expect(large.length).toBeLessThan(1500);
});
it('labels later cells and adds the rest of a cell only when it is allowed',()=>{
 const context={activeCell:1,definitions:[],cells:[{cell:2,type:'code',source:'LIMIT = 1',truncated:false}]};
 expect(JSON.parse(askPrompt('Go',captureTargets(cells,[0]),context)).notebookMarkdown).toContain('Cell 2 · code · for reference · runs after the selection');
 expect(askPrompt('Go',captureTargets(cells,[1],{from:0,to:5}))).not.toContain('z = y');
});
const FILE='import os\nLIMIT = 5\n'+'# filler\n'.repeat(200)+'def pick():\n    pass\n'+'# more\n'.repeat(200)+'def last():\n    pass\n',from=FILE.indexOf('def pick'),to=from+'def pick():\n    pass'.length;
it('sends no other file text unless the person chooses it',()=>{
 expect(FILE_SCOPES[0]).toEqual(['off','Selected lines only']);
 expect(fileContext(FILE,from,to,'off',100000)).toBeUndefined();
 const value=JSON.parse(fileAskPrompt({purpose:'edit',instruction:'Go',language:'text/x-python',selectedText:'pass',fileContext:undefined}));
 expect(value).toEqual({purpose:'edit',instruction:'Go',language:'text/x-python',selectedText:'pass'});
});
it('follows the chosen file scope and stays within the budget',()=>{
 expect(fileContext(FILE,from,to,'whole',100000)).toEqual({before:FILE.slice(0,from),after:FILE.slice(to),limited:false});
 expect(fileContext(FILE,from,to,'previous',100000)?.after).toBe('');
 expect(fileContext(FILE,from,to,'surrounding',100000)?.before).not.toContain('LIMIT');
 const tight=fileContext(FILE,from,to,'whole',400)!;
 expect(tight.limited).toBe(true);expect(tight.outline).toEqual(['import os','LIMIT = 5','def last():']);
 expect(tight.before.length+tight.after.length+tight.outline!.join('').length).toBeLessThanOrEqual(400);
});
it('tells the file model what it cannot see',()=>{
 expect(fileAskSystem('explain',false)).toContain('Never assume a value');expect(fileAskSystem('edit',false)).toContain('"replacement"');
});
