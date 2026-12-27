import {assertStructuralRevert,type StructuralSnapshot,type CellJSON} from './CellOperations';
import type {CellState} from './notebookEdits';
export interface HistoricalCell extends CellState {index:number;before:string;label?:string}
export interface HistoricalEdit {files?:readonly import("./CompanionFiles").FileChange[];id:number;path:string;time:number;connection:string;cells:HistoricalCell[];reverted:boolean;structural?:StructuralSnapshot;
  /** What the person asked for. */
  title?:string}
/** Tab-local applied edits only; never sent to a model or serialized. */
export class EditHistory {
  private entries:HistoricalEdit[]=[];private sequence=0;
  constructor(private limit=100,private characterLimit=8_000_000){}
  get all():readonly HistoricalEdit[]{return this.entries;}
  record(path:string,connection:string,cells:HistoricalCell[],structural?:StructuralSnapshot,files?:HistoricalEdit["files"],title?:string):HistoricalEdit|undefined {
    const changed=cells.filter(cell=>cell.before!==cell.source||!!structural&&!!cell.label).map(cell=>({...cell}));
    if(!changed.length&&!structural&&!files?.length)return;
    const entry={id:++this.sequence,path,connection,time:Date.now(),cells:changed,files,reverted:false,...(structural?{structural}:{}),...(title?{title}:{})};
    this.entries.unshift(entry);
    const size=(item:HistoricalEdit)=>item.cells.reduce((n,cell)=>n+cell.before.length+cell.source.length,0)+(item.structural?JSON.stringify(item.structural).length:0)+(item.files??[]).reduce((n,f)=>n+(f.before?.length??0)+(f.after?.length??0),0);
    let total=this.entries.reduce((n,item)=>n+size(item),0);
    while(this.entries.length>this.limit||total>this.characterLimit)total-=size(this.entries.pop()!);
    return this.entries.includes(entry)?entry:undefined;
  }
  assertRevertible(entry:HistoricalEdit,cells:readonly CellState[],notebook?:readonly CellJSON[]):void {
    if(!this.entries.includes(entry)||entry.reverted)throw new Error('This change is already undone, or is no longer in History.');
    if(entry.structural){if(!notebook)throw new Error('Open the notebook to undo this change.');assertStructuralRevert(entry.structural,notebook);return;}
    for(const edited of entry.cells){const current=cells[edited.index];if(!current||current.id!==edited.id||current.type!==edited.type||current.source!==edited.source)throw new Error('A cell changed after this. Undo it in the notebook instead.');}
  }
  clear():void{this.entries=[];}
}
/** Group by actual notebook adjacency, independent of selection order. */
export function selectionGroups(indexes:readonly number[]):number[][] {
  const groups:number[][]=[];
  for(const index of [...new Set(indexes)].sort((a,b)=>a-b)){const last=groups.at(-1);if(last&&last.at(-1)===index-1)last.push(index);else groups.push([index]);}
  return groups;
}
