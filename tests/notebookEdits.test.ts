import {it,expect} from 'vitest';
import {captureTargets,parseEdits,replacedCell,editChangesTarget,assertTargetsCurrent,askPrompt} from '../src/notebookEdits';
const cells=[{id:'a',type:'code',source:'before rough after'},{id:'b',type:'markdown',source:'# Draft\nBody'},{id:'c',type:'code',source:'keep = True'}];
it('captures and replaces only the selected text of a cell',()=>{
 const [target]=captureTargets(cells,[0],{from:7,to:12});
 expect(target.selected).toBe('rough');
 const [edit]=parseEdits('{"edits":[{"id":"a","source":"clear"}]}',[target]);
 expect(replacedCell(target,edit)).toBe('before clear after');
 expect(askPrompt('Improve',[target])).not.toContain('keep = True');
});
it('detects no-op edits for whole cells and selections',()=>{
 const [whole]=captureTargets(cells,[0]);
 expect(editChangesTarget(whole,{id:'a',source:whole.source})).toBe(false);
 expect(editChangesTarget(whole,{id:'a',source:`${whole.source} `})).toBe(true);
 const [selection]=captureTargets(cells,[0],{from:7,to:12});
 expect(editChangesTarget(selection,{id:'a',source:'rough'})).toBe(false);
 expect(editChangesTarget(selection,{id:'a',source:'clear'})).toBe(true);
});
it('keeps multiple cells separate and accepts results by stable identity',()=>{
 const targets=captureTargets(cells,[0,1]);
 const edits=parseEdits(JSON.stringify({edits:[{id:'b',source:'# Ready'},{id:'a',source:'ready = True'}]}),targets);
 expect(edits.map(edit=>edit.id)).toEqual(['a','b']);
 expect(targets[0].selected).toBe(cells[0].source);
 expect(cells[2].source).toBe('keep = True');
});
it('rejects missing, duplicate, foreign, and truncated multi-cell responses',()=>{
 const targets=captureTargets(cells,[0,1]);
 for(const raw of ['{"edits":[','{"edits":[{"id":"a","source":"x"}]}','{"edits":[{"id":"a","source":"x"},{"id":"a","source":"y"}]}','{"edits":[{"id":"a","source":"x"},{"id":"z","source":"y"}]}'])expect(()=>parseEdits(raw,targets)).toThrow();
});
it('rejects edits after a cell changes, moves, or is deleted',()=>{
 const targets=captureTargets(cells,[0,1]);
 expect(()=>assertTargetsCurrent(targets,cells)).not.toThrow();
 expect(()=>assertTargetsCurrent(targets,[cells[1],cells[0],cells[2]])).toThrow();
 expect(()=>assertTargetsCurrent(targets,[{...cells[0],source:'updated'},cells[1],cells[2]])).toThrow();
 expect(()=>assertTargetsCurrent(targets,[cells[0]])).toThrow();
});
it('supports selections beyond the old 32k limit without truncating their Markdown view',()=>{
 const source='x'.repeat(32001),targets=captureTargets([{id:'a',type:'code',source}],[0]);
 const prompt=JSON.parse(askPrompt('Fix',targets));expect(prompt.notebookMarkdown).toContain(source);expect(prompt.response.omittedSelectedCells).toBe('unchanged');
});
it('projects streamed cell text without exposing transport JSON or incomplete escapes',async()=>{
 const {partialEdits}=await import('../src/notebookEdits');const targets=captureTargets(cells,[0,1]);
 const partial='{"edits":[{"id":"a","source":"line 1\\nline 2\\u';
 expect(partialEdits(partial,targets)).toEqual([{id:'a',source:'line 1\nline 2'}]);
 expect(()=>parseEdits(partial,targets)).toThrow();
 const complete=JSON.stringify({edits:[{id:'b',source:'# 日本語\n"quoted"'},{id:'a',source:'return x'}]});
 expect(partialEdits(complete,targets)).toEqual([{id:'a',source:'return x'},{id:'b',source:'# 日本語\n"quoted"'}]);
 expect(partialEdits('{"id":"foreign","source":"secret"}',targets)).toEqual([]);
});
it('streams either field order and ignores JSON-looking text inside a source string',async()=>{
 const {partialEdits}=await import('../src/notebookEdits'),targets=captureTargets(cells,[0,1]);
 const source='print(\'"id":"b","source":"fake"\')';
 expect(partialEdits(JSON.stringify({edits:[{source,id:'a'}]}),targets)).toEqual([{id:'a',source}]);
 expect(partialEdits('{"edits":[{"source":"still arriving',targets)).toEqual([]);
 expect(partialEdits('{"edits":[{"source":"ready","id":"a"},{"id":"b","source":"# Part',targets)).toEqual([{id:'a',source:'ready'},{id:'b',source:'# Part'}]);
});
