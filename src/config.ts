import type {UsageLedger} from './UsageLedger';
import {normalizeGuidance,STARTER_SKILLS,type Guidance} from './Guidance';
import {DEFAULT_MODEL_WINDOW,MAX_MODEL_WINDOW,MAX_ASK_CONTEXT} from './ContextBudget';
import {DEFAULT_PII_RULES,defaultPiiRules,validatePiiRules} from './privacy/RegexRules';
import {PRIVACY_DEFAULTS,type PrivacySettings,type PrivateTerms} from './privacy/PII';
import {PrivacyProvider} from './privacy/PrivacyProvider';
import type { AskContextScope } from './AskNotebookContext';
import { libraryPaths } from './LibraryIndex';
import { OctaProvider } from './providers/OctaProvider';
import { OpenAICompatibleProvider, validateConfig } from './providers/OpenAICompatibleProvider';
import { OpenRouterProvider } from './providers/OpenRouterProvider';
import { OpenCodeGoProvider } from './providers/OpenCodeGoProvider';
import { PRESETS, type ProviderId } from './providers/presets';
import { ProviderError,type CompletionProvider,type ProviderConfig } from './providers/types';
import { MockProvider } from './providers/MockProvider';
import { REMEMBER_MS,type KeyVault } from './KeyVault';

export const CONNECTION_OPTION_KEYS=['enabled','contextWindow','askEngine','askModel','askContextScope','askContextTokens','libraryPaths','delay','minimumCharacters','before','after','maxTokens','temperature','streaming','kernelHints','includeOutputs','neighborCells','contextTokens','contextCells','reasoningMode','inlineReasoningMode','inlineModel'] as const;
export type ConnectionOptions=Pick<Settings,typeof CONNECTION_OPTION_KEYS[number]>;
export interface ConnectionProfile extends ConnectionOptions {
  id:string;name:string;requiresKey?:boolean;provider:ProviderId;baseURL:string;model:string;headers:Record<string,string>;contextWindow:number;
}
export type AuthTarget=CredentialTarget & {model?:string;headers?:Record<string,string>};
export type CredentialTarget=Pick<Settings,'provider'|'baseURL'> & {activeConnectionId?:string};
export interface Settings extends PrivacySettings,Guidance {
  activeConnectionId:string;connections:ConnectionProfile[];
  contextWindow:number;askEngine:'direct'|'pi';askModel:string;inlineModel:string;
  askContextScope:AskContextScope; askContextTokens:number; libraryPaths:string[]; enabled:boolean; provider:ProviderId; baseURL:string; model:string; headers:Record<string,string>;
  delay:number; minimumCharacters:number; before:number; after:number; maxTokens:number;
  temperature:number; streaming:boolean; kernelHints:boolean; includeOutputs:boolean; neighborCells:boolean; contextTokens:number; contextCells:number; reasoningMode:ProviderConfig['reasoningMode']; inlineReasoningMode:'inherit'|NonNullable<ProviderConfig['reasoningMode']>;
}
export const DEFAULTS:Settings={...PRIVACY_DEFAULTS,preferences:'',skills:STARTER_SKILLS,activeConnectionId:'',connections:[],contextWindow:DEFAULT_MODEL_WINDOW,askEngine:'pi',askModel:'',inlineModel:'',askContextScope:'whole',askContextTokens:4000,libraryPaths:[],enabled:true,provider:'openai-compatible',baseURL:'',model:'',headers:{},delay:500,minimumCharacters:10,before:2000,after:300,maxTokens:4096,temperature:0.2,streaming:true,kernelHints:false,includeOutputs:false,neighborCells:true,contextTokens:2000,contextCells:12,reasoningMode:'auto',inlineReasoningMode:'inherit'};
/** Explicit UI debug switch: ?flowtypeMock=1/0 or a localStorage override. */
export function debugProviderEnabled():boolean {
  try {
    if(typeof window==='undefined')return false;
    const query=new URLSearchParams(window.location.search).get('flowtypeMock');
    if(query==='1')return true;
    if(query==='0')return false;
    const stored=window.localStorage?.getItem('flowtype.debugProvider');
    if(stored==='1')return true;
    if(stored==='0')return false;
    return false;
  } catch {return false;}
}
export {PRESETS};
export function normalizeSettings(value:Record<string,unknown>):Settings {
  const settings={...DEFAULTS,...value,...normalizeGuidance(value)} as Settings;
  if(!Object.hasOwn(PRESETS,settings.provider))settings.provider='openai-compatible';
  for(const key of ['baseURL','model','askModel','inlineModel'] as const)if(typeof settings[key]!=='string')settings[key]='';
  for(const key of ['askModel','inlineModel'] as const)settings[key]=settings[key].trim().slice(0,200);
  for(const key of ['enabled','streaming','kernelHints','includeOutputs','neighborCells','piiEnabled','piiEmail','piiPhone','piiIP'] as const)if(typeof settings[key]!=='boolean')settings[key]=DEFAULTS[key];
  for(const [key,min,max] of [['delay',100,5000],['minimumCharacters',0,100],['before',0,16000],['after',0,4000],['maxTokens',1,16000],['temperature',0,2],['contextWindow',1024,MAX_MODEL_WINDOW],['askContextTokens',0,MAX_ASK_CONTEXT],['contextTokens',0,8000],['contextCells',0,64]] as const) {
    const n=Number(settings[key]);settings[key]=Number.isFinite(n)?Math.max(min,Math.min(max,n)):DEFAULTS[key];
    if(key!=='temperature')settings[key]=Math.floor(settings[key]);
  }
  if(!settings.headers || typeof settings.headers!=='object' || Array.isArray(settings.headers))settings.headers={};
  if(!['auto','provider-default','low','disabled'].includes(settings.reasoningMode ?? ''))settings.reasoningMode='auto';
  if(!['inherit','auto','provider-default','low','disabled'].includes(settings.inlineReasoningMode))settings.inlineReasoningMode='inherit';
  if(!['off','previous','surrounding','whole'].includes(settings.askContextScope))settings.askContextScope=DEFAULTS.askContextScope;
  if(!['direct','pi'].includes(settings.askEngine))settings.askEngine=DEFAULTS.askEngine;
  const piiRules=value.piiRules===undefined?defaultPiiRules(settings):validatePiiRules(value.piiRules);
  // Older saved rule sets predate built-in Order numbers. Add it enabled unless the user truly has no default rules.
  if(value.piiRules!==undefined&&!piiRules.some(rule=>rule.name==='ORDER_NUMBERS')&&piiRules.some(rule=>DEFAULT_PII_RULES.some(item=>item.name===rule.name))){
    const order=DEFAULT_PII_RULES.find(item=>item.name==='ORDER_NUMBERS');if(order)piiRules.push({...order});
  }
  settings.piiRules=piiRules;
  settings.libraryPaths=libraryPaths(settings.libraryPaths);
  settings.connections=normalizeConnections(value.connections,settings);
  settings.activeConnectionId=typeof value.activeConnectionId==='string'?value.activeConnectionId:'';
  const active=settings.connections.find(item=>item.id===settings.activeConnectionId)??settings.connections[0];
  if(active){settings.activeConnectionId=active.id;Object.assign(settings,{...connectionOptions(active),provider:active.provider,baseURL:active.baseURL,model:active.model,headers:active.headers,contextWindow:active.contextWindow});}
  else settings.activeConnectionId='';
  return settings;
}
/** Migrate only a real, explicitly configured legacy endpoint/model. Never invent a profile. */
export function availableConnections(settings:Settings):ConnectionProfile[] {
  if(settings.connections.length)return settings.connections;
  return settings.baseURL.trim()&&settings.model.trim()?normalizeConnections([{...settings,id:'legacy',name:PRESETS[settings.provider].name}],settings):[];
}
export function connectionIssue(settings:Settings,secrets:SessionSecrets):'none'|'key-needed'|'rejected'|undefined {
  if(debugProviderEnabled())return undefined;
  if(!availableConnections(settings).length)return 'none';
  if(secrets.rejection(settings))return 'rejected';
  if((settings.provider!=='openai-compatible'||availableConnections(settings).find(item=>item.id===(settings.activeConnectionId||'legacy'))?.requiresKey)&&!secrets.get(settings))return 'key-needed';
}
/** Explicit public whitelist: credentials and arbitrary fields are never serialized. */
export function connectionOptions(settings:ConnectionOptions):ConnectionOptions {
  return Object.fromEntries(CONNECTION_OPTION_KEYS.map(key=>[key,key==='libraryPaths'?[...settings.libraryPaths]:settings[key]])) as ConnectionOptions;
}
export function normalizeConnections(value:unknown,fallback:Settings=DEFAULTS):ConnectionProfile[] {
  if(!Array.isArray(value))return [];
  const seen=new Set<string>();return value.slice(0,20).flatMap(raw=>{
    if(!raw || typeof raw!=='object')return [];
    const item=raw as Record<string,unknown>,id=typeof item.id==='string'?item.id:'';
    if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id)||seen.has(id)||!Object.hasOwn(PRESETS,String(item.provider)))return [];
    const baseURL=typeof item.baseURL==='string'?item.baseURL.trim():'',model=typeof item.model==='string'?item.model.trim():'';
    // An incomplete profile is a draft, not a connection. Older builds could persist an empty legacy default.
    if(!baseURL||!model)return [];
    seen.add(id);const headers:Record<string,string>={};
    if(item.headers&&typeof item.headers==='object'&&!Array.isArray(item.headers))for(const [name,value] of Object.entries(item.headers))if(!/key|token|secret|authorization|cookie/i.test(name)&&typeof value==='string')headers[name]=value;
    const options={...connectionOptions(fallback)} as Record<string,unknown>;
    for(const key of CONNECTION_OPTION_KEYS)if(item[key]!==undefined)options[key]=item[key];
    for(const [key,min,max] of [['delay',100,5000],['minimumCharacters',0,100],['before',0,16000],['after',0,4000],['maxTokens',1,16000],['temperature',0,2],['contextWindow',1024,MAX_MODEL_WINDOW],['askContextTokens',0,MAX_ASK_CONTEXT],['contextTokens',0,8000],['contextCells',0,64]] as const){const value=Number(options[key]);options[key]=Number.isFinite(value)?Math.max(min,Math.min(max,key==='temperature'?value:Math.floor(value))):fallback[key];}
    for(const key of ['askModel','inlineModel'] as const)options[key]=typeof options[key]==='string'?String(options[key]).trim().slice(0,200):'';
    for(const key of ['enabled','streaming','kernelHints','includeOutputs','neighborCells'] as const)if(typeof options[key]!=='boolean')options[key]=fallback[key];
    if(!['direct','pi'].includes(String(options.askEngine)))options.askEngine=fallback.askEngine;
    if(!['off','previous','surrounding','whole'].includes(String(options.askContextScope)))options.askContextScope=fallback.askContextScope;
    if(!['auto','provider-default','low','disabled'].includes(String(options.reasoningMode)))options.reasoningMode=fallback.reasoningMode;
    if(!['inherit','auto','provider-default','low','disabled'].includes(String(options.inlineReasoningMode)))options.inlineReasoningMode=fallback.inlineReasoningMode;
    options.libraryPaths=libraryPaths(options.libraryPaths);
    return [{...(options as unknown as ConnectionOptions),id,requiresKey:typeof item.requiresKey==='boolean'?item.requiresKey:item.provider!=='openai-compatible',name:typeof item.name==='string'?item.name.trim().slice(0,80)||'Connection':'Connection',provider:item.provider as ProviderId,baseURL,model,headers}];
  });
}
/** Persist only canonical public fields; connection-owned options live inside their object. */
export function serializeSettings(settings:Settings):string {
  const normalized=normalizeSettings({...settings});
  const value:Record<string,unknown>=Object.fromEntries(Object.keys(DEFAULTS).map(key=>[key,normalized[key as keyof Settings]]));
  value.piiRules=normalized.piiRules;
  if(normalized.connections.length)for(const key of [...CONNECTION_OPTION_KEYS,'provider','baseURL','model','headers'])delete value[key];
  return JSON.stringify(value,null,2);
}
export function selectConnection(settings:Settings,id:string):Settings {
  if(!settings.connections.some(item=>item.id===id))throw new Error('Connection no longer exists.');
  return normalizeSettings({...settings,activeConnectionId:id});
}
export function credentialScope(settings:CredentialTarget):string {
  const endpoint=settings.baseURL.trim().replace(/\/+$/,'');
  return JSON.stringify(settings.activeConnectionId&&settings.activeConnectionId!=='legacy'?[settings.activeConnectionId,settings.provider,endpoint]:[settings.provider,endpoint]);
}
/** Profile credentials stay in tab memory unless explicitly remembered in the encrypted vault. */
export class SessionSecrets {
  private keys=new Map<string,string>();
  private expiresAt=new Map<string,number>();
  private rejected=new Map<string,number>();private checked=new Set<string>();
  onRejected?:(target:AuthTarget,status:number)=>void;
  private authScope(target:AuthTarget):string{return JSON.stringify([credentialScope(target),target.model??'',Object.entries(target.headers??{}).sort(([a],[b])=>a.localeCompare(b))]);}
  rejection(target:AuthTarget):number|undefined{return this.rejected.get(this.authScope(target));}
  verified(target:AuthTarget):boolean{return this.checked.has(this.authScope(target));}
  reject(target:AuthTarget,status=401):void{const scope=this.authScope(target),first=!this.rejected.has(scope);this.rejected.set(scope,status);this.checked.delete(scope);if(first)try{this.onRejected?.({provider:target.provider,baseURL:target.baseURL,activeConnectionId:target.activeConnectionId,model:target.model,headers:{...target.headers}},status);}catch{/* UI recovery must not hide the provider error. */}}
  retry(target:AuthTarget):void{const scope=this.authScope(target);this.rejected.delete(scope);this.checked.delete(scope);}
  verify(target:AuthTarget):void{const scope=this.authScope(target);this.rejected.delete(scope);this.checked.add(scope);}
  private clearHealth(target:CredentialTarget):void{const scope=credentialScope(target);for(const key of this.rejected.keys())if(JSON.parse(key)[0]===scope)this.rejected.delete(key);for(const key of this.checked)if(JSON.parse(key)[0]===scope)this.checked.delete(key);}

  constructor(private vault?:KeyVault,private legacy?:Pick<Storage,'length'|'key'|'getItem'|'removeItem'>){}
  get rememberAvailable():boolean{return !!this.vault?.available();}
  /** Restore unexpired encrypted keys and move any legacy localStorage key into tab memory. */
  async restore():Promise<void>{
    try {
      const saved=await this.vault?.load();
      if(saved)for(const [scope,record] of saved){if(record.expiresAt>Date.now()){this.keys.set(scope,record.key);this.expiresAt.set(scope,record.expiresAt);}}
    } catch {/* Missing browser storage leaves the vault empty; session-only keys still work. */}
    try {
      const storage=this.legacy;if(!storage)return;
      for(let index=storage.length-1;index>=0;index--){
        const name=storage.key(index),prefix='flowtype.api-key.v1:';
        if(!name?.startsWith(prefix))continue;
        const scope=name.slice(prefix.length),value=storage.getItem(name);
        if(value&&!this.keys.has(scope))this.keys.set(scope,value);
        storage.removeItem(name);
      }
    } catch {/* Legacy migration is best-effort and never blocks activation. */}
  }
  remembered(settings:CredentialTarget):boolean{const expiresAt=this.expiresAt.get(credentialScope(settings));return expiresAt!==undefined && expiresAt>Date.now();}
  /** Sliding expiry: a genuinely used remembered key stays for 7 days after last use. */
  touch(settings:CredentialTarget):void {
    const scope=credentialScope(settings),key=this.keys.get(scope),expiresAt=this.expiresAt.get(scope),now=Date.now();
    if(!key||expiresAt===undefined)return;
    if(expiresAt<=now){this.keys.delete(scope);this.expiresAt.delete(scope);try{void this.vault?.remove(scope).catch(()=>{});}catch{}return;}
    if(expiresAt-now>REMEMBER_MS-5*60*1000)return;
    const next=now+REMEMBER_MS;this.expiresAt.set(scope,next);
    try{void this.vault?.save(scope,key,next,settings.activeConnectionId).catch(()=>{});}catch{/* Session key still works if persistence fails. */}
  }
  get(settings:CredentialTarget):string {
    const scope=credentialScope(settings),expiresAt=this.expiresAt.get(scope);
    if(expiresAt!==undefined && expiresAt<=Date.now()){this.keys.delete(scope);this.expiresAt.delete(scope);try{void this.vault?.remove(scope).catch(()=>{});}catch{}return '';}
    return this.keys.get(scope) ?? '';
  }
  async set(settings:CredentialTarget,key:string,remember=false):Promise<void> {
    const value=key.trim(),scope=credentialScope(settings);if(value!==this.get(settings))this.clearHealth(settings);
    if(!value){this.keys.delete(scope);this.expiresAt.delete(scope);await this.vault?.remove(scope);return;}
    this.keys.set(scope,value);
    if(!remember){this.expiresAt.delete(scope);await this.vault?.remove(scope);return;}
    if(!this.vault?.available())throw new Error('Encrypted browser storage is unavailable. Use HTTPS or localhost, or use a session-only key.');
    const expiresAt=Date.now()+REMEMBER_MS;
    await this.vault.save(scope,value,expiresAt,settings.activeConnectionId);
    this.expiresAt.set(scope,expiresAt);
    await this.vault.removeConnection(settings.activeConnectionId,scope);
  }
  async removeConnection(settings:CredentialTarget):Promise<void> {
    this.set(settings,'',false).catch(()=>{});
    this.clearHealth(settings);
    const connectionId=settings.activeConnectionId;
    for(const scope of this.keys.keys()){
      const parts=JSON.parse(scope) as string[];
      if(connectionId&&connectionId!=='legacy'?parts.length===3&&parts[0]===connectionId:parts.length===2){this.keys.delete(scope);this.expiresAt.delete(scope);}
    }
    try{await this.vault?.removeConnection(connectionId);}catch{/* Session removal still applies if encrypted storage fails. */}
  }
  /** Clear session memory on unload, leaving explicitly remembered keys intact. */
  clear():void{this.keys.clear();this.expiresAt.clear();this.rejected.clear();this.checked.clear();}
}
export function browserKeyStorage():Storage|undefined {
  try{return window.localStorage;}catch{return undefined;}
}
export class Usage {
  requests=0;input=0;output=0;reasoning=0;reported=0;
  /** The latest problem, with its time, so an old one does not look current. */
  lastErrorAt=0;private problem='';
  get lastError():string{return this.problem;}
  set lastError(message:string){this.problem=message;this.lastErrorAt=Date.now();}
  constructor(readonly ledger?:UsageLedger){}
  request(settings:Settings):void{
    this.requests++;
    if(!debugProviderEnabled())this.ledger?.note(settings.activeConnectionId||'legacy');
  }
  record=(usage:{inputTokens:number;outputTokens:number;reasoningTokens?:number})=>{
    this.input+=usage.inputTokens;this.output+=usage.outputTokens;this.reasoning+=usage.reasoningTokens ?? 0;this.reported++;
  };
}
function buildProvider(settings:Settings,secrets:SessionSecrets,usage:Usage,terms:PrivateTerms|undefined,allowUnavailable:boolean,model:string,reasoningMode:ProviderConfig['reasoningMode']|undefined):CompletionProvider {
  if(debugProviderEnabled())return new MockProvider();
  const apiKey=secrets.get(settings);
  const checkAuthentication=()=>{if(secrets.get(settings)!==apiKey)throw new ProviderError('configuration','Connection credentials changed. Start a new request.');const issue=connectionIssue(settings,secrets);if(issue==='none')throw new ProviderError('configuration','Add a connection in FlowType Notebook Settings to get started.');if(issue==='key-needed')throw new ProviderError('authentication','Enter the API key for this connection in FlowType Notebook Settings.');if(issue==='rejected')throw new ProviderError('authentication','This connection is paused because its key was rejected or access was denied. Update the key or check connection in FlowType Notebook Settings.');};
  if(!allowUnavailable)checkAuthentication();
  const config:ProviderConfig={...settings,id:settings.provider,model,reasoningMode:reasoningMode??settings.reasoningMode,apiKey,onRequest:()=>{secrets.touch(settings);usage.request(settings);},onUsage:tokens=>{usage.record(tokens);usage.ledger?.note(settings.activeConnectionId||'legacy',tokens);},checkAuthentication:allowUnavailable?undefined:checkAuthentication,onAuthenticationError:status=>{if(secrets.get(settings)===apiKey)secrets.reject(settings,status);}};
  validateConfig(config);
  const base=settings.provider==='octa'?new OctaProvider(config):settings.provider==='openrouter'?new OpenRouterProvider(config):settings.provider==='opencode-go'?new OpenCodeGoProvider(config):new OpenAICompatibleProvider(config);
  return new PrivacyProvider(base,{piiEnabled:settings.piiEnabled,piiEmail:settings.piiEmail,piiPhone:settings.piiPhone,piiIP:settings.piiIP,piiRules:settings.piiRules},terms,config.apiKey);
}

export function makeProvider(settings:Settings,secrets:SessionSecrets,usage:Usage,terms?:PrivateTerms,allowUnavailable=false):CompletionProvider {
  const model=(settings.askModel??'').trim()||settings.model;
  return buildProvider(settings,secrets,usage,terms,allowUnavailable,model,settings.reasoningMode);
}

export function makeInlineProvider(settings:Settings,secrets:SessionSecrets,usage:Usage,terms?:PrivateTerms):CompletionProvider {
  const reasoningMode=settings.inlineReasoningMode==='inherit'?settings.reasoningMode:settings.inlineReasoningMode;
  const model=(settings.inlineModel??'').trim()||settings.model;
  return buildProvider(settings,secrets,usage,terms,false,model,reasoningMode);
}
