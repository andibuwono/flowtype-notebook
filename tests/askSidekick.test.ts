import {it,expect} from 'vitest';
import {refineInstruction,warningRevision} from '../src/AskSidekick';
import {notebookAskSystem} from '../src/AskPrompts';
import {askPrompt,captureTargets} from '../src/notebookEdits';
it('separates read-only explanations from writable edit requests',()=>{
 const targets=captureTargets([{id:'code',type:'code',source:'print(value)'}],[0]);
 const explain=JSON.parse(askPrompt('Explain the error',targets,undefined,[],[{cell:1,text:'NameError: value'}],'explain'));
 expect(explain.purpose).toBe('explain');expect(explain.response).not.toHaveProperty('edits');expect(explain.readOnlySelectedOutputs[0].text).toContain('NameError');
 const edit=JSON.parse(askPrompt('Fix the error',targets));expect(edit.purpose).toBe('edit');expect(edit.response.edits[0].id).toBe('code');
 expect(notebookAskSystem('explain',targets)).toContain('read-only');
});
it('constructs an explicit bounded revision with original instructions, exact targets, and diagnostics',()=>{
 const edits=[{id:'code',source:'result = missing(data)'}];
 const prompt=warningRevision('Use the existing helper',edits,['missing has no definition']);
 const payload=JSON.parse(prompt.slice(prompt.indexOf('{')));
 expect(payload.currentProposal).toEqual(edits);expect(payload.originalInstruction).toBe('Use the existing helper');expect(payload.staticWarnings).toEqual(['missing has no definition']);
 expect(edits[0].source).toBe('result = missing(data)');
});
it('rejects absent diagnostics and oversized revision context without another model call',()=>{
 expect(()=>warningRevision('Fix',[],['warning'])).toThrow();
 expect(()=>warningRevision('Fix',[{id:'code',source:'x'}],[])).toThrow();
 expect(()=>warningRevision('Fix',[{id:'code',source:'x'.repeat(33000)}],['warning'])).toThrow('too large');
});
