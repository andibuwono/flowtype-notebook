import {parseUsage} from './usage';
import {parseSSE} from '../utils/streaming';
import {ProviderError,type AgentPolicy,type CompletionUsage} from './types';
import {PI_MAX_REQUESTS,PI_MAX_TOOLS} from '../PiLimits';

type Row=Record<string,any>;
const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
function canonical(value:unknown):string {
 const sort=(v:any):any=>Array.isArray(v)?v.map(sort):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().filter(key=>v[key]!==undefined).map(key=>[key,sort(v[key])])):v;
 return JSON.stringify(sort(value));
}
/** Host-owned request contract; never accepts a prompt/tool policy from the SDK. */
export class PiRequestGuard {
 private policy?:AgentPolicy;private history:Row[]=[];
 private turn?:{tokens:number;signal:AbortSignal;sealed?:string;sent:boolean};
 private pending?:Promise<Row>;private results=new Map<string,Row>();private usedTools=new Set<string>();
 private requests=0;private reserved=0;private closed=false;private cleanup:(()=>void)[]=[];
 private cancel?:()=>void;
 failure?:ProviderError;
 constructor(private endpoint:string,private model:string,private onUsage?:(usage:CompletionUsage)=>void){}
 private block(reason:string):never {
  this.failure=new ProviderError('configuration',`FlowType Notebook blocked an unexpected Pi request (${reason}). Nothing was applied.`);this.cancel?.();throw this.failure;
 }
 authorize(policy:AgentPolicy):void {
  if(this.failure)throw this.failure;
  if(this.policy||this.closed)this.block('policy changed');
  if(!Number.isSafeInteger(policy.maxRequests)||policy.maxRequests<1||policy.maxRequests>PI_MAX_REQUESTS||!Number.isSafeInteger(policy.maxTokens)||policy.maxTokens<1||policy.maxTokens>16000||!Number.isSafeInteger(policy.maxTools??3)||(policy.maxTools??3)<1||(policy.maxTools??3)>PI_MAX_TOOLS)this.block('invalid policy');
  this.policy=copy(policy);this.history=[{role:'system',content:policy.systemPrompt},{role:'user',content:policy.prompt}];
 }
 approveTurn(tokens:number,signal:AbortSignal):void {
  if(this.failure)throw this.failure;
  if(!this.policy||this.closed||this.turn&&!this.turn.sent)this.block('unapproved request');
  if(this.requests>0&&!this.pending)this.block('missing provider history');
  if(!Number.isSafeInteger(tokens)||tokens<1||this.reserved+tokens>this.policy.maxTokens||this.requests>=this.policy.maxRequests)this.block('request budget');
  this.reserved+=tokens;this.turn={tokens,signal,sent:false};
 }
 private text(value:unknown):string {
  if(value==null)return '';
  if(typeof value==='string')return value;
  if(Array.isArray(value)&&value.every(part=>part?.type==='text'&&typeof part.text==='string'&&Object.keys(part).every(key=>key==='type'||key==='text')))return value.map(part=>part.text).join('');
  return this.block('non-text message');
 }
 private message(value:Row):Row {
  if(!value||typeof value!=='object'||!['system','user','assistant','tool'].includes(value.role))this.block('message role');
  const allowed=['role','content',...(value.role==='assistant'?['tool_calls','reasoning_content','reasoning_details']:value.role==='tool'?['tool_call_id','name']:[])];
  if(Object.keys(value).some(key=>!allowed.includes(key)))this.block('message fields');
  const result:Row={role:value.role,content:this.text(value.content)};
  if(value.role==='tool'){
   result.tool_call_id=value.tool_call_id;
   if(value.name!==undefined){const call=this.history.flatMap(row=>row.tool_calls??[]).find(row=>row.id===value.tool_call_id);if(value.name!==call?.function.name)this.block('tool result name changed');}
  }
  if(value.tool_calls)result.tool_calls=value.tool_calls.map((call:Row)=>{
   if(call.type!=='function'||typeof call.id!=='string'||typeof call.function?.name!=='string'||Object.keys(call).some(key=>!['id','type','function'].includes(key))||Object.keys(call.function).some(key=>!['name','arguments'].includes(key)))this.block('tool history');
   let args:unknown;try{args=JSON.parse(call.function.arguments);}catch{this.block('tool arguments');}
   return {id:call.id,type:'function',function:{name:call.function.name,arguments:args}};
  });
  if(value.reasoning_content){if(typeof value.reasoning_content!=='string')this.block('reasoning history');result.reasoning_content=value.reasoning_content;}
  if(value.reasoning_details)result.reasoning_details=value.reasoning_details;
  return result;
 }
 async prepare(payload:unknown):Promise<Row> {
  if(this.failure)throw this.failure;
  if(!this.policy||!this.turn||this.turn.sent||this.closed)this.block('unapproved payload');
  const body=copy(payload) as Row;
  if(!body||typeof body!=='object'||Array.isArray(body))this.block('payload shape');
  const fields=['model','messages','tools','stream','max_tokens','temperature','stream_options','store','reasoning_effort','thinking','enable_thinking'];
  if(Object.keys(body).some(key=>!fields.includes(key)))this.block('payload fields');
  if(body.model!==this.model||body.stream!==true||body.max_tokens!==this.turn.tokens)this.block('model or output cap');
  if(this.pending){
   const reply=await this.pending;
   if(!reply.tool_calls?.length||reply.tool_calls.length!==this.results.size)this.block('incomplete tool history');
   this.history.push(reply,...reply.tool_calls.map((call:Row)=>this.results.get(call.id)!));
   this.pending=undefined;this.results.clear();
  }
  if(!Array.isArray(body.messages)||canonical(body.messages.map((row:Row)=>this.message(row)))!==canonical(this.history))this.block('prompt or conversation changed');
  const declared=(body.tools??[]).map((tool:Row)=>{
   if(tool.type!=='function'||!tool.function||Object.keys(tool).some(key=>!['type','function'].includes(key))||Object.keys(tool.function).some(key=>!['name','description','parameters','strict'].includes(key))||tool.function.strict===true)this.block('tool declaration');
   return {name:tool.function.name,description:tool.function.description,parameters:tool.function.parameters};
  });
  if(canonical(declared)!==canonical(this.policy.tools))this.block('tools changed');
  return body;
 }
 seal(body:Row):void {
  if(this.failure)throw this.failure;
  if(!this.turn||this.turn.sent)this.block('unapproved wire body');this.turn.sealed=JSON.stringify(body);
 }
 send(input:RequestInfo|URL,init?:RequestInit):{body:string;signal:AbortSignal} {
  if(this.failure)throw this.failure;
  if(!this.turn?.sealed||this.turn.sent||!this.policy||this.closed)this.block('unapproved send');
  const url=input instanceof Request?input.url:String(input),method=init?.method??(input instanceof Request?input.method:'GET');
  try{if(new URL(url).href!==new URL(this.endpoint).href||method.toUpperCase()!=='POST')this.block('destination or method');}catch{this.block('destination or method');}
  let actual:unknown;try{if(typeof init?.body!=='string')this.block('wire encoding');actual=JSON.parse(init.body);}catch{this.block('wire encoding');}
  if(canonical(actual)!==canonical(JSON.parse(this.turn.sealed)))this.block('wire body changed');
  if(this.requests++>=this.policy.maxRequests)this.block('request limit');this.turn.sent=true;
  const abort=new AbortController(),signals=[this.turn.signal,init?.signal].filter((s):s is AbortSignal=>!!s),cancel=()=>abort.abort();
  this.cancel=cancel;
  for(const signal of signals){signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();}
  this.cleanup.push(()=>{abort.abort();for(const signal of signals)signal.removeEventListener('abort',cancel);});
  return {body:this.turn.sealed,signal:abort.signal};
 }
 capture(response:Response):void {
  if(this.failure)throw this.failure;
  this.pending=this.readReply(response.clone(),this.turn?.tokens??0);
  // Keep a rejected ledger promise handled until a tool or follow-up needs it.
  void this.pending.catch(()=>{});
 }
 async remainingOutput():Promise<number>{if(this.pending)await this.pending;if(this.failure)throw this.failure;return Math.max(0,(this.policy?.maxTokens??0)-this.reserved);}
 private async readReply(response:Response,allocation:number):Promise<Row> {
  if(!response.body)this.block('empty response');
  let observed:CompletionUsage|undefined;
  let text='',reasoning='',size=0,finish='';const calls=new Map<number,Row>();let details:unknown,outputTokens:number|undefined;
  try{
   let bytes=0;
   const bounded=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform:(chunk,controller)=>{if((bytes+=chunk.byteLength)>8_000_000)this.block('response size');controller.enqueue(chunk);}}));
   for await(const data of parseSSE(bounded)){
    if(this.closed)this.block('closed request');if(data==='[DONE]')break;
    if((size+=data.length)>8_000_000)this.block('response size');
    const packet=JSON.parse(data),choice=packet.choices?.find((row:Row)=>row.index===0)??packet.choices?.[0],delta=choice?.delta;
    if(packet.usage)observed=parseUsage(packet.usage)??observed;
    if(packet.usage?.completion_tokens!==undefined){const count=packet.usage.completion_tokens;if(!Number.isSafeInteger(count)||count<0||count>allocation)this.block('invalid output usage');outputTokens=Math.max(outputTokens??0,count);}
    if(choice?.finish_reason)finish=choice.finish_reason;if(!delta)continue;
    if(typeof delta.content==='string')text+=delta.content;
    reasoning+=delta.reasoning_content??delta.reasoning??delta.reasoning_text??'';
    if(delta.reasoning_details)details=delta.reasoning_details;
    for(const part of delta.tool_calls??[]){
     if(!Number.isSafeInteger(part.index)||part.index<0||part.index>=(this.policy?.maxTools??3))this.block('tool count');
     const call=calls.get(part.index)??{id:'',type:'function',function:{name:'',arguments:''}};
     if(part.id)call.id=part.id;if(part.function?.name)call.function.name+=part.function.name;
     if(part.function?.arguments)call.function.arguments+=part.function.arguments;calls.set(part.index,call);
    }
    if(text.length+reasoning.length+[...calls.values()].reduce((n,call)=>n+call.function.arguments.length,0)>256000)this.block('response content size');
   }
   const reply:Row={role:'assistant',content:text};
   if(calls.size){if(finish!=='tool_calls')this.block('incomplete provider tool calls');reply.tool_calls=[...calls.values()].map(call=>({...call,function:{name:call.function.name,arguments:JSON.parse(call.function.arguments)}}));}
   if(reasoning)reply.reasoning_content=reasoning;if(details)reply.reasoning_details=details;
   // Only independently observed provider usage releases a reservation; SDK estimates never do.
   if(outputTokens!==undefined&&finish)this.reserved-=allocation-outputTokens;
   if(observed)this.onUsage?.(observed);
   return reply;
  }catch{if(this.failure)throw this.failure;this.block('unverifiable provider history');}
 }
 async authorizeTool(id:string,name:string,args:unknown):Promise<void> {
  if(this.failure)throw this.failure;
  if(!this.pending||this.usedTools.size>=(this.policy?.maxTools??3)||this.usedTools.has(id))this.block('unapproved tool execution');
  const reply=await this.pending,call=reply.tool_calls?.find((row:Row)=>row.id===id);
  if(!call||call.function.name!==name||canonical(call.function.arguments)!==canonical(args))this.block('tool call changed');
  this.usedTools.add(id);
 }
 recordToolResult(id:string,content:readonly {type:string;text?:string}[]):void {
  if(this.failure)throw this.failure;
  if(!this.usedTools.has(id)||this.results.has(id)||!content.every(part=>part.type==='text'&&typeof part.text==='string'))this.block('unapproved tool result');
  this.results.set(id,{role:'tool',tool_call_id:id,content:content.map(part=>part.text).join('\n')||'(no tool output)'});
 }
 close():void {this.closed=true;for(const dispose of this.cleanup)dispose();this.cleanup=[];this.cancel=undefined;this.history=[];this.results.clear();this.usedTools.clear();this.policy=undefined;this.pending=undefined;this.turn=undefined;}
}
