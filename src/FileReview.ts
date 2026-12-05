import {Dialog} from '@jupyterlab/apputils';
import {Widget} from '@lumino/widgets';
import {lineDiff} from './diff';
import type {ReviewRow} from './CompanionFiles';

export async function reviewFileGroup(rows:ReviewRow[],warnings:readonly string[],signal:AbortSignal){
  if(signal.aborted)return false;
  const body=new Widget();
  for(const row of rows){
    const section=document.createElement('section');section.className='ft-cell-preview';
    const title=document.createElement('strong');title.textContent=row.label;
    const diff=document.createElement('div');diff.className='ft-diff';
    for(const line of lineDiff(row.before,row.after)){
      const div=document.createElement('div');div.className='ft-diff-'+line.kind;
      div.textContent=(line.kind==='add'?'+ ':line.kind==='remove'?'− ':'  ')+line.text;diff.append(div);
    }
    section.append(title,diff);body.node.append(section);
  }
  for(const warning of warnings){const p=document.createElement('p');p.textContent=warning;body.node.append(p);}
  const dialog=new Dialog({title:'Review files and notebook cells',body,defaultButton:0,buttons:[Dialog.cancelButton({label:'Discard'}),Dialog.okButton({label:'Apply all'})]});
  dialog.node.setAttribute('aria-label','Review files and notebook cells');
  const cancel=()=>dialog.reject();signal.addEventListener('abort',cancel,{once:true});
  try{return (await dialog.launch()).button.accept&&!signal.aborted;}
  finally{signal.removeEventListener('abort',cancel);}
}
