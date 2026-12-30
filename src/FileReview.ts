import {Dialog} from '@jupyterlab/apputils';
import type {CodeMirrorEditor} from '@jupyterlab/codemirror';
import {Widget} from '@lumino/widgets';
import {counts,diffstat} from './CellStrip';
import type {CompanionFileReview,ReviewRow} from './CompanionFiles';
import {lineCounts,lineDiff} from './diff';
import {element} from './dom';
import {fileDiffHunks,type FileRangeHunk} from './FileDiff';
import {mountFileReview} from './FileAskAnchor';
import type {FileWidget} from './FileEditorCompanion';
import {flowTypeGlyph} from './icons/FlowTypeIcon';
import {button,icon,iconButton,setButton} from './icons/icons';
import {isCompact} from './Compact';
import {ExplainCarousel,parseChunkSummaries,summarySentenceForChunk} from './ExplainCarousel';
import {changeList,LineReview} from './LineReview';
import {LiveMarkdown} from './LiveMarkdown';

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

const countWords=(added:number,removed:number)=>[added?`+${added} line${added===1?'':'s'}`:'',removed?`−${removed} line${removed===1?'':'s'}`:''].filter(Boolean).join(' ');

function lineRangeLabel(request:CompanionFileReview){
  if(request.row.before===null)return `Lines 1–${Math.max(1,request.hunk.afterLines)}`;
  const {displayStartLine:start,displayEndLine:end,added}=request.hunk;
  const last=Math.max(end,start+(added&&end===start?added-1:0));
  return start===last?`Line ${start}`:`Lines ${start}–${last}`;
}
const hunkLabel=(hunk:FileRangeHunk)=>hunk.startLine===hunk.endLine?`Line ${hunk.startLine}`:`Lines ${hunk.startLine}–${hunk.endLine}`;

function make<K extends keyof HTMLElementTagNameMap>(tag:K,className:string,text=''){const node=document.createElement(tag);node.className=className;node.textContent=text;return node;}

export interface CompanionFileReviewView {node:HTMLElement;dispose:()=>void}

/** The chunk/file review shown in place of the changed lines in a companion file editor. */
export function createCompanionFileReview(request:CompanionFileReview,leave:()=>void):CompanionFileReviewView {
  const {row,actions}=request;
  const root=make('section','ft ft-companion-file-review ft-file-review');
  root.contentEditable='false';root.setAttribute('aria-label',`Review ${request.path}`);root.dataset.hunk='1';
  const filename=request.path.split('/').pop()||request.path;
  const addedFile=row.label.startsWith('New file'),removedFile=row.label.startsWith('Remove file');
  const requestHunk:FileRangeHunk={display:request.hunk.display,added:request.hunk.added,removed:request.hunk.removed,startLine:request.hunk.startLine,endLine:request.hunk.endLine,gapBefore:0};
  const split=fileDiffHunks(row.before??'',row.after??'',1,0);
  const hunks:FileRangeHunk[]=addedFile||removedFile?[requestHunk]:split.hunks.length?split.hunks:[requestHunk];
  const gapAfter=addedFile||removedFile?0:split.gapAfter;
  let activeHunk=0,cardMode:'ask'|'explain'='ask';
  let explainController:AbortController|undefined,explainBusy=false,answerMarkdown='',explainError='';
  let explainSummaries=new Map<number,string>();
  let hunkNodes:HTMLElement[]=[];
  const diffHolder=make('div','ft-file-hunks');

  const panel=make('div','ft-panel ft-file-ask ft-companion-file-panel');
  panel.dataset.mode='edit';
  const header=make('div','ft-head');
  const brand=make('span','ft-brand');brand.setAttribute('role','img');brand.setAttribute('aria-label','FlowType');brand.append(flowTypeGlyph(18));
  const tabs=make('div','ft-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Ask or Explain');
  const askTab=make('button','ft-tab ft-managed-tab');askTab.type='button';askTab.setAttribute('role','tab');askTab.setAttribute('aria-label','Ask');askTab.setAttribute('aria-selected','true');askTab.append(icon('ask'),make('span','','Ask'));
  const explainTab=make('button','ft-tab ft-managed-tab');explainTab.type='button';explainTab.setAttribute('role','tab');explainTab.setAttribute('aria-label','Explain');explainTab.setAttribute('aria-selected','false');explainTab.tabIndex=-1;explainTab.append(icon('explain'),make('span','','Explain'));
  tabs.append(askTab,explainTab);
  const scope=make('span','ft-scope ft-target');
  const back=button('Back to review','quiet','jump','ft-file-return');back.setAttribute('aria-label','Back to review');back.title='Back to review';
  const close=iconButton('Close','dismiss');
  header.append(brand,tabs,scope,make('span','ft-grow'),back,close);

  const changeInfo=make('div','ft-changeinfo changeinfo'),changeInfoHead=make('div','changeinfo-head'),changeInfoTitle=make('b','',''),changeInfoDiff=make('span','ft-changeinfo-diff'),changeInfoSummary=make('p','changesummary');
  changeInfoHead.append(changeInfoTitle,changeInfoDiff,make('span','ft-grow'));changeInfo.append(changeInfoHead,changeInfoSummary);
  const reviewSummary=make('div','ft-review-summary reviewsum');
  const reviewList=make('div','ft-review-list reviewlist');
  const errorBox=make('div','ft-errorbox errorbox');errorBox.hidden=true;const errorText=make('span','');errorBox.append(icon('error'),errorText);
  const status=make('div','ft-companion-file-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.hidden=true;
  const foot=make('div','ft-foot');
  const discard=button('Discard change','quiet'),applyButton=button('Apply change','primary','accept');
  const normalFoot=make('span','ft-companion-foot-section');
  const normalGrow=make('span','ft-grow');normalFoot.append(normalGrow,discard,applyButton);
  const errorFoot=make('span','ft-companion-foot-section');errorFoot.hidden=true;
  const errorBack=button('Back to review','quiet'),errorRetry=button('Try again','primary','regenerate');
  errorFoot.append(make('span','ft-grow'),errorBack,errorRetry);
  foot.append(normalFoot,errorFoot);
  const answer=make('div','ft-file-answer ft-managed-md');
  const answerView=request.mime?new LiveMarkdown(request.mime,node=>linkChunkTokens(node)):undefined;
  if(answerView)answer.append(answerView.node);
  const explainCarousel=new ExplainCarousel(index=>selectExplainChunk(index-1),{noun:'Chunk',view:'View chunk'});explainCarousel.node.hidden=true;
  const promptBox=make('div','ft-managed-main ft-promptbox');
  const prompt=make('textarea','ft-managed-prompt');prompt.rows=1;prompt.placeholder='What do you want to know? (optional)';prompt.setAttribute('aria-label','Ask about this file change');promptBox.append(prompt);
  const explainFoot=make('div','ft-foot');
  const copyButton=button('Copy','quiet','copy'),explainGenerate=button('Explain','primary');
  explainFoot.append(make('span','ft-grow'),copyButton,explainGenerate);
  answer.hidden=true;explainCarousel.node.hidden=true;promptBox.hidden=true;explainFoot.hidden=true;
  panel.append(header,answer,explainCarousel.node,changeInfo,reviewSummary,reviewList,promptBox,errorBox,status,foot,explainFoot);
  root.append(diffHolder,panel);

  const mobile=isCompact();
  let host:HTMLElement|undefined;
  if(mobile){
    host=make('div','ft ft-companion-panel-host');host.append(panel);document.body.append(host);
    root.replaceChildren(diffHolder);
  }else root.replaceChildren(diffHolder,panel);
  const focus=button('','quiet');focus.className='ft-focus-fab focusfab';focus.type='button';focus.hidden=true;document.body.append(focus);
  let focusObserver:IntersectionObserver|undefined;

  function updateScope():void{
    if(cardMode==='explain'){
      scope.textContent=hunks.length>1?`Chunk ${activeHunk+1}`:(addedFile?lineRangeLabel(request):removedFile?'Whole file':lineRangeLabel(request));
    }else{
      if(addedFile)scope.textContent=lineRangeLabel(request);
      else if(removedFile)scope.textContent='Whole file';
      else if(hunks.length>1)scope.textContent=`${hunks.length} chunks`;
      else scope.textContent=lineRangeLabel(request);
    }
  }
  const chunksContext=()=>hunks.map((hunk,index)=>({index:index+1,label:hunkLabel(hunk),changes:hunk.display.filter(item=>item.kind!=='same').map(item=>`${item.kind==='add'?'+':'−'} ${item.text}`).join('\n')}));
  const chunksForCarousel=()=>hunks.map((hunk,index)=>({cell:index+1,text:explainSummaries.get(index+1)||hunkLabel(hunk)}));
  function selectExplainChunk(index:number):void{
    if(!hunks.length)return;
    activeHunk=Math.max(0,Math.min(index,hunks.length-1));syncActive();
    if(answerMarkdown)explainCarousel.update(chunksForCarousel(),activeHunk+1);
    updateScope();updateFocusLabel();
  }
  const chunkLink=(chunk:number):HTMLButtonElement=>{
    const link=make('button','ft-explain-cell-link',`Chunk ${chunk}`) as HTMLButtonElement;link.type='button';link.title='View this chunk';
    if(chunk<1||chunk>hunks.length){link.disabled=true;link.title='FlowType did not read this chunk';return link;}
    link.addEventListener('click',()=>selectExplainChunk(chunk-1));return link;
  };
  function linkChunkTokens(container:HTMLElement):void{
    const walker=document.createTreeWalker(container,NodeFilter.SHOW_TEXT,{acceptNode:node=>{
      const parent=node.parentElement;if(!parent||parent.closest('pre,code,a,button'))return NodeFilter.FILTER_REJECT;
      return /@chunk\s+\d+/i.test(node.nodeValue??'')?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT;
    }});
    const nodes:Text[]=[];while(walker.nextNode())nodes.push(walker.currentNode as Text);
    for(const node of nodes){
      const text=node.nodeValue??'',fragment=document.createDocumentFragment(),pattern=/@chunk\s+(\d+)\b/gi;let last=0,match:RegExpExecArray|null;
      while((match=pattern.exec(text))){
        if(match.index>last)fragment.append(text.slice(last,match.index));
        fragment.append(chunkLink(Number(match[1])));last=pattern.lastIndex;
      }
      if(last){fragment.append(text.slice(last));node.replaceWith(fragment);}
    }
  }
  const renderAnswerText=async(raw:string):Promise<void>=>{
    if(answerView)await answerView.render(raw,()=>true);else answer.textContent=raw;
  };
  const clearAnswer=()=>{answerMarkdown='';explainSummaries.clear();if(answerView)answerView.node.replaceChildren();else answer.textContent='';explainCarousel.update([],undefined);};

  const renderDiff=()=>{
    diffHolder.replaceChildren();hunkNodes=[];
    if(!hunks.length){return;}
    const gap=(count:number)=>{if(count>0){const node=make('div','ft-file-gap');node.append(make('span','ln','···'),make('span','',`${count} unchanged line${count===1?'':'s'}`));diffHolder.append(node);}};
    const multi=hunks.length>1;
    hunks.forEach((hunk,index)=>{
      gap(hunk.gapBefore);
      const line=make('div','ft-file-hunk');line.dataset.index=String(index);line.dataset.active=String(index===activeHunk);
      const diff=new LineReview();diff.update(hunk.display);
      line.append(make('span','ln',String(hunk.startLine)),diff.node);
      if(multi)line.addEventListener('click',()=>{activeHunk=index;syncActive();});
      hunkNodes.push(line);diffHolder.append(line);
    });
    gap(gapAfter);
  };
  const updateFocusLabel=()=>{
    const label=cardMode==='explain'?`Chunk ${activeHunk+1}`:addedFile?(scope.textContent??''):removedFile?'Whole file':hunks.length>1&&activeHunk>=0?`Chunk ${activeHunk+1}`:'Chunk 1';
    focus.replaceChildren(icon('focus'));const text=make('span','',label);focus.append(text);
    focus.setAttribute('aria-label',`Focus companion ${label}`);focus.title=`Focus companion ${label}`;
  };
  const syncActive=()=>{
    for(const [index,node] of hunkNodes.entries())node.dataset.active=String(index===activeHunk);
    for(const [index,card] of [...reviewList.querySelectorAll<HTMLElement>('.change')].entries())if(index===activeHunk)card.dataset.active='true';else delete card.dataset.active;
    updateFocusLabel();if(cardMode==='explain'){updateScope();if(answerMarkdown)explainCarousel.update(chunksForCarousel(),activeHunk+1);}
    if(focusObserver){focusObserver.disconnect();focusObserver.observe(hunkNodes[activeHunk]??diffHolder);}
  };
  focus.addEventListener('click',()=>{
    const target=hunks.length>1?hunkNodes[activeHunk]??diffHolder:diffHolder;
    target.scrollIntoView({block:mobile?'start':'center',behavior:'instant' as ScrollBehavior});
    if(!mobile)panel.scrollIntoView({block:'nearest'});
  });
  const renderReview=()=>{
    const multi=hunks.length>1;
    const added=hunks.reduce((sum,hunk)=>sum+hunk.added,0),removed=hunks.reduce((sum,hunk)=>sum+hunk.removed,0);
    changeInfo.hidden=false;reviewSummary.hidden=true;reviewList.hidden=true;reviewList.replaceChildren();
    if(addedFile){
      updateScope();
      changeInfoTitle.textContent=`New file · ${filename}`;
      changeInfoDiff.replaceChildren(diffstat(added,removed));
      changeInfoSummary.textContent='Review the new file before applying.';
      return;
    }
    if(removedFile){
      updateScope();
      changeInfoTitle.textContent=`Remove file · ${filename}`;
      changeInfoDiff.replaceChildren(diffstat(added,removed));
      changeInfoSummary.textContent='Review the removed file before applying.';
      return;
    }
    if(!multi){
      updateScope();
      changeInfoTitle.textContent=`Chunk 1 · ${lineRangeLabel(request)}`;
      changeInfoDiff.replaceChildren(diffstat(added,removed));
      changeInfoSummary.textContent='Review the change before applying.';
      return;
    }
    updateScope();
    changeInfo.hidden=true;reviewSummary.hidden=false;
    const left=make('span','');left.append(make('b','',String(hunks.length)),' chunks changed');
    reviewSummary.replaceChildren(left,make('span','ft-grow'),diffstat(added,removed));
    reviewList.hidden=false;
    hunks.forEach((hunk,index)=>{
      const card=make('div','ft-change-card change');if(index===activeHunk)card.dataset.active='true';
      const head=make('div','chead'),go=button('Go to chunk','quiet'),discardHunk=button('Discard','quiet'),applyHunk=button('Apply','quiet','accept');
      head.append(make('b','',`Chunk ${index+1}`),diffstat(hunk.added,hunk.removed),make('span','ft-grow'),go,discardHunk,applyHunk);
      go.onclick=()=>{activeHunk=index;syncActive();hunkNodes[index]?.scrollIntoView({block:'nearest'});};
      discardHunk.onclick=()=>actions.discard();applyHunk.onclick=()=>doApply();
      const summary=make('div','changesummary',hunkLabel(hunk));
      card.append(head,summary);
      card.onclick=event=>{if((event.target as HTMLElement).closest('button'))return;activeHunk=index;syncActive();};
      reviewList.append(card);
    });
  };
  const runExplain=async()=>{
    if(explainBusy){explainController?.abort();return;}
    if(!request.explain)return;
    const question=prompt.value.trim(),previous=answerMarkdown||undefined,focusChunk=activeHunk+1;
    const controller=new AbortController();explainController=controller;explainBusy=true;explainError='';errorBox.hidden=true;paint();
    let renders=Promise.resolve();
    const stream=(raw:string)=>{renders=renders.then(()=>renderAnswerText(raw)).catch(()=>{});};
    try{
      const text=await request.explain({path:request.path,before:row.before,after:row.after,focusChunk,chunks:chunksContext(),question,previous},controller.signal,raw=>{
        if(controller.signal.aborted||explainController!==controller)return;stream(raw);
      });
      if(controller!==explainController)return;
      const parsed=parseChunkSummaries(text),body=parsed.body;
      stream(body);await renders;
      if(controller!==explainController)return;
      answerMarkdown=body;explainSummaries=new Map(parsed.summaries);
      for(let index=1;index<=hunks.length;index++){if(!explainSummaries.has(index)){const summary=summarySentenceForChunk(body,index);if(summary)explainSummaries.set(index,summary);}}
      if(prompt.value.trim()===question)prompt.value='';
      explainCarousel.update(chunksForCarousel(),focusChunk);
    }catch(error){
      if(controller!==explainController)return;
      if(!controller.signal.aborted){explainError=error instanceof Error?error.message:'Could not explain this change.';errorBox.hidden=false;errorText.textContent=explainError;}
      if(previous)await renderAnswerText(previous);
    }finally{
      if(controller===explainController){explainController=undefined;explainBusy=false;paint();}
    }
  };
  const showAsk=()=>{
    if(cardMode==='ask')return;
    explainController?.abort();explainController=undefined;explainBusy=false;cardMode='ask';panel.dataset.mode='edit';
    answer.hidden=true;explainCarousel.node.hidden=true;promptBox.hidden=true;explainFoot.hidden=true;foot.hidden=false;
    panel.insertBefore(errorBox,status);
    renderReview();syncActive();paint();
  };
  const showExplain=()=>{
    if(cardMode==='explain')return;
    cardMode='explain';panel.dataset.mode='explain';explainError='';explainBusy=false;
    changeInfo.hidden=true;reviewSummary.hidden=true;reviewList.hidden=true;foot.hidden=true;
    answer.hidden=false;explainCarousel.node.hidden=!answerMarkdown;promptBox.hidden=false;explainFoot.hidden=false;
    panel.insertBefore(errorBox,promptBox);
    updateScope();updateFocusLabel();paint();
  };
  const multiLabel=()=>!addedFile&&!removedFile&&hunks.length>1;
  askTab.onclick=showAsk;explainTab.onclick=showExplain;
  prompt.oninput=()=>{if(cardMode==='explain')paint();};
  explainGenerate.onclick=()=>{if(explainBusy)explainController?.abort();else void runExplain();};
  copyButton.onclick=async()=>{try{await navigator.clipboard.writeText(answerMarkdown||answer.textContent||'');setButton(copyButton,'Copied','accept');setTimeout(()=>setButton(copyButton,'Copy','copy'),1500);}catch{/* Keep the answer selectable. */}};
  renderDiff();renderReview();updateFocusLabel();
  if(typeof IntersectionObserver!=='undefined'){
    focusObserver=new IntersectionObserver(entries=>{for(const entry of entries)focus.hidden=entry.isIntersecting;},{threshold:0.01});
    focusObserver.observe(hunkNodes[activeHunk]??diffHolder);
  }

  let disposed=false;
  let unsubscribe=()=>{};
  const dispose=()=>{if(disposed)return;disposed=true;explainController?.abort();unsubscribe();focusObserver?.disconnect();answerView?.dispose();focus.remove();host?.remove();panel.remove();};
  const closeView=()=>{if(disposed)return;dispose();leave();};
  const doApply=()=>{void actions.apply().catch(()=>{});};
  const backToReview=()=>{void Promise.resolve(actions.back()).finally(()=>closeView());};
  const paint=()=>{
    const state=actions.state(),busy=state.applying||!state.active,error=state.error,asking=cardMode==='ask';
    askTab.setAttribute('aria-selected',String(asking));explainTab.setAttribute('aria-selected',String(!asking));
    askTab.tabIndex=asking?0:-1;explainTab.tabIndex=asking?-1:0;
    back.disabled=!state.active;
    if(asking){
      answer.hidden=true;explainCarousel.node.hidden=true;promptBox.hidden=true;explainFoot.hidden=true;foot.hidden=false;
      discard.disabled=applyButton.disabled=busy;
      discard.hidden=applyButton.hidden=!!error;errorBack.hidden=errorRetry.hidden=!error;
      errorFoot.hidden=!error;normalFoot.hidden=!!error;
      status.textContent=state.applying?'Applying files and cells…':'';status.hidden=!status.textContent;status.classList.remove('error');
      errorBox.hidden=!error;errorText.textContent=error;
      setButton(discard,multiLabel()?'Discard all':'Discard change');
      setButton(applyButton,multiLabel()?'Apply all':'Apply change','accept');
      applyButton.disabled=busy;discard.disabled=busy;errorBack.disabled=!state.active;errorRetry.disabled=busy;
    }else{
      changeInfo.hidden=true;reviewSummary.hidden=true;reviewList.hidden=true;foot.hidden=true;status.hidden=true;
      answer.hidden=false;promptBox.hidden=false;explainFoot.hidden=false;explainCarousel.node.hidden=!answerMarkdown;
      const answered=!!answerMarkdown;
      copyButton.hidden=!answered;
      errorBox.hidden=!explainError;errorText.textContent=explainError;
      setButton(explainGenerate,explainBusy?'Stop':answered?'Follow up':'Explain',explainBusy?'stop':undefined);
      explainGenerate.disabled=!explainBusy&&(!request.explain||(answered&&!prompt.value.trim()));
      prompt.placeholder=answered?'Ask a follow-up':'What do you want to know? (optional)';
      updateScope();
    }
  };
  back.onclick=backToReview;
  close.onclick=closeView;
  discard.onclick=()=>actions.discard();
  applyButton.onclick=doApply;
  errorBack.onclick=backToReview;
  errorRetry.onclick=doApply;
  unsubscribe=actions.subscribe(()=>{paint();if(!disposed&&!actions.state().active)closeView();});
  paint();
  return {node:root,dispose};
}

/** A real editor tab for a new companion file that is not on disk until Apply. */
export function createCompanionFilePreview(request:CompanionFileReview):{widget:Widget;dispose:()=>void}{
  const widget=new Widget();widget.addClass('ft');widget.addClass('ft-companion-file-view');
  widget.id='ft-companion-file-'+Math.random().toString(36).slice(2);
  widget.title.label=request.path.split('/').pop()||request.path;widget.title.caption=request.path;widget.title.closable=true;
  let view:CompanionFileReviewView|undefined,closed=false;
  const close=()=>{
    if(closed)return;closed=true;
    view?.dispose();
    if(!widget.isDisposed)widget.dispose();
  };
  view=createCompanionFileReview(request,close);
  widget.node.append(view.node);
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
