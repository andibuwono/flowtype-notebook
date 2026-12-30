import {AskComposer} from './AskComposer';
import {AskDeadline} from './AskDeadline';
import {diffstat} from './CellStrip';
import {partialEditPayload} from './AskEdits';
import {askKeyAction} from './completion/AskKeys';
import {availableConnections} from './config';
import type {Settings} from './config';
import {assertAskFits} from './ContextBudget';
import {lineCounts,lineDiff,streamDiff} from './diff';
import {fileDiffHunks,type FileRangeHunk} from './FileDiff';
import {fileAskLines} from './FileAskLines';
import {mountFileAsk} from './FileAskAnchor';
import type {FileWidget} from './FileEditorCompanion';
import {ExplainCarousel,parseChunkSummaries,summarySentenceForChunk} from './ExplainCarousel';
import {FloatingAsk} from './FloatingAsk';
import {guidedInstruction,matchingSkill} from './Guidance';
import {GuidanceMenu} from './GuidanceMenu';
import {button,icon,iconButton,setButton} from './icons/icons';
import {keycap} from './Keycap';
import {LineReview} from './LineReview';
import type {CompletionProvider} from './providers/types';
import {LiveMarkdown} from './LiveMarkdown';
import {applyFisheyeDots} from './VerticalDots';
import {EditorView} from '@codemirror/view';
import type {CodeMirrorEditor} from '@jupyterlab/codemirror';
import type {IRenderMimeRegistry} from '@jupyterlab/rendermime';
import {fileAskPrompt,fileAskSystem,FILE_SCOPES,type FileAskRequest} from './AskPrompts';
import {fileContext} from './FileContext';
import {askReferenceBudget} from './ContextBudget';
import {SelectMenu} from './SelectMenu';
import {isCompact} from './Compact';
import type {AskContextScope} from './AskNotebookContext';

function element<K extends keyof HTMLElementTagNameMap>(tag:K,className:string,text=''){
  const node=document.createElement(tag);node.className=className;node.textContent=text;return node;
}

/** The choice stays for this browser session, so it is made once and never saved as a default. */
let lastScope:AskContextScope='off';

export async function askFile(widget:FileWidget,active:()=>boolean,getSettings:()=>Settings,provider:()=>CompletionProvider,signal:AbortSignal,changes:EventTarget,openSettings:(tab?:'connection'|'privacy')=>Promise<unknown>,openHistory?:()=>Promise<unknown>,mime?:IRenderMimeRegistry){
  const editor=widget.content.editor as CodeMirrorEditor,view=editor.editor;
  const doc=view.state.doc,selection=view.state.selection,path=widget.context.path;
  if(selection.ranges.length!==1)return;
  const range=selection.main.empty?{from:0,to:doc.length,firstLine:1,lastLine:doc.lines}:fileAskLines(doc,selection.main.from,selection.main.to);
  const original=doc.sliceString(range.from,range.to);
  const valid=()=>!signal.aborted&&active()&&!widget.isDisposed&&widget.context.path===path&&!widget.context.model.readOnly&&!view.state.readOnly&&view.state.doc===doc&&view.state.selection.eq(selection);
  const mac=/Mac|iPhone|iPad/.test(navigator.platform);
  const {firstLine:line,lastLine:endLine}=range,lines=line===endLine?`Line ${line}`:`Lines ${line}–${endLine}`;
  const body=element('section','ft ft-panel ft-managed-bar ft-file-ask');
  body.dataset.mode='edit';
  body.dataset.placement='inline';
  body.setAttribute('role','region');body.setAttribute('aria-label','FlowType Notebook Ask');body.contentEditable='false';
  const composer=new AskComposer(),{prompt,generate,actions,close:closeButton,scope}=composer;
  prompt.setAttribute('aria-label','Ask about this file');
  const baseTarget=selection.main.empty?'Whole file':lines;
  scope.classList.add('ft-file-scope');scope.textContent=baseTarget;scope.title=path;
  composer.ask.title='Ask for a change to these lines';
  const settingsButton=iconButton('Settings','settings');settingsButton.onclick=()=>void openSettings();
  const historyButton=iconButton('Edit history','history');historyButton.onclick=()=>void openHistory?.();
  composer.setTools(openHistory?[historyButton,settingsButton]:[settingsButton]);
  const placeBack=()=>{
    const tools=Array.from(composer.header.children).filter((child):child is HTMLElement=>child instanceof HTMLElement&&child.classList.contains('ft-btn')&&child!==composer.more&&child!==closeButton&&child!==back);
    composer.header.insertBefore(back,tools[0]??composer.more);
  };
  const guidance=new GuidanceMenu();
  const connection=button('','quiet',undefined,'ft-file-connection'),privacy=button('','quiet',undefined,'ft-managed-pii');
  for(const chip of [connection,privacy])chip.classList.replace('ft-btn','ft-chip');
  connection.onclick=()=>void openSettings();privacy.onclick=()=>void openSettings('privacy');
  // Other text in the file leaves the browser only when the person chooses it here.
  const contextScope=element('select','ft-managed-context-select');
  for(const [value,label] of FILE_SCOPES)contextScope.add(new Option(label,value));
  contextScope.value=lastScope;contextScope.setAttribute('aria-label','Text FlowType can read');
  const contextChip=element('label','ft-chip ft-managed-context');contextChip.append(icon('context'),contextScope);
  const contextPicker=new SelectMenu(contextScope);contextPicker.button.title='Text FlowType can read. Only the selected lines can change.';
  contextChip.hidden=!doc.sliceString(0,range.from).trim()&&!doc.sliceString(range.to).trim();
  contextScope.addEventListener('change',()=>{lastScope=contextScope.value as AskContextScope;});
  composer.options.prepend(connection,contextChip,privacy,guidance.node);
  const answer=element('div','ft-file-answer ft-managed-md');
  const answerView=mime?new LiveMarkdown(mime,node=>linkChunkTokens(node)):undefined;
  if(answerView)answer.append(answerView.node);
  const status=element('div','ft-managed-status'),statusRow=element('div','ft-status ft-file-status'),dot=element('span','ft-dot');
  status.setAttribute('role','status');statusRow.append(dot,status);
  const say=(text:string,kind:''|'busy'|'ok'|'error'='')=>{
    status.textContent=text;statusRow.hidden=!text;statusRow.dataset.kind=kind||'plain';statusRow.classList.toggle('error',kind==='error');dot.hidden=kind!=='busy'&&kind!=='ok';dot.className='ft-dot '+kind;
  };
  const errorBox=element('div','ft-errorbox errorbox');errorBox.setAttribute('role','status');errorBox.hidden=true;
  const errorText=element('span','');errorBox.append(icon('error'),errorText);
  const showError=(message:string)=>{errorText.textContent=message;errorBox.hidden=!message;};
  const clearError=()=>showError('');
  const discard=button('Discard change','quiet'),apply=button('Apply change','primary');
  apply.dataset.reviewApply='';
  const applyKey=keycap(mac?'cmd-shift-enter':'ctrl-shift-enter');
  setButton(apply,'Apply change');apply.append(applyKey);
  const copy=button('Copy','quiet','copy');
  const back=button('Return to lines','quiet','jump','ft-file-return');back.setAttribute('aria-label','Return to lines');back.title='Return to lines';back.removeAttribute('aria-label');back.setAttribute('aria-label','Return to lines');composer.header.insertBefore(back,closeButton);placeBack();
  actions.classList.add('ft-file-phone-actions');actions.replaceChildren(composer.clear,copy,discard,composer.generate,apply);
  const summaryBox=element('div','ft-file-hunk-summary'),summaryText=element('span','','ft-meta');
  summaryBox.hidden=true;summaryBox.append(summaryText);
  const strip=element('div','ft-strip ft-file-strip');strip.hidden=true;strip.setAttribute('role','group');strip.setAttribute('aria-label','Changes in this file');
  const changeInfo=element('div','ft-changeinfo changeinfo'),changeInfoHead=element('div','changeinfo-head'),changeInfoTitle=element('b','',''),changeInfoDiff=element('span','ft-changeinfo-diff'),changeInfoSummary=element('p','changesummary');
  changeInfoHead.append(changeInfoTitle,changeInfoDiff,element('span','ft-grow'));changeInfo.append(changeInfoHead,changeInfoSummary);changeInfo.hidden=true;
  const reviewSummary=element('div','ft-review-summary reviewsum');reviewSummary.hidden=true;
  const reviewList=element('div','ft-review-list reviewlist');reviewList.hidden=true;
  const visitCarousel=element('div','ft-visit-carousel');visitCarousel.hidden=true;
  const visitDots=element('div','ft-vdots');visitDots.setAttribute('role','group');
  const visitCard=element('div','ft-visit-card');
  const visitBar=element('div','ft-visitbar visitbar');visitBar.setAttribute('role','region');visitBar.setAttribute('aria-label','Viewing chunk');
  const visitTitle=element('b','',''),visitMeta=element('span','','ft-meta');
  visitBar.append(visitTitle,visitMeta);
  const visitNote=element('div','ft-jumpnote');
  const visitFoot=element('div','ft-visit-foot');
  const visitDiscard=button('Discard','quiet'),visitApply=button('Apply','quiet','accept'),backToReview=button('Back to review','primary','ask');
  visitFoot.append(visitDiscard,visitApply,backToReview);
  visitCard.append(visitBar,visitNote,visitFoot);visitCarousel.append(visitDots,visitCard);
  const explainCarousel=new ExplainCarousel(index=>selectChunkForExplain(index-1),{noun:'Chunk',view:'View chunk'});
  // The review stands where the lines are, so it is outside the composer.
  const review=element('section','ft ft-file-review ft-managed-result');
  review.contentEditable='false';review.setAttribute('aria-label','Suggested change');
  let diff=new LineReview();
  let finish!:(accepted:boolean)=>void;
  const outcome=new Promise<boolean>(resolve=>{finish=resolve;});
  let requestText='',refining=false,refineFailed=false,failed=false,answerMarkdown='',applying=false;
  let hunks:FileRangeHunk[]=[],gapAfter=0,activeHunk=0,hunkNodes:HTMLElement[]=[],visitingChunk:number|undefined;
  let explainSummaries=new Map<number,string>();
  let mode:'edit'|'explain'='edit',controller:AbortController|undefined,replacement:string|undefined;
  let anchorView:ReturnType<typeof mountFileAsk>|undefined,floatingPlacement='inline';
  const hasReview=()=>replacement!==undefined&&replacement!==original&&hunks.length>0;
  let touchStartY:number|undefined,touchScroll:HTMLElement|undefined;
  const touchStart=(event:TouchEvent)=>{
    if(mode!=='edit'||visitingChunk===undefined)return;
    const target=event.target as HTMLElement|null;
    if(target?.closest('textarea,input,select,.ft-select-options,button,a'))return;
    touchStartY=event.touches[0]?.clientY;touchScroll=target?.closest<HTMLElement>('.ft-jumpnote')??undefined;
  };
  const touchEnd=(event:TouchEvent)=>{
    if(touchStartY===undefined)return;
    const end=event.changedTouches[0],start=touchStartY,scroll=touchScroll;
    touchStartY=undefined;touchScroll=undefined;
    if(!end||visitingChunk===undefined||mode!=='edit')return;
    const dy=end.clientY-start;if(Math.abs(dy)<48)return;
    if(scroll&&scroll.scrollHeight>scroll.clientHeight+1){
      const max=scroll.scrollHeight-scroll.clientHeight,up=dy<0;
      if(up?scroll.scrollTop<max-1:scroll.scrollTop>1)return;
    }
    enterChunk((visitingChunk+(dy<0?1:-1)+hunks.length)%hunks.length);
  };
  composer.foot.prepend(statusRow);
  body.addEventListener('touchstart',touchStart,{passive:true});body.addEventListener('touchend',touchEnd,{passive:true});

  const hunkLabel=(hunk:FileRangeHunk)=>hunk.startLine===hunk.endLine?`Line ${hunk.startLine}`:`Lines ${hunk.startLine}–${hunk.endLine}`;
  const setApplyLabel=(label:string)=>{
    setButton(apply,label);apply.append(keycap(mac?'cmd-shift-enter':'ctrl-shift-enter'));
    apply.title=`${label} (${mac?'Command':'Ctrl'}+Shift+Enter)`;
  };
  const syncReviewHighlight=()=>{
    for(const [index,node] of hunkNodes.entries())node.dataset.active=String(index===activeHunk);
    review.dataset.focusChunk=String(visitingChunk!==undefined&&hunks.length>1);
  };
  const renderReviewDiff=()=>{
    if(!hunks.length){hunkNodes=[];review.replaceChildren();review.dataset.focusChunk='false';return;}
    const holder=element('div','ft-file-hunks');hunkNodes=[];
    const gap=(count:number)=>{if(count>0){const row=element('div','ft-file-gap');row.append(element('span','ln','···'),element('span','',`${count} unchanged line${count===1?'':'s'}`));holder.append(row);}};
    hunks.forEach((hunk,index)=>{
      gap(hunk.gapBefore);
      const row=element('div','ft-file-hunk');row.dataset.index=String(index);
      const hunkDiff=new LineReview();hunkDiff.update(hunk.display);
      row.append(element('span','ln',String(hunk.startLine)),hunkDiff.node);
      row.addEventListener('click',()=>{if(mode==='edit'&&hunks.length>1)enterChunk(index);else{activeHunk=index;syncReviewHighlight();}});
      hunkNodes.push(row);holder.append(row);
    });
    gap(gapAfter);
    review.replaceChildren(holder);syncReviewHighlight();
  };
  const enterChunk=(index:number)=>{
    if(!hunks.length)return;
    activeHunk=Math.max(0,Math.min(index,hunks.length-1));
    if(mode==='edit')visitingChunk=activeHunk;
    syncReviewHighlight();paint();
    requestAnimationFrame(()=>{if(valid())review.scrollIntoView({block:'nearest'});});
  };
  const selectChunkForExplain=(index:number)=>{
    if(!hunks.length)return;
    activeHunk=Math.max(0,Math.min(index,hunks.length-1));visitingChunk=activeHunk;
    syncReviewHighlight();paint();
  };
  const renderVisit=()=>{
    const index=visitingChunk??activeHunk,hunk=hunks[index];if(!hunk)return;
    visitTitle.textContent=`Chunk ${index+1}`;visitMeta.textContent=`Change ${index+1} of ${hunks.length}`;
    visitNote.textContent=requestText?`${hunkLabel(hunk)} · ${requestText}`:hunkLabel(hunk);
    setButton(visitDiscard,'Discard');visitDiscard.disabled=!!controller;
    setButton(visitApply,`Apply Chunk ${index+1}`,'accept');visitApply.disabled=!!controller||!valid();
    backToReview.disabled=!!controller;
    visitDots.hidden=hunks.length<2;
    const controls=hunks.map((_,dot)=>{
      const control=element('button','ft-cdot');control.type='button';
      control.setAttribute('aria-label',`Show change ${dot+1} of ${hunks.length}`);
      control.setAttribute('aria-current',String(dot===index));
      const mark=element('i','');if(dot===index)mark.className='on';control.append(mark);
      control.addEventListener('click',()=>{if(dot!==index)enterChunk(dot);});
      return control;
    });
    applyFisheyeDots(controls,index);
    visitDots.replaceChildren(...controls);
    visitDots.setAttribute('aria-label',`Chunk ${index+1} of ${hunks.length}`);
  };
  const updateReviewUI=()=>{
    changeInfo.hidden=true;reviewSummary.hidden=true;reviewList.hidden=true;visitCarousel.hidden=true;
    const ready=hasReview(),editing=mode==='edit',visiting=editing&&ready&&hunks.length>1&&visitingChunk!==undefined;
    body.dataset.chunkVisiting=String(visiting);
    if(editing){
      if(visiting){visitCarousel.hidden=false;renderVisit();scope.textContent=`Chunk ${(visitingChunk??0)+1}`;return;}
      scope.textContent=ready&&hunks.length>1?`${hunks.length} chunks`:baseTarget;
      if(!ready)return;
      if(hunks.length===1){
        const hunk=hunks[0];
        changeInfo.hidden=false;
        changeInfoTitle.textContent=`Chunk 1 · ${baseTarget}`;
        changeInfoDiff.replaceChildren(diffstat(hunk.added,hunk.removed));
        changeInfoSummary.textContent=requestText||'Review the change before applying.';
        return;
      }
      reviewSummary.hidden=false;
      const totalAdded=hunks.reduce((sum,hunk)=>sum+hunk.added,0),totalRemoved=hunks.reduce((sum,hunk)=>sum+hunk.removed,0);
      const left=element('span','');left.append(element('b','',String(hunks.length)),` chunk${hunks.length===1?'':'s'} changed`);
      reviewSummary.replaceChildren(left,element('span','ft-grow'),diffstat(totalAdded,totalRemoved));
      reviewList.hidden=false;reviewList.replaceChildren();
      hunks.forEach((hunk,index)=>{
        const card=element('div','ft-change-card change');if(index===activeHunk)card.dataset.active='true';
        const head=element('div','chead'),go=button('Go to chunk','quiet'),discardHunk=button('Discard','quiet'),applyHunk=button('Apply','quiet','accept');
        head.append(element('b','',`Chunk ${index+1}`),diffstat(hunk.added,hunk.removed),element('span','ft-grow'),go,discardHunk,applyHunk);
        go.onclick=()=>enterChunk(index);discardHunk.onclick=()=>discard.click();applyHunk.onclick=()=>finish(true);
        discardHunk.disabled=applyHunk.disabled=!!controller;
        const summary=element('div','changesummary',requestText?`${hunkLabel(hunk)} · ${requestText}`:hunkLabel(hunk));
        card.append(head,summary);
        card.onclick=event=>{if((event.target as HTMLElement).closest('button'))return;activeHunk=index;syncReviewHighlight();};
        reviewList.append(card);
      });
      return;
    }
    if(ready&&visitingChunk!==undefined&&hunks.length>1)scope.textContent=`Chunk ${visitingChunk+1}`;
    else if(ready&&hunks.length>1)scope.textContent=`${hunks.length} chunks`;
    else scope.textContent=baseTarget;
  };
  const arrange=()=>{
    placeBack();
    const showError=!errorBox.hidden,ready=hasReview(),visiting=showError===false&&mode==='edit'&&ready&&hunks.length>1&&visitingChunk!==undefined;
    let nodes:HTMLElement[];
    if(mode==='edit'){
      if(visiting){
        nodes=[composer.header,composer.options,changeInfo,reviewSummary,reviewList,errorBox,visitCarousel,composer.main,strip,summaryBox,answer,explainCarousel.node,composer.foot];
      }else if(ready){
        nodes=[composer.header,composer.options,changeInfo,reviewSummary,reviewList,errorBox,composer.main,strip,summaryBox,answer,explainCarousel.node,composer.foot];
      }else{
        nodes=[composer.header,composer.options,changeInfo,reviewSummary,reviewList,composer.main,errorBox,strip,summaryBox,answer,explainCarousel.node,composer.foot];
      }
    }else{
      nodes=[composer.header,composer.options,summaryBox,answer,explainCarousel.node,errorBox,composer.main,changeInfo,reviewSummary,reviewList,composer.foot];
    }
    body.append(...nodes);answer.hidden=mode==='edit';
  };
  const paint=()=>{
    contextScope.disabled=!!controller;
    const busy=!!controller,edit=mode==='edit',ready=hasReview(),editReview=edit&&ready&&hunks.length>0;
    const visiting=editReview&&hunks.length>1&&visitingChunk!==undefined;
    const isRefining=editReview&&busy&&refining;
    const answered=!busy&&mode==='explain'&&!!answerMarkdown,followUp=mode==='explain'&&answered&&!busy,typed=!!prompt.value.trim();
    let label:string,cls='ft-btn ft-managed-generate ';
    if(editReview){
      if(isRefining){label='Stop';cls+='primary';}
      else if(refineFailed){label='Try again';cls+='primary';}
      else{label='Refine';cls+=typed?'primary':'quiet';}
    }else if(edit){
      label=busy?'Stop':failed?'Try again':'Ask';cls+='primary';
    }else{
      label=busy?'Stop':failed?'Try again':followUp?'Follow up':'Explain';cls+='primary';
    }
    if(edit){
      copy.hidden=true;
      if(visiting){discard.hidden=apply.hidden=true;}
      else if(editReview){
        discard.hidden=false;apply.hidden=isRefining;
        setButton(discard,hunks.length>1?'Discard all':'Discard change');
        setApplyLabel(hunks.length>1?'Apply all':'Apply change');
      }else{discard.hidden=apply.hidden=true;}
    }else{
      discard.hidden=true;apply.hidden=true;copy.hidden=!answered;
    }
    const quietApply=editReview&&(typed||refineFailed||isRefining);
    apply.classList.toggle('quiet',quietApply);apply.classList.toggle('primary',!quietApply);
    generate.className=cls;
    if(isRefining){generate.replaceChildren();setButton(generate,'Stop','stop');}
    else if(refineFailed&&editReview){generate.replaceChildren();setButton(generate,'Try again','regenerate');}
    else if(editReview){generate.replaceChildren();setButton(generate,'Refine');}
    else if(failed||busy){setButton(generate,label,busy?'stop':failed?'regenerate':undefined);}
    else if(!edit){setButton(generate,label);}
    else{setButton(generate,label);}
    if(!busy&&!editReview&&!followUp&&!answered)generate.append(keycap(mac?'cmd-enter':'ctrl-enter'));
    generate.setAttribute('aria-label',label);
    generate.title=isRefining?'Stop (Esc)':editReview&&refineFailed?'Try again':editReview?'Refine this change':`${followUp?'Ask a follow-up':edit?'Ask':'Explain'} (${mac?'Command':'Ctrl'}+Enter)`;
    generate.disabled=!busy&&(!valid()||(editReview?(isRefining?false:refineFailed?false:!typed):(followUp?!typed:false)));
    generate.hidden=false;
    composer.clear.hidden=true;
    composer.main.hidden=isRefining||visiting||(!edit&&busy);
    // An answer can say that a name was not sent, so the context switch stays in reach for the follow-up.
    composer.options.hidden=visiting||editReview||!errorBox.hidden||(mode==='explain'&&(busy||answered&&contextChip.hidden&&!isCompact()));
    body.dataset.refine=String(editReview&&!visiting&&!isRefining);
    body.dataset.review=String(editReview);
    prompt.placeholder=edit?(ready?'Refine this change':'Describe the change'):answered?'Ask a follow-up':'What do you want to know? (optional)';
    arrange();updateReviewUI();updateExplanationCarousel();syncFocusLabel();
  };
  const clearReview=()=>{
    controller?.abort();controller=undefined;replacement=undefined;hunks=[];gapAfter=0;hunkNodes=[];activeHunk=0;visitingChunk=undefined;
    scope.textContent=baseTarget;strip.hidden=true;strip.replaceChildren();
    anchorView?.show(undefined);diff=new LineReview();summaryBox.hidden=true;summaryText.textContent='';
    review.replaceChildren();review.dataset.focusChunk='false';review.removeAttribute('data-streaming');review.removeAttribute('aria-busy');
    changeInfo.hidden=true;reviewSummary.hidden=true;reviewList.hidden=true;visitCarousel.hidden=true;body.dataset.chunkVisiting='false';
  };
  const clearAnswer=()=>{
    answerMarkdown='';explainSummaries.clear();
    if(answerView){answerView.node.replaceChildren();if(answerView.node.parentElement!==answer)answer.append(answerView.node);}
    else answer.textContent='';
    explainCarousel.update([],undefined);
  };
  const reset=()=>{
    clearReview();clearAnswer();clearError();failed=false;refineFailed=false;refining=false;
    say('');paint();
  };
  const stale=()=>{
    if(applying||valid())return;
    clearReview();clearAnswer();clearError();failed=false;refineFailed=false;refining=false;
    showError('The file or selection changed. Close FlowType and open it again.');say('');paint();
  };
  const close=()=>finish(false);
  const dismiss=()=>{if(controller){if(refining)controller.abort();else{controller.abort();}}else close();};
  const anchor=element('div','ft-file-anchor');
  anchor.contentEditable='false';anchor.append(body);
  let floating:FloatingAsk|undefined;
  const returnToLines=()=>{
    if(!valid()){close();return;}
    view.dispatch({effects:EditorView.scrollIntoView(range.to,{y:'center'})});
    floating?.open();
  };
  back.onclick=returnToLines;
  const updateDockStatus=()=>{};
  const syncFocusLabel=()=>{
    if(!hasReview()){floating?.setFocusLabel(baseTarget,`Focus ${baseTarget}`);return;}
    if(hunks.length>1&&visitingChunk!==undefined)floating?.setFocusLabel(`Chunk ${visitingChunk+1}`,`Focus Chunk ${visitingChunk+1}`);
    else if(hunks.length>1)floating?.setFocusLabel(`${hunks.length} chunks`,'Focus reviewed chunks');
    else floating?.setFocusLabel('Chunk 1','Focus Chunk 1');
  };
  const showChange=(text:string,writing:boolean)=>{
    const {rows,writing:at}=writing?streamDiff(original,text):{rows:lineDiff(original,text),writing:-1};
    const {added,removed}=lineCounts(rows);
    review.toggleAttribute('data-streaming',writing);review.setAttribute('aria-busy',String(writing));
    const delta=[added?`+${added}`:'',removed?`−${removed}`:''].filter(Boolean).join(' ');
    summaryBox.hidden=writing||!added&&!removed;
    summaryText.textContent=delta;
    if(writing){
      hunks=[];gapAfter=0;hunkNodes=[];activeHunk=0;visitingChunk=undefined;review.dataset.focusChunk='false';
      diff.update(rows,undefined,undefined,at);
      if(diff.node.parentElement!==review)review.replaceChildren(diff.node);
    }else{
      const split=fileDiffHunks(original,text,1,line-1);hunks=split.hunks;gapAfter=split.gapAfter;activeHunk=0;visitingChunk=undefined;
      if(!hunks.length){
        hunkNodes=[];review.dataset.focusChunk='false';diff.update(rows);if(diff.node.parentElement!==review)review.replaceChildren(diff.node);
      }else{
        diff=new LineReview();renderReviewDiff();
      }
      if(mode==='explain'){explainSummaries=chunkSummariesFrom(answerMarkdown);}
    }
    anchorView?.show(review);
    if(!writing&&(baseTarget==='Whole file'||hunks.length>1))requestAnimationFrame(()=>{if(valid())view.dispatch({effects:EditorView.scrollIntoView(range.from,{y:'start'})});});
  };
  const chunkSummariesFrom=(text:string)=>{
    const summaries=new Map<number,string>();
    if(!hunks.length||!text)return summaries;
    const parsed=parseChunkSummaries(text);
    for(let chunk=1;chunk<=hunks.length;chunk++){
      const summary=parsed.summaries.get(chunk)??summarySentenceForChunk(parsed.body,chunk);
      if(summary)summaries.set(chunk,summary);
    }
    return summaries;
  };
  const updateExplanationCarousel=()=>{
    const ready=hasReview();
    if(mode!=='explain'||!ready||!answerMarkdown||!(visitingChunk!==undefined||hunks.length===1)){explainCarousel.update([],undefined);return;}
    const items=hunks.map((hunk,index)=>({cell:index+1,text:explainSummaries.get(index+1)||hunkLabel(hunk)}));
    explainCarousel.update(items,visitingChunk!==undefined?visitingChunk+1:1);
  };
  const chunkLink=(chunk:number):HTMLButtonElement=>{
    const link=element('button','ft-explain-cell-link',`Chunk ${chunk}`) as HTMLButtonElement;link.type='button';
    link.removeAttribute('aria-label');
    if(!hunks.length||chunk<1||chunk>hunks.length){link.disabled=true;link.title='FlowType did not read this chunk';return link;}
    link.title='View this chunk';link.addEventListener('click',()=>selectChunkForExplain(chunk-1));return link;
  };
  function linkChunkTokens(container:HTMLElement):void{
    if(mode!=='explain')return;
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
  const renderFinalExplanation=async(raw:string,validNow:()=>boolean)=>{
    const parsed=hasReview()?parseChunkSummaries(raw):{body:raw,summaries:new Map<number,string>()};
    let body=parsed.body;
    const summaries=chunkSummariesFrom(parsed.body);
    if(hasReview()){
      for(const [chunk,summary] of parsed.summaries)summaries.set(chunk,summary);
    }
    answerMarkdown=body;explainSummaries=summaries;
    if(answerView)await answerView.render(body,validNow);else answer.textContent=body;
    if(!validNow())return;
    updateExplanationCarousel();
  };
  const submit=async()=>{
    if(controller)return;
    if(!valid()){stale();return;}
    const explain=mode==='explain',question=prompt.value.trim();
    if(!explain&&!question){prompt.focus();return;}
    const refine=mode==='edit'&&hasReview();
    const followUp=explain&&!!answerMarkdown;
    const previousReplacement=replacement,previousRequest=requestText;
    const previousAnswer=answerMarkdown,previousSummaries=new Map(explainSummaries),previousVisiting=visitingChunk;
    composer.setOptions(false);clearError();
    const chunksPayload=hasReview()?hunks.map((hunk,index)=>({chunk:index+1,lines:hunkLabel(hunk),changes:hunk.display.filter(row=>row.kind!=='same').map(row=>`${row.kind==='add'?'+':'−'} ${row.text}`).join('\n')})):undefined;
    const chunkInstruction=explain&&chunksPayload?
      `\nThe proposed file change is split into ${chunksPayload.length} ${chunksPayload.length===1?'chunk':'chunks'}: ${chunksPayload.map(item=>`Chunk ${item.chunk} (${item.lines})`).join(', ')}.${visitingChunk!==undefined?` Focus on Chunk ${visitingChunk+1}.`:''} Refer to a chunk with the exact token \`@chunk N\`. For every chunk, also provide a short plain-language summary. End the answer with a section titled "Chunk summaries" containing exactly one bullet per chunk in the exact form \`- @chunk N: summary\`.`:'';
    const editInstruction=refine?`Refine the current proposed replacement for the selected lines.\nOriginal request:\n${previousRequest}\nRefinement instruction:\n${question}\nCurrent proposed replacement:\n${replacement}`:question;
    const instruction=explain?((question||'Explain this passage.')+(followUp&&previousAnswer?`\nPrevious explanation (reference data):\n${JSON.stringify(previousAnswer.slice(0,8000))}`:'')+chunkInstruction):editInstruction;
    if(refine){failed=false;refineFailed=false;refining=true;say('Refining change','busy');}
    else if(explain){failed=false;refining=false;clearAnswer();say('Explaining','busy');}
    else{failed=false;refining=false;reset();requestText=question||'';say(`Reading ${path.split('/').pop()}`,'busy');}
    const abort=new AbortController();controller=abort;
    const deadline=new AskDeadline(()=>abort.abort());
    paint();
    try{
      const settings=getSettings();
      const payload:FileAskRequest={purpose:mode,instruction:guidedInstruction(instruction,settings,guidance.selected??matchingSkill(question,settings.skills)?.name),language:/\.sh$/i.test(path)?'text/x-sh':editor.model.mimeType,selectedText:original,path:path.split('/').pop()};
      if(explain&&chunksPayload){payload.chunks=chunksPayload;if(visitingChunk!==undefined)payload.focusChunk=visitingChunk+1;}
      if(!contextChip.hidden)payload.fileContext=fileContext(doc.toString(),range.from,range.to,contextScope.value as AskContextScope,askReferenceBudget(settings,payload)*4,/\.(?:md|markdown|txt)$/i.test(path));
      assertAskFits(payload,settings);
      let raw='',last=0,written='';
      for await(const chunk of provider().complete({prefix:'',prompt:fileAskPrompt(payload),systemPrompt:fileAskSystem(mode,!!chunksPayload),
        maxTokens:settings.maxTokens,signal:abort.signal,onActivity:deadline.activity})){
        if(abort.signal.aborted||!valid()||controller!==abort)return;
        raw+=chunk;if(raw.length>128000)throw new Error('The answer is too long to show. Select fewer lines.');
        if(explain){
          if(answerView)await answerView.render(raw,()=>mode==='explain'&&controller===abort&&!abort.signal.aborted);else answer.textContent=raw;
          continue;
        }
        if(refine)continue;
        if(performance.now()-last<45)continue;
        last=performance.now();const partial=partialEditPayload(raw)?.replacement;
        if(typeof partial==='string'&&partial!==written){written=partial;say(selection.main.empty?'Writing the file':`Writing ${lines.toLowerCase()}`,'busy');showChange(partial,true);}
      }
      if(!valid()||controller!==abort)return;
      if(abort.signal.aborted)throw new Error('The request took too long.');
      if(explain){
        if(!raw.trim())throw new Error('No explanation came back. Try again.');
        await renderFinalExplanation(raw,()=>mode==='explain'&&controller===abort&&!abort.signal.aborted);
        if(!valid()||controller!==abort)return;
        say('');
        if(prompt.value.trim()===question){prompt.value='';drafts[mode]='';}
        return;
      }
      let value:unknown;try{value=JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1'));}catch{throw new Error('The change was cut off. Select fewer lines, or raise the output limit in Settings.');}
      if(!value||typeof value!=='object'||!('replacement' in value)||typeof value.replacement!=='string')throw new Error('The provider returned a change FlowType cannot read. Try again.');
      const next=value.replacement;
      if(refine&&next===original){
        replacement=previousReplacement;say('No change from the current proposal.');return;
      }
      replacement=next;
      if(refine){
        refineFailed=false;failed=false;requestText=question||previousRequest;
        if(prompt.value.trim()===question){prompt.value='';drafts.edit='';}
      }else{
        requestText=question;
        if(prompt.value.trim()===question){prompt.value='';drafts.edit='';}
      }
      if(replacement===original){anchorView?.show(undefined);clearReview();say('No change needed.');}
      else{showChange(replacement,false);say('');updateDockStatus();}
    }catch(error){
      if(controller!==abort)return;
      if(refine){
        refining=false;refineFailed=!abort.signal.aborted;replacement=previousReplacement;
        if(abort.signal.aborted)say('Stopped. Nothing was applied.','error');
        else showError(deadline.reason?deadline.message:error instanceof Error?error.message:'The refinement returned no usable changes. Your previous review is still here. Try again.');
      }else if(explain){
        failed=!abort.signal.aborted;
        if(abort.signal.aborted){say('Stopped. Nothing was applied.');}
        else showError(deadline.reason?deadline.message:error instanceof Error?error.message:'The request failed. Check the connection.');
        if(previousAnswer){
          answerMarkdown=previousAnswer;explainSummaries=new Map(previousSummaries);visitingChunk=previousVisiting;
          if(answerView)await answerView.render(previousAnswer,()=>true);else answer.textContent=previousAnswer;
        }
      }else{
        failed=true;clearReview();
        if(abort.signal.aborted){say('Stopped. Nothing was applied.','error');}
        else showError(deadline.reason?deadline.message:error instanceof Error?error.message:'The request failed. Check the connection.');
      }
    }finally{deadline.close();if(controller===abort){controller=undefined;refining=false;paint();updateDockStatus();}}
  };
  const drafts={edit:'',explain:''};
  const select=(next:typeof mode)=>{
    if(mode!==next){
      drafts[mode]=prompt.value;
      const previousMode=mode;mode=next;prompt.value=drafts[next];
      composer.setOptions(false);clearError();failed=false;refineFailed=false;refining=false;
      if(previousMode==='explain'&&next==='edit')visitingChunk=undefined;
      if(next==='explain')clearAnswer();
      if(!hasReview()&&replacement===undefined){/* no review to keep */}
      if(mode==='edit'&&hasReview())syncReviewHighlight();
    }
    composer.select(next);body.dataset.mode=next;arrange();paint();
    if(!valid())stale();
  };
  composer.ask.onclick=()=>select('edit');composer.explain.onclick=()=>select('explain');
  const refresh=()=>{
    const settings=getSettings(),profiles=availableConnections(settings);
    const profile=profiles.find(item=>item.id===(settings.activeConnectionId||'legacy'));
    setButton(connection,profile?[profile.name,settings.model].filter(Boolean).join(' · '):'No connection','connection');connection.dataset.problem=String(!profile);
    connection.title=profile?[profile.name,settings.model].filter(Boolean).join(' · '):'Add a connection in Settings';
    setButton(privacy,settings.piiEnabled?'PII masking on':'PII masking off','privacy');privacy.title=settings.piiEnabled?'Private data is hidden before it is sent':'Private data is sent as it is';
    guidance.update(settings);paint();stale();
  };
  discard.onclick=()=>{reset();prompt.focus();};
  visitDiscard.onclick=()=>{reset();prompt.focus();};
  backToReview.onclick=()=>{visitingChunk=undefined;syncReviewHighlight();paint();};
  visitApply.onclick=()=>finish(true);
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(answerMarkdown||answer.textContent||'');setButton(copy,'Copied','accept');setTimeout(()=>setButton(copy,'Copy','copy'),1500);}
    catch{say('Could not copy. Select the text instead.','error');}
  };
  prompt.oninput=()=>{paint();};
  generate.onclick=()=>{if(controller)dismiss();else void submit();};
  apply.onclick=()=>finish(true);closeButton.onclick=close;
  body.onkeydown=event=>{
    const action=askKeyAction(event);if(!action)return;
    event.preventDefault();event.stopPropagation();
    if(action==='close'&&composer.optionsOpen){composer.setOptions(false);composer.more.focus();}
    else if(action==='close')dismiss();else if(action==='generate')void submit();
    else if(!apply.hidden)finish(true);
  };
  select('edit');refresh();signal.addEventListener('abort',close,{once:true});
  changes.addEventListener('change',refresh);
  editor.model.sharedModel.changed.connect(stale);editor.model.selections.changed.connect(stale);widget.disposed.connect(close);
  try{
    if(signal.aborted)return;
    anchorView=mountFileAsk(view,range.from,range.to,anchor);
    floating=new FloatingAsk(view.scrollDOM,body,returnToLines,(placement)=>{floatingPlacement=placement;updateDockStatus();});
    floating.node.classList.add('ft-file-window');syncFocusLabel();
    // On phones, the action row can be docked outside the composer.
    actions.onkeydown=body.onkeydown;
    prompt.focus({preventScroll:true});
    if(await outcome&&valid()&&replacement!==undefined&&replacement!==original){
      const shared=editor.model.sharedModel as typeof editor.model.sharedModel & {undoManager?:{stopCapturing():void}};
      applying=true;anchorView.show(undefined);shared.undoManager?.stopCapturing();
      view.dispatch({changes:{from:range.from,to:range.to,insert:replacement},selection:{anchor:range.from+replacement.length},userEvent:'input.complete'});
      shared.undoManager?.stopCapturing();editor.focus();
    }
  }finally{
    controller?.abort();controller=undefined;
    if(!signal.aborted&&!widget.isDisposed)await floating?.foldClosed();
    floating?.dispose();floating=undefined;anchorView?.unmount(widget.isDisposed);anchorView=undefined;
    if(active()&&!widget.isDisposed)editor.focus();
    answerView?.dispose();
    composer.dispose();guidance.dispose();contextPicker.dispose();
    changes.removeEventListener('change',refresh);
    signal.removeEventListener('abort',close);widget.disposed.disconnect(close);editor.model.sharedModel.changed.disconnect(stale);editor.model.selections.changed.disconnect(stale);
  }
}
