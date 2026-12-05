import {DEFAULT_MODEL_WINDOW,fitsContextWindow} from '../ContextBudget';
import {streamSimple} from '@earendil-works/pi-ai/api/openai-completions';
import type {Model} from '@earendil-works/pi-ai';
import {ProviderError,type AgentConnection,type ProviderConfig} from './types';
import type {PiiSession} from '../privacy/PII';
import {PII_RULE} from '../privacy/PII';
import {PiRequestGuard} from './PiRequestGuard';
import {ASK_MAX_DURATION_MS} from '../AskDeadline';
import {observeResponse} from '../utils/activity';
/** OpenAI wire details stay in the provider adapter, outside the Ask engine. */
export function createAgentConnection(config:ProviderConfig,headers:Record<string,string>,parameters:Record<string,unknown>,privacy?:PiiSession,onActivity?:()=>void):AgentConnection {
 let failure:ProviderError|undefined;
 const endpoint=config.baseURL.replace(/\/+$/,'')+'/chat/completions';
 const guard=new PiRequestGuard(endpoint,config.model,config.onUsage);
 const providerHeaders=new Headers(headers);providerHeaders.set('Content-Type','application/json');
 if(config.apiKey)providerHeaders.set('Authorization',`Bearer ${config.apiKey}`);
 const model:Model<'openai-completions'>={id:config.model,name:config.model,api:'openai-completions',provider:config.id,baseUrl:config.baseURL.replace(/\/+$/,''),reasoning:config.reasoningMode!=='disabled'&&(config.reasoningMode==='low'||'reasoning_effort' in parameters||'thinking' in parameters||'enable_thinking' in parameters),input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:config.contextWindow??DEFAULT_MODEL_WINDOW,maxTokens:16000,compat:{supportsDeveloperRole:false,supportsReasoningEffort:config.reasoningMode==='low'||'reasoning_effort' in parameters,maxTokensField:'max_tokens'}};
 return {model,failure:()=>failure??guard.failure,authorize:policy=>guard.authorize(policy),remainingOutput:()=>guard.remainingOutput(),approveTurn:(tokens,signal)=>guard.approveTurn(tokens,signal),authorizeTool:(id,name,args)=>guard.authorizeTool(id,name,args),recordToolResult:(id,content)=>guard.recordToolResult(id,content),restore:text=>privacy?privacy.restore(text):text,restoreValue:value=>privacy?privacy.restoreValue(value):value,close:()=>{guard.close();privacy?.close();},
 streamFn:(requested,context,options)=>streamSimple(requested as Model<'openai-completions'>,context,{...options,fetch:async(...args)=>{
  try{
   config.checkAuthentication?.();
   const approved=guard.send(args[0],args[1]);
   // Send only host-owned credentials/headers. Vendor-added metadata is omitted.
   config.onRequest?.();
   const response=observeResponse(await globalThis.fetch(endpoint,{method:'POST',body:approved.body,signal:approved.signal,headers:new Headers(providerHeaders),redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'}),onActivity);
   if(!response.ok){
    const status=response.status;
    if(status===401||status===403){config.onAuthenticationError?.(status);failure=new ProviderError('authentication',status===401?'API key rejected. Update this connection’s key in FlowType Notebook Settings.':'Provider access denied. Check the key and model permissions.',status);}
    else if(status===429)failure=new ProviderError('rate-limit','Provider rate limit or quota reached. Wait or check your provider balance.',status);
    else if([400,404,422].includes(status))failure=new ProviderError('model','Provider rejected the Pi request. Check the model ID, endpoint and streaming tool-call support.',status);
    else failure=new ProviderError('http',`Provider returned HTTP ${status}.`,status);
   }
   if(response.ok)guard.capture(response);return response;
  }catch(error){
   failure=error instanceof ProviderError?error:new ProviderError('network',error instanceof Error&&['AbortError','TimeoutError'].includes(error.name)?'Pi request timed out or was cancelled.':'Network error contacting the provider. Check connectivity and browser CORS access.');throw failure;
  }
 },apiKey:config.apiKey||'not-required',headers:{...headers},temperature:config.temperature,maxRetries:0,timeoutMs:ASK_MAX_DURATION_MS,identity:{attribution:null},onPayload:async payload=>{
  const approved=await guard.prepare(payload);
  const body:Record<string,unknown>={model:config.model,messages:approved.messages,...(approved.tools?{tools:approved.tools}:{}),max_tokens:approved.max_tokens,temperature:config.temperature,stream:true,stream_options:{include_usage:true},...parameters};
  const checked=(value:Record<string,unknown>)=>{if(!fitsContextWindow({messages:value.messages,tools:value.tools},Number(value.max_tokens??options?.maxTokens??0),config.contextWindow)){failure=new ProviderError('configuration','Estimated Pi prompt exceeds the configured model context window. Reduce context or select fewer cells.');throw failure;}return value;};
  if(!privacy){const final=checked(body);guard.seal(final);return final;}
  const final=checked({...body,messages:(body.messages as Record<string,unknown>[]).map(message=>{
   const content=message.content;
   return {...message,content:typeof content==='string'?privacy.maskStructured(content)+(message.role==='system'?'\n'+PII_RULE:''):Array.isArray(content)?content.map(block=>block.type==='text'?{...block,text:privacy.maskStructured(block.text)}:block):content,
    ...(Array.isArray(message.tool_calls)?{tool_calls:message.tool_calls.map(call=>({...call,function:{...call.function,arguments:privacy.maskStructured(call.function.arguments)}}))}:{} )};
  })});guard.seal(final);return final;
 }})};
}
