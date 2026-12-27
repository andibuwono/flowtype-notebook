import type {PiiRule,RuleScanner} from './RegexRules';
import type {KeyVault} from '../KeyVault';
export interface PrivacySettings {piiEnabled:boolean;piiEmail:boolean;piiPhone:boolean;piiIP:boolean;piiRules?:PiiRule[]}
export const PRIVACY_DEFAULTS:PrivacySettings={piiEnabled:true,piiEmail:true,piiPhone:true,piiIP:true};
export const PII_RULE='Preserve FTPII_ placeholders exactly. They represent protected local values. Never expand, guess, or change them.';
const PRIVATE_TERMS_SCOPE='flowtype.private-terms.v1';
export class PrivateTerms {
 private terms:string[]=[];revision=0;
 constructor(private vault?:Pick<KeyVault,'available'|'load'|'save'|'remove'>){}
 get():string[]{return [...this.terms];}
 private normalize(text:string):string[]{
  const terms=[...new Set(text.split('\n').map(row=>row.trim()).filter(Boolean))];
  if(terms.length>100||terms.some(term=>term.length<3||term.length>200))throw new Error('Use up to 100 private values, each 3–200 characters.');
  return terms;
 }
 set(text:string):void {
  this.terms=this.normalize(text);this.revision++;
 }
 clear():void{this.terms=[];this.revision++;}
 /** Load the encrypted browser-local private words; corrupt or unavailable storage is ignored. */
 async restore():Promise<void>{
  if(!this.vault?.available())return;
  try{
   const saved=await this.vault.load();const record=saved.get(PRIVATE_TERMS_SCOPE);if(!record)return;
   const value:unknown=JSON.parse(record.key);if(!Array.isArray(value)||value.some(item=>typeof item!=='string'))return;
   this.terms=this.normalize(value.join('\n'));this.revision++;
  }catch{/* Unavailable encryption leaves private words session-only. */}
 }
 /** Persist encrypted private words for later sessions; an empty list removes the stored record. */
 async save():Promise<void>{
  if(!this.vault?.available())return;
  try{
   if(!this.terms.length){await this.vault.remove(PRIVATE_TERMS_SCOPE);return;}
   await this.vault.save(PRIVATE_TERMS_SCOPE,JSON.stringify(this.terms),Number.MAX_SAFE_INTEGER);
  }catch{/* Keep the in-memory session list if encrypted storage fails. */}
 }
}
export class PrivacyError extends Error {constructor(message='A protected placeholder was changed or incomplete. Generate again; nothing was applied.'){super(message);this.name='PrivacyError';}}
export class PiiSession {
 private nonce=Array.from(crypto.getRandomValues(new Uint8Array(8)),v=>v.toString(16).padStart(2,'0')).join('');
 private originals=new Map<string,string>();private values=new Map<string,string>();
 get hasProtectedValues():boolean{return this.values.size>0;}
 readonly prefix=`FTPII_`;
 constructor(private settings:PrivacySettings,private terms:readonly string[]=[],private credentials:readonly string[]=[],private scanRules?:RuleScanner){if(settings.piiRules&&!scanRules)throw new PrivacyError('Privacy rules must be validated before generating.');}
 mask(text:string):string {
  const spans:{from:number;to:number;kind:string;secret?:boolean}[]=[];
  const literal=(term:string,kind:string,secret=false)=>{let at=0;while(term&&(at=text.indexOf(term,at))>=0){const word=(s:string)=>/[\p{L}\p{N}_]/u.test(s);if(secret||(!word(term[0])||!word(text[at-1]??''))&&(!word(term.at(-1)!)||!word(text[at+term.length]??'')))spans.push({from:at,to:at+term.length,kind,secret});at+=term.length;}};
  for(const value of this.credentials)if(value.length>=8)literal(value,'SECRET',true);
  if(this.settings.piiEnabled){
   const scan=(pattern:RegExp,kind:string,valid:(value:string)=>boolean=()=>true)=>{for(const match of text.matchAll(pattern))if(valid(match[0]))spans.push({from:match.index!,to:match.index!+match[0].length,kind,secret:kind==='SECRET'});};
   scan(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g,'SECRET');
   // Existing markers can safely be echoed across later Pi requests in this session.
   scan(/FTPII_[A-Za-z0-9_]*/gi,'LITERAL',value=>!this.values.has(value));
   for(const term of this.terms)literal(term,'PRIVATE');
   if(this.scanRules)spans.push(...this.scanRules(text));
   else {
   if(this.settings.piiEmail)scan(/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/g,'EMAIL');
   if(this.settings.piiPhone)scan(/(?<![\p{L}\p{N}_])(?:\+\d[\d ()-]{7,24}\d|0\d{8,14}|\(?\d{2,4}\)?[ -]\d{3,4}[ -]\d{3,4})(?![\p{L}\p{N}_])/gu,'PHONE',value=>{const n=value.replace(/\D/g,'').length;return n>=9&&n<=15;});
   if(this.settings.piiIP)scan(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g,'IP',value=>value.split('.').every(n=>Number(n)<=255));
   }
  }
  const protectedRanges=[...text.matchAll(/FTPII_[A-Za-z0-9_]+/g)].filter(match=>this.values.has(match[0])).map(match=>({from:match.index!,to:match.index!+match[0].length}));
  // A broader email/private-word match must never restore a credential nested
  // inside it. Redact the full overlapping value before choosing spans.
  const secrets=spans.filter(span=>span.secret);
  for(const span of spans)if(secrets.some(secret=>span.from<secret.to&&span.to>secret.from)){span.secret=true;span.kind='SECRET';}
  spans.sort((a,b)=>a.from-b.from||Number(b.secret)-Number(a.secret)||(b.to-b.from)-(a.to-a.from));
  let result='',end=0;
  for(const span of spans){if(span.from<end||protectedRanges.some(range=>span.from>=range.from&&span.to<=range.to))continue;const original=text.slice(span.from,span.to);let token=this.originals.get(original);if(!token){if(this.values.size>=4096)throw new PrivacyError('Too many protected values. Reduce the context size.');token=`FTPII_${span.kind}_${this.nonce}_${this.values.size+1}_END`;this.originals.set(original,token);this.values.set(token,span.secret?'[REDACTED_SECRET]':original);}result+=text.slice(end,span.from)+token;end=span.to;}
  return result+text.slice(end);
 }
 /** Preserve protocol IDs; protect the text inside known notebook/context envelopes. */
 maskValue(value:unknown,key=''):unknown {
  if(typeof value==='string')return ['id','type','role','toolCallId'].includes(key)?value:this.mask(value);
  if(Array.isArray(value))return value.map(item=>this.maskValue(item));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([name,item])=>[name,this.maskValue(item,name)]));
  return value;
 }
 maskStructured(text:string):string {let value:unknown;try{value=JSON.parse(text);}catch{return this.mask(text);}return JSON.stringify(this.maskValue(value));}
 restore(text:string,json=false):string {const stream=this.restorer(json);return stream.push(text,true);}
 restoreValue<T>(value:T):T {
  if(typeof value==='string')return this.restore(value) as T;
  if(Array.isArray(value))return value.map(item=>this.restoreValue(item)) as T;
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,this.restoreValue(item)])) as T;
  return value;
 }
 restorer(json=false):{push:(text:string,final?:boolean)=>string} {
  let pending='';
  return {push:(chunk,final=false)=>{
   if(!this.settings.piiEnabled&&this.values.size===0)return chunk;
   pending+=chunk;let output='';
   while(pending){const start=pending.toUpperCase().indexOf(this.prefix);
    if(start>=0){output+=pending.slice(0,start);pending=pending.slice(start);const token=pending.match(/^FTPII_[A-Z][A-Z0-9_]*_[0-9a-f]{16}_[0-9]+_END/)?.[0];if(!token){if(final||pending.length>160)throw new PrivacyError();break;}const value=this.values.get(token);if(value===undefined)throw new PrivacyError();output+=json?JSON.stringify(value).slice(1,-1):value;pending=pending.slice(token.length);continue;}
    let keep=0;for(let n=1;n<this.prefix.length;n++)if(pending.toUpperCase().endsWith(this.prefix.slice(0,n)))keep=n;
    if(final){if(keep>=5)throw new PrivacyError();output+=pending;pending='';break;}output+=keep?pending.slice(0,-keep):pending;pending=keep?pending.slice(-keep):'';break;
   }
   return output;
  }};
 }
 close():void{this.originals.clear();this.values.clear();}
}
