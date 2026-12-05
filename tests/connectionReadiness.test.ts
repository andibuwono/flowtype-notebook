import {it,expect,vi,afterEach} from 'vitest';
import {DEFAULTS,availableConnections,normalizeSettings,connectionIssue,SessionSecrets,makeProvider,Usage,serializeSettings} from '../src/config';
import {ProviderError} from '../src/providers/types';
const profile={...DEFAULTS,id:'first',name:'First',provider:'octa' as const,model:'fixture',baseURL:'https://example.test/v1',requiresKey:true};
const configured=()=>normalizeSettings({connections:[profile],activeConnectionId:'first'});
afterEach(()=>vi.unstubAllGlobals());
it('starts empty and migrates only a real legacy endpoint and model',()=>{
 expect(availableConnections(normalizeSettings({}))).toEqual([]);
 expect(availableConnections(normalizeSettings({model:'model-only'}))).toEqual([]);
 expect(availableConnections(normalizeSettings({baseURL:'https://example.test/v1',model:'legacy'}))).toHaveLength(1);
 expect(connectionIssue(normalizeSettings({}),new SessionSecrets())).toBe('none');
});
it('requires re-entry of keys after reload without serializing them',()=>{
 const settings=configured(),keys=new SessionSecrets();expect(connectionIssue(settings,keys)).toBe('key-needed');keys.set(settings,'private-value');expect(connectionIssue(settings,keys)).toBeUndefined();
 const saved=JSON.parse(serializeSettings(settings));expect(JSON.stringify(saved)).not.toContain('private-value');expect(connectionIssue(normalizeSettings(saved),new SessionSecrets())).toBe('key-needed');
});
it('remembers that a generic gateway needs a key without requiring one for no-auth gateways',()=>{
 const settings=normalizeSettings({connections:[{...profile,provider:'openai-compatible',requiresKey:true}],activeConnectionId:'first'});
 expect(connectionIssue(settings,new SessionSecrets())).toBe('key-needed');settings.connections[0].requiresKey=false;expect(connectionIssue(settings,new SessionSecrets())).toBeUndefined();
});
it('pauses rejected credentials and prompts once; only a changed key or explicit verification resumes',()=>{
 const settings=configured(),keys=new SessionSecrets(),notify=vi.fn();keys.onRejected=notify;keys.set(settings,'bad');keys.reject(settings,401);keys.reject(settings,401);
 expect(notify).toHaveBeenCalledTimes(1);expect(connectionIssue(settings,keys)).toBe('rejected');keys.set(settings,'bad');expect(keys.rejection(settings)).toBe(401);
 keys.set(settings,'new');expect(keys.rejection(settings)).toBeUndefined();keys.reject(settings,403);keys.verify(settings);expect(keys.rejection(settings)).toBeUndefined();expect(keys.verified(settings)).toBe(true);
});
it('isolates auth failures by connection, endpoint and model',()=>{
 const settings=configured(),keys=new SessionSecrets();keys.set(settings,'key');keys.reject(settings,403);
 for(const target of [{...settings,activeConnectionId:'other'},{...settings,baseURL:'https://other.example/v1'},{...settings,model:'another'},{...settings,headers:{'X-Tenant':'other'}}])expect(keys.rejection(target)).toBeUndefined();
});
it('never sends repeated network requests after an authentication rejection',async()=>{
 const settings=configured(),keys=new SessionSecrets();keys.set(settings,'secret');const fetch=vi.fn(async()=>new Response('never echo this secret provider body',{status:401}));vi.stubGlobal('fetch',fetch);
 const invoke=async()=>{for await(const _ of makeProvider(settings,keys,new Usage()).complete({prefix:'Continue here'})){};};
 await expect(invoke()).rejects.toMatchObject({kind:'authentication',status:401});expect(connectionIssue(settings,keys)).toBe('rejected');
 await expect(invoke()).rejects.toBeInstanceOf(ProviderError);expect(fetch).toHaveBeenCalledTimes(1);
});
it('retains no legacy endpoint that could recreate a deleted last connection',()=>{
 const cleared=normalizeSettings({...configured(),connections:[],activeConnectionId:'',baseURL:'',model:'',headers:{}});
 expect(availableConnections(normalizeSettings(JSON.parse(serializeSettings(cleared))))).toEqual([]);
});

it('explicit retry clears the pause without marking access as verified or making a request',()=>{
 const keys=new SessionSecrets(),settings=configured();keys.set(settings,'same-key');keys.reject(settings);keys.retry(settings);
 expect(keys.rejection(settings)).toBeUndefined();expect(keys.verified(settings)).toBe(false);expect(keys.get(settings)).toBe('same-key');
});

it('an obsolete failure cannot mark a replacement key as rejected',async()=>{
 const settings=configured(),keys=new SessionSecrets();keys.set(settings,'old-key');let release!:(response:Response)=>void;
 const fetch=vi.fn(()=>new Promise<Response>(resolve=>release=resolve));vi.stubGlobal('fetch',fetch);
 const pending=(async()=>{for await(const _ of makeProvider(settings,keys,new Usage()).complete({prefix:'Continue'})){};})();
 const caught=pending.catch(error=>error);await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));keys.set(settings,'new-key');release(new Response('old request failed',{status:401}));
 expect(await caught).toBeInstanceOf(ProviderError);expect(keys.rejection(settings)).toBeUndefined();expect(keys.get(settings)).toBe('new-key');
});
