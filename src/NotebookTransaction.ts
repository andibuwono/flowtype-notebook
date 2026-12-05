import type {NotebookPanel} from '@jupyterlab/notebook';
import {cellSource,type CellJSON} from './CellOperations';
type SharedNotebook=NonNullable<NotebookPanel['content']['model']>['sharedModel'];
/** Precompute index changes: Jupyter's shared.cells cache updates only after the Yjs transaction. */
export function applyCellSnapshot(shared:SharedNotebook,desired:readonly CellJSON[]):void{
 const current=[...shared.cells],existing=new Map(current.map(cell=>[cell.id,cell])),wanted=new Set(desired.map(cell=>cell.id));
 if(!desired.length||wanted.size!==desired.length||desired.some(cell=>!cell.id))throw new Error('Invalid structural cell identities.');
 const retained=current.filter(cell=>wanted.has(cell.id)).map(cell=>cell.id);
 if(JSON.stringify(retained)!==JSON.stringify(desired.filter(cell=>existing.has(cell.id!)).map(cell=>cell.id)))throw new Error('Cell reordering is not supported in this proposal.');
 const deletions=current.flatMap((cell,index)=>wanted.has(cell.id)?[]:[index]).reverse();
 const insertions=desired.flatMap((cell,index)=>existing.has(cell.id!)?[]:[{index,cell}]);
 type UndoBoundary={undoManager?:{stopCapturing():void}|null};
 const boundaries=[shared,...current].map(model=>(model as unknown as UndoBoundary).undoManager);
 for(const boundary of boundaries)boundary?.stopCapturing();
 try{shared.transact(()=>{
  for(const index of deletions)shared.deleteCell(index);
  for(const {index,cell} of insertions)shared.insertCell(index,JSON.parse(JSON.stringify(cell)) as Parameters<typeof shared.insertCell>[1]);
  for(const cell of desired){const model=existing.get(cell.id!);if(model&&model.getSource()!==cellSource(cell))model.setSource(cellSource(cell));}
 });}finally{for(const boundary of boundaries)boundary?.stopCapturing();}
}
