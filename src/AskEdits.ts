import type {CellEdit,Target} from './notebookEdits';
export const MAX_SELECTED_CHARACTERS=1_000_000;
export const COMPACT_SELECTION_THRESHOLD=32_000;
export const compactEdits=(targets:readonly Target[]):boolean=>targets.reduce((n,target)=>n+target.selected.length,0)>COMPACT_SELECTION_THRESHOLD;
interface TextChange {find:string;replace:string}
/** All anchors refer to the original selected text. Never fuzzy-match, globally replace or apply partially. */
export function applyExactChanges(source:string,value:unknown):string {
 if(!Array.isArray(value)||!value.length||value.length>64)throw new Error('Return between 1 and 64 exact text changes for this cell.');
 const ranges=value.map((change:TextChange)=>{
  if(!change||typeof change.find!=='string'||!change.find||typeof change.replace!=='string'||change.find.length>128000||change.replace.length>128000||Object.keys(change).some(key=>!['find','replace'].includes(key)))throw new Error('Each change needs nonempty exact find text and replacement text.');
  const from=source.indexOf(change.find);
  if(from<0||source.indexOf(change.find,from+1)>=0)throw new Error('A text change does not match exactly once in its selected cell. Use a longer unique anchor.');
  return {from,to:from+change.find.length,text:change.replace};
 }).sort((a,b)=>a.from-b.from);
 for(let index=1;index<ranges.length;index++)if(ranges[index].from<ranges[index-1].to)throw new Error('Text changes overlap. Return non-overlapping changes against the original selection.');
 let result=source;for(const range of ranges.reverse())result=result.slice(0,range.from)+range.text+result.slice(range.to);
 if(result.length>MAX_SELECTED_CHARACTERS+128000)throw new Error('Edited cell exceeds the local preview size limit.');
 return result;
}
export function editResponseSchema(targets:readonly Target[]) {
 const id={type:'string',enum:targets.map(target=>target.id)},source={type:'string',maxLength:128000};
 const inserted={type:'array',minItems:1,maxItems:4,items:{type:'object',properties:{type:{type:'string',enum:['code','markdown']},source},required:['type','source'],additionalProperties:false}};
 const item={type:'object',properties:{id,source,changes:{type:'array',minItems:1,maxItems:64,items:{type:'object',properties:{find:{type:'string',minLength:1,maxLength:128000},replace:source},required:['find','replace'],additionalProperties:false}},delete:{type:'boolean',const:true},note:{type:'string',maxLength:240},insertBefore:inserted,insertAfter:inserted},required:['id'],anyOf:[{required:['source']},{required:['changes']},{required:['delete']},{required:['insertBefore']},{required:['insertAfter']}],additionalProperties:false};
 return {type:'object',properties:{edits:{type:'array',minItems:0,maxItems:targets.length,items:item}},required:['edits'],additionalProperties:false};
}
/** Read-only prefix projection for streaming. Repaired JSON never authorizes an edit. */
export function partialEditPayload(raw:string):Record<string,unknown>|undefined {
 if(raw.length>128000)return;
 let text=raw.trim().replace(/^```(?:json)?\s*\n/,'').replace(/\n```$/,'');
 const stack:string[]=[];let quoted=false;
 for(let index=0;index<text.length;index++){
  const char=text[index];
  if(quoted){
   if(char==='"'){quoted=false;continue;}
   if(char==='\\'){
    const next=text[index+1];
    if(!next){text=text.slice(0,index);break;}
    if(next==='u'){
     const digits=text.slice(index+2,index+6);
     if(digits.length<4){text=text.slice(0,index);break;}
     if(!/^[0-9a-f]{4}$/i.test(digits))return;index+=5;
    }else {if(!'"\\/bfnrt'.includes(next))return;index++;}
   }
  }else if(char==='"')quoted=true;
  else if(char==='{'||char==='['){stack.push(char==='{'?'}':']');if(stack.length>16)return;}
  else if(char==='}'||char===']'){if(stack.pop()!==char)return;}
 }
 if(quoted)text+='"';else text=text.replace(/,\s*$/,'');
 try{const value=JSON.parse(text+stack.reverse().join(''));if(value&&typeof value==='object'&&!Array.isArray(value))return value;}catch{/* Hold incomplete keys/values and malformed frames. */}
}
export function partialPatchEdits(raw:string,targets:readonly Target[]):CellEdit[] {
 const payload=partialEditPayload(raw);if(!Array.isArray(payload?.edits))return [];
 const found=new Map<string,string>(),allowed=new Set(targets.map(target=>target.id));
 for(const edit of payload.edits){
  if(!edit||typeof edit.id!=='string'||!allowed.has(edit.id))continue;
  if(typeof edit.source==='string'){found.set(edit.id,edit.source);continue;}
  if(!Array.isArray(edit.changes))continue;
  const snippets=edit.changes.slice(0,64).filter((change:TextChange)=>change&&typeof change.find==='string').map((change:TextChange,index:number)=>`Change ${index+1}\nFind:\n${change.find}\nReplace with:\n${typeof change.replace==='string'?change.replace:''}`);
  if(snippets.length)found.set(edit.id,snippets.join('\n\n'));
 }
 return targets.filter(target=>found.has(target.id)).map(target=>({id:target.id,source:found.get(target.id)!}));
}
