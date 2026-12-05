import {it,expect,vi} from 'vitest';
import {AssistantMessageEventStream} from '@earendil-works/pi-ai';
import type {AssistantMessage} from '@earendil-works/pi-ai';
import {runPiAsk,type PiAskOptions} from '../src/PiAsk';
import type {AgentConnection,CompletionProvider} from '../src/providers/types';
import {captureTargets} from '../src/notebookEdits';
function fixture(mode:'skill'|'success'|'loop'|'invalid'|'cancel'|'explain'|'plain'|'truncated'|'plainTerminal'|'json'|'jsonInvalid'|'jsonTruncated'){
 let count=0;const allowances:number[]=[];const closed=vi.fn(),requests=vi.fn(),read=vi.fn(()=>({cells:[{cell:1,source:'SEED = 42'}]})),record=vi.fn();
 const model:AgentConnection['model']={id:'fixture',name:'Fixture',api:'openai-completions',provider:'fixture',baseUrl:'http://localhost',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:16000,maxTokens:80};
 const tools:string[][]=[];
 const connection:AgentConnection={model,close:closed,record,restore:value=>value,restoreValue:value=>value,streamFn:(_model,context,options)=>{
  tools.push(context.messages.flatMap(message=>message.role==='system'?(message.toolsAdded??[]).map(tool=>tool.name):[]));
  allowances.push(options!.maxTokens!);const stream=new AssistantMessageEventStream();count++;
  const name=mode==='skill'&&count===1?'read_skill':mode==='explain'?'finish_answer':mode==='loop'||count===1?'read_cells':'propose_edits';
  const args=name==='read_skill'?{id:1}:name==='finish_answer'?{answer:'Reuses SEED from the earlier cell.'}:name==='read_cells'?{cells:[1]}:{edits:[{id:mode==='invalid'?'foreign':'target',source:'result = SEED'}]};
  const message:AssistantMessage={role:'assistant',content:[{type:'toolCall',id:'call-'+count,name,arguments:args}],api:'openai-completions',provider:'fixture',model:'fixture',usage:{input:10,output:5,cacheRead:0,cacheWrite:0,totalTokens:15,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'toolUse',timestamp:Date.now()};
  const textMode=['plain','plainTerminal','truncated','json','jsonInvalid','jsonTruncated'].includes(mode);
  const text=mode.startsWith('json')?JSON.stringify({edits:[{id:mode==='jsonInvalid'?'foreign':'target',source:'result = SEED'}]}):'Reuses SEED.';
  if(textMode){message.content=[{type:'text',text}];message.stopReason=mode==='truncated'||mode==='jsonTruncated'?'length':'stop';}
  const finish=()=>{stream.push({type:'start',partial:message});if(textMode && mode!=='plainTerminal')stream.push({type:'text_delta',contentIndex:0,delta:text,partial:message});stream.push({type:'done',reason:message.stopReason as 'toolUse',message});stream.end(message);};
  if(mode==='cancel')options?.signal?.addEventListener('abort',()=>{message.stopReason='aborted';stream.push({type:'error',reason:'aborted',error:message});stream.end(message);},{once:true});else queueMicrotask(finish);
  return stream;
 }};
 const provider:CompletionProvider={id:'fixture',name:'fixture',async *complete(){},agentBridge:async()=>connection};
 const abort=new AbortController();
 const options:PiAskOptions={provider,prompt:'Use SEED',systemPrompt:'Preview only',purpose:'edit',targets:captureTargets([{id:'target',type:'code',source:'result = 0'}],[0]),maxTokens:80,contextCharacters:1000,signal:abort.signal,valid:()=>{},readCells:read,lookupLibrary:()=>[],checkCode:async()=>({summary:'Static',warnings:[]}),onRequest:requests,onUpdate:()=>{}};
 return {options,connection,closed,record,requests,allowances,abort,read,tools};
}
it('reads scoped context, returns a preview only, records usage, and shares the generation cap',async()=>{
 const f=fixture('success');expect(await runPiAsk(f.options)).toEqual([{id:'target',source:'result = SEED'}]);expect(f.requests).toHaveBeenCalledTimes(2);expect(f.read).toHaveBeenCalledWith([1],1000);expect(f.allowances).toEqual([60,56]);expect(f.allowances.every((cap,index)=>cap<=80-index*5)).toBe(true);expect(f.record).toHaveBeenCalledTimes(2);expect(f.closed).toHaveBeenCalledOnce();
});
it('stops repeated context requests before exhausting the agent allowance',async()=>{
 const f=fixture('loop');await expect(runPiAsk(f.options)).rejects.toThrow('repeated an action');expect(f.requests).toHaveBeenCalledTimes(3);expect(f.read).toHaveBeenCalledOnce();expect(f.closed).toHaveBeenCalledOnce();
});
it('rejects foreign edit targets without applying anything',async()=>{
 const f=fixture('invalid');await expect(runPiAsk(f.options)).rejects.toThrow();expect(f.closed).toHaveBeenCalledOnce();
});
it('cancels streaming and closes the request privacy map',async()=>{
 const f=fixture('cancel'),pending=runPiAsk(f.options);await new Promise(resolve=>setTimeout(resolve,10));f.abort.abort();await expect(pending).rejects.toMatchObject({name:'AbortError'});expect(f.requests).toHaveBeenCalledTimes(1);expect(f.closed).toHaveBeenCalledOnce();
});
it('rejects stale context before another request',async()=>{
 const f=fixture('success');let checks=0;f.options.valid=()=>{if(++checks>2)throw new Error('Changed source');};await expect(runPiAsk(f.options)).rejects.toThrow();expect(f.requests.mock.calls.length).toBeLessThanOrEqual(1);
});
it('gives read-only Explain the full cap in one request without edit or retrieval tools',async()=>{
 const f=fixture('explain');f.options.purpose='explain';
 expect(await runPiAsk(f.options)).toEqual({kind:'answer',markdown:'Reuses SEED from the earlier cell.'});
 expect(f.allowances).toEqual([80]);expect(f.requests).toHaveBeenCalledOnce();expect(f.tools).toEqual([['finish_answer']]);expect(f.read).not.toHaveBeenCalled();expect(f.closed).toHaveBeenCalledOnce();
});
it('accepts a complete plain Explain answer but rejects a truncated one',async()=>{
 const f=fixture('plain');f.options.purpose='explain';expect(await runPiAsk(f.options)).toEqual({kind:'answer',markdown:'Reuses SEED.'});
 const truncated=fixture('truncated');truncated.options.purpose='explain';await expect(runPiAsk(truncated.options)).rejects.toThrow('output token limit');expect(truncated.requests).toHaveBeenCalledOnce();
});

it('accepts a complete final edits JSON response from Pi without a tool call',async()=>{
 const f=fixture('json'),update=vi.fn();f.options.onUpdate=update;expect(await runPiAsk(f.options)).toEqual([{id:'target',source:'result = SEED'}]);expect(update).toHaveBeenCalledWith(JSON.stringify({edits:[{id:'target',source:'result = SEED'}]}));expect(f.requests).toHaveBeenCalledOnce();expect(f.read).not.toHaveBeenCalled();expect(f.closed).toHaveBeenCalledOnce();
});
it('uses final message content when an Explain stream omits text deltas',async()=>{
 const f=fixture('plainTerminal');f.options.purpose='explain';expect(await runPiAsk(f.options)).toEqual({kind:'answer',markdown:'Reuses SEED.'});expect(f.requests).toHaveBeenCalledOnce();
});
it('restores streamed source before encoding preview JSON, including quotes and newlines',async()=>{
 const f=fixture('json'),update=vi.fn();f.options.onUpdate=update;
 f.connection.restore=()=>{throw new Error('Raw JSON must not use plain-text restoration');};
 f.connection.restoreValue=value=>JSON.parse(JSON.stringify(value).replace('result = SEED','result = \\"private\\"\\nnext = 1'));
 const result=await runPiAsk(f.options);expect(result).toEqual([{id:'target',source:'result = "private"\nnext = 1'}]);
 expect(JSON.parse(update.mock.calls[0][0])).toEqual({edits:result});
});
it('rejects complete-looking JSON on truncation and foreign IDs in plain results',async()=>{
 const truncated=fixture('jsonTruncated');await expect(runPiAsk(truncated.options)).rejects.toThrow('output token limit');
 const invalid=fixture('jsonInvalid');await expect(runPiAsk(invalid.options)).rejects.toThrow('invalid edit JSON');expect(invalid.requests).toHaveBeenCalledOnce();
});
it('does not turn an unstructured Ask answer into a replacement',async()=>{
 const f=fixture('plain');await expect(runPiAsk(f.options)).rejects.toThrow('invalid edit JSON');expect(f.closed).toHaveBeenCalledOnce();
});
it('reports unsupported static checks without claiming zero warnings means a check passed',async()=>{
 const f=fixture('success'),progress=vi.fn();f.options.checkCode=async()=>({summary:'Code check unavailable for this language · not executed',warnings:[]});f.options.onProgress=progress;
 await runPiAsk(f.options);expect(progress).toHaveBeenCalledWith('Static check unavailable for this language');expect(progress).not.toHaveBeenCalledWith('Static check · 0 warnings');
});

it('lets Pi load a saved skill within its existing task budget',async()=>{
 const f=fixture('skill'),progress=vi.fn(),recordResult=vi.fn();
 f.connection.recordToolResult=recordResult;
 f.options.skills=[{name:'Quality',instructions:'Check for missing values.'}];
 f.options.onProgress=progress;
 expect(await runPiAsk(f.options)).toEqual([{id:'target',source:'result = SEED'}]);
 expect(progress).toHaveBeenCalledWith('Loaded skill · Quality');
 expect(JSON.stringify(recordResult.mock.calls[0])).toContain('Check for missing values.');
 expect(f.requests).toHaveBeenCalledTimes(2);
});
