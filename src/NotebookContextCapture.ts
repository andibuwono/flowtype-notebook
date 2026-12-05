import {askNotebookContext,type AskContextScope} from './AskNotebookContext';
import type { NotebookPanel } from '@jupyterlab/notebook';
import type { Settings } from './config';
import { notebookContext } from './NotebookContext';
export function captureNotebookContext(panel:NotebookPanel,focus:number,settings:Pick<Settings,'neighborCells'|'contextTokens'|'contextCells'>,excluded:ReadonlySet<number>=new Set(),onStale:()=>void=()=>{},query='') {
  if(!settings.neighborCells || !settings.contextTokens || !settings.contextCells)return;
  const start=Math.max(0,focus-settings.contextCells);
  const candidates=panel.content.widgets.slice(start,focus).map((cell,offset)=>({cell,index:start+offset})).filter(ref=>!excluded.has(ref.index));
  const context=notebookContext(candidates.map(ref=>({index:ref.index,type:ref.cell.model.type,source:ref.cell.model.sharedModel.getSource()})),focus,settings.contextTokens*4,query);
  if(!context)return;
  const sent=new Set([...context.definitions,...context.cells].map(row=>row.cell-1)),refs=candidates.filter(ref=>sent.has(ref.index));
  let stale=false;
  const changed=(_sender:unknown,change:{sourceChange?:unknown})=>{if(change.sourceChange && !stale){stale=true;onStale();}};
  for(const ref of refs)ref.cell.model.sharedModel.changed.connect(changed);
  return {context,valid:()=>!stale && !panel.isDisposed && refs.every(ref=>panel.content.widgets[ref.index]===ref.cell),dispose:()=>{for(const ref of refs)ref.cell.model.sharedModel.changed.disconnect(changed);}};
}

/** Ask can read both sides of the selection; only included source gets watched. */
export function captureAskContext(panel:NotebookPanel,selected:readonly number[],scope:AskContextScope,tokens:number,neighbors:number,onStale:()=>void=()=>{},query='') {
 if(scope==='off'||!tokens||!selected.length)return;
 const first=Math.min(...selected),last=Math.max(...selected),excluded=new Set(selected);
 const start=scope==='whole'?0:Math.max(0,first-neighbors);
 const end=scope==='whole'?panel.content.widgets.length:scope==='previous'?first:Math.min(panel.content.widgets.length,last+neighbors+1);
 const candidates=panel.content.widgets.slice(start,end).map((cell,offset)=>({cell,index:start+offset})).filter(ref=>!excluded.has(ref.index));
 const context=askNotebookContext(candidates.map(ref=>({index:ref.index,type:ref.cell.model.type,source:ref.cell.model.sharedModel.getSource()})),first,tokens*4,scope,query);
 if(!context)return;
 const sent=new Set([...context.definitions,...context.cells].map(row=>row.cell-1)),refs=candidates.filter(ref=>sent.has(ref.index));
 let stale=false;
 const changed=(_sender:unknown,change:{sourceChange?:unknown})=>{if(change.sourceChange&&!stale){stale=true;onStale();}};
 for(const ref of refs)ref.cell.model.sharedModel.changed.connect(changed);
 return {context,valid:()=>!stale&&!panel.isDisposed&&refs.every(ref=>panel.content.widgets[ref.index]===ref.cell),dispose:()=>{for(const ref of refs)ref.cell.model.sharedModel.changed.disconnect(changed);}};
}
