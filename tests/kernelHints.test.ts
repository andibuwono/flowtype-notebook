import {expect,it,vi} from 'vitest';
import {hintReceiver,kernelHints} from '../src/KernelHints';

it('looks up one simple receiver and limits Explain to discovery requests',()=>{
 expect(hintReceiver('Explain the plot','df.plot()', 'explain')).toBeUndefined();
 expect(hintReceiver('Which methods are available on df?', 'df.plot()', 'explain')).toBe('df');
 expect(hintReceiver('Change the client call', 'df.plot(); client.read()', 'edit')).toBe('client');
});
it('sends only a completion query and accepts bounded member names',async()=>{
 const requestComplete=vi.fn(async()=>({content:{status:'ok',matches:['client.read','read','_private','do()','invalid text',...Array.from({length:20},(_,i)=>'method'+i)]}}));
 const kernel={status:'idle',requestComplete} as any;
 const names=await kernelHints(kernel,'client',new AbortController().signal);
 expect(requestComplete).toHaveBeenCalledWith({code:'client.',cursor_pos:7});
 expect(names).toHaveLength(12);expect(names.slice(0,2)).toEqual(['read','method0']);
});
it('skips busy kernels and abandons a slow or cancelled lookup',async()=>{
 vi.useFakeTimers();
 try{
 const requestComplete=vi.fn(()=>new Promise(()=>{})),kernel={status:'busy',requestComplete},controller=new AbortController();
 expect(await kernelHints(kernel as any,'df',controller.signal)).toEqual([]);expect(requestComplete).not.toHaveBeenCalled();
 kernel.status='idle';const slow=kernelHints(kernel as any,'df',controller.signal);await vi.advanceTimersByTimeAsync(600);expect(await slow).toEqual([]);
 const cancelled=kernelHints(kernel as any,'df',controller.signal);controller.abort();expect(await cancelled).toEqual([]);
 }finally{vi.useRealTimers();}
});

it('ranks requested members ahead of unrelated alphabetical matches',async()=>{
 const kernel={status:'idle',requestComplete:async()=>({content:{status:'ok',matches:[...Array.from({length:16},(_,i)=>'attr'+i),'to_parquet']}})};
 expect((await kernelHints(kernel as any,'df',new AbortController().signal,'save as parquet'))[0]).toBe('to_parquet');
});

import {askPrompt,captureTargets} from '../src/notebookEdits';
import {PrivacyProvider} from '../src/privacy/PrivacyProvider';
import {PrivateTerms,PRIVACY_DEFAULTS} from '../src/privacy/PII';
it.each(['edit','explain'] as const)('includes useful kernel names in the masked %s provider payload',async purpose=>{
 const targets=captureTargets([{id:'c1',type:'code',source:'client.read()'}],[0]);
 const terms=new PrivateTerms();terms.set('internal_member');
 const prompt=askPrompt('Inspect client',targets,undefined,[],[],purpose,{kernelHints:{receiver:'client',members:['read','internal_member']}});
 const provider=new PrivacyProvider({id:'test',name:'Test',async *complete(request){
   const hints=JSON.parse(request.prompt!).readOnlyCurrentKernelMembers;
   expect(hints.receiver).toBe('client');expect(hints.members[0]).toBe('read');expect(hints.members[1]).toContain('FTPII_');
   yield 'ok';
 }},PRIVACY_DEFAULTS,terms,'');
 for await(const part of provider.complete({prefix:'',prompt}))expect(part).toBe('ok');
 expect(askPrompt('Inspect client',targets)).not.toContain('readOnlyCurrentKernelMembers');
});
