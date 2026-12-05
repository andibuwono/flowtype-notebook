import {it,expect} from 'vitest';
import {compilePiiRules} from '../src/privacy/RegexEngine';
import {defaultPiiRules,validatePiiRules,type PiiRule} from '../src/privacy/RegexRules';
import {PiiSession,PRIVACY_DEFAULTS} from '../src/privacy/PII';
import {PrivacyProvider} from '../src/privacy/PrivacyProvider';
import {normalizeSettings} from '../src/config';
import type {CompletionProvider,CompletionRequest} from '../src/providers/types';
const session=(rules=defaultPiiRules())=>new PiiSession({...PRIVACY_DEFAULTS,piiRules:rules},[],[],compilePiiRules(rules));
const custom:PiiRule={name:'STAFF_ID',pattern:String.raw`\bEMP-[0-9]{6}\b`,flags:'i',enabled:true,redact:false};
it('protects common email, MSISDN, formatted phones, IPv4 and IPv6 by default',()=>{
 const pii=session();
 for(const value of ['alice@example.com','6281234567890','+6281234567890','081234567890','+62 812-3456-7890','(212) 555-1234','192.168.1.12','2001:db8::1','::1','2001:0db8:85a3:0000:0000:8a2e:0370:7334']){
  const source=`contact = '${value}'`,masked=pii.mask(source);expect(masked).not.toContain(value);expect(pii.restore(masked)).toBe(source);
 }
 const adjacent='6281234567890 081234567890',masked=pii.mask(adjacent);expect(masked).not.toContain('6281234567890');expect(masked).not.toContain('081234567890');expect(pii.restore(masked)).toBe(adjacent);
 expect(pii.mask('prefix6281234567890suffix')).toBe('prefix6281234567890suffix');
 expect(pii.mask('999.999.999.999')).toBe('999.999.999.999');
});
it('redacts API tokens, bearer tokens and JWTs rather than restoring them',()=>{
 const pii=session();
 const segment=(data:object)=>Buffer.from(JSON.stringify(data)).toString('base64url');
 const fixtureJwt=[segment({alg:'HS256',typ:'JWT'}),segment({sub:'test-user'}),'synthetic-signature'].join('.');
 for(const value of ['sk-12345678901234567890','github_pat_123456789012345678901234','Bearer abcdefghijklmnopqrstuvwxyz',fixtureJwt]){
  const masked=pii.mask(value);expect(masked).not.toContain(value);expect(pii.restore(masked)).toBe('[REDACTED_SECRET]');
 }
});
it('supports user patterns, flags, disabled rules and configurable permanent redaction',()=>{
 const pii=session([custom]),source='EMP-123456 emp-654321';const masked=pii.mask(source);
 expect(masked).not.toContain('123456');expect(masked).not.toContain('654321');expect(pii.restore(masked)).toBe(source);
 expect(session([{...custom,enabled:false}]).mask(source)).toBe(source);
 const permanent=session([{...custom,redact:true}]);expect(permanent.restore(permanent.mask(source))).toBe('[REDACTED_SECRET] [REDACTED_SECRET]');
});
it('uses UTF-16 offsets correctly after emoji and restores every stream split',()=>{
 const pii=session([custom]),source='😀 EMP-123456 café',masked=pii.mask(source);expect(masked).toMatch(/^😀 FTPII_STAFF_ID_/);
 for(let at=0;at<=masked.length;at++){const stream=pii.restorer();expect(stream.push(masked.slice(0,at))+stream.push(masked.slice(at),true)).toBe(source);}
});
it('rejects invalid/empty patterns, unsupported features, excessive rules and complexity',()=>{
 for(const pattern of ['(','','a*','\\b','(?<=a)b','(a)\\1','a{99999}'])expect(()=>compilePiiRules([{...custom,pattern}])).toThrow();
 expect(()=>validatePiiRules([custom,custom])).toThrow();expect(()=>validatePiiRules([{...custom,flags:'g'}])).toThrow();
 expect(()=>validatePiiRules(Array.from({length:17},(_,i)=>({...custom,name:`ID_${i}`})))).toThrow();
});
it('runs traditionally catastrophic patterns with RE2 without backtracking',()=>{
 const scan=compilePiiRules([{...custom,pattern:'(a+)+$'}]);expect(scan('a'.repeat(100000)+'!')).toEqual([]);
});
it('migrates legacy detection toggles and persists public regex configuration',()=>{
 const legacy=normalizeSettings({piiEmail:false,piiPhone:false,piiIP:false});expect(legacy.piiRules!.filter(rule=>['EMAIL','MSISDN','IPV4','IPV6'].includes(rule.name)).every(rule=>!rule.enabled)).toBe(true);
 const updated=normalizeSettings({piiRules:[custom]});expect(JSON.parse(JSON.stringify(updated)).piiRules).toEqual([custom]);
 expect(normalizeSettings({piiRules:[]}).piiRules).toEqual([]);
 expect(defaultPiiRules().filter(rule=>['MSISDN','IPV4','IPV6','API_TOKEN','BEARER_TOKEN','JWT'].includes(rule.name)).every(rule=>rule.enabled)).toBe(true);
});
it('protects custom values on the production provider path and restores streamed JSON',async()=>{
 let captured:CompletionRequest|undefined;
 const base:CompletionProvider={id:'mock',name:'Mock',async *complete(request){captured=request;const source=JSON.parse(request.prompt!).targets[0].source;const result=JSON.stringify({edits:[{id:'cell',source}]});for(const character of result)yield character;}};
 const provider=new PrivacyProvider(base,{...PRIVACY_DEFAULTS,piiRules:[custom]},undefined,'');
 const source='staff = "EMP-123456"';let output='';for await(const chunk of provider.complete({prefix:'',prompt:JSON.stringify({purpose:'edit',targets:[{id:'cell',source}]})}))output+=chunk;
 expect(captured!.prompt).not.toContain('EMP-123456');expect(JSON.parse(output).edits[0].source).toBe(source);
});
it('fails closed before any request when saved patterns are invalid',async()=>{
 let calls=0;const base:CompletionProvider={id:'mock',name:'Mock',async *complete(){calls++;yield 'unused';}};
 const provider=new PrivacyProvider(base,{...PRIVACY_DEFAULTS,piiRules:[{...custom,pattern:'(?=bad)'}]},undefined,'');
 await expect(async()=>{for await(const _ of provider.complete({prefix:'private data'})){/* no result */}}).rejects.toThrow('invalid RE2');expect(calls).toBe(0);
});

it('supports custom rule names containing the placeholder end-marker word',()=>{
 const pii=session([{...custom,name:'PRIVATE_END_ID'}]),source='EMP-123456',masked=pii.mask(source);
 for(let at=0;at<=masked.length;at++){const stream=pii.restorer();expect(stream.push(masked.slice(0,at))+stream.push(masked.slice(at),true)).toBe(source);}
});
