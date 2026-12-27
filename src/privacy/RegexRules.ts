/** Public patterns are persisted; actual private values belong in PrivateTerms. */
export interface PiiRule {name:string;pattern:string;flags:string;enabled:boolean;redact:boolean}
export interface RuleMatch {from:number;to:number;kind:string;secret:boolean}
export type RuleScanner=(text:string)=>RuleMatch[];
export const DEFAULT_PII_RULES:readonly PiiRule[]=[
 {name:'EMAIL',pattern:String.raw`[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}`,flags:'i',enabled:true,redact:false},
 {name:'MSISDN',pattern:String.raw`\+?[0-9]{8,15}\b|\+?\(?[0-9]{1,4}\)?[ -][0-9 ()-]{6,20}[0-9]\b`,flags:'',enabled:true,redact:false},
 {name:'ORDER_NUMBERS',pattern:String.raw`ORD-[0-9]{6}`,flags:'',enabled:true,redact:false},
 {name:'IPV4',pattern:String.raw`\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b`,flags:'',enabled:true,redact:false},
 {name:'IPV6',pattern:String.raw`\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b|(?:\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}\b)?`,flags:'i',enabled:true,redact:false},
 {name:'API_TOKEN',pattern:String.raw`\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b`,flags:'',enabled:true,redact:true},
 {name:'BEARER_TOKEN',pattern:String.raw`\bBearer[ \t]+[A-Za-z0-9._~+/=-]{12,}`,flags:'i',enabled:true,redact:true},
 {name:'JWT',pattern:String.raw`\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b`,flags:'',enabled:true,redact:true}
];
export function defaultPiiRules(legacy?:{piiEmail?:boolean;piiPhone?:boolean;piiIP?:boolean}):PiiRule[]{
 return DEFAULT_PII_RULES.map(rule=>({...rule,enabled:rule.name==='EMAIL'?(legacy?.piiEmail??rule.enabled):rule.name==='MSISDN'?(legacy?.piiPhone??rule.enabled):(rule.name==='IPV4'||rule.name==='IPV6')?(legacy?.piiIP??rule.enabled):rule.enabled}));
}
export function validatePiiRules(value:unknown):PiiRule[]{
 if(!Array.isArray(value)||value.length>16)throw new Error('Use up to 16 privacy regex rules.');
 const names=new Set<string>();
 return value.map((rule,index)=>{
  const fail=()=>{throw new Error(`Privacy rule ${index+1}: use a unique name, a pattern of 1–300 characters, flags i/m/s, and boolean options.`);};
  if(!rule||typeof rule!=='object'||typeof rule.name!=='string'||!/^[A-Z][A-Z0-9_]{0,23}$/.test(rule.name)||names.has(rule.name)||typeof rule.pattern!=='string'||!rule.pattern.length||rule.pattern.length>300||typeof rule.flags!=='string'||!/^[ims]*$/.test(rule.flags)||new Set(rule.flags).size!==rule.flags.length||typeof rule.enabled!=='boolean'||typeof rule.redact!=='boolean')return fail();
  // RE2 has bounded repetition limits. Reject large expansions before compilation.
  if([...rule.pattern.matchAll(/\{(\d+)(?:,(\d*))?\}/g)].some(match=>Number(match[1])>256||(match[2]&&Number(match[2])>256)))throw new Error(`Privacy rule ${index+1}: counted repetitions must be at most 256.`);
  names.add(rule.name);return {name:rule.name,pattern:rule.pattern,flags:rule.flags,enabled:rule.enabled,redact:rule.redact};
 });
}
