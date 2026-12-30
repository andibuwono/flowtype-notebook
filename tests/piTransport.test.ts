import {afterEach,it,expect,vi} from 'vitest';
import {OpenAICompatibleProvider} from '../src/providers/OpenAICompatibleProvider';
import {runPiAsk,type PiAskOptions} from '../src/PiAsk';
import {captureTargets,askPrompt} from '../src/notebookEdits';
import {notebookAskSystem} from '../src/AskPrompts';
import {OctaProvider} from '../src/providers/OctaProvider';
import {PrivacyProvider} from '../src/privacy/PrivacyProvider';
import {PRIVACY_DEFAULTS} from '../src/privacy/PII';

afterEach(()=>vi.unstubAllGlobals());
function options(contextWindow=16000,headers:Record<string,string>={}){
 const onAuthenticationError=vi.fn(),onRequest=vi.fn();
 const provider=new OpenAICompatibleProvider({id:'fixture',baseURL:'https://example.invalid/v1',apiKey:'synthetic-private-key',model:'fixture',temperature:0.2,streaming:true,headers,contextWindow,onAuthenticationError});
 const value:PiAskOptions={provider,prompt:'Explain this source.',systemPrompt:'Read only',purpose:'explain',targets:captureTargets([{id:'target',type:'code',source:'x=1'}],[0]),maxTokens:80,contextCharacters:1000,signal:new AbortController().signal,valid:()=>{},readCells:()=>[],lookupLibrary:()=>[],checkCode:async()=>({summary:'Static',warnings:[]}),onRequest,onUpdate:()=>{}};
 return {value,onAuthenticationError,onRequest};
}
it.each([[401,'authentication'],[403,'authentication'],[400,'model'],[404,'model'],[429,'rate-limit'],[503,'http']])('preserves safe HTTP %s diagnostics through the Pi SDK',async(status,kind)=>{
 const fetch=vi.fn(async()=>new Response(JSON.stringify({error:{message:'synthetic-private-key provider-private-body'}}),{status:Number(status),headers:{'content-type':'application/json'}}));vi.stubGlobal('fetch',fetch);
 const f=options();let error:unknown;try{await runPiAsk(f.value);}catch(caught){error=caught;}
 expect(error).toMatchObject({kind,status});expect((error as Error).message).not.toMatch(/synthetic-private-key|provider-private-body/);expect(fetch).toHaveBeenCalledOnce();expect(f.onRequest).toHaveBeenCalledOnce();
 if(status===401||status===403)expect(f.onAuthenticationError).toHaveBeenCalledWith(status);
});
it('removes automatic SDK headers that break gateway CORS while keeping provider headers',async()=>{
 const fetch=vi.fn(async()=>new Response(JSON.stringify({error:{message:'No access'}}),{status:401,headers:{'content-type':'application/json'}}));vi.stubGlobal('fetch',fetch);
 await expect(runPiAsk(options(16000,{'X-Provider-Route':'synthetic'}).value)).rejects.toMatchObject({kind:'authentication'});
 const sent=new Headers(fetch.mock.calls[0][1]?.headers);
 expect(sent.get('authorization')).toBe('Bearer synthetic-private-key');expect(sent.get('content-type')).toBe('application/json');expect(sent.get('x-provider-route')).toBe('synthetic');
 expect([...sent.keys()].some(name=>name.startsWith('x-stainless-')||name==='user-agent')).toBe(false);
});
it('preserves network failure without exposing the original fetch message',async()=>{
 const fetch=vi.fn(async()=>{throw new TypeError('synthetic-private-key unreachable');});vi.stubGlobal('fetch',fetch);
 await expect(runPiAsk(options().value)).rejects.toMatchObject({kind:'network',message:'Network error contacting the provider. Check connectivity and browser CORS access.'});expect(fetch).toHaveBeenCalledOnce();
});
it('reports context overflow before making an HTTP request',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 await expect(runPiAsk(options(8).value)).rejects.toMatchObject({kind:'configuration'});expect(fetch).not.toHaveBeenCalled();
});
it.each(['edit','explain'] as const)('accepts a complete textual %s response through the real SDK adapter',async purpose=>{
 const text=purpose==='edit'?JSON.stringify({edits:[{id:'target',source:'x = 2'}]}):'`x` is assigned 1.';
 const packets=[{choices:[{index:0,delta:{role:'assistant',content:text},finish_reason:null}]},{choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:8,total_tokens:18}}];
 const body=packets.map(packet=>'data: '+JSON.stringify(packet)+'\n\n').join('')+'data: [DONE]\n\n';
 const fetch=vi.fn(async()=>new Response(body,{headers:{'content-type':'text/event-stream'}}));vi.stubGlobal('fetch',fetch);
 const f=options();f.value.purpose=purpose;
 expect(await runPiAsk(f.value)).toEqual(purpose==='edit'?[{id:'target',source:'x = 2'}]:{kind:'answer',markdown:text});expect(fetch).toHaveBeenCalledOnce();
});
it('verifies real provider tool history and host results across two SDK requests',async()=>{
 const packets=(delta:unknown,finish:string)=>new Response('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:finish}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 const fetch=vi.fn().mockResolvedValueOnce(packets({role:'assistant',tool_calls:[{index:0,id:'read-1',type:'function',function:{name:'read_cells',arguments:'{"cells":[1]}'}}]},'tool_calls')).mockResolvedValueOnce(packets({role:'assistant',tool_calls:[{index:0,id:'edit-2',type:'function',function:{name:'propose_edits',arguments:'{"edits":[{"id":"target","source":"x=2"}]}'}}]},'tool_calls'));
 vi.stubGlobal('fetch',fetch);const f=options();f.value.purpose='edit';f.value.readCells=()=>[{cell:1,source:'x=1'}];
 expect(await runPiAsk(f.value)).toEqual([{id:'target',source:'x=2'}]);expect(fetch).toHaveBeenCalledTimes(2);expect(fetch.mock.calls.map(([,init])=>JSON.parse(init.body).max_tokens)).toEqual([60,15]);
 for(const [,init] of fetch.mock.calls){expect(init).toMatchObject({redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'});expect(new Headers(init.headers).get('authorization')).toBe('Bearer synthetic-private-key');}
});
it('streams draft check_code changes before checking, and forwards activity without exposing reasoning',async()=>{
 const packets=(name:string,id:string)=>new Response('data: '+JSON.stringify({choices:[{index:0,delta:{role:'assistant',reasoning_content:'private reasoning'},finish_reason:null}]})+'\n\n'+'data: '+JSON.stringify({choices:[{index:0,delta:{tool_calls:[{index:0,id,type:'function',function:{name,arguments:'{"edits":[{"id":"target","source":"x=2"}]}'}}]},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(packets('check_code','check-1')).mockResolvedValueOnce(packets('propose_edits','edit-2')));
 const f=options(),update=vi.fn(),activity=vi.fn(),progress=vi.fn();f.value.purpose='edit';f.value.onUpdate=update;f.value.onActivity=activity;f.value.onProgress=progress;
 f.value.checkCode=async()=>{expect(update).toHaveBeenCalledWith('{"edits":[{"id":"target","source":"x=2"}]}');return {summary:'Static',warnings:[]};};
 expect(await runPiAsk(f.value)).toEqual([{id:'target',source:'x=2'}]);expect(activity.mock.calls.length).toBeGreaterThan(2);expect(progress).toHaveBeenCalledWith('Check proposed code');expect(JSON.stringify(update.mock.calls)).not.toContain('private reasoning');expect(JSON.stringify(progress.mock.calls)).not.toContain('private reasoning');
});
it('runs a six-request frontend read / lookup / check / revise / propose workflow under one verified output budget',async()=>{
 const sequence=[['read_cells',{cells:[1]}],['lookup_library',{query:'transform'}],['lookup_library',{query:'validate'}],['check_code',{edits:[{id:'target',source:'x=missing'}]}],['check_code',{edits:[{id:'target',source:'x=2'}]}],['propose_edits',{edits:[{id:'target',source:'x=2'}]}]] as const;
 let turn=0;const caps:number[]=[],toolHistory:number[]=[];
 vi.stubGlobal('fetch',vi.fn(async(_url,init)=>{
  const body=JSON.parse(init.body);caps.push(body.max_tokens);toolHistory.push(body.messages.filter((row:{role:string})=>row.role==='tool').length);
  const [name,args]=sequence[turn++];
  expect(JSON.stringify(body)).not.toContain('synthetic@example.test');
  const packets=[{choices:[{index:0,delta:{role:'assistant',reasoning_content:'Review the selected source.'},finish_reason:null}]},{choices:[{index:0,delta:{tool_calls:[{index:0,id:'step-'+turn,type:'function',function:{name,arguments:JSON.stringify(args)}}]},finish_reason:'tool_calls'}]},{choices:[],usage:{prompt_tokens:30,completion_tokens:4,total_tokens:34}}];
  return new Response(packets.map(packet=>'data: '+JSON.stringify(packet)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 }));
 const f=options();f.value.prompt='Owner synthetic@example.test';f.value.provider=new PrivacyProvider(new OctaProvider({id:'octa',baseURL:'https://example.invalid/v1',apiKey:'synthetic-private-key',model:'qwen3.8-flash',headers:{},temperature:0.2,streaming:true,reasoningMode:'auto',contextWindow:32000}),PRIVACY_DEFAULTS,undefined,'synthetic-private-key');
 const checks=vi.fn(async edits=>({summary:'Static only',warnings:edits[0].source.includes('missing')?['Missing reference']:[]})),progress=vi.fn();f.value.purpose='edit';f.value.readCells=()=>[{cell:1,source:'x=1'}];f.value.lookupLibrary=()=>[{source:'def transform(x): return x'}];f.value.checkCode=checks;f.value.onProgress=progress;
 expect(await runPiAsk(f.value)).toEqual([{id:'target',source:'x=2'}]);expect(turn).toBe(6);expect(checks).toHaveBeenCalledTimes(2);expect(toolHistory).toEqual([0,1,2,3,4,5]);
 expect(caps).toEqual([60,57,54,51,48,45]);expect(caps.every((cap,index)=>cap<=80-index*4)).toBe(true);expect(progress).toHaveBeenCalledWith('Checked the code, 1 warning');expect(progress).toHaveBeenCalledWith('Request 6/10 · Waiting for the provider');
});
it.each([16,17])('enforces the sixteen-tool ceiling on a provider batch of %s calls',async count=>{
 const calls=Array.from({length:count},(_,index)=>({index,id:'read-'+index,type:'function',function:{name:'read_cells',arguments:JSON.stringify({cells:[index+1]})}}));
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('data: '+JSON.stringify({choices:[{index:0,delta:{role:'assistant',tool_calls:calls},finish_reason:'tool_calls'}],usage:{completion_tokens:4}})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})));
 const f=options(),read=vi.fn(()=>({cells:[]}));f.value.purpose='edit';f.value.readCells=read;
 await expect(runPiAsk(f.value)).rejects.toThrow(count===16?'bounded request/tool allowance':'tool count');expect(read).toHaveBeenCalledTimes(count===16?16:0);expect(f.onRequest).toHaveBeenCalledOnce();
});
it('waits for independent usage verification before returning even a valid plain final proposal',async()=>{
 const packet={choices:[{index:0,delta:{role:'assistant',content:'{"edits":[{"id":"target","source":"x=2"}]}'},finish_reason:'stop'}],usage:{completion_tokens:81}};
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('data: '+JSON.stringify(packet)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})));
 const f=options();f.value.purpose='edit';await expect(runPiAsk(f.value)).rejects.toThrow('invalid output usage');
});
it.each(['tool','plain'])('handles a large cell as Markdown and compact %s edits without echoing the cell',async protocol=>{
 const source='owner = "analyst@example.test"\nvalue = 1\n'+'# unchanged\n'.repeat(4000),selected=captureTargets([{id:'large',type:'code',source},{id:'keep',type:'markdown',source:'# Leave intact'}],[0,1]);
 const proposal={edits:[{id:'large',changes:[{find:'value = 1',replace:'value = 2'}]}]},f=options(128000),update=vi.fn();
 f.value.targets=selected;f.value.purpose='edit';f.value.systemPrompt=notebookAskSystem('edit',selected,'pi');f.value.prompt=askPrompt('Update value',selected,undefined,[],[],'edit',{language:'python',contextWindow:128000,maxTokens:80});f.value.onUpdate=update;
 f.value.provider=new PrivacyProvider(f.value.provider,PRIVACY_DEFAULTS,undefined,'synthetic-private-key');
 vi.stubGlobal('fetch',vi.fn(async(_url,init)=>{
  const body=JSON.parse(init.body),content=body.messages.find((row:{role:string})=>row.role==='user').content,prompt=JSON.parse(typeof content==='string'?content:content.map((part:{text:string})=>part.text).join(''));
  expect(prompt.format).toBe('cell-markdown-v1');expect(prompt.notebookMarkdown).toContain('```python');expect(JSON.stringify(body)).not.toContain('analyst@example.test');expect(prompt.targets[0]).not.toHaveProperty('source');
  const delta=protocol==='tool'?{role:'assistant',tool_calls:[{index:0,id:'large-call',type:'function',function:{name:'propose_edits',arguments:JSON.stringify(proposal)}}]}:{role:'assistant',content:JSON.stringify(proposal)};
  return new Response('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:protocol==='tool'?'tool_calls':'stop'}],usage:{completion_tokens:8}})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 }));
 expect(await runPiAsk(f.value)).toEqual([{id:'large',source:source.replace('value = 1','value = 2')}]);expect(selected[1].source).toBe('# Leave intact');
 expect(update).toHaveBeenCalledWith(JSON.stringify(proposal));expect(JSON.stringify(update.mock.calls)).not.toContain('# unchanged');
});
it('preserves Qwen reasoning history and PII masking/restoration through the request guard',async()=>{
 const email='analyst@example.test';let count=0;
 const fetch=vi.fn(async(_url,init)=>{
  const body=JSON.parse(init.body);expect(JSON.stringify(body.messages)).not.toContain(email);count++;
  const token=JSON.stringify(body.messages).match(/FTPII_EMAIL_[a-f0-9]{16}_\d+_END/)![0];
  const call=count===1?{index:0,id:'read-1',type:'function',function:{name:'read_cells',arguments:'{"cells":[1]}'}}:{index:0,id:'edit-2',type:'function',function:{name:'propose_edits',arguments:JSON.stringify({edits:[{id:'target',source:`owner = "${token}"`}]})}};
  const packets=[{choices:[{index:0,delta:{role:'assistant',reasoning_content:'Check the supplied context.'},finish_reason:null}]},{choices:[{index:0,delta:{tool_calls:[call]},finish_reason:'tool_calls'}]}];
  return new Response(packets.map(packet=>'data: '+JSON.stringify(packet)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 });vi.stubGlobal('fetch',fetch);
 const f=options();f.value.purpose='edit';f.value.maxTokens=1536;f.value.prompt='Use this owner: '+email;f.value.readCells=()=>[{cell:1,source:'owner = "'+email+'"'}];
 f.value.provider=new PrivacyProvider(new OctaProvider({id:'octa',baseURL:'https://example.invalid/v1',apiKey:'synthetic-private-key',model:'qwen3.8-flash',headers:{},temperature:0.2,streaming:true,reasoningMode:'auto',contextWindow:32000}),PRIVACY_DEFAULTS,undefined,'synthetic-private-key');
 expect(await runPiAsk(f.value)).toEqual([{id:'target',source:'owner = "'+email+'"'}]);expect(fetch).toHaveBeenCalledTimes(2);
});
it.each(['read_cells','check_code','unknown_tool'])('recovers from SDK %s rejection with authenticated, sanitized feedback instead of stopping request one',async invalidTool=>{
 let turn=0;const read=vi.fn(),progress=vi.fn();
 vi.stubGlobal('fetch',vi.fn(async(_url,init)=>{
  const body=JSON.parse(init.body);turn++;
  if(turn===2){
   const feedback=body.messages.find((row:{role:string})=>row.role==='tool').content;
   expect(feedback).toContain('invalid arguments');expect(feedback).toContain('1–4');
   expect(feedback).not.toContain('SENSITIVE_SCHEMA_VALUE');
  }
  const name=turn===1?invalidTool:'propose_edits',args=turn===1?(invalidTool==='read_cells'?{cells:[1,2,3,4,5],unexpected:'SENSITIVE_SCHEMA_VALUE'}:{edits:[{id:'foreign',source:'SENSITIVE_SCHEMA_VALUE'}]}):{edits:[{id:'target',source:'x=2'}]};
  return new Response('data: '+JSON.stringify({choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'schema-'+turn,type:'function',function:{name,arguments:JSON.stringify(args)}}]},finish_reason:'tool_calls'}],usage:{completion_tokens:4}})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 }));
 const f=options();f.value.purpose='edit';f.value.readCells=read;f.value.onProgress=progress;
 expect(await runPiAsk(f.value)).toEqual([{id:'target',source:'x=2'}]);expect(turn).toBe(2);expect(read).not.toHaveBeenCalled();
 expect(progress).toHaveBeenCalledWith((invalidTool==='read_cells'?'Read notebook cells':invalidTool==='check_code'?'Check proposed code':'Unknown tool')+' got input it cannot use. Asking for a correction.');
});
it('stops repeated schema failures within the existing allowance and reports only the safe tool label',async()=>{
 let turn=0;const read=vi.fn();
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('data: '+JSON.stringify({choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'invalid-'+(++turn),type:'function',function:{name:'read_cells',arguments:'{"cells":[1,2,3,4,5]}'}}]},finish_reason:'tool_calls'}],usage:{completion_tokens:4}})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}})));
 const f=options();f.value.purpose='edit';f.value.readCells=read;
 await expect(runPiAsk(f.value)).rejects.toThrow('Read notebook cells got input it cannot use.');expect(turn).toBe(2);expect(read).not.toHaveBeenCalled();
});
it('authenticates structural Pi proposals and restores PII in inserted cells without model-controlled IDs or metadata',async()=>{
 const f=options(),selected=captureTargets([{id:'target',type:'code',source:'x=1'},{id:'obsolete',type:'markdown',source:'# Old'}],[0,1]);
 f.value.targets=selected;f.value.purpose='edit';f.value.prompt='Owner analyst@example.test';f.value.provider=new PrivacyProvider(f.value.provider,PRIVACY_DEFAULTS,undefined,'synthetic-private-key');
 vi.stubGlobal('fetch',vi.fn(async(_url,init)=>{
  const body=JSON.parse(init.body),token=JSON.stringify(body.messages).match(/FTPII_EMAIL_[a-f0-9]{16}_\d+_END/)![0];
  const proposal={edits:[{id:'target',insertAfter:[{type:'markdown',source:`Owner ${token}`}]},{id:'obsolete',delete:true}]};
  return new Response('data: '+JSON.stringify({choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'structure-proposal',type:'function',function:{name:'propose_edits',arguments:JSON.stringify(proposal)}}]},finish_reason:'tool_calls'}],usage:{completion_tokens:8}})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 }));
 expect(await runPiAsk(f.value)).toEqual([{id:'target',source:'x=1',insertAfter:[{type:'markdown',source:'Owner analyst@example.test'}]},{id:'obsolete',source:'',delete:true}]);
});
