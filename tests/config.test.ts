import {it,expect,vi} from 'vitest';
import {SessionSecrets,DEFAULTS,normalizeSettings,serializeSettings,selectConnection,makeProvider,makeInlineProvider,Usage,credentialScope,availableConnections} from '../src/config';
import type {KeyVault,StoredSecret} from '../src/KeyVault';
class MemoryVault implements KeyVault {
 records=new Map<string,StoredSecret>();ids=new Map<string,string|undefined>();
 available(){return true;}
 async load(){return new Map(this.records);}
 async save(scope:string,key:string,expiresAt:number,connectionId?:string){this.records.set(scope,{key,expiresAt});this.ids.set(scope,connectionId);}
 async remove(scope:string){this.records.delete(scope);this.ids.delete(scope);}
 async removeConnection(connectionId?:string,keepScope?:string){for(const [scope,id] of this.ids)if(scope!==keepScope&&!!connectionId&&id===connectionId){this.records.delete(scope);this.ids.delete(scope);}}
}
it('isolates browser tokens by provider and endpoint without changing public settings',async()=>{
 const vault=new SessionSecrets(),settings={...DEFAULTS,provider:'octa' as const,baseURL:'https://example.com/v1',model:'qwen3.8-flash'};
 await vault.set(settings,'private-key');expect(vault.get(settings)).toBe('private-key');
 expect(vault.get({...settings,provider:'openai-compatible'})).toBe('');
 expect(vault.get({...settings,baseURL:'https://other.example/v1'})).toBe('');
 expect(JSON.stringify(settings)).not.toContain('private-key');vault.clear();expect(vault.get(settings)).toBe('');
});
it('validates provider configuration and bounds numeric inputs',()=>{
 const config=normalizeSettings({maxTokens:999999,before:-1,delay:NaN});
 expect(config.maxTokens).toBe(16000);expect(config.before).toBe(0);expect(config.delay).toBe(500);
 expect(()=>makeProvider(config,new SessionSecrets(),new Usage())).toThrow();
});

it('remembers encrypted keys only with consent and isolates them across reloads and endpoints',async()=>{
 const store=new MemoryVault(),config={...DEFAULTS,provider:'octa' as const,baseURL:'https://example.com/v1'};
 const first=new SessionSecrets(store);await first.set(config,'session-secret');
 expect(store.records.size).toBe(0);const empty=new SessionSecrets(store);await empty.restore();expect(empty.get(config)).toBe('');
 await first.set(config,'remembered-secret',true);first.clear();
 expect(store.records.size).toBe(1);
 const reloaded=new SessionSecrets(store);await reloaded.restore();expect(reloaded.get(config)).toBe('remembered-secret');
 expect(reloaded.remembered(config)).toBe(true);
 expect(reloaded.get({...config,baseURL:'https://example.com/other'})).toBe('');
 expect(reloaded.get({...config,provider:'openrouter'})).toBe('');
 await reloaded.set(config,'session-secret',false);expect(store.records.size).toBe(0);
 await reloaded.set(config,'remembered-secret',true);await reloaded.set(config,'');
 expect(store.records.size).toBe(0);
 expect(JSON.stringify(config)).not.toContain('secret');
});
it('expires remembered keys after seven days',async()=>{
 vi.useFakeTimers();try{
  vi.setSystemTime(new Date('2026-11-21T00:00:00Z'));
  const store=new MemoryVault(),config={...DEFAULTS,provider:'octa' as const,baseURL:'https://example.com/v1'},first=new SessionSecrets(store);
  await first.set(config,'seven-day-key',true);expect(first.remembered(config)).toBe(true);
  const reloaded=new SessionSecrets(store);await reloaded.restore();expect(reloaded.get(config)).toBe('seven-day-key');
  vi.setSystemTime(Date.now()+7*24*60*60*1000+1);
  expect(reloaded.get(config)).toBe('');expect(reloaded.remembered(config)).toBe(false);
  await Promise.resolve();expect(store.records.size).toBe(0);
 }finally{vi.useRealTimers();}
});
it('renews a remembered key for seven days after its last use',async()=>{
 vi.useFakeTimers();try{
  vi.setSystemTime(new Date('2026-11-21T00:00:00Z'));
  const store=new MemoryVault(),config={...DEFAULTS,provider:'octa' as const,baseURL:'https://example.com/v1'},first=new SessionSecrets(store);
  await first.set(config,'rolling-key',true);
  const scope=credentialScope(config);
  vi.setSystemTime(Date.now()+6*24*60*60*1000);
  first.touch(config);await Promise.resolve();
  const expected=Date.now()+7*24*60*60*1000;
  expect(store.records.get(scope)?.expiresAt).toBe(expected);
  vi.setSystemTime(Date.now()+6*24*60*60*1000);
  const reloaded=new SessionSecrets(store);await reloaded.restore();
  expect(reloaded.get(config)).toBe('rolling-key');expect(reloaded.remembered(config)).toBe(true);
  vi.setSystemTime(Date.now()+7*24*60*60*1000+1);
  expect(reloaded.get(config)).toBe('');expect(reloaded.remembered(config)).toBe(false);
 }finally{vi.useRealTimers();}
});
it('migrates an older localStorage key into memory and removes it',async()=>{
 const config={...DEFAULTS,provider:'octa' as const,baseURL:'https://example.com/v1'},entries=new Map([[`flowtype.api-key.v1:${credentialScope(config)}`,'legacy-key']]);
 const storage={get length(){return entries.size;},key:(index:number)=>[...entries.keys()][index] ?? null,getItem:(name:string)=>entries.get(name) ?? null,removeItem:(name:string)=>{entries.delete(name);}};
 const secrets=new SessionSecrets(undefined,storage);await secrets.restore();
 expect(secrets.get(config)).toBe('legacy-key');expect(entries.size).toBe(0);expect(secrets.remembered(config)).toBe(false);
});
it('reports encryption failures without storing the secret',async()=>{
 const config={...DEFAULTS},store=new MemoryVault();store.available=()=>false;
 const secrets=new SessionSecrets(store);expect(secrets.rememberAvailable).toBe(false);
 await expect(secrets.set(config,'private-secret',true)).rejects.toThrow('Encrypted browser storage is unavailable');
 expect(store.records.size).toBe(0);expect(secrets.get(config)).toBe('private-secret');
});
it('isolates two saved connections to the same endpoint and rejects key fields in profiles',()=>{
 const a={...DEFAULTS,activeConnectionId:'first',baseURL:'https://example.com/v1'},b={...a,activeConnectionId:'second'};
 const secrets=new SessionSecrets();secrets.set(a,'first-secret');secrets.set(b,'second-secret');
 expect(secrets.get(a)).toBe('first-secret');expect(secrets.get(b)).toBe('second-secret');expect(secrets.get({...a,baseURL:'https://other.example'})).toBe('');
 const config=normalizeSettings({...a,connections:[{...a,id:'first',name:'One',model:'model',apiKey:'must-not-persist',headers:{Authorization:'secret','X-Public':'ok'}}]});
 expect(JSON.stringify(config.connections)).not.toContain('secret');expect(JSON.stringify(config.connections)).not.toContain('apiKey');expect(config.connections[0].headers).toEqual({'X-Public':'ok'});
});
it('restores the active profile public config and ignores duplicate or malformed IDs',()=>{
 const connections=[{...DEFAULTS,id:'a',name:'First',model:'model-a',baseURL:'https://a.example'},{...DEFAULTS,id:'b',name:'Second',model:'model-b',baseURL:'https://b.example'},{...DEFAULTS,id:'b',name:'Duplicate',baseURL:'https://b.example'},{...DEFAULTS,id:'bad id',baseURL:'https://bad.example'}];
 const settings=normalizeSettings({connections,activeConnectionId:'b',model:'stale-model'});
 expect(settings.model).toBe('model-b');expect(settings.connections).toHaveLength(2);
});
it('drops incomplete persisted connections instead of offering a default',()=>{
 const empty={...DEFAULTS,id:'legacy',name:'OpenAI Compatible',provider:'openai-compatible' as const,baseURL:'',model:''};
 const complete={...DEFAULTS,id:'octa',name:'Octa',provider:'octa' as const,baseURL:'https://octa.example/v1',model:'model'};
 const settings=normalizeSettings({connections:[empty,complete],activeConnectionId:'legacy'});
 expect(settings.connections.map(item=>item.id)).toEqual(['octa']);expect(settings.activeConnectionId).toBe('octa');expect(settings.model).toBe('model');
 const onlyEmpty=normalizeSettings({connections:[empty],activeConnectionId:'legacy'});
 expect(onlyEmpty.connections).toEqual([]);expect(onlyEmpty.activeConnectionId).toBe('');expect(availableConnections(onlyEmpty)).toEqual([]);
 expect(JSON.parse(serializeSettings(onlyEmpty)).connections).toEqual([]);
});
it('persists named profile keys only when requested and restores them after reload',async()=>{
 const store=new MemoryVault(),config={...DEFAULTS,activeConnectionId:'named-profile'},secrets=new SessionSecrets(store);
 await secrets.set(config,'profile-secret',true);expect(store.records.size).toBe(1);expect(secrets.get(config)).toBe('profile-secret');expect(secrets.remembered(config)).toBe(true);
 const reloaded=new SessionSecrets(store);await reloaded.restore();expect(reloaded.get(config)).toBe('profile-secret');
});

it('loads generation and context settings from the selected connection object',()=>{
 const base={...DEFAULTS,id:'a',name:'A',model:'first',baseURL:'https://a.example',enabled:false,maxTokens:256,temperature:0.1,askContextTokens:1000,streaming:false,askEngine:'direct' as const};
 const other={...base,id:'b',name:'B',model:'second',enabled:true,piiEnabled:false,maxTokens:8192,temperature:0.7,askContextTokens:64000,streaming:true,askEngine:'pi' as const,reasoningMode:'low' as const,libraryPaths:['shared']};
 const first=normalizeSettings({connections:[base,other],activeConnectionId:'a'}),next=selectConnection(first,'b');
 expect(first.enabled).toBe(false);expect(next.enabled).toBe(true);expect(first.maxTokens).toBe(256);expect(first.temperature).toBe(0.1);expect(first.streaming).toBe(false);
 expect(next.maxTokens).toBe(8192);expect(next.temperature).toBe(0.7);expect(next.askContextTokens).toBe(64000);expect(next.askEngine).toBe('pi');expect(next.reasoningMode).toBe('low');expect(next.libraryPaths).toEqual(['shared']);
 expect(selectConnection(next,'a').maxTokens).toBe(256);expect(next.piiEnabled).toBe(first.piiEnabled);
});
it('migrates older connections using their existing global generation settings',()=>{
 const settings=normalizeSettings({maxTokens:512,temperature:0.3,streaming:false,connections:[{id:'old',name:'Old',provider:'octa',model:'qwen3.8-flash',baseURL:'https://example.com',headers:{},contextWindow:128000}],activeConnectionId:'old'});
 expect(settings.connections[0].maxTokens).toBe(512);expect(settings.maxTokens).toBe(512);expect(settings.connections[0].temperature).toBe(0.3);expect(settings.connections[0].streaming).toBe(false);
});

it('persists connection-owned settings only in their object and excludes unknown secret fields',()=>{
 const settings=normalizeSettings({apiKey:'must-not-save',connections:[{...DEFAULTS,id:'one',name:'One',model:'model',baseURL:'https://one.example',maxTokens:512,temperature:0.6}],activeConnectionId:'one'});
 const raw=serializeSettings(settings),saved=JSON.parse(raw);
 expect(saved.maxTokens).toBeUndefined();expect(saved.temperature).toBeUndefined();expect(saved.model).toBeUndefined();expect(saved.connections[0].maxTokens).toBe(512);expect(saved.connections[0].temperature).toBe(0.6);
 expect(raw).not.toContain('must-not-save');expect(raw).not.toContain('apiKey');expect(normalizeSettings(saved).maxTokens).toBe(512);
});

it('deleting a connection clears all its endpoint keys while preserving another connection',async()=>{
 const vault=new SessionSecrets(),first={...DEFAULTS,activeConnectionId:'one',baseURL:'https://one.example'},alternate={...first,baseURL:'https://alternate.example'},second={...first,activeConnectionId:'two'};
 await vault.set(first,'first-key');await vault.set(alternate,'alternate-key');await vault.set(second,'second-key');await vault.removeConnection(alternate);
 expect(vault.get(first)).toBe('');expect(vault.get(alternate)).toBe('');expect(vault.get(second)).toBe('second-key');
});

it('defaults new Ask/Explain connections to Pi while preserving an explicit Direct choice',()=>{
 expect(DEFAULTS.askEngine).toBe('pi');expect(normalizeSettings({}).askEngine).toBe('pi');expect(normalizeSettings({askEngine:'direct'}).askEngine).toBe('direct');
});

it('round-trips the inline override and scopes the OCTA reasoning flags to the right request',async()=>{
 const profile={id:'qwen',provider:'octa',baseURL:'https://example.com/v1',model:'qwen3.8-flash',streaming:false};
 const legacy=normalizeSettings({connections:[profile]});
 expect(legacy.inlineReasoningMode).toBe('inherit');
 const configured=normalizeSettings({connections:[{...profile,inlineReasoningMode:'disabled'}]});
 const settings=normalizeSettings(JSON.parse(serializeSettings(configured)));
 expect(settings.delay).toBe(500);
 const secrets=new SessionSecrets(),usage=new Usage();
 await secrets.set(settings,'synthetic-test');
 const bodies:Record<string,unknown>[]=[];
 vi.stubGlobal('fetch',async (_url:unknown,init:RequestInit)=>{
   bodies.push(JSON.parse(String(init.body)));
   return Response.json({choices:[{message:{content:'ok'},finish_reason:'stop'}]});
 });
 try{
   for(const provider of [makeInlineProvider(settings,secrets,usage),makeProvider(settings,secrets,usage),makeInlineProvider(legacy,secrets,usage)]){
     for await(const text of provider.complete({prefix:'example'}))expect(text).toBe('ok');
   }
   expect(bodies.map(body=>body.enable_thinking)).toEqual([false,true,true]);
   expect(bodies.map(body=>body.reasoning_effort)).toEqual([undefined,'low','low']);
 }finally{vi.unstubAllGlobals();}
});
