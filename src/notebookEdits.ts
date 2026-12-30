import {newCells,structuralEdit,type NewCell} from './CellOperations';
import {applyExactChanges,compactEdits,MAX_SELECTED_CHARACTERS,partialPatchEdits,partialEditPayload} from './AskEdits';
import {notebookMarkdown,withoutCellMarkers,type NotebookMarkdownOptions} from './NotebookMarkdown';
import {assertAskFits} from './ContextBudget';
import type {FileContext} from './FileContext';
import type {AskPurpose} from './AskSidekick';
import type { OutputContext } from './AskOutputs';
import type { LibraryExcerpt } from './LibraryIndex';
import type { NotebookContext } from './NotebookContext';
export interface CellState {id:string;source:string;type:string}
export interface Target extends CellState {index:number;from:number;to:number;selected:string}
export interface CellEdit {id:string;source:string;/** Why the model made this change. Shown in the review, never applied. */note?:string;delete?:true;insertBefore?:NewCell[];insertAfter?:NewCell[]}
export function captureTargets(cells:readonly CellState[],indexes:readonly number[],selection?:{from:number;to:number}):Target[] {
  if(!indexes.length)throw new Error('Select a cell first.');
  return indexes.map(index=>{
    const cell=cells[index];if(!cell)throw new Error('A selected cell no longer exists.');
    const from=indexes.length===1 && selection ? Math.min(selection.from,selection.to) : 0;
    const to=indexes.length===1 && selection ? Math.max(selection.from,selection.to) : cell.source.length;
    if(from<0 || to>cell.source.length)throw new Error('Invalid text selection.');
    return {...cell,index,from,to,selected:cell.source.slice(from,to)};
  });
}
export function assertTargetsCurrent(targets:readonly Target[],cells:readonly CellState[]):void {
  for(const target of targets) {
    const cell=cells[target.index];
    if(!cell || cell.id!==target.id || cell.source!==target.source || cell.type!==target.type)throw new Error('Selected cells changed. Close Ask and select them again.');
  }
}
/** One cell's new text and its new cells sometimes arrive as two entries. Join them only when nothing overlaps. */
/** Reads new cells that a model listed as their own entry, only when the entry says or leaves no doubt where they go. */
function placeNewCells(entry:Record<string,unknown>,rows:Record<string,unknown>[],targets:readonly Target[]):boolean {
  const {type,source,cells,insertAfter}=entry,keys=Object.keys(entry),only=(...names:string[])=>keys.every(key=>names.includes(key));
  const known=(id:unknown)=>targets.some(target=>target.id===id);
  let added:unknown[],anchor:unknown;
  if(['code','markdown'].includes(type as string)&&typeof source==='string'&&only('type','source','note','insertAfter')){
    added=[{type,source}];
    if(typeof insertAfter==='string')anchor=insertAfter;
    else if(insertAfter===true||insertAfter===undefined&&targets.length===1)anchor=rows.at(-1)?.id;
    else return false;
  }else if(Array.isArray(cells)&&cells.length&&typeof insertAfter==='string'&&!known(entry.id)&&only('id','cells','note','insertAfter')){added=cells;anchor=insertAfter;}
  else return false;
  const row=rows.find(item=>item.id===anchor);
  if(!row||!known(anchor)||row.delete||row.insertAfter!==undefined&&!Array.isArray(row.insertAfter))return false;
  row.insertAfter=[...(row.insertAfter as unknown[]|undefined??[]),...added];return true;
}
function mergedEntries(edits:unknown,targets:readonly Target[]):unknown {
  if(!Array.isArray(edits)||edits.some(edit=>!edit||typeof edit!=='object'))return edits;
  const rows:Record<string,unknown>[]=[];
  for(const entry of edits as Record<string,unknown>[]){
    if(placeNewCells(entry,rows,targets))continue;
    const edit=!('id' in entry)&&rows.length&&targets.length===1?{id:targets[0].id,...entry}:entry;
    const first=rows.find(row=>row.id===edit.id),extra=Object.keys(edit).filter(key=>!['id','note'].includes(key));
    if(first&&!first.delete&&extra.length&&extra.every(key=>key==='source'?first.source===edit.source:['insertBefore','insertAfter'].includes(key)&&!(key in first)))for(const key of extra)first[key]=edit[key];
    else rows.push({...edit});
  }
  return rows;
}
/** A complete reply can end in a stray quote or backtick. Text cut off before its closing brackets still fails. */
function replyJson(text:string):unknown {
  try{return JSON.parse(text);}catch(error){const trimmed=text.replace(/\}\s*["'`]+\s*$/,'}');if(trimmed===text)throw error;return JSON.parse(trimmed);}
}
export function parseEdits(raw:string,targets:readonly Target[]):CellEdit[] {
  if(raw.length>256000)throw new Error('Edit response exceeds the local size limit.');
  const clean=raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1');
  let value:unknown;try {value=replyJson(clean);}catch{throw new Error('Incomplete or malformed edit response. Generate again or increase the token cap.');}
  const edits=mergedEntries((value as {edits?:unknown})?.edits,targets);
  // A cell that is left out stays as it is.
  if(!Array.isArray(edits)||edits.length>targets.length)throw new Error('The response must include at most one edit for each selected cell.');
  const found=new Map<string,CellEdit>(),allowed=new Map(targets.map(target=>[target.id,target]));
  for(const edit of edits){
    if(!edit||typeof edit.id!=='string'||!allowed.has(edit.id)||found.has(edit.id))throw new Error('The response contains invalid or duplicate cell edits.');
    const target=allowed.get(edit.id)!;let source:string;
    const operation:Partial<CellEdit>={};
    if(Object.keys(edit).some(key=>!['id','source','changes','delete','insertBefore','insertAfter','note'].includes(key)))throw new Error('Unknown cell operation fields.');
    if('delete' in edit){if(edit.delete!==true||'source' in edit||'changes' in edit)throw new Error('Deletion requires delete:true without source or changes.');operation.delete=true;}
    for(const key of ['insertBefore','insertAfter'] as const)if(key in edit&&!(Array.isArray(edit[key])&&!edit[key].length))operation[key]=newCells(edit[key]);
    if(structuralEdit(operation as CellEdit)&&(target.from!==0||target.to!==target.source.length))throw new Error('Cell insertion and deletion require a whole-cell selection.');
    if(operation.delete)source='';
    else if(!('source' in edit)&&!('changes' in edit)&&structuralEdit(operation as CellEdit))source=target.selected;
    else if('changes' in edit){
      if('source' in edit)throw new Error('Return either source or exact changes for a cell, never both.');
      source=applyExactChanges(target.selected,edit.changes);
    }else {if(typeof edit.source!=='string'||edit.source.length>128000)throw new Error('The response contains invalid cell source.');source=withoutCellMarkers(edit.source,target.source);
      // Cells do not end in a newline. A model that adds one did not ask for a blank line.
      if(target.from===0&&target.to===target.source.length&&!target.source.endsWith('\n')&&source.endsWith('\n'))source=source.replace(/\n+$/,'');}
    const note=typeof edit.note==='string'?edit.note.replace(/\s+/g,' ').trim().slice(0,240):'';
    found.set(edit.id,{id:edit.id,source,...operation,...(note?{note}:{})});
  }
  return targets.filter(target=>found.has(target.id)).map(target=>found.get(target.id)!);
}
export function replacedCell(target:Target,edit:CellEdit):string {
  if(edit.id!==target.id)throw new Error('Cell target mismatch.');
  return target.source.slice(0,target.from)+edit.source+target.source.slice(target.to);
}
export function editChangesTarget(target:Target,edit:CellEdit):boolean {
  return structuralEdit(edit)||replacedCell(target,edit)!==target.source;
}
export interface AskPromptOptions extends NotebookMarkdownOptions {kernelHints?:{receiver:string;members:string[]};contextWindow?:number;maxTokens?:number;/** The rest of the cell around a text selection. */aroundSelection?:FileContext}
export function askPrompt(instruction:string,targets:readonly Target[],context?:NotebookContext,libraries:readonly LibraryExcerpt[]=[],outputs:readonly OutputContext[]=[],purpose:AskPurpose='edit',options:AskPromptOptions={}):string {
  if(targets.reduce((n,target)=>n+target.selected.length,0)>MAX_SELECTED_CHARACTERS)throw new Error('Selection exceeds the frontend limit of 1,000,000 characters. Select fewer cells.');
  const view=notebookMarkdown(targets,context,options),sparse=compactEdits(targets);
  const metadata=view.cells.map(({sourceRange,...cell})=>cell);
  // The request stays first: with a long cell after it, models copied anchors more reliably in evals.
  const payload={instruction,purpose,format:'cell-markdown-v1',notebookViewId:view.viewId,targets:metadata.filter(cell=>cell.editable).map(cell=>{const target=targets.find(target=>target.id===cell.id)!;const whole=target.from===0&&target.to===target.source.length;return {...cell,selection:whole?'whole-cell':'text',allowCellOperations:whole};}),notebookMarkdown:view.markdown,
    ...(context?{readOnlyNotebookContext:{...context,definitions:context.definitions.map(row=>({cell:row.cell})),cells:metadata.filter(cell=>!cell.editable)}}:{}),
    ...(options.aroundSelection?{readOnlyAroundSelection:options.aroundSelection}:{}),...(options.kernelHints?{readOnlyCurrentKernelMembers:options.kernelHints}:{}),...(libraries.length?{readOnlyLibrarySources:libraries}:{}),...(outputs.length?{readOnlySelectedOutputs:outputs}:{}),
    ...(purpose==='edit'?{response:{edits:[{id:targets[0]?.id,...(sparse?{changes:[{find:'Exact unique original text',replace:'Replacement text'}]}:{source:'Complete new text'}),note:'What changed and why'}],omittedSelectedCells:'unchanged'}}:{response:'Markdown answer; no document changes'})};
  if(options.contextWindow!==undefined)assertAskFits(payload,{contextWindow:options.contextWindow,maxTokens:options.maxTokens??4096});
  return JSON.stringify(payload);
}


/** Read-only streaming projection; only parseEdits can authorize an applicable result. */
export function partialEdits(raw:string,targets:readonly Target[]):CellEdit[] {
  const frame=partialEditPayload(raw);
  if(Array.isArray(frame?.edits)&&frame.edits.some(edit=>edit&&typeof edit==='object'&&['delete','insertBefore','insertAfter'].some(key=>key in edit))){
    const rows=frame.edits;
    return targets.flatMap(target=>{
      const edit=rows.find((row:{id?:string})=>row?.id===target.id);if(!edit)return [];
      const snippets:string[]=[];if(edit.delete===true)snippets.push('Delete this cell');if(typeof edit.source==='string')snippets.push(edit.source);
      for(const key of ['insertBefore','insertAfter'])if(Array.isArray(edit[key]))for(const cell of edit[key].slice(0,4))if(typeof cell?.source==='string')snippets.push(`Insert ${cell.type==='markdown'?'markdown':'code'} cell ${key==='insertBefore'?'before':'after'}:\n${cell.source}`);
      return snippets.length?[{id:target.id,source:snippets.join('\n\n')}]:[];
    });
  }
  if(compactEdits(targets))return partialPatchEdits(raw,targets);
  if(raw.length>128000)return [];
  const text=raw.trimStart().replace(/^```(?:json)?\s*\n/,'');let at=0;
  const found=new Map<string,string>(),allowed=new Set(targets.map(target=>target.id));
  const space=()=>{while(/\s/.test(text[at]??'')&&at<text.length)at++;};
  const take=(value:string)=>{space();if(text[at]!==value)return false;at++;return true;};
  const string=():{value:string;complete:boolean}|undefined=>{
    if(!take('"'))return;
    let encoded='';let complete=false;
    while(at<text.length){
      const character=text[at++];if(character==='"'){complete=true;break;}if(character<' ')return;
      if(character==='\\'){
        const next=text[at];if(!next)break;
        if(next==='u'){const digits=text.slice(at+1,at+5);if(!/^[0-9a-f]{4}$/i.test(digits))break;encoded+='\\u'+digits;at+=5;}
        else if('"\\/bfnrt'.includes(next)){encoded+=character+next;at++;}else return;
      }else encoded+=character;
    }
    try{return {value:JSON.parse('"'+encoded+'"'),complete};}catch{return;}
  };
  if(!take('{'))return [];
  const key=string();if(!key?.complete||key.value!=='edits'||!take(':')||!take('['))return [];
  while(take('{')){
    let id:string|undefined,source:string|undefined;
    for(let field=0;field<3;field++){
      const key=string();if(!key?.complete||!['id','source','note'].includes(key.value)||!take(':'))break;
      const value=string();if(!value)break;
      if(key.value==='id'&&value.complete)id=value.value;
      if(key.value==='source')source=value.value;
      if(!value.complete||!take(','))break;
    }
    if(id!==undefined&&source!==undefined&&allowed.has(id))found.set(id,source);
    if(!take('}')||!take(','))break;
  }
  return targets.filter(target=>found.has(target.id)).map(target=>({id:target.id,source:found.get(target.id)!}));
}
