import {lineCounts,lineDiff} from './diff';
import {element} from './dom';
import type {EditHistory,HistoricalEdit} from './EditHistory';
import {counts} from './CellStrip';
import {button} from './icons/icons';
import {changeList} from './LineReview';

export interface HistoryActions {revert:(entry:HistoricalEdit)=>void|Promise<void>;goTo:(entry:HistoricalEdit,cellId:string)=>void|Promise<void>}
const time=(entry:HistoricalEdit)=>new Date(entry.time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
const parts=(entry:HistoricalEdit)=>[[entry.cells.length,'cell'],[entry.files?.length??0,'file']].filter(([count])=>count).map(([count,noun])=>`${count} ${noun}${count===1?'':'s'}`).join(', ');
const title=(entry:HistoricalEdit)=>entry.title?.trim().split('\n')[0].slice(0,80)||`Changed ${parts(entry)||'the notebook'}`;

/** Changes from this tab, named after what the person asked for. */
export function historyView(history:EditHistory,actions:HistoryActions):{node:HTMLElement;refresh:()=>void} {
  const node=element('div');let selected:number|undefined;
  const refresh=()=>{
    const entries=history.all,entry=entries.find(item=>item.id===selected)??entries[0];
    if(!entry){
      const empty=element('div','','ft-split ft-history-empty'),aside=element('aside'),main=element('div','','ft-main'),card=element('div','','rulecard');
      aside.append(element('span','No edits yet','ft-meta'));
      card.append(element('b','No edits yet in this session'),element('span','Applied changes appear here with their diffs and Undo. History keeps up to 100 changes for this tab only and clears on reload.'));
      main.append(card);empty.append(aside,main);node.replaceChildren(empty);return;
    }
    selected=entry.id;
    const split=element('div','','ft-split'),aside=element('aside'),list=element('div','','ft-list'),main=element('div','','ft-main');list.setAttribute('role','group');list.setAttribute('aria-label','Changes');
    for(const item of entries){
      const row=element('button','','ft-item ft-history-entry'),text=element('span');row.type='button';row.dataset.undone=String(item.reverted);row.setAttribute('aria-current',String(item===entry));
      text.append(element('b',title(item)),element('span',[parts(item),time(item),item.reverted?'undone':''].filter(Boolean).join(', '),'ft-meta'));row.append(text);
      row.onclick=()=>{selected=item.id;refresh();node.querySelector<HTMLElement>('[aria-current=true]')?.focus();};list.append(row);
    }
    aside.append(list);
    const head=element('div','','ft-row ft-history-detail-head'),text=element('div','','ft-history-detail-title'),status=element('p','','ft-error');status.setAttribute('role','status');
    const undo=button(entry.reverted?'Undone':entry.cells.length+(entry.files?.length??0)>1?`Undo all ${parts(entry)}`:'Undo','','undo','ft-history-revert');undo.disabled=entry.reverted;
    undo.onclick=async()=>{
      undo.disabled=true;status.textContent='';
      try{await actions.revert(entry);refresh();node.querySelector<HTMLElement>('[aria-current=true]')?.focus();}
      catch(error){undo.disabled=false;status.textContent=error instanceof Error?error.message:'Could not undo this change.';}
    };
    text.append(element('h3',title(entry)),element('p',[entry.path.split('/').at(-1),parts(entry),`with ${entry.connection}`].filter(Boolean).join(', ')));
    head.append(text,element('span','','ft-grow'),undo);main.append(head,status);
    const changes=[...entry.cells.map(cell=>({label:cell.label??`Cell ${cell.index+1}`,before:cell.before,after:cell.source,id:cell.id})),...(entry.files??[]).map(file=>({label:file.path,before:file.before??'',after:file.after??'',id:''}))];
    for(const change of changes){
      const block=element('div','','ft-change'),line=element('div','','ft-row'),lines=lineDiff(change.before,change.after),{added,removed}=lineCounts(lines);
      line.append(element('b',change.label,'ft-strong'),counts(added,removed));
      if(change.id&&!entry.structural){const go=button('Go to cell','quiet');go.onclick=()=>void actions.goTo(entry,change.id);line.append(go);}
      block.append(line,changeList(lines));main.append(block);
    }
    split.append(aside,main);node.replaceChildren(split);
  };
  return {node,refresh};
}
