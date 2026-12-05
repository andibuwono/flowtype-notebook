import {notebookContext,type NotebookContext,type NotebookSource} from './NotebookContext';
export type AskContextScope='off'|'previous'|'surrounding'|'whole';
export interface AskNotebookContext extends NotebookContext {
 scope:AskContextScope;
 coverage:{available:number;included:number;truncated:number;limited:boolean};
}
/** Read-only source, bounded by actual JSON characters. No output or model calls. */
export function askNotebookContext(sources:readonly NotebookSource[],focus:number,limit:number,scope:AskContextScope,query=''):AskNotebookContext|undefined {
 if(scope==='off'||limit<256)return;
 const candidates=sources.filter(cell=>cell.source.trim() && (scope!=='previous'||cell.index<focus));
 const result:AskNotebookContext={activeCell:focus+1,scope,definitions:[],cells:candidates.map(cell=>({cell:cell.index+1,type:cell.type,source:cell.source,truncated:false})),coverage:{available:candidates.length,included:candidates.length,truncated:0,limited:false}};
 if(!candidates.length)return;
 if(candidates.reduce((n,cell)=>n+cell.source.length,0)<=limit && JSON.stringify(result).length<=limit)return result;
 result.cells=[];result.coverage.limited=true;
 // Retain a compact preceding-definition outline before distributing the remaining budget.
 result.definitions=notebookContext(candidates,focus,Math.floor(limit*.25))?.definitions??[];
 const words=new Set(query.toLowerCase().match(/[a-z_][a-z_0-9]{3,}/g)??[]);
 const ranked=candidates.map(cell=>{const lower=cell.source.slice(0,24000).toLowerCase();return {cell,score:[...words].slice(0,100).reduce((score,word)=>score+(lower.includes(word)?1:0),0)};}).sort((a,b)=>b.score-a.score||Math.abs(a.cell.index-focus)-Math.abs(b.cell.index-focus)||a.cell.index-b.cell.index);
 for(const {cell} of ranked){
  const row={cell:cell.index+1,type:cell.type,source:cell.source.length<=limit?cell.source:'',truncated:false};result.cells.push(row);
  result.coverage.included=new Set([...result.definitions,...result.cells].map(item=>item.cell)).size;
  if(cell.source.length<=limit && JSON.stringify(result).length<=limit)continue;
  row.truncated=true;row.source='';result.coverage.truncated++;
  let low=0,high=Math.min(2000,cell.source.length);
  const excerpt=(size:number)=>{const tail=Math.floor(size*.35);return cell.source.slice(0,Math.ceil(size*.65))+'\n…\n'+(tail?cell.source.slice(-tail):'');};
  while(low<high){const mid=Math.ceil((low+high)/2);row.source=excerpt(mid);if(JSON.stringify(result).length<=limit)low=mid;else high=mid-1;}
  row.source=excerpt(low);
  if(low<Math.min(80,cell.source.length)){result.cells.pop();result.coverage.truncated--;}
 }
 result.cells.sort((a,b)=>a.cell-b.cell);result.coverage.included=new Set([...result.definitions,...result.cells].map(item=>item.cell)).size;
 // Tiny budgets or metadata digit growth must not overflow the declared cap.
 while(JSON.stringify(result).length>limit && result.cells.length){const row=result.cells.pop()!;if(row.truncated)result.coverage.truncated--;result.coverage.included=new Set([...result.definitions,...result.cells].map(item=>item.cell)).size;}
 if(JSON.stringify(result).length>limit)return;
 return result.coverage.included?result:undefined;
}
