import type {CellEdit,Target} from './notebookEdits';
export interface NewCell {type:'code'|'markdown';source:string}
export interface CellJSON {id?:string;cell_type:string;source:string|string[];[key:string]:unknown}
export interface CellOperationEntry {target:Target;source:string;edit?:CellEdit}
export interface StructuralSnapshot {before:CellJSON[];after:CellJSON[]}
export const cellSource=(cell:CellJSON):string=>Array.isArray(cell.source)?cell.source.join(''):cell.source;
export const structuralEdit=(edit?:CellEdit):boolean=>!!(edit?.delete||edit?.insertBefore?.length||edit?.insertAfter?.length);
export function newCells(value:unknown):NewCell[]{
 if(!Array.isArray(value)||!value.length||value.length>4)throw new Error('Insert between one and four cells beside each selected anchor.');
 return value.map(cell=>{
  if(!cell||!['code','markdown'].includes(cell.type)||typeof cell.source!=='string'||cell.source.length>128000||Object.keys(cell).some(key=>!['type','source'].includes(key)))throw new Error('A new cell needs only type (code or markdown) and source. IDs and metadata are assigned locally.');
  return {type:cell.type,source:cell.source};
 });
}
/** Dry-run against original cell identities. No notebook model or metadata is written. */
export function previewCellOperations(cells:readonly CellJSON[],entries:readonly CellOperationEntry[],idFactory=()=>globalThis.crypto?.randomUUID?.()??`flowtype-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`):CellJSON[]{
 const indexed=new Map<string,CellOperationEntry>(),ids=new Set(cells.map(cell=>cell.id));let inserted=0;
 for(const entry of entries){
  const target=entry.target,cell=cells[target.index];
  if(!cell||cell.id!==target.id||cell.cell_type!==target.type||cellSource(cell)!==target.source||indexed.has(target.id))throw new Error('Notebook cells changed or the proposal contains duplicate targets. Generate a fresh preview.');
  if(structuralEdit(entry.edit)&&(target.from!==0||target.to!==target.source.length))throw new Error('Cell insertion and deletion require a whole-cell selection.');
  indexed.set(target.id,entry);
 }
 const create=(cell:NewCell):CellJSON=>{
  if(++inserted>64)throw new Error('A proposal may insert at most 64 cells. Split this change into stages.');
  let id='';for(let attempt=0;attempt<8;attempt++){id=idFactory();if(id&&!ids.has(id))break;id='';}
  if(!id)throw new Error('Could not allocate a unique cell ID.');ids.add(id);
  return {id,cell_type:cell.type,source:cell.source,metadata:{},...(cell.type==='code'?{outputs:[],execution_count:null}:{})};
 };
 const result=cells.flatMap(cell=>{
  const entry=cell.id?indexed.get(cell.id):undefined;if(!entry)return [cell];
  const edit=entry.edit;
  return [...(edit?.insertBefore??[]).map(create),...(edit?.delete?[]:[{...cell,source:entry.source}]),...(edit?.insertAfter??[]).map(create)];
 });
 if(!result.length)throw new Error('A notebook must retain at least one cell. Insert a replacement or keep one existing cell.');
 return result;
}
export function structuralSnapshot(before:CellJSON[],after:CellJSON[]):StructuralSnapshot{
 if(JSON.stringify({before,after}).length>8_000_000)throw new Error('This structural edit exceeds the session Undo memory limit. Use a smaller notebook or source-only edits.');
 return JSON.parse(JSON.stringify({before,after}));
}
export function assertStructuralRevert(snapshot:StructuralSnapshot,current:readonly CellJSON[]):void{
 if(JSON.stringify(current)!==JSON.stringify(snapshot.after))throw new Error('Notebook cells, metadata or outputs changed after this structural edit. Use notebook Undo or review the current notebook.');
}
export const CELL_STRUCTURE_GUIDANCE='Cell operations: for whole-cell targets only, an edit may include insertBefore and/or insertAfter arrays of {type:"code"|"markdown",source:"new cell source"}, at most four cells per array. Use the selected target id as the anchor; never invent new IDs or metadata. Set delete:true to remove that selected whole cell; omit source and changes for deletion. An insertion-only entry may omit source and changes to preserve its anchor. Omitted targets stay unchanged for a structural proposal. All operations are previews requiring user Apply. Do not delete cells unless requested or clearly necessary to the task; preserve unrelated source and outputs. Do not move cells or change existing cell types. Text selections allow source edits only.';
