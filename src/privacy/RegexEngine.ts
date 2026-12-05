import {RE2JS} from 're2js';
import {validatePiiRules,type RuleScanner} from './RegexRules';
const cache=new Map<string,RuleScanner>();
/** RE2 avoids executing configurable backtracking regexes on the UI thread. */
export function compilePiiRules(value:unknown):RuleScanner {
 const rules=validatePiiRules(value),key=JSON.stringify(rules),cached=cache.get(key);if(cached)return cached;
 let totalSize=0;
 const compiled=rules.map((rule,index)=>{
  let regex:RE2JS;
  try{regex=RE2JS.compile(rule.pattern,(rule.flags.includes('i')?RE2JS.CASE_INSENSITIVE:0)|(rule.flags.includes('m')?RE2JS.MULTILINE:0)|(rule.flags.includes('s')?RE2JS.DOTALL:0));}
  catch{throw new Error(`Privacy rule ${index+1}: invalid RE2 pattern. Lookarounds and backreferences are unsupported.`);}
  totalSize+=regex.programSize();if(regex.programSize()>4096||totalSize>16384)throw new Error(`Privacy rule ${index+1}: pattern is too complex.`);
  for(const sample of ['','a','1',' ','\n']){const matcher=regex.matcher(sample);while(matcher.find())if(matcher.start()===matcher.end())throw new Error(`Privacy rule ${index+1}: patterns must not match empty text.`);}
  return {rule,regex};
 });
 const scan:RuleScanner=text=>{
  const matches:ReturnType<RuleScanner>=[];
  for(const {rule,regex} of compiled){if(!rule.enabled)continue;const matcher=regex.matcher(text);
   while(matcher.find()){
    const from=matcher.start(),to=matcher.end(),value=text.slice(from,to);
    if(from===to)throw new Error('A privacy pattern matched empty text. Update the rule before generating.');
    if(rule.name==='MSISDN'){
     const length=value.replace(/\D/g,'').length;
     if(length<9||length>15||/[\p{L}\p{N}_]/u.test(text[from-1]??'')||/[\p{L}\p{N}_]/u.test(text[to]??''))continue;
    }
    if(rule.name==='IPV4'&&value.split('.').some(octet=>Number(octet)>255))continue;
    if(rule.name==='IPV6'){
     const groups=value.split(':').filter(Boolean),compressed=value.includes('::');
     if(groups.length>(compressed?7:8)||(!compressed&&groups.length!==8)||value.split('::').length>2||/[0-9a-f:]/i.test(text[from-1]??'')||/[0-9a-f:]/i.test(text[to]??''))continue;
    }
    if(matches.length>=8192)throw new Error('Too many privacy matches. Reduce the context size.');
    matches.push({from,to,kind:rule.name,secret:rule.redact});
   }
  }
  return matches;
 };
 if(cache.size>=8)cache.delete(cache.keys().next().value!);cache.set(key,scan);return scan;
}
