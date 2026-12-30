import {it,expect,vi} from 'vitest';
import {ServerPrivateTermsStore} from '../src/KeyVault';
import {PiiSession,PrivateTerms,PRIVACY_DEFAULTS} from '../src/privacy/PII';
import {PrivacyProvider} from '../src/privacy/PrivacyProvider';
import type {CompletionProvider,CompletionRequest} from '../src/providers/types';
it('masks email, local/international phones, optional IPs and exact private words consistently',()=>{
 const session=new PiiSession({...PRIVACY_DEFAULTS,piiIP:true},['Alice Example']);
 const source=`owner = 'alice@example.com'\nname = "Alice Example"\nphone = '+62 812-3456-7890'\nlocal = '081234567890'\nhost = '192.168.1.12'`;
 const masked=session.mask(source);
 for(const value of ['alice@example.com','Alice Example','+62 812-3456-7890','081234567890','192.168.1.12'])expect(masked).not.toContain(value);
 expect(masked).toContain("owner = 'FTPII_EMAIL_");expect(session.restore(masked)).toBe(source);
 expect(session.mask('alice@example.com')).toBe(masked.match(/FTPII_EMAIL_\w+_END/)![0]);
 expect(session.mask(masked)).toBe(masked);
});
it('does not link pseudonyms across requests or restore credentials',()=>{
 const a=new PiiSession(PRIVACY_DEFAULTS,[],['private-api-credential']),b=new PiiSession(PRIVACY_DEFAULTS);
 expect(a.mask('alice@example.com')).not.toBe(b.mask('alice@example.com'));
 expect(a.restore(a.mask('private-api-credential'))).toBe('[REDACTED_SECRET]');
 a.close();expect(()=>a.restore(b.mask('alice@example.com'))).toThrow();
});
it('restores every possible stream split and rejects altered/truncated placeholders',()=>{
 const session=new PiiSession(PRIVACY_DEFAULTS),masked=session.mask('before alice@example.com after');
 for(let at=0;at<=masked.length;at++){const stream=session.restorer();expect(stream.push(masked.slice(0,at))+stream.push(masked.slice(at),true)).toBe('before alice@example.com after');}
 expect(()=>session.restore(masked.toLowerCase())).toThrow();expect(()=>session.restore(masked.slice(0,-7))).toThrow();
});
it('preserves JSON escaping while restoring private values in proposed source',()=>{
 const value='Alice "private" \\ value',session=new PiiSession(PRIVACY_DEFAULTS,[value]);
 const masked=session.mask(value),raw=JSON.stringify({edits:[{id:'cell',source:masked}]});
 const restored=session.restore(raw,true);expect(JSON.parse(restored).edits[0].source).toBe(value);
});
it('respects detection toggles and keeps private terms out of persistent settings',()=>{
 const terms=new PrivateTerms();terms.set('Alice Example\nAlice Example');expect(terms.get()).toEqual(['Alice Example']);expect(()=>terms.set('x')).toThrow();terms.clear();expect(terms.get()).toEqual([]);
 const session=new PiiSession({...PRIVACY_DEFAULTS,piiEnabled:false},['Alice Example']);expect(session.mask('Alice Example alice@example.com')).toBe('Alice Example alice@example.com');
});
it('protects structured context and returns clean streaming JSON through a provider',async()=>{
 let captured:CompletionRequest|undefined;
 const base:CompletionProvider={id:'test',name:'Test',async *complete(request){captured=request;const source=JSON.parse(request.prompt!).targets[0].source;const result=JSON.stringify({edits:[{id:'cell',source}]});for(let at=0;at<result.length;at+=3)yield result.slice(at,at+3);}};
 const words=new PrivateTerms();words.set('Alice "private"');
 const provider=new PrivacyProvider(base,PRIVACY_DEFAULTS,words,'real-authentication-key');
 const source='name = "Alice \\"private\\""\nemail = "alice@example.com"';
 let result='';for await(const chunk of provider.complete({prefix:'',prompt:JSON.stringify({purpose:'edit',targets:[{id:'cell',source}]}),systemPrompt:'Edit source'}))result+=chunk;
 expect(captured!.prompt).not.toContain('alice@example.com');expect(JSON.parse(result).edits[0].source).toBe(source);
});
it('keeps inline on its direct provider and restores partial streamed tokens before acceptance',async()=>{
 let calls=0;const base:CompletionProvider={id:'test',name:'Test',async *complete(request){calls++;expect(request.prefix).not.toContain('alice@example.com');const value=request.prefix;for(const character of value)yield character;}};
 const provider=new PrivacyProvider(base,PRIVACY_DEFAULTS,undefined,'');let text='';for await(const part of provider.complete({prefix:'Contact alice@example.com'}))text+=part;
 expect(text).toBe('Contact alice@example.com');expect(calls).toBe(1);
});

it('does not reject ordinary completions ending in short marker-prefix characters',()=>{
 const session=new PiiSession(PRIVACY_DEFAULTS);
 for(const text of ['temperature_F','SHIFT','FTP'])expect(session.restore(text)).toBe(text);
 expect(()=>session.restore('FTPII')).toThrow();
});

it('never restores a credential nested inside an email or custom private value',()=>{
 const session=new PiiSession(PRIVACY_DEFAULTS,['Project private-api-credential Cedar'],['private-api-credential']);
 const input='bob.private-api-credential@example.com Project private-api-credential Cedar';
 const restored=session.restore(session.mask(input));
 expect(restored).not.toContain('private-api-credential');expect(restored).toBe('[REDACTED_SECRET] [REDACTED_SECRET]');
});
it('restores encrypted private words for a later session and clears them when emptied',async()=>{
 const records=new Map<string,{key:string;expiresAt:number}>();
 const vault={available:()=>true,load:async()=>new Map(records),save:async(scope:string,key:string,expiresAt:number)=>{records.set(scope,{key,expiresAt});},remove:async(scope:string)=>{records.delete(scope);}};
 const first=new PrivateTerms(vault);first.set('Alice Example\nProject X');await first.save();
 expect([...records.values()][0].key).toContain('Alice Example');
 const next=new PrivateTerms(vault);await next.restore();expect(next.get()).toEqual(['Alice Example','Project X']);
 next.set('');await next.save();expect(records.size).toBe(0);
});

it('keeps private words in the JupyterLab server-local encrypted vault',async()=>{
 const calls:{url:string;init?:RequestInit}[]=[];let stored:string|null='["Alice Example"]';
 vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>{
  calls.push({url,init});
  if(!init?.method||init.method==='GET')return new Response(JSON.stringify({value:stored}),{status:200,headers:{'Content-Type':'application/json'}});
  const body=JSON.parse(String(init.body)) as {value:string|null};stored=body.value;return new Response(null,{status:204});
 }));
 try{
  const store=new ServerPrivateTermsStore('http://localhost:8888/');
  const first=await store.load();
  expect(first.get('flowtype.private-terms.v1')?.key).toBe('["Alice Example"]');
  await store.save('flowtype.private-terms.v1','["Bob"]',Number.MAX_SAFE_INTEGER);
  expect(stored).toBe('["Bob"]');
  await store.remove('flowtype.private-terms.v1');expect(stored).toBeNull();
  expect(calls[0].url).toBe('http://localhost:8888/flowtype/private-words');
  expect(calls.some(call=>call.url.includes('flowtype-secrets'))).toBe(false);
 }finally{vi.unstubAllGlobals();}
});
