import {Dialog} from '@jupyterlab/apputils';
import type {CodeMirrorEditor} from '@jupyterlab/codemirror';
import {Widget} from '@lumino/widgets';
import {counts} from './CellStrip';
import type {CompanionFileReview,ReviewRow} from './CompanionFiles';
import {lineCounts,lineDiff} from './diff';
import {element} from './dom';
import {mountFileReview} from './FileAskAnchor';
import type {FileWidget} from './FileEditorCompanion';
import {button,icon} from './icons/icons';
import {isCompact} from './Compact';
import {changeList} from './LineReview';

/** File and cell changes that depend on each other are reviewed and applied together. */
export async function reviewFileGroup(rows:ReviewRow[],warnings:readonly string[],signal:AbortSignal){
  if(signal.aborted)return false;
  const body=new Widget();body.addClass('ft');body.addClass('ft-review');
  body.node.append(element('p','Applied together.','ft-quiet'));
  for(const row of rows){
    const lines=lineDiff(row.before,row.after),{added,removed}=lineCounts(lines),details=element('details'),summary=element('summary');
    details.open=rows.length<4||row===rows[0];summary.append(element('b',row.label,'ft-strong'),' ',counts(added,removed));
    details.append(summary,changeList(lines));body.node.append(details);
  }
  for(const warning of warnings){const line=element('div','','ft-row ft-error');line.append(icon('error'),element('span',warning));body.node.append(line);}
  const count=rows.length,title=`Review ${count} ${count===1?'change':'changes'}`;
  const dialog=new Dialog({title,body,defaultButton:0,buttons:[Dialog.cancelButton({label:count===1?'Discard':'Discard all'}),Dialog.okButton({label:count===1?'Apply':`Apply all (${count})`})]});
  dialog.addClass('ft-dialog');dialog.node.setAttribute('aria-label',title);
  const cancel=()=>dialog.reject();signal.addEventListener('abort',cancel,{once:true});
  try{return (await dialog.launch()).button.accept&&!signal.aborted;}
  finally{signal.removeEventListener('abort',cancel);}
}

const lineWords=(value:number,unit:string)=>`${value} ${unit}${value===1?'':'s'}`;
const countWords=(added:number,removed:number)=>[added?`+${lineWords(added,'line')}`:'',removed?`−${lineWords(removed,'line')}`:''].filter(Boolean).join(' ');
const compactCounts=(added:number,removed:number)=>[added?`+${added}`:'',removed?`−${removed}`:''].filter(Boolean).join(' ');

function lineRangeLabel(request:CompanionFileReview){
  if(request.row.before===null)return `Lines 1–${Math.max(1,request.hunk.afterLines)}`;
  const {displayStartLine:start,displayEndLine:end,added}=request.hunk;
  const last=Math.max(end,start+(added&&end===start?added-1:0));
  return start===last?`Line ${start}`:`Lines ${start}–${last}`;
}

export interface CompanionFileReviewView {node:HTMLElement;dispose:()=>void}

/** The hunk + file review shown in place of the changed lines in a companion file editor. */
export function createCompanionFileReview(request:CompanionFileReview,leave:()=>void):CompanionFileReviewView {
  const {row,hunk,actions}=request;
  const root=element('section','','ft ft-companion-file-review');
  root.contentEditable='false';root.setAttribute('aria-label',`Review ${request.path}`);root.dataset.hunk='1';
  const diff=changeList(hunk.display);
  const panel=element('div','','ft-panel ft-companion-file-panel');
  const visit=element('div','','ft-visitbar');
  visit.setAttribute('role','region');visit.setAttribute('aria-label',`Viewing ${request.path}`);
  const discardHunk=button('Discard change','quiet'),applyHunk=button('Apply change','quiet','accept'),back=button('Back to review','primary','ask');
  discardHunk.title='Discard all files and cells; dependent changes are discarded together';
  applyHunk.title='Apply the files and cells together';
  const filename=request.path.split('/').pop()||request.path;
  const metaText=`${lineRangeLabel(request)} · ${compactCounts(hunk.added,hunk.removed)}`;
  visit.append(element('b',filename),element('span',metaText,'ft-meta'),element('span','','ft-grow'),discardHunk,applyHunk,back);

  const status=element('div','','ft-companion-file-status');
  status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.hidden=true;
  panel.append(visit,status);
  const mobile=isCompact();
  let host:HTMLElement|undefined;
  if(mobile){
    host=element('div','','ft ft-companion-panel-host');host.append(panel);document.body.append(host);
    root.append(diff);
  }else root.append(diff,panel);

  let disposed=false;
  let unsubscribe=()=>{};
  const dispose=()=>{if(disposed)return;disposed=true;unsubscribe();host?.remove();panel.remove();};
  const close=()=>{if(disposed)return;dispose();leave();};
  const apply=()=>{void actions.apply().catch(()=>{});};
  const paint=()=>{
    const state=actions.state(),busy=state.applying||!state.active;
    discardHunk.disabled=applyHunk.disabled=busy;
    back.disabled=!state.active;
    status.textContent=state.error||(state.applying?'Applying files and cells…':'');
    status.hidden=!status.textContent;status.classList.toggle('error',!!state.error);
  };
  applyHunk.onclick=apply;
  discardHunk.onclick=()=>actions.discard();
  back.onclick=()=>{void Promise.resolve(actions.back()).finally(()=>close());};
  unsubscribe=actions.subscribe(()=>{paint();if(!disposed&&!actions.state().active)close();});
  paint();
  return {node:root,dispose};
}

/** A real editor tab for a new companion file that is not on disk until Apply. */
export function createCompanionFilePreview(request:CompanionFileReview):{widget:Widget;dispose:()=>void}{
  const widget=new Widget();widget.addClass('ft');widget.addClass('ft-companion-file-view');
  widget.id='ft-companion-file-'+Math.random().toString(36).slice(2);
  widget.title.label=request.path.split('/').pop()||request.path;widget.title.caption=request.path;widget.title.closable=true;
  const row=element('div','','ft-filepanelrow');
  row.append(element('span',String(Math.max(1,request.hunk.startLine)),'lineno'));
  const cell=element('div');
  let view:CompanionFileReviewView|undefined,closed=false;
  const close=()=>{
    if(closed)return;closed=true;
    view?.dispose();
    if(!widget.isDisposed)widget.dispose();
  };
  view=createCompanionFileReview(request,close);
  cell.append(view.node);row.append(cell);widget.node.append(row);
  widget.disposed.connect(()=>{if(view)view.dispose();});
  return {widget,dispose:close};
}

const activeMounts=new WeakMap<object,()=>void>();

/** Mount the companion hunk review over the changed lines in an opened file editor. */
export function mountCompanionFileReview(widget:FileWidget,request:CompanionFileReview):()=>void{
  const editor=widget.content.editor as CodeMirrorEditor,view=editor.editor;
  const previous=activeMounts.get(view);previous?.();
  const doc=view.state.doc;
  const start=Math.min(Math.max(1,request.hunk.displayStartLine),doc.lines);
  const end=Math.min(Math.max(start,request.hunk.displayEndLine),doc.lines);
  const from=doc.line(start).from,to=doc.line(end).to;
  let mounted=true;
  let card:CompanionFileReviewView|undefined,decoration:{unmount:(disposed:boolean)=>void}|undefined;
  const onDisposed=()=>unmount();
  const unmount=()=>{
    if(!mounted)return;mounted=false;
    if(activeMounts.get(view)===unmount)activeMounts.delete(view);
    decoration?.unmount(widget.isDisposed);
    card?.dispose();
    widget.disposed.disconnect(onDisposed);
  };
  card=createCompanionFileReview(request,()=>unmount());
  decoration=mountFileReview(view,from,to,card.node);
  activeMounts.set(view,unmount);
  widget.disposed.connect(onDisposed);
  return unmount;
}
