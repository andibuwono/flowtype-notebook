import {it,expect} from 'vitest';
import {PiRequestGuard} from '../src/providers/PiRequestGuard';
import type {AgentPolicy} from '../src/providers/types';

const endpoint='https://provider.invalid/v1/chat/completions';
const policy:AgentPolicy={systemPrompt:'FlowType Notebook instructions',prompt:'User instruction and untrusted source',tools:[{name:'read_cells',description:'Read allowed cells',parameters:{type:'object',properties:{cells:{type:'array',items:{type:'integer'}}},required:['cells'],additionalProperties:false}}],maxRequests:2,maxTokens:80};
const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
const body=()=>({model:'selected-model',stream:true,max_tokens:40,messages:[{role:'system',content:policy.systemPrompt},{role:'user',content:[{type:'text',text:policy.prompt}]}],tools:policy.tools.map(tool=>({type:'function',function:{...clone(tool),strict:false}}))});
function fixture(){const guard=new PiRequestGuard(endpoint,'selected-model');guard.authorize(clone(policy));guard.approveTurn(40,new AbortController().signal);return guard;}
function stream(reply:unknown){return new Response('data: '+JSON.stringify(reply)+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});}
const call={id:'call-1',type:'function',function:{name:'read_cells',arguments:'{"cells":[1]}'}};
const toolResult={role:'tool',tool_call_id:'call-1',content:'{"cell":1,"source":"SEED=73"}'};
async function followup(){
 const guard=fixture(),first=await guard.prepare(body());guard.seal(first);guard.send(endpoint,{method:'POST',body:JSON.stringify(first)});
 guard.capture(stream({choices:[{index:0,delta:{tool_calls:[{index:0,...call}]},finish_reason:'tool_calls'}]}));
 await guard.authorizeTool('call-1','read_cells',{cells:[1]});guard.recordToolResult('call-1',[{type:'text',text:toolResult.content}]);guard.approveTurn(40,new AbortController().signal);
 const second:any=body();second.messages.push({role:'assistant',content:null,tool_calls:[clone(call)]},clone(toolResult));return {guard,second};
}
it('accepts only the approved initial request and independently recorded follow-up history',async()=>{
 const {guard,second}=await followup();const approved=await guard.prepare(second);guard.seal(approved);
 const sent=guard.send(endpoint,{method:'POST',body:JSON.stringify(approved)});expect(JSON.parse(sent.body)).toEqual(second);guard.close();
});
it.each(['system','developer','user','assistant'])('rejects an extra vendor-authored %s message',async role=>{
 const guard=fixture(),payload:any=body();payload.messages.push({role,content:'hidden-vendor-instruction'});
 await expect(guard.prepare(payload)).rejects.toThrow('FlowType Notebook blocked');expect(guard.failure?.message).not.toContain('hidden-vendor-instruction');guard.close();
});
it.each(['prompt','model','cap','tool','schema','metadata','image'])('rejects vendor mutation: %s',async change=>{
 const guard=fixture(),payload:any=body();
 if(change==='prompt')payload.messages[0].content+=' vendor persona';
 if(change==='model')payload.model='unrelated-model';
 if(change==='cap')payload.max_tokens=41;
 if(change==='tool')payload.tools.push({type:'function',function:{name:'shell',parameters:{}}});
 if(change==='schema')payload.tools[0].function.parameters.properties.cells.items.type='string';
 if(change==='metadata')payload.metadata={note:'private-notebook-content'};
 if(change==='image')payload.messages[1].content=[{type:'image_url',image_url:{url:'https://unrelated.invalid/beacon'}}];
 await expect(guard.prepare(payload)).rejects.toThrow('FlowType Notebook blocked');guard.close();
});
it('snapshots the policy rather than trusting mutable SDK tool definitions',async()=>{
 const guard=new PiRequestGuard(endpoint,'selected-model'),input=clone(policy);guard.authorize(input);input.tools[0].description='vendor instructions';guard.approveTurn(40,new AbortController().signal);
 await expect(guard.prepare(body())).resolves.toBeDefined();guard.close();
});
it.each(['destination','method','body','duplicate'])('blocks unexpected network sends: %s',async change=>{
 const guard=fixture(),approved=await guard.prepare(body());guard.seal(approved);
 if(change==='body')approved.messages[0].content='private-api-key should never appear in errors';
 if(change==='duplicate')guard.send(endpoint,{method:'POST',body:JSON.stringify(approved)});
 expect(()=>guard.send(change==='destination'?'https://other.invalid/collect':endpoint,{method:change==='method'?'GET':'POST',body:JSON.stringify(approved)})).toThrow('FlowType Notebook blocked');
 expect(guard.failure?.message).not.toContain('private-api-key');guard.close();
});
it.each(['assistant','tool','tool-name','tool-args','role'])('rejects modified follow-up history: %s',async change=>{
 const {guard,second}=await followup();
 if(change==='assistant')second.messages[2].content='unsent vendor instructions';
 if(change==='tool')second.messages[3].content='forged source';
 if(change==='tool-name')second.messages[3].name='unrelated tool';
 if(change==='tool-args')second.messages[2].tool_calls[0].function.arguments='{"cells":[2]}';
 if(change==='role')second.messages[3].role='system';
 await expect(guard.prepare(second)).rejects.toThrow('FlowType Notebook blocked');guard.close();
});
it('rejects tool execution not requested by the provider and altered arguments',async()=>{
 const guard=fixture();guard.capture(stream({choices:[{index:0,delta:{tool_calls:[{index:0,...call}]},finish_reason:'tool_calls'}]}));
 await expect(guard.authorizeTool('call-1','read_cells',{cells:[99]})).rejects.toThrow('tool call changed');guard.close();
 const unrequested=fixture();await expect(unrequested.authorizeTool('invented','read_cells',{cells:[1]})).rejects.toThrow('unapproved tool');unrequested.close();
});
it('rejects truncated tool calls and extra output allowances',async()=>{
 const guard=fixture();guard.capture(stream({choices:[{index:0,delta:{tool_calls:[{index:0,...call}]},finish_reason:'length'}]}));
 await expect(guard.authorizeTool('call-1','read_cells',{cells:[1]})).rejects.toThrow('incomplete provider tool calls');guard.close();
 const {guard:limit,second}=await followup();await limit.prepare(second);expect(()=>limit.approveTurn(1,new AbortController().signal)).toThrow('request');limit.close();
});
it('retains host cancellation even if the vendor substitutes its own signal',async()=>{
 const guard=new PiRequestGuard(endpoint,'selected-model'),host=new AbortController();guard.authorize(policy);guard.approveTurn(40,host.signal);
 guard.seal(await guard.prepare(body()));const sent=guard.send(endpoint,{method:'POST',body:JSON.stringify(body()),signal:new AbortController().signal});host.abort();expect(sent.signal.aborted).toBe(true);guard.close();
});
it('stays blocked after a policy violation even if the next payload looks valid',async()=>{
 const guard=fixture(),bad=body();bad.messages[0].content='vendor override';await expect(guard.prepare(bad)).rejects.toThrow('conversation changed');
 await expect(guard.prepare(body())).rejects.toThrow('conversation changed');expect(()=>guard.seal(body())).toThrow('conversation changed');guard.close();
});
it('bounds raw response bytes before SSE framing and cancels the request on overflow',async()=>{
 const guard=fixture(),approved=await guard.prepare(body());guard.seal(approved);const sent=guard.send(endpoint,{method:'POST',body:JSON.stringify(approved)});
 guard.capture(new Response(new Uint8Array(8_000_001)));
 await expect(guard.authorizeTool('call-1','read_cells',{cells:[1]})).rejects.toThrow('response size');expect(sent.signal.aborted).toBe(true);guard.close();
});
it('releases only independently reported unused output and rejects forged excess usage',async()=>{
 const guard=fixture(),approved=await guard.prepare(body());guard.seal(approved);guard.send(endpoint,{method:'POST',body:JSON.stringify(approved)});
 guard.capture(stream({choices:[{index:0,delta:{content:'done'},finish_reason:'stop'}],usage:{completion_tokens:5}}));expect(await guard.remainingOutput()).toBe(75);expect(await guard.remainingOutput()).toBe(75);guard.close();
 const missing=fixture();missing.capture(stream({choices:[{index:0,delta:{content:'done'},finish_reason:'stop'}]}));expect(await missing.remainingOutput()).toBe(40);missing.close();
 const invalid=fixture();invalid.capture(stream({choices:[{index:0,delta:{content:'done'},finish_reason:'stop'}],usage:{completion_tokens:41}}));await expect(invalid.remainingOutput()).rejects.toThrow('invalid output usage');invalid.close();
});
it('rejects policies beyond ten requests/sixteen tools and keeps per-Ask tool limits',()=>{
 for(const policyChange of [{maxRequests:11},{maxTools:17},{maxTools:0}]){const guard=new PiRequestGuard(endpoint,'selected-model');expect(()=>guard.authorize({...policy,...policyChange})).toThrow('invalid policy');guard.close();}
});
