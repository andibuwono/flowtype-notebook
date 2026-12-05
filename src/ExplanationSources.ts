import type {NotebookContext} from './NotebookContext';
import type {Target} from './notebookEdits';
export interface ExplanationSource {id:string;index:number;type:string;source:string;kind:'selected'|'context';truncated:boolean}
/** The display ledger contains only source actually included in the request. */
export function explanationSources(targets:readonly Target[],context:NotebookContext|undefined,cells:readonly {id:string;type:string}[]):ExplanationSource[]{
 const sources=new Map<number,ExplanationSource>();
 for(const target of targets)sources.set(target.index,{id:target.id,index:target.index,type:target.type,source:target.selected,kind:'selected',truncated:target.selected!==target.source});
 for(const row of context?.cells??[]){const cell=cells[row.cell-1];if(cell&&!sources.has(row.cell-1))sources.set(row.cell-1,{...cell,index:row.cell-1,source:row.source,kind:'context',truncated:row.truncated});}
 for(const row of context?.definitions??[]){const cell=cells[row.cell-1];if(cell&&!sources.has(row.cell-1))sources.set(row.cell-1,{...cell,index:row.cell-1,source:row.lines.join('\n'),kind:'context',truncated:true});}
 return [...sources.values()].sort((a,b)=>a.index-b.index);
}
