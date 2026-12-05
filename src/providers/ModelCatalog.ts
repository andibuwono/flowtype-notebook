import {ProviderError} from './types';
import {validateConfig} from './OpenAICompatibleProvider';
export interface CatalogModel {id:string;contextWindow?:number}
/** Explicit settings action only. Never sends notebook source or raw gateway errors. */
export async function fetchModelCatalog(baseURL:string,apiKey:string,headers:Record<string,string>,signal:AbortSignal):Promise<CatalogModel[]> {
 if(!headers||typeof headers!=='object'||Array.isArray(headers))throw new Error('Custom headers must be a JSON object.');
 validateConfig({id:'catalog',baseURL,apiKey,headers,model:'catalog',temperature:0.2,streaming:false});
 let response:Response;
 try{response=await fetch(baseURL.replace(/\/+$/,'')+'/models',{headers:{...headers,...(apiKey?{Authorization:`Bearer ${apiKey}`}:{})},signal});}
 catch{if(signal.aborted)throw new DOMException('Cancelled','AbortError');throw new Error('Cannot reach model list. Check endpoint, CORS, and connection.');}
 if(response.status===401||response.status===403)throw new ProviderError('authentication',response.status===401?'API key rejected. It may be invalid or expired. Update the key.':'Access denied. Check model permissions, key and account access.',response.status);
 if(!response.ok)throw new Error(response.status===429?'Provider rate limit. Try again later.':'Model listing unavailable. Enter a model ID manually.');
 let data:unknown;try{const raw=await response.text();if(raw.length>2000000)throw new Error();data=JSON.parse(raw);}catch{throw new Error('Invalid model list. Enter a model ID manually.');}
 const rows=(data as {data?:unknown})?.data;if(!Array.isArray(rows))throw new Error('Invalid model list. Enter a model ID manually.');
 const models=new Map<string,CatalogModel>();
 for(const row of rows){
  if(typeof row?.id!=='string'||row.id.length>200||/[\x00-\x1f]/.test(row.id))continue;
  const capacities=[row.context_length,row.max_model_len,row.top_provider?.context_length].filter(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=1024&&n<=16777216) as number[];
  const existing=models.get(row.id),capacity=capacities.length?Math.min(...capacities):undefined;
  models.set(row.id,{id:row.id,...(capacity||existing?.contextWindow?{contextWindow:Math.min(capacity??Infinity,existing?.contextWindow??Infinity)}:{})});
 }
 return [...models.keys()].sort().slice(0,1000).map(id=>models.get(id)!);
}
/** Compatibility helper for callers that need IDs only. */
export async function fetchModels(baseURL:string,apiKey:string,headers:Record<string,string>,signal:AbortSignal):Promise<string[]>{return (await fetchModelCatalog(baseURL,apiKey,headers,signal)).map(model=>model.id);}
