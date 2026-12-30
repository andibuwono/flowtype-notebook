import {it,expect} from 'vitest';
import {captureTargets,parseEdits,replacedCell,askPrompt,partialEdits} from '../src/notebookEdits';
import {notebookAskSystem} from '../src/AskPrompts';
import {applyExactChanges,editResponseSchema} from '../src/AskEdits';
import {lineDiff} from '../src/diff';
const longSource='value = 1\n'+'# unchanged context\n'.repeat(3000);
const targets=()=>captureTargets([{id:'large',type:'code',source:longSource},{id:'keep',type:'markdown',source:'# Keep this'}],[0,1]);
it('resolves only changed cell IDs, retaining all unmodified text and omitted cells',()=>{
 const selected=targets(),proposal=JSON.stringify({edits:[{id:'large',changes:[{find:'value = 1',replace:'value = 2'}]}]});
 const result=parseEdits(proposal,selected);expect(result).toEqual([{id:'large',source:longSource.replace('value = 1','value = 2')}]);expect(selected[0].source).toBe(longSource);expect(selected[1].source).toBe('# Keep this');
 expect(parseEdits('{"edits":[]}',selected)).toEqual([]);expect(notebookAskSystem('edit',selected)).toContain('ONLY changed');expect(editResponseSchema(selected).properties.edits.minItems).toBe(0);
});
it('applies non-overlapping anchors against the original selection rather than sequentially matching replacements',()=>{
 expect(applyExactChanges('alpha beta gamma',[{find:'gamma',replace:'last'},{find:'alpha',replace:'beta'}])).toBe('beta beta last');
 for(const changes of [[{find:'missing',replace:'x'}],[{find:'',replace:'x'}],[{find:'alpha beta',replace:'x'},{find:'beta gamma',replace:'y'}],Array.from({length:65},()=>({find:'alpha',replace:'x'}))])expect(()=>applyExactChanges('alpha beta gamma',changes)).toThrow();
 expect(()=>applyExactChanges('x x',[{find:'x',replace:'y'}])).toThrow('exactly once');
});
it('rejects foreign/duplicate IDs and mixed source/patch entries, and cannot escape a selected text range',()=>{
 const selected=targets();for(const edits of [[{id:'foreign',changes:[{find:'value = 1',replace:'x'}]}],[{id:'large',source:'x',changes:[]}],[{id:'large',source:'x'},{id:'large',source:'y'}]])expect(()=>parseEdits(JSON.stringify({edits}),selected)).toThrow();
 const source='prefix\n'+longSource+'\nsuffix',range=captureTargets([{id:'large',type:'code',source}],[0],{from:7,to:7+longSource.length});
 const [edit]=parseEdits('{"edits":[{"id":"large","changes":[{"find":"value = 1","replace":"value = 2"}]}]}',range);expect(replacedCell(range[0],edit)).toBe(source.replace('value = 1','value = 2'));
 expect(()=>parseEdits('{"edits":[{"id":"large","changes":[{"find":"prefix","replace":"wrong"}]}]}',range)).toThrow('exactly once');
});
it('streams incomplete replacement text as read-only change snippets, including escaped characters',()=>{
 const raw='{"edits":[{"id":"large","changes":[{"find":"value = 1","replace":"value = 2\\nprint(\\"hel';
 expect(partialEdits(raw,targets())[0].source).toContain('Replace with:\nvalue = 2\nprint("hel');
 expect(()=>parseEdits(raw,targets())).toThrow('Incomplete');expect(partialEdits('{"edits":[{"id":"foreign","changes":[{"find":"value","replace":"bad',targets())).toEqual([]);
});
it('uses connection context capacity instead of 32k chars and keeps a separate frontend memory limit',()=>{
 const selected=targets();expect(()=>askPrompt('Edit',selected,undefined,[],[],'edit',{contextWindow:128000,maxTokens:4096})).not.toThrow();
 expect(()=>askPrompt('Edit',selected,undefined,[],[],'edit',{contextWindow:4096,maxTokens:1024})).toThrow(/input tokens.*output tokens/);
 expect(()=>askPrompt('Edit',captureTargets([{id:'huge',type:'code',source:'x'.repeat(1000001)}],[0]))).toThrow('1,000,000');
});
it('does not require echoing a large cell in the model response',()=>{
 const source='head = 1\n'+'# preserve\n'.repeat(20000),selected=captureTargets([{id:'large',type:'code',source}],[0]);
 const [edit]=parseEdits('{"edits":[{"id":"large","changes":[{"find":"head = 1","replace":"head = 2"}]}]}',selected);expect(edit.source.length).toBeGreaterThan(128000);expect(edit.source).toBe(source.replace('head = 1','head = 2'));
});
it('keeps unchanged lines in a large diff without mislabelling the entire cell as replaced',()=>{
 const before='# before\n'.repeat(1000)+'value = 1\n'+'# after\n'.repeat(1000),after=before.replace('value = 1','value = 2');
 const diff=lineDiff(before,after);expect(diff.filter(row=>row.kind==='remove').map(row=>row.text)).toEqual(['value = 1']);expect(diff.filter(row=>row.kind==='add').map(row=>row.text)).toEqual(['value = 2']);expect(diff.filter(row=>row.kind==='same')).toHaveLength(2001);
});
