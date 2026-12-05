import {SelectMenu} from './SelectMenu';
import {Dialog} from '@jupyterlab/apputils';
import {Widget} from '@lumino/widgets';
import {closeIcon,undoIcon} from '@jupyterlab/ui-components';
import {element} from './ui';
import {flowTypeGlyph} from './icons/FlowTypeIcon';
import {lineDiff} from './diff';
import {EditHistory,type HistoricalEdit} from './EditHistory';

export async function showHistory(history:EditHistory,revert:(entry:HistoricalEdit)=>void|Promise<void>):Promise<void>{
  const body=new Widget();body.addClass('ft-history');
  const heading=element('div','','ft-history-heading');const mark=element('span','','ft-brand-mark');mark.append(flowTypeGlyph(24));const title=element('strong');title.append(element('span','FlowType Notebook ','ft-history-title-brand'),'History');heading.append(mark,title,element('span',String(history.all.length),'ft-history-count'));
  const close=element('button','','ft-close');close.type='button';close.setAttribute('aria-label','Close history');
  close.append(closeIcon.element({width:'16px',height:'16px'}));heading.append(close);
  const note=element('p','Up to 100 applied edits · this tab only · cleared on reload. Large edits may shorten history.','ft-caption');
  const layout=element('div','','ft-history-layout'),list=element('div','','ft-history-list'),preview=element('div','','ft-history-preview');list.setAttribute('aria-label','Applied edits');preview.setAttribute('aria-live','polite');layout.append(list,preview);body.node.append(heading,note,layout);
  const pickerLabel=element('label','Applied edit','ft-history-picker');
  const picker=element('select');picker.setAttribute('aria-label','Applied edit');
  const entries=history.all;
  for(const entry of entries)picker.add(new Option(`${entry.path.split('/').at(-1)} · ${new Date(entry.time).toLocaleTimeString()}`,String(entry.id)));
  pickerLabel.append(picker);layout.prepend(pickerLabel);
  const menu=new SelectMenu(picker);pickerLabel.hidden=entries.length<2;
  picker.addEventListener('change',()=>{const entry=entries[picker.selectedIndex];if(entry)paint(entry);});
  const paint=(entry:HistoricalEdit)=>{
    picker.value=String(entry.id);menu.sync();
    for(const button of list.querySelectorAll<HTMLButtonElement>('button'))button.setAttribute('aria-pressed',String(button.dataset.id===String(entry.id)));
    const head=element('div','','ft-history-preview-head'),identity=element('div');identity.append(element('strong',entry.path),element('p',`${new Date(entry.time).toLocaleString()} · ${entry.connection}`,'ft-caption'));head.append(identity);preview.replaceChildren(head);
    const action=element('button',entry.reverted?'Reverted':'Revert this edit','jp-mod-styled ft-history-revert');action.type='button';action.disabled=entry.reverted;action.prepend(undoIcon.element({height:'14px',width:'14px'}));const status=element('p','','ft-caption');status.setAttribute('role','status');
    action.addEventListener('click',async()=>{action.disabled=true;try{await revert(entry);paint(entry);list.querySelector<HTMLElement>(`[data-id="${entry.id}"]`)?.classList.add('ft-history-reverted');}catch(error){action.disabled=false;status.textContent=error instanceof Error?error.message:'Could not revert edit.';}});head.append(action);preview.append(status);
    for(const cell of [...entry.cells,...(entry.files??[]).map(f=>({label:f.path,before:f.before??'',source:f.after??'',index:-1,type:'file'}))]){const card=element('section','','ft-cell-preview');card.append(element('strong',cell.label??`Cell ${cell.index+1} · ${cell.type}`));const diff=element('div','','ft-diff');for(const line of lineDiff(cell.before,cell.source)){diff.append(element('div',`${line.kind==='add'?'+':line.kind==='remove'?'−':' '} ${line.text}`,`ft-diff-${line.kind}`));}card.append(diff);preview.append(card);}
  };
  for(const entry of history.all){const button=element('button','','ft-history-entry');button.type='button';button.dataset.id=String(entry.id);button.setAttribute('aria-pressed','false');if(entry.reverted)button.classList.add('ft-history-reverted');button.append(element('strong',entry.path.split('/').at(-1)??entry.path),element('span',`${new Date(entry.time).toLocaleTimeString()} · ${entry.cells.length} ${entry.cells.length===1?'cell':'cells'}`));button.addEventListener('click',()=>paint(entry));list.append(button);}
  if(history.all.length)paint(history.all[0]);else preview.append(element('p','Applied Ask edits will appear here.','ft-caption'));
  const dialog=new Dialog({title:'FlowType Notebook edit history',body,focusNodeSelector:'.ft-history-heading .ft-close',buttons:[Dialog.okButton({label:'Close'})]});
  close.onclick=()=>dialog.resolve();
  try{await dialog.launch();}finally{menu.dispose();}
}
