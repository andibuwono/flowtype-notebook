import type {AskContextScope} from './AskNotebookContext';
export interface FileContext {before:string;after:string;limited:boolean;outline?:string[]}
const NEARBY=40;
const HEADING=/^#{1,6}\s/;
const DEFINITION=/^(?:(?:export\s+)?(?:async\s+)?(?:def|class|function|interface|type|const|let|var)\s|from\s+\S+\s+import\s|import\s|[A-Za-z_]\w*\s*(?:\(\)\s*\{|=(?!=)))/;
/** Read-only text around the selected lines, bounded by characters. The text nearest the selection stays. */
export function fileContext(source:string,from:number,to:number,scope:AskContextScope,limit:number,markdown=false):FileContext|undefined {
  if(scope==='off'||limit<64)return;
  let before=source.slice(0,from),after=scope==='previous'?'':source.slice(to);
  if(scope==='surrounding'){before=before.split('\n').slice(-NEARBY-1).join('\n');after=after.split('\n').slice(0,NEARBY+1).join('\n');}
  if(!before.trim()&&!after.trim())return;
  if(before.length+after.length<=limit)return {before,after,limited:before.length!==from||after.length!==source.length-to};
  // Names from the parts that do not fit are worth more than a few extra lines.
  const text=Math.floor(limit*.8),above=Math.min(before.length,Math.max(Math.floor(text*.6),text-after.length)),below=Math.min(after.length,text-above);
  const cutAbove=before.length-above,cutBelow=below,outline:string[]=[];let room=limit-above-below;
  for(const line of [...before.slice(0,cutAbove).split('\n'),...after.slice(cutBelow).split('\n')]){
    if(!(markdown?HEADING:DEFINITION).test(line)||line.length>200)continue;
    room-=line.length+4;if(room<0)break;outline.push(line);
  }
  before=before.slice(cutAbove);after=after.slice(0,cutBelow);
  // Whole lines only, so a cut name is never mistaken for a real one.
  if(cutAbove)before=before.slice(before.indexOf('\n')+1);
  if(cutBelow<source.length-to&&after.includes('\n'))after=after.slice(0,after.lastIndexOf('\n')+1);
  return {before,after,limited:true,...(outline.length?{outline}:{})};
}
