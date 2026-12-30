import {AskComposer} from './AskComposer';
import type {AskSurface} from './AskSurface';
import {activityLabel} from './AskSurface';
import {partialEditPayload} from './AskEdits';
import {askIntentInstruction,type AskIntent} from './AskIntent';
import {explanationInstruction,refineInstruction,type AskClarification,type AskPlan,type AskResponse} from './AskSidekick';
import {applyStage,cancelTask,createAskTask,discardStage,nextStage,planTask,recordUsage,remainingBudget,resolveClarification,stageReady,startStage,waitForClarification,type AskTaskState,type ClarificationAction,type StageStatus} from './AskTask';
import {alignToInput} from './CellGeometry';
import {structuralEdit,type CellOperationEntry,type NewCell} from './CellOperations';
import {isCompact} from './Compact';
import {CellStrip,counts,diffstat,type StripCell,type StripState} from './CellStrip';
import {ChangeView,type Change} from './ChangeView';
import {fileHunk,type CompanionFileReview,type CompanionReviewActions,type FileReview as CompanionFileProposal} from './CompanionFiles';
import type {CodeReport} from './CodeCheck';
import type {PreviewHighlighter} from './CodePreview';
import {askKeyAction} from './completion/AskKeys';
import {lineDiff} from './diff';
import {selectionGroups} from './EditHistory';
import {explanationSources,type ExplanationSource} from './ExplanationSources';
import {ExplainCarousel,explanationEntries,parseExplainSummaries,summarySentenceForCell} from './ExplainCarousel';
import {ExplainWorkspace} from './ExplainWorkspace';
import {FloatingAsk} from './FloatingAsk';
import type {Guidance} from './Guidance';
import {PRESETS,type ProviderId} from './providers/presets';
import {ProviderError} from './providers/types';
import {GuidanceMenu} from './GuidanceMenu';
import {button,icon,iconButton,setButton} from './icons/icons';
import {keycap} from './Keycap';
import {changeList} from './LineReview';
import {LiveMarkdown} from './LiveMarkdown';
import {applyFisheyeDots} from './VerticalDots';
import {editChangesTarget,partialEdits,replacedCell,type CellEdit,type Target} from './notebookEdits';
import {SelectMenu} from './SelectMenu';
import {StreamPreview} from './StreamPreview';
import {TaskProgress,elapsedLabel} from './TaskProgress';
import {taskSummary} from './TaskSummary';
import {cellSetLabel} from './UIFormat';
import type {ICodeCellModel} from '@jupyterlab/cells';
import type {NotebookPanel} from '@jupyterlab/notebook';
import type {IRenderMimeRegistry} from '@jupyterlab/rendermime';

const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''):HTMLElementTagNameMap[K]=>{const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node as HTMLElementTagNameMap[K];};

export interface ManagedAskOptions {
  targets:Target[];
  panel:NotebookPanel;
  mime:IRenderMimeRegistry;
  generate:(instruction:string,signal:AbortSignal,update:(raw:string)=>void,surface:AskSurface,direct?:boolean)=>Promise<AskResponse|import("./CompanionFiles").FileReview>;
  validate?:(edits:CellEdit[])=>Promise<CodeReport>;
  highlighter?:PreviewHighlighter;
  /** `request` is what the person asked for. It names the edit in History. */
  apply:(entries:CellOperationEntry[],request:string)=>void;
  openSettings:(tab?:'connection'|'privacy')=>Promise<unknown>;
  openHistory:()=>Promise<void>;
  openFile?:(request:CompanionFileReview)=>Promise<unknown>;
  focusPanel?:()=>Promise<unknown>|void;
  includeOutputs?:()=>boolean;
  retry:()=>void;
  connection:()=>string;
  usage:()=>string;
  guidance:()=>Guidance;
  privacy:()=>boolean;
  connectConnection?:(provider:ProviderId,key:string,model:string)=>Promise<void>;
  onClose?:()=>void;
}

interface Pending {target:Target;source:string;edit?:CellEdit;added:number;removed:number}
interface CompanionController {
  response:CompanionFileProposal;
  signal:AbortSignal;
  active:boolean;applying:boolean;error:string;outcome?:'applied'|'discarded';
  listeners:Set<()=>void>;
  resolve:(value:boolean)=>void;
  apply:()=>Promise<boolean>;
  discard:(index?:number)=>void;
  back:(index?:number)=>Promise<void>;
  cancel:()=>void;
  notify:()=>void;
}
interface AppliedReview {target:Target;label:string;added:number;removed:number;summary:string}
interface ModeView {
  progress:ReturnType<TaskProgress['snapshot']>;
  nodes:Map<number,HTMLElement>;pending:Map<number,Pending>;outcomes:Map<string,StripState>;applied?:Map<number,AppliedReview>;
  answer?:string;pane?:HTMLElement;live:LiveMarkdown[];report?:CodeReport;ack:boolean;status:string;hint:string;request:string;
  workspace?:ExplainWorkspace;sources?:Map<number,ExplanationSource>;carousel?:ExplainCarousel;summaries?:Map<number,string>;
}
interface ExplanationReturn {offset:number;left:number;anchor?:string;delta:number;answerTop:number;cardTop:number;source:ExplanationSource;previousActive?:number;previousSelection?:number[]}

const STAGE_WORDS:Readonly<Record<StageStatus,string>>={queued:'',running:'In progress','needs-answer':'Needs an answer',ready:'Ready',applied:'Applied',skipped:'Skipped',failed:'Failed'};

/** The Ask and Explain panel attached to the selected cells. */
export class ManagedAsk implements AskSurface {
  private guidanceMenu=new GuidanceMenu();
  get selectedSkills(){return this.guidanceMenu.selected;}
  private composer=new AskComposer();
  readonly prompt=this.composer.prompt;
  readonly purpose=el('select','','ft-managed-purpose');
  readonly contextScope=el('select','','ft-managed-context-select');
  readonly includeOutputs=el('input');
  readonly status=el('span','','ft-managed-status');
  readonly node=el('section','','ft ft-panel ft-managed-bar');
  private generateButton=this.composer.generate;
  private discardButton=button('Discard','quiet',undefined,'ft-managed-cancel');
  private applyButton=button('Apply','primary',undefined,'ft-managed-accept');
  private copyButton=button('Copy','quiet','copy','ft-managed-copy');
  private backToExplanation=button('Back to explanation','','explain','ft-explain-back');
  private connectionChip=button('','quiet',undefined,'ft-managed-connection');
  private privacyChip=button('','quiet',undefined,'ft-managed-pii');
  private outputToggle=button('','quiet',undefined,'ft-managed-outputs');
  private contextPicker!:SelectMenu;
  private contextHint='';
  private connectionBanner=el('div','','ft-block ft-managed-connection-banner');
  private connectionIcon=el('span','','ft-managed-banner-icon');
  private connectionMessage=el('div','','ft-managed-connection-copy');
  private connectButton=button('Add connection','','connection','ft-managed-banner-action');
  private retryButton=button('Try again','quiet','regenerate','ft-managed-banner-action');
  private quickConnect=el('section','','ft-block ft-quickconnect');
  private failure=false;
  private warnings=el('div','','ft-block ft-managed-warnings');
  private warningList=el('ul','','ft-managed-warning-list');
  private warningAck=el('input');
  private errorHint=el('div','','ft-hint');
  private pending=new Map<number,Pending>();
  private appliedReview=new Map<number,AppliedReview>();
  private outcomes=new Map<string,StripState>();
  private resultNodes=new Map<number,HTMLElement>();
  private changes=new Map<string,ChangeView>();
  private written=new Map<string,number>();
  private writing='';
  private live:LiveMarkdown[]=[];
  private answerView?:LiveMarkdown;
  private abort?:AbortController;
  private disposed=false;
  private busy=false;
  private recovery=el('div','','ft-recovery');
  private staleBox=el('div','','ft-block ft-managed-connection-banner ft-managed-stale');
  private staleTitle=el('b');
  private staleText=el('span');
  private staleRefresh=button('Refresh result','primary','regenerate');
  private staleFooterRefresh=button('Refresh result','primary','regenerate','ft-stale-footer-refresh');
  private floatingDiff=el('div','','ft-review-list ft-floating-diff');
  private connectionChanging=false;
  private connectionProblem:ReturnType<typeof import('./config').connectionIssue>;
  private connectionName='this connection';
  private intent:'edit'|'explain'='edit';
  private drafts={edit:'',explain:''};
  private views=new Map<'edit'|'explain',ModeView>();
  private strip=new CellStrip(id=>void this.goToCell(id));
  private floating?:FloatingAsk;
  private work=el('div','','ft-work');
  private reviewSummary=el('div','','ft-review-summary reviewsum');
  private changeInfo=el('div','','ft-changeinfo changeinfo');
  private changeInfoHead=el('div','','changeinfo-head');
  private changeInfoTitle=el('b');
  private changeInfoDiff=el('span','','ft-changeinfo-diff');
  private changeInfoAction=el('span','','ft-changeinfo-action');
  private changeInfoSummary=el('p','','changesummary');
  private refineError=el('div','','ft-errorbox errorbox');
  private refineErrorText=el('span');
  private refining=false;
  private refineErrorShown=false;
  private reviewBox=el('div','','ft-review-list scrollpane reviewlist');
  private companionBox=el('div','','ft-review-list scrollpane ft-companion-review comp-list');
  private companion?:CompanionController;
  private visitCarousel=el('div','','ft-visit-carousel');
  private visitCard=el('div','','ft-visit-card');
  private visitFoot=el('div','','ft-visit-foot');
  private citationCarousel=el('div','','ft-citation-carousel');
  private citationCard=el('div','','ft-citation-card');
  private citationFoot=el('div','','ft-citation-foot');
  private visitBar=el('div','','ft-visitbar');
  private visitHead=el('div','','ft-visit-head');
  private visitActions=el('div','','ft-visit-actions');
  private visitReturn=iconButton('Return to cell','jump','ft-visit-return');
  private visitTitle=el('b');
  private visitMeta=el('span','','ft-meta');
  private visitDots=el('div','','ft-vdots');
  private visitNote=el('div','','ft-jumpnote');
  private visitNav=el('div','','ft-navpair');
  private visitPrev=iconButton('Previous change','expand');
  private visitNext=iconButton('Next change','expand');
  private visitLabel=el('span','','mm');
  private visitDiscard=button('Discard','quiet');
  private visitApply=button('Apply','quiet','accept');
  private backToReview=button('Back to review','primary','ask');
  private citationBar=el('div','','ft-visitbar ft-citation-bar');
  private citationDots=el('div','','ft-vdots ft-citation-dots');
  private citationHead=el('div','','ft-visit-head');
  private citationActions=el('div','','ft-visit-actions');
  private citationReturn=iconButton('Return to cell','jump','ft-citation-return');
  private citationTitle=el('b');
  private citationMeta=el('span','','ft-meta');
  private citationNav=el('div','','ft-navpair');
  private citationPrev=iconButton('Previous citation','expand');
  private citationNext=iconButton('Next citation','expand');
  private citationLabel=el('span','','mm');
  private citationBack=button('Back to explanation','primary','explain');
  private citationNote=el('div','','ft-jumpnote ft-citation-note');
  private citeBar=el('div','','ft-citebar');
  private cited:number[]=[];
  private citationAt?:{sources:ExplanationSource[];index:number};
  private visitingIndex?:number;
  private activeChange=0;
  private reviewSignature='';
  private touchStartY?:number;
  private touchScroll?:HTMLElement;
  private taskCard=el('section','','ft-task-card');
  private homeCell?:HTMLElement;
  private taskDot=el('span','','ft-dot');
  private taskTitle=el('span','','ft-task-title');
  private invoker=document.activeElement;
  private proposalLayout=new ResizeObserver(entries=>{
    for(const {target} of entries){
      const cell=target as HTMLElement;
      const proposal=cell.querySelector<HTMLElement>(':scope > .ft-cell-proposal');
      if(proposal)alignToInput(cell,proposal);
      else this.proposalLayout.unobserve(cell);
    }
  });
  private statusObserver=new MutationObserver(()=>this.refreshTaskCard());
  private closing=false;
  private lastPhase='';
  private requestFailed=false;
  private requestStopped=false;
  private report?:CodeReport;
  private generation=0;
  private sourceDirty=false;
  private applyingCell?:{target:Target;source:string};
  private applyingAll?:Map<string,string>;
  private readyLine=el('span','','ft-managed-ready');
  private acknowledgeWarnings=false;
  private answer?:string;
  private request='';
  private task?:AskTaskState;
  private clarificationHistory:{question:string;answer:string;action:ClarificationAction}[]=[];
  private planNode=el('section','','ft-block ft-managed-plan');
  private planList=el('ol','','ft-managed-stage-list');
  private planHint=el('p','','ft-meta ft-managed-plan-hint');
  private planNext=button('Start','primary',undefined,'ft-managed-stage-next');
  private planStop=button('Stop here','quiet',undefined,'ft-managed-stage-stop');
  private clarificationNode=el('section','','ft-block ft-managed-clarification');
  private clarificationQuestion=el('p','','ft-managed-clarification-question');
  private clarificationOptions=el('div','','ft-managed-clarification-options');
  private clarificationInput=el('input','','ft-input ft-managed-clarification-input');
  private clarificationError=el('p','','ft-error ft-managed-clarification-error');
  private clarificationSkip=button('Let FlowType decide','quiet');
  private clarificationContinue=button('Continue','primary');
  private launched=false;
  private sourceCleanups:(()=>void)[]=[];
  private explanationLayout?:ExplainWorkspace;
  private explainCarousel?:ExplainCarousel;
  private explainSummaries=new Map<number,string>();
  private explanationSources=new Map<number,ExplanationSource>();
  private explanationReturn?:ExplanationReturn;
  private returning=false;
  private explanationPane?:HTMLElement;
  private rings=new Map<HTMLElement,{timer:number;name:string}>();
  private stream?:StreamPreview;
  private elapsed=el('span','','ft-managed-elapsed');
  private activity=el('details','','ft-managed-activity');
  private activityList=el('ol','','ft-managed-activity-list');
  private activityMeta=el('li');
  private activitySignature='';
  private taskProgress=new TaskProgress(state=>{
    this.elapsed.hidden=!state.running;
    this.elapsed.textContent=elapsedLabel(state.elapsed);
    this.activityMeta.textContent=[state.request,this.options.usage()].filter(Boolean).join(' · ');
    this.activity.hidden=!state.steps.length||!state.running;
    const signature=state.steps.join('\n');if(signature!==this.activitySignature){
      const following=this.activityList.scrollHeight-this.activityList.scrollTop-this.activityList.clientHeight<8;
      this.activitySignature=signature;this.activityList.replaceChildren(...state.steps.map(step=>el('li',step)),this.activityMeta);
      if(following)requestAnimationFrame(()=>{if(!this.disposed)this.activityList.scrollTop=this.activityList.scrollHeight;});
    }
    this.refreshTaskCard();
  });

  constructor(private options:ManagedAskOptions){
    this.node.setAttribute('role','region');this.node.setAttribute('aria-label','FlowType Notebook Ask');
    this.purpose.hidden=true;this.purpose.append(new Option('Edit','edit'),new Option('Explain','explain'));
    for(const [value,label] of [['off','Selected cells only'],['previous','Selected cell and earlier cells'],['surrounding','Nearby cells'],['whole','Whole notebook']])this.contextScope.add(new Option(label,value));
    this.contextScope.setAttribute('aria-label','Cells FlowType can read');
    this.includeOutputs.hidden=true;this.includeOutputs.type='checkbox';this.includeOutputs.setAttribute('aria-label','Include outputs and errors');
    this.warningAck.type='checkbox';
    this.build();
    this.statusObserver.observe(this.status,{childList:true,characterData:true,subtree:true});
    this.setExplanationSources(explanationSources(options.targets,undefined,[]));
    this.setPrivacyStatus(options.privacy());
    this.refreshMeta();
    this.setIntent('edit');
    this.prompt.addEventListener('input',()=>{this.drafts[this.intent]=this.prompt.value;this.updateActions();});
    this.node.addEventListener('keydown',this.shortcut);
    this.options.panel.content.selectionChanged.connect(this.syncExplainSelection);
    this.options.panel.content.activeCellChanged.connect(this.syncExplainSelection);
    const contextChanged=()=>{this.clearResults();this.dropViews();this.status.textContent='';this.paintOutputs();};
    this.contextScope.addEventListener('change',contextChanged);this.includeOutputs.addEventListener('change',contextChanged);
    document.addEventListener('keydown',this.escape,true);
  }
  private shortcut=(event:KeyboardEvent):void=>{
    const action=askKeyAction(event);if(!action)return;
    event.preventDefault();event.stopPropagation();
    if(action==='close')this.dismiss();else if(action==='apply')this.acceptAll();else void this.run();
  };

  private build():void{
    const {composer}=this;
    composer.ask.addEventListener('click',()=>this.setIntent('edit'));composer.explain.addEventListener('click',()=>this.setIntent('explain'));
    const count=this.options.targets.length;composer.scope.textContent=count>1?`${count} cells selected`:cellSetLabel(this.options.targets.map(t=>t.index));
    composer.scope.title=cellSetLabel(this.options.targets.map(t=>t.index));
    this.prompt.setAttribute('aria-label','Ask FlowType Notebook');
    this.generateButton.addEventListener('click',()=>{if(this.busy)this.abort?.abort();else void this.run();});
    composer.close.addEventListener('click',()=>this.close());
    const history=iconButton('Edit history','history'),settings=iconButton('Settings','settings');
    history.addEventListener('click',()=>void this.options.openHistory());settings.addEventListener('click',()=>void this.openSettings());
    composer.setTools([history,settings]);
    for(const chip of [this.connectionChip,this.privacyChip,this.outputToggle])chip.classList.replace('ft-btn','ft-chip');
    this.connectionChip.addEventListener('click',()=>void this.openSettings());
    this.privacyChip.addEventListener('click',()=>void this.openSettings('privacy'));
    const context=el('label','','ft-chip ft-managed-context');context.append(icon('context'),this.contextScope);this.contextPicker=new SelectMenu(this.contextScope);
    this.outputToggle.setAttribute('aria-label','Include outputs and errors');
    this.outputToggle.addEventListener('click',()=>{this.includeOutputs.checked=!this.includeOutputs.checked;this.includeOutputs.dispatchEvent(new Event('change'));});
    composer.options.prepend(this.connectionChip,context,this.outputToggle,this.privacyChip,this.guidanceMenu.node);
    this.paintOutputs();
    this.discardButton.addEventListener('click',()=>{
      if(this.pending.size&&this.appliedReview.size){
        for(const entry of [...this.pending.values()]){this.pending.delete(entry.target.index);this.removeResult(entry.target.index);this.outcomes.set(entry.target.id,'discarded');}
        this.appliedReview.clear();this.close();return;
      }
      this.close();
    });this.applyButton.addEventListener('click',()=>this.acceptAll());
    this.applyButton.dataset.reviewApply='';this.applyButton.setAttribute('aria-keyshortcuts','Control+Shift+Enter Meta+Shift+Enter');
    this.copyButton.setAttribute('aria-label','Copy');this.copyButton.title='Copy the explanation';this.copyButton.addEventListener('click',()=>void this.copyAnswer());
    this.backToExplanation.hidden=true;this.backToExplanation.addEventListener('click',()=>void this.restoreExplanation());
    this.planNext.addEventListener('click',()=>{if(this.task?.phase==='review'&&this.task.activeStage<0)this.startTaskStage(0);else this.nextTaskStage();});
    this.planStop.addEventListener('click',()=>this.cancelStagedTask());
    this.clarificationSkip.addEventListener('click',()=>this.submitClarification('skip'));this.clarificationContinue.addEventListener('click',()=>this.submitClarification('continue'));
    composer.actions.replaceChildren(this.composer.clear,this.copyButton,this.discardButton,this.generateButton,this.planStop,this.clarificationSkip,this.applyButton,this.staleFooterRefresh,this.planNext,this.clarificationContinue,this.backToExplanation);

    this.connectionBanner.hidden=true;this.connectionBanner.setAttribute('role','status');
    this.connectButton.addEventListener('click',()=>void this.openSettings());
    this.retryButton.addEventListener('click',()=>{this.retryButton.disabled=true;this.options.retry();this.refreshMeta();if(!this.busy)void this.run(this.prompt.value.trim()||this.request);});
    this.connectionBanner.append(this.connectionIcon,this.connectionMessage,this.connectButton,this.retryButton);

    // Guided first connection. Uses the same settings store as Settings, without leaving the task.
    const qcHead=el('div','','ft-qc-head'),qcBody=el('div','','ft-qc-body'),qcFoot=el('div','','ft-qc-foot');
    const provider=el('select','','ft-input'),apiKey=el('input','','ft-input'),model=el('input','','ft-input');
    provider.setAttribute('aria-label','Provider');apiKey.type='password';apiKey.autocomplete='off';apiKey.setAttribute('aria-label','API key');model.autocomplete='off';model.setAttribute('aria-label','Model');
    for(const [id,preset] of Object.entries(PRESETS) as [ProviderId,{name:string;baseURL:string;model:string}][])if(preset.baseURL)provider.add(new Option(preset.name,id));
    provider.value='octa';model.value=PRESETS.octa.model;
    provider.addEventListener('change',()=>{const preset=PRESETS[provider.value as ProviderId];model.value=preset?.model??'';});
    const providerStep=el('div','','ft-stepline'),providerNum=el('span','1','ft-stepline-n'),providerLabel=el('label');providerLabel.append('Provider',provider);providerStep.append(providerNum,providerLabel);
    const keyStep=el('div','','ft-stepline'),keyNum=el('span','2','ft-stepline-n'),keyLabel=el('label');keyLabel.append('API key',apiKey);keyStep.append(keyNum,keyLabel);
    const modelStep=el('div','','ft-stepline'),modelNum=el('span','3','ft-stepline-n'),modelBox=el('div'),modelLabel=el('label'),qcStatus=el('div','','ft-quickconnect-status');qcStatus.setAttribute('role','status');
    modelLabel.append('Model',model);modelBox.append(modelLabel,qcStatus);modelStep.append(modelNum,modelBox);
    const qcCancel=button('Cancel','quiet'),qcSave=button('Save and return','primary');
    qcHead.append(icon('connection'),el('b','Connect FlowType'),el('span','','ft-grow'));
    qcBody.append(providerStep,keyStep,modelStep);qcFoot.append(qcCancel,el('span','','ft-grow'),qcSave);
    qcCancel.onclick=()=>{apiKey.value='';qcStatus.textContent='';qcStatus.className='ft-quickconnect-status';};
    qcSave.onclick=async()=>{
      if(!this.options.connectConnection)return;
      const key=apiKey.value.trim(),name=model.value.trim();
      if(!key){qcStatus.textContent='Enter an API key.';qcStatus.className='ft-quickconnect-status error';apiKey.focus();return;}
      if(!name){qcStatus.textContent='Enter a model.';qcStatus.className='ft-quickconnect-status error';model.focus();return;}
      qcSave.disabled=true;qcStatus.textContent='Checking the connection';qcStatus.className='ft-quickconnect-status';
      try{await this.options.connectConnection(provider.value as ProviderId,key,name);qcStatus.textContent='Connection works';qcStatus.className='ft-quickconnect-status ok';apiKey.value='';this.connectionBanner.hidden=true;this.quickConnect.hidden=true;this.refreshMeta();this.updateActions();}
      catch(error){qcStatus.textContent=error instanceof Error?error.message:'Could not save this connection.';qcStatus.className='ft-quickconnect-status error';}
      finally{qcSave.disabled=false;}
    };
    this.quickConnect.hidden=true;this.quickConnect.append(qcHead,qcBody,qcFoot);

    const ack=el('label','','ft-choice ft-managed-warning-ack'),problem=el('div'),warningCopy=el('div','','ft-warning-copy');
    warningCopy.append(el('b','Check this change'),this.warningList);
    ack.append(this.warningAck,'Apply anyway');problem.append(icon('error'),warningCopy);
    this.warningAck.addEventListener('change',()=>{this.acknowledgeWarnings=this.warningAck.checked;this.updateActions();});
    this.warnings.hidden=true;this.warnings.setAttribute('role','group');this.warnings.setAttribute('aria-label','Warnings');this.warnings.append(problem,ack);

    this.elapsed.hidden=true;this.activity.hidden=true;const summary=el('summary');summary.title='Show each step';
    this.taskTitle.setAttribute('role','status');this.taskTitle.setAttribute('aria-live','polite');
    summary.append(this.taskDot,this.taskTitle,this.elapsed);this.activity.append(summary,this.activityList);
    this.status.setAttribute('role','status');this.status.setAttribute('aria-live','polite');
    const progress=el('div','','ft-managed-progress');this.readyLine.hidden=true;progress.append(this.status,this.readyLine);
    this.taskCard.append(this.activity,progress,this.recovery);this.work.append(this.strip.node);
    composer.foot.prepend(this.taskCard);

    this.visitDots.className='ft-vdots';this.visitDots.hidden=true;
    this.visitBar.className='ft-visitbar visitbar';this.visitBar.hidden=true;this.visitBar.setAttribute('role','region');this.visitBar.setAttribute('aria-label','Viewing change');
    this.backToReview.addEventListener('click',()=>this.stopVisiting());
    this.visitDiscard.addEventListener('click',()=>{const entry=this.visitingIndex===undefined?undefined:this.pending.get(this.visitingIndex);if(entry)this.cancelCell(entry.target);});
    this.visitApply.addEventListener('click',()=>{const entry=this.visitingIndex===undefined?undefined:this.pending.get(this.visitingIndex);if(!entry)return;if(structuralEdit(entry.edit))this.acceptAll();else this.acceptCell(entry.target);});
    this.visitBar.append(this.visitTitle,this.visitMeta);
    this.visitFoot.append(this.visitDiscard,this.visitApply,this.backToReview);
    this.visitNote.hidden=false;
    this.visitCard.append(this.visitBar,this.visitNote,this.visitFoot);
    this.visitCarousel.hidden=true;this.visitCarousel.append(this.visitDots,this.visitCard);

    this.citationBack.addEventListener('click',()=>void this.restoreExplanation());
    this.citationDots.className='ft-vdots ft-citation-dots';this.citationDots.hidden=true;this.citationDots.setAttribute('role','group');this.citationDots.setAttribute('aria-label','Cited cells');
    this.citationBar.className='ft-visitbar visitbar ft-citation-bar';this.citationBar.hidden=true;this.citationBar.setAttribute('role','region');this.citationBar.setAttribute('aria-label','Viewing cited cell');
    this.citationBar.append(this.citationTitle,this.citationMeta);
    this.citationFoot.append(this.citationBack);
    this.citationNote.hidden=false;
    this.citationCard.append(this.citationBar,this.citationNote,this.citationFoot);
    this.citationCarousel.hidden=true;this.citationCard.className='ft-citation-card';this.citationCarousel.append(this.citationDots,this.citationCard);
    this.reviewSummary.hidden=true;
    this.changeInfo.hidden=true;this.changeInfoHead.append(this.changeInfoTitle,this.changeInfoDiff,el('span','','ft-grow'),this.changeInfoAction);
    this.changeInfo.append(this.changeInfoHead,this.changeInfoSummary);
    this.refineError.hidden=true;this.refineError.setAttribute('role','status');this.refineError.append(icon('error'),this.refineErrorText);
    this.reviewBox.hidden=true;this.reviewBox.setAttribute('aria-label','Changes to review');
    this.node.addEventListener('touchstart',this.touchStart,{passive:true});
    this.node.addEventListener('touchend',this.touchEnd,{passive:true});

    this.planNode.hidden=true;this.planNode.setAttribute('aria-label','Plan');this.planHint.hidden=true;this.planNode.append(this.planList);
    this.clarificationNode.hidden=true;this.clarificationNode.setAttribute('aria-label','Question');this.clarificationQuestion.tabIndex=-1;
    this.clarificationInput.setAttribute('aria-label','Another answer');this.clarificationInput.placeholder='Or type another answer';
    this.clarificationNode.append(this.clarificationQuestion,this.clarificationOptions,this.clarificationInput,this.clarificationError);

    this.staleBox.hidden=true;this.staleBox.setAttribute('role','status');
    this.staleText.textContent='Ask again to refresh this result before applying.';
    const staleCopy=el('div');staleCopy.append(this.staleTitle,this.staleText);
    const refreshStale=()=>{if(this.busy)return;this.sourceDirty=false;this.staleBox.hidden=true;this.updateActions();void this.run(this.prompt.value.trim()||this.request);};
    this.staleRefresh.addEventListener('click',()=>{if(this.busy)return;if(!this.staleRefresh.disabled)refreshStale();});
    this.staleFooterRefresh.addEventListener('click',()=>{if(this.busy)return;refreshStale();});
    this.staleBox.append(icon('error'),staleCopy,this.staleRefresh);

    this.errorHint.hidden=!this.options.targets.some(target=>this.hasError(target));
    const include=button('Include the error','quiet','outputs');include.addEventListener('click',()=>this.outputToggle.click());
    this.errorHint.append(el('span',count>1?'A selected cell has an error.':'This cell has an error.'),include);

    this.companionBox.hidden=true;
    this.node.append(composer.header,this.connectionBanner,this.quickConnect,composer.main,composer.options,this.errorHint,this.work,this.reviewSummary,this.changeInfo,this.reviewBox,this.refineError,this.companionBox,this.floatingDiff,this.visitCarousel,this.citationCarousel,this.planNode,this.clarificationNode,this.warnings,this.staleBox,composer.foot,this.purpose,this.includeOutputs);
  }

  private companionActions(controller:CompanionController,index:number):CompanionReviewActions{
    return {
      apply:()=>controller.apply(),
      discard:()=>controller.discard(index),
      back:()=>controller.back(index),
      state:()=>({active:controller.active,applying:controller.applying,error:controller.error,outcome:controller.outcome}),
      subscribe:listener=>{controller.listeners.add(listener);return ()=>controller.listeners.delete(listener);}
    };
  }
  private syncCompanion():void{
    const state=this.companion;if(!state)return;
    for(const control of this.companionBox.querySelectorAll<HTMLButtonElement>('button'))control.disabled=state.applying||!state.active;
    const status=this.companionBox.querySelector<HTMLElement>('.ft-companion-status');
    if(status){status.textContent=state.error||(state.applying?'Applying files and cells…':'');status.hidden=!status.textContent;status.classList.toggle('error',!!state.error);}
  }
  private async focusCompanionReview(index?:number):Promise<void>{
    try{await this.options.focusPanel?.();}catch{/* Keep the card usable even if the host cannot switch tabs. */}
    if(this.disposed||this.closing)return;
    await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    if(this.disposed||this.closing)return;
    this.node.scrollIntoView({block:isCompact()?'start':'nearest'});
    const active=!this.companionBox.hidden;
    if(active){
      this.companionBox.scrollIntoView({block:'nearest'});
      const row=index===undefined?undefined:this.companionBox.querySelector<HTMLElement>(`[data-companion-row="${index}"]`);
      const control=row?.querySelector<HTMLElement>('button')??this.companionBox.querySelector<HTMLElement>('button');
      if(control){control.focus({preventScroll:true});return;}
      this.companionBox.tabIndex=-1;this.companionBox.focus({preventScroll:true});
    }else this.prompt.focus({preventScroll:true});
  }
  private reviewCompanion(response:CompanionFileProposal,signal:AbortSignal):Promise<boolean>{
    return new Promise(resolve=>{
      const listeners=new Set<()=>void>();
      const cancel=()=>state.cancel();
      const finish=(value:boolean)=>{
        if(!state.active)return;
        state.active=false;state.applying=false;state.outcome=value?'applied':'discarded';
        signal.removeEventListener('abort',cancel);
        if(this.companion===state)this.companion=undefined;
        this.companionBox.hidden=true;this.node.removeAttribute('data-companion-review');this.companionBox.replaceChildren();
        const count=this.options.targets.length;
        this.composer.scope.textContent=count>1?(isCompact()?`${count} cells`:`${count} cells selected`):cellSetLabel(this.options.targets.map(t=>t.index));this.composer.scope.title=cellSetLabel(this.options.targets.map(t=>t.index));
        state.notify();
        state.resolve(value);
      };
      const state:CompanionController={
        response,signal,active:true,applying:false,error:'',listeners,resolve,
        notify:()=>{this.syncCompanion();for(const listener of [...listeners])listener();},
        apply:async()=>{
          if(!state.active||state.applying)return false;
          state.applying=true;state.error='';this.status.textContent='Applying files and cells';state.notify();
          try{
            const ok=await response.review(signal);
            if(!state.active)return ok;
            this.status.textContent=ok?'Applied.':'Discarded.';
            finish(ok);
            if(ok)void this.options.focusPanel?.();
            return ok;
          }catch(error){
            if(!state.active)throw error;
            const message=error instanceof Error?error.message:'Could not apply the files and cells.';
            state.applying=false;state.error=message;this.status.textContent=message;state.notify();
            throw error;
          }
        },
        discard:(index?:number)=>{if(!state.active)return;finish(false);void this.focusCompanionReview(index);},
        back:(index?:number)=>this.focusCompanionReview(index),
        cancel:()=>finish(false)
      };
      state.resolve=resolve;
      this.companion=state;signal.addEventListener('abort',cancel,{once:true});
      this.node.dataset.companionReview='true';this.companionBox.hidden=false;
      this.composer.scope.textContent=`${response.rows.length} ${response.rows.length===1?'change':'changes'}`;this.composer.scope.title='Changes in this task';
      const compact=isCompact(),notebookName=this.options.panel.context.path.split('/').pop()||'notebook';
      const lineWords=(value:number,unit:string)=>`${value} ${unit}${value===1?'':'s'}`;
      const countText=(hunk:ReturnType<typeof fileHunk>)=>[hunk.added?`+${lineWords(hunk.added,'line')}`:'',hunk.removed?`−${lineWords(hunk.removed,'line')}`:''].filter(Boolean).join(' ');
      const rowHunks=response.rows.map(row=>fileHunk(row)),openers:(()=>void)[]=[];
      const rows=response.rows.map((row,index)=>{
        const hunk=rowHunks[index],box=el('div','','comprow'),txt=el('div','','txt');
        const base=row.path?row.path.split('/').pop()||row.path:'';
        const kind=row.path?(row.label.startsWith('New file')?'New file':row.label.startsWith('Remove file')?'Remove file':'Change'):'Change';
        const title=row.path?base:`${row.label.replace(/^Change\s*·?\s*/,'')} · ${notebookName}`;
        const meta=el('span','','ft-meta');meta.append(kind,' · ',diffstat(hunk.added,hunk.removed));
        txt.append(el('b',title),meta);
        const open=button(row.path?'Open':'Go to cell','quiet');
        open.dataset.companionRow=String(index);
        const openAction=()=>{
          if(row.path&&this.options.openFile){
            const request:CompanionFileReview={path:row.path,row,rows:response.rows,hunk,index,warnings:response.warnings,actions:this.companionActions(state,index)};
            void Promise.resolve(this.options.openFile(request)).catch(error=>{if(state.active)this.status.textContent=error instanceof Error?error.message:'Could not open the file.';});
          }else if(row.cellId)void this.showCell(row.cellId);
        };
        openers[index]=openAction;open.onclick=openAction;
        box.append(txt,open);return box;
      });
      const actions=el('div','','ft-companion-actions'),discard=button('Discard all','quiet'),apply=button('Apply all','primary','accept');
      if(!compact)apply.append(keycap(this.mac?'cmd-shift-enter':'ctrl-shift-enter'));
      discard.dataset.companionAction='discard';apply.dataset.companionAction='apply';
      discard.onclick=()=>state.discard();apply.onclick=()=>{void state.apply().catch(()=>{});};
      const warnings=response.warnings.length?(()=>{const box=el('div','','ft-managed-warnings');box.append(icon('error'),el('span',response.warnings.join(' · ')));return box;})():null;
      const statusLine=el('div','','ft-companion-status');statusLine.hidden=true;statusLine.setAttribute('role','status');statusLine.setAttribute('aria-live','polite');
      actions.append(el('span','','ft-grow'),discard,apply);
      this.companionBox.replaceChildren(...rows,...(warnings?[warnings]:[]),statusLine,actions);
    });
  }
  private syncInlineReview(list:boolean,visiting:boolean):void{
    if(this.intent!=='edit')return;
    for(const [index,node] of this.resultNodes){
      const show=!list||(visiting&&index===this.visitingIndex);
      node.toggleAttribute('data-review-hidden',!show);
      node.toggleAttribute('data-visit-hidden-actions',visiting&&index===this.visitingIndex);
    }
  }
  private reviewEntries():Pending[]{
    return [...this.pending.values()].sort((a,b)=>a.target.index-b.target.index);
  }
  private touchStart=(event:TouchEvent):void=>{
    const change=this.visitingIndex!==undefined&&this.visitBar.isConnected;
    const citation=this.node.dataset.visiting==='true'&&!!this.citationAt;
    if(!change&&!citation)return;
    const target=event.target as HTMLElement|null;
    if(target?.closest('textarea,input,select,.ft-select-options,button,a'))return;
    this.touchStartY=event.touches[0]?.clientY;
    this.touchScroll=target?.closest<HTMLElement>('.ft-citation-note,.ft-jumpnote')??undefined;
  };
  private touchEnd=(event:TouchEvent):void=>{
    if(this.touchStartY===undefined)return;
    const end=event.changedTouches[0],start=this.touchStartY,scroll=this.touchScroll;
    this.touchStartY=undefined;this.touchScroll=undefined;
    if(!end)return;
    const dy=end.clientY-start;
    if(Math.abs(dy)<48)return;
    if(scroll&&scroll.scrollHeight>scroll.clientHeight+1){
      const max=scroll.scrollHeight-scroll.clientHeight,up=dy<0;
      if(up?scroll.scrollTop<max-1:scroll.scrollTop>1)return;
    }
    if(this.visitingIndex!==undefined&&this.visitBar.isConnected)this.stepChange(dy<0?1:-1);
    else if(this.citationAt&&this.node.dataset.visiting==='true')this.stepCitation(dy<0?1:-1);
  };
  private changeLabel(entry:Pending):string{
    const name=`Cell ${entry.target.index+1}`,structural=structuralEdit(entry.edit);
    if(entry.edit?.delete)return `Delete ${name}`;
    if(structural)return `New cell after ${name}`;
    return name;
  }

  private showRefineError(message:string):void{this.refineErrorText.textContent=message;this.refineError.hidden=false;this.refineErrorShown=true;}
  private clearRefineError():void{if(!this.refineErrorShown&&this.refineError.hidden)return;this.refineError.hidden=true;this.refineErrorShown=false;this.refineErrorText.textContent='';}
  private renderReview():void{
    const entries=this.reviewEntries(),applied=[...this.appliedReview.values()].sort((a,b)=>a.target.index-b.target.index);
    const list=entries.length>1||entries.some(entry=>structuralEdit(entry.edit))||(applied.length>0&&entries.length>0);
    this.activeChange=Math.max(0,Math.min(this.activeChange,Math.max(0,entries.length-1)));
    const visiting=this.visitingIndex!==undefined&&this.pending.has(this.visitingIndex);
    if(visiting)this.node.dataset.changeVisiting='true';else this.node.removeAttribute('data-change-visiting');
    this.visitCarousel.hidden=!visiting;this.visitBar.hidden=false;this.visitNote.hidden=false;
    this.reviewBox.hidden=!list||visiting;
    this.syncInlineReview(list,visiting);
    const items:Array<{kind:'applied';entry:AppliedReview}|{kind:'pending';entry:Pending;index:number}>=[
      ...applied.map(entry=>({kind:'applied' as const,entry})),
      ...entries.map((entry,index)=>({kind:'pending' as const,entry,index}))
    ].sort((a,b)=>a.entry.target.index-b.entry.target.index);
    const signature=JSON.stringify([entries.map(entry=>[entry.target.index,entry.source.length,entry.edit?.delete,entry.added,entry.removed]),applied.map(entry=>[entry.target.index,entry.added,entry.removed]),this.activeChange,this.busy,this.sourceDirty,!this.warnings.hidden&&!this.acknowledgeWarnings,this.refining]);
    const gate=!this.warnings.hidden&&!this.acknowledgeWarnings;
    const totalAdded=entries.reduce((sum,entry)=>sum+(entry.added||0),0)+applied.reduce((sum,entry)=>sum+entry.added,0);
    const totalRemoved=entries.reduce((sum,entry)=>sum+(entry.removed||0),0)+applied.reduce((sum,entry)=>sum+entry.removed,0);
    this.reviewSummary.hidden=!list||visiting||gate;
    this.changeInfo.hidden=list||visiting||gate||!entries.length;
    this.syncFocusLabel();
    if(list&&!visiting&&!gate){
      const label=el('span');
      if(applied.length)label.append(el('b',String(applied.length)),` applied · `,el('b',String(entries.length)),' ready');
      else label.append(el('b',String(entries.length)),` cell${entries.length===1?'':'s'} changed`);
      this.reviewSummary.replaceChildren(label,el('span','','ft-grow'),diffstat(totalAdded,totalRemoved));
    }
    if(visiting){
      this.floatingDiff.replaceChildren();
      const entry=this.pending.get(this.visitingIndex!)!,position=entries.indexOf(entry)+1;
      const isDelete=!!entry.edit?.delete,isInsert=!!structuralEdit(entry.edit);
      this.visitTitle.textContent=isInsert&&!isDelete?`New cell after Cell ${entry.target.index+1}`:`Cell ${entry.target.index+1}`;
      this.visitMeta.textContent=`Change ${position} of ${entries.length}`;
      this.visitDiscard.hidden=false;this.visitApply.hidden=false;
      setButton(this.visitDiscard,'Discard');
      this.visitDiscard.disabled=this.busy;
      setButton(this.visitApply,isDelete?'Apply deletion':isInsert?'Apply insertion':`Apply Cell ${entry.target.index+1}`,'accept');
      this.visitApply.disabled=this.busy||this.sourceDirty||gate;
      this.visitDots.hidden=entries.length<2;
      const changes=entries.map((item,index)=>{const control=el('button');control.type='button';control.className='ft-cdot';control.setAttribute('aria-label',`Show change ${index+1} of ${entries.length}`);control.setAttribute('aria-current',String(item.target.index===this.visitingIndex));const dot=el('i');if(item.target.index===this.visitingIndex)dot.className='on';control.append(dot);control.addEventListener('click',()=>{if(item.target.index!==this.visitingIndex)this.showChangeVisit(item.target.index);});return control;});
      applyFisheyeDots(changes,entries.findIndex(item=>item.target.index===this.visitingIndex));
      this.visitDots.replaceChildren(...changes);
      this.visitDots.setAttribute('role','group');this.visitDots.setAttribute('aria-label',`Change ${position} of ${entries.length}`);
      const note=entry.edit?.note??(this.request?`Requested: ${this.request}`:'Review the change before applying.');
      this.visitNote.replaceChildren(el('span',note));
      this.reviewSignature='';return;
    }
    if(signature===this.reviewSignature){this.renderFloatingDiff(list);return;}this.reviewSignature=signature;
    if(!list){
      this.reviewBox.replaceChildren();
      if(entries.length&&!gate){
        const entry=entries[0],name=`Cell ${entry.target.index+1}`;
        this.changeInfoTitle.textContent=entry.target.type==='markdown'?`${name} · Markdown`:name;
        this.changeInfoDiff.replaceChildren(diffstat(entry.added,entry.removed));
        this.changeInfoSummary.textContent=this.request||'Review the change before applying.';
      }
      this.renderFloatingDiff(false);return;
    }
    const cards=items.map(item=>{
      if(item.kind==='applied'){
        const card=el('div','','ft-change-card change');card.dataset.applied='true';
        const head=el('div','','chead');head.append(el('b',item.entry.label),el('span','Applied','ft-meta'),el('span','','ft-grow'));
        card.append(head,el('div',item.entry.summary,'changesummary'));
        return card;
      }
      const entry=item.entry,index=item.index;
      const card=el('div','','ft-change-card change');if(index===this.activeChange)card.dataset.active='true';
      const head=el('div','','chead'),go=button('Go to cell','quiet'),discard=button('Discard','quiet'),apply=button('Apply','quiet','accept'),structural=structuralEdit(entry.edit);
      head.append(el('b',this.changeLabel(entry)),diffstat(entry.added,entry.removed));
      head.append(el('span','','ft-grow'),go);
      if(structural)head.append(el('span',entry.edit?.delete?'Applies with the other structural changes':'Applies together','ft-meta'));
      else head.append(discard,apply);
      go.onclick=()=>this.showChangeVisit(entry.target.index);
      if(!structural){discard.onclick=()=>this.cancelCell(entry.target);apply.onclick=()=>this.acceptCell(entry.target);discard.disabled=this.busy;apply.disabled=this.busy||this.sourceDirty||gate;}
      let lines=entry.edit?.delete?entry.target.source.split('\n').map(text=>({kind:'remove' as const,text})):lineDiff(entry.target.source,entry.source);
      const cut=lines.length>160;if(cut)lines=lines.slice(0,160);
      const body=changeList(lines);
      const why=entry.edit?.note??(this.request?`Requested: ${this.request}`:''),summary=why?el('div',why,'changesummary'):undefined;
      card.append(head,body);if(summary)card.append(summary);if(cut)card.append(el('div','More lines are shown in the cell.','ft-meta'));
      card.addEventListener('click',event=>{if((event.target as HTMLElement).closest('button'))return;this.activeChange=index;this.scrollActiveReview();});
      return card;
    });
    this.reviewBox.replaceChildren(...cards);
    this.renderFloatingDiff(true);
  }
  private renderFloatingDiff(list:boolean):void{
    if(list){this.floatingDiff.replaceChildren();return;}
    const entries=this.reviewEntries();
    if(entries.length!==1||structuralEdit(entries[0].edit)){this.floatingDiff.replaceChildren();return;}
    const entry=entries[0],card=el('div','','change');card.dataset.active='true';
    let lines=lineDiff(entry.target.source,entry.source);const cut=lines.length>160;if(cut)lines=lines.slice(0,160);
    card.append(changeList(lines));if(cut)card.append(el('div','More lines are shown in the cell.','ft-meta'));
    this.floatingDiff.replaceChildren(card);
  }
  private scrollActiveReview():void{
    const cards=this.reviewBox.querySelectorAll<HTMLElement>('.change:not([data-applied])');
    for(const [index,card] of [...cards].entries())if(index===this.activeChange)card.dataset.active='true';else delete card.dataset.active;
    cards[this.activeChange]?.scrollIntoView({block:'nearest'});
    this.renderReviewNav();
  }
  private renderReviewNav():void{
    const entries=this.reviewEntries(),position=Math.min(this.activeChange+1,entries.length);
    this.visitLabel.textContent=`${position} of ${entries.length}`;
  }
  private showChangeVisit(index:number):void{
    const entries=this.reviewEntries(),at=entries.findIndex(entry=>entry.target.index===index);if(at<0)return;
    this.visitingIndex=index;this.activeChange=at;this.reviewSignature='';this.renderReview();
    const entry=entries[at],cell=this.options.panel.content.widgets[entry.target.index];
    if(cell&&this.floating?.home&&this.floating.home.parentElement!==cell.node)cell.node.append(this.floating.home);
    this.floating?.update();
    void this.showCell(entry.target.id);
  }
  private stopVisiting():void{
    if(this.visitingIndex===undefined)return;
    this.visitingIndex=undefined;this.reviewSignature='';this.node.removeAttribute('data-change-visiting');
    if(this.floating?.home&&this.homeCell&&this.floating.home.parentElement!==this.homeCell)this.homeCell.append(this.floating.home);
    this.floating?.update();
    this.renderReview();this.updateActions();
    if(!isCompact())this.floating?.node.scrollIntoView({block:'nearest',behavior:'instant' as ScrollBehavior});
  }
  private stepChange(direction:-1|1):void{
    const entries=this.reviewEntries();if(!entries.length)return;
    if(this.visitingIndex!==undefined){
      const at=entries.findIndex(entry=>entry.target.index===this.visitingIndex),next=(at+direction+entries.length)%entries.length;
      this.showChangeVisit(entries[next].target.index);return;
    }
    this.activeChange=(this.activeChange+direction+entries.length)%entries.length;this.scrollActiveReview();
  }

  private hasError(target:Target):boolean{
    const model=this.options.panel.content.widgets[target.index]?.model;if(model?.type!=='code')return false;
    const {outputs}=model as ICodeCellModel;for(let index=0;index<outputs.length;index++)if(outputs.get(index).type==='error')return true;
    return false;
  }
  private paintOutputs():void{
    const on=this.includeOutputs.checked;setButton(this.outputToggle,on?'Outputs on':'Outputs off','outputs');
    this.outputToggle.setAttribute('aria-pressed',String(on));this.outputToggle.title=on?'Outputs and errors of the selected cells are sent':'Outputs and errors are not sent';
    this.refreshErrorHint();
  }
  /** Current errors only; once the cell succeeds again the hint goes away until a new error appears. */
  private refreshErrorHint():void{
    this.errorHint.hidden=this.includeOutputs.checked||!this.options.targets.some(target=>this.hasError(target));
  }

  /** Ask starts with the request. Explain starts with the answer, then the follow-up. */
  private setIntent(value:'edit'|'explain'):void{
    if(this.launched&&value===this.intent)return;
    this.drafts[this.intent]=this.prompt.value;
    this.composer.setOptions(false);this.abort?.abort();this.stopStreaming();this.abort=undefined;this.generation++;this.busy=false;
    this.stashView();this.taskProgress.clear();this.intent=value;this.purpose.value=value;
    this.recovery.replaceChildren();this.requestFailed=false;this.requestStopped=false;this.lastPhase='';
    this.prompt.value=this.drafts[value];
    this.composer.select(value);this.node.dataset.mode=value;
    if(value==='edit')this.connectionBanner.after(this.composer.main);else this.planNode.before(this.composer.main);
    this.composer.main.after(this.composer.options);
    this.visitingIndex=undefined;this.activeChange=0;this.reviewSignature='';this.node.removeAttribute('data-change-visiting');
    this.syncTaskVisibility();
    this.setVisiting(value==='explain'&&!!this.explanationReturn);
    this.status.textContent='';const view=this.views.get(value);this.views.delete(value);if(view)this.restoreView(view);
    this.updateActions();
  }

  private stashView():void{
    if(this.resultNodes.size)this.views.set(this.intent,{progress:this.taskProgress.snapshot(),nodes:new Map(this.resultNodes),pending:new Map(this.pending),outcomes:new Map(this.outcomes),applied:new Map(this.appliedReview),answer:this.answer,pane:this.explanationPane,live:this.live,report:this.report,ack:this.acknowledgeWarnings,hint:this.contextHint,status:this.status.textContent??'',request:this.request,workspace:this.explanationLayout,sources:new Map(this.explanationSources),carousel:this.explainCarousel,summaries:new Map(this.explainSummaries)});
    const workspace=this.explanationLayout;workspace?.detach();this.explanationLayout=undefined;this.explanationPane=undefined;
    if(workspace)this.resultNodes.clear();else for(const index of [...this.resultNodes.keys()])this.removeResult(index);
    this.pending.clear();this.appliedReview.clear();this.outcomes.clear();this.answer=undefined;this.live=[];this.report=undefined;this.warnings.hidden=true;
  }
  private restoreView(view:ModeView):void{
    this.taskProgress.restore(view.progress);this.pending=new Map(view.pending);this.outcomes=new Map(view.outcomes);this.appliedReview=new Map(view.applied??[]);this.answer=view.answer;this.live=view.live;this.request=view.request;
    if(view.sources)this.explanationSources=view.sources;
    this.explainCarousel=view.carousel;this.explainSummaries=new Map(view.summaries??[]);
    this.explanationLayout=view.workspace;
    if(view.pane){this.attachExplanation(view.pane);}else for(const [index,node] of view.nodes){const target=this.options.targets.find(t=>t.index===index);if(target)this.mountResult(target,node);}
    this.setWarnings(view.report);this.acknowledgeWarnings=view.ack;this.warningAck.checked=view.ack;
    this.setContextHint(view.hint);this.status.textContent=this.sourceDirty?'The code changed. Ask again to refresh this result.':view.status;
  }
  private dropViews():void{for(const view of this.views.values()){view.workspace?.dispose();for(const live of view.live)live.dispose();for(const node of view.nodes.values())node.remove();}this.views.clear();}
  private attachExplanation(node:HTMLElement):void{
    this.explanationPane=node;
    this.explanationLayout??=new ExplainWorkspace(node);
    this.explanationLayout.attach(this.work);
    this.resultNodes.set(Math.max(...this.options.targets.map(t=>t.index)),node);
  }

  setExplanationSources(sources:readonly ExplanationSource[],append=false):void{
    if(!append)this.explanationSources.clear();
    for(const source of sources){const previous=this.explanationSources.get(source.index);if(!previous||previous.kind!=='selected')this.explanationSources.set(source.index,source);}
  }

  get isClosing():boolean{return this.closing;}
  get currentIntent():AskIntent{return this.intent;}
  setProgress(phase:string):void{if(this.disposed)return;this.lastPhase=phase;if(this.status.textContent!==phase)this.status.textContent=phase;this.taskProgress.record(phase);this.refreshTaskCard();}
  private refreshTaskCard():void{
    if(this.disposed)return;
    const status=this.status.textContent??'';
    const summary=taskSummary({busy:this.busy,waiting:this.intent==='edit'&&!!this.task?.checkpoint,changes:this.pending.size,answer:!!this.answer,stages:this.intent==='edit'?this.task?.stages.length??0:0,appliedStages:this.task?.stages.filter(stage=>stage.status==='applied').length??0,phase:status||this.lastPhase,failed:this.requestFailed,stopped:this.requestStopped});
    const operations=summary.state==='review'?this.operations():0;
    const baseLabel=operations?`${operations} ${operations===1?'change':'changes'}, applied together`:summary.label.replace(/^Request [0-9]+\/[0-9]+ · /,'');
    const warningCount=this.warnings.hidden?0:this.warningList.children.length;
    const idle=!this.busy&&!this.pending.size&&!this.answer&&!this.requestFailed&&!this.requestStopped&&!this.sourceDirty&&this.intent==='edit'&&!status&&!this.recovery.childElementCount&&!warningCount&&!this.closing;
    const finalLabel=warningCount?`${baseLabel} · ${warningCount} warning${warningCount===1?'':'s'} to review`:baseLabel;
    if(this.taskTitle.textContent!==finalLabel)this.taskTitle.textContent=finalLabel;
    this.readyLine.textContent='';this.readyLine.hidden=true;
    this.taskCard.dataset.state=idle?'ready':summary.state;
    this.taskDot.className='ft-dot'+(summary.state==='working'?' busy':['review','ready'].includes(summary.state)?' ok':'');
    this.taskDot.hidden=!['working','review','ready'].includes(summary.state);
    this.status.hidden=!status||status===summary.label&&!this.sourceDirty&&!this.activity.hidden;
    this.taskCard.hidden=this.activity.hidden&&this.status.hidden&&!this.recovery.childElementCount;
    this.floating?.update();
  }
  private ensureReviewVisible():void{
    requestAnimationFrame(()=>{
      if(this.disposed||this.node.dataset.placement!=='inline')return;
      const foot=this.composer.foot.getBoundingClientRect(),panel=this.options.panel.node.getBoundingClientRect();
      if(foot.bottom>panel.bottom-8)this.composer.foot.scrollIntoView({block:'nearest'});
    });
  }
  private revealSheetNode(target:HTMLElement):void{
    if(!isCompact())return;
    requestAnimationFrame(()=>{
      const outer=this.floating?.node;
      if(this.disposed||outer?.dataset.placement!=='sheet')return;
      const bar=this.node,head=this.composer.header.getBoundingClientRect(),foot=this.composer.foot.getBoundingClientRect(),rect=target.getBoundingClientRect();
      const top=head.bottom+8,bottom=foot.top-8;
      if(rect.top<top)bar.scrollTop-=top-rect.top;
      else if(rect.bottom>bottom)bar.scrollTop+=rect.bottom-bottom;
    });
  }
  private refreshRecovery():void{
    this.recovery.replaceChildren();
    this.staleBox.hidden=!this.sourceDirty;
    this.staleRefresh.disabled=this.busy;
  }
  /** Added and deleted cells apply as one operation. */
  private operations():number{
    const entries=[...this.pending.values()];if(!entries.some(item=>structuralEdit(item.edit)))return 0;
    return entries.reduce((sum,{edit,source,target})=>sum+(edit?.delete?1:source!==target.source?1:0)+(edit?.insertBefore?.length??0)+(edit?.insertAfter?.length??0),0);
  }
  private paintStrip():void{
    const cells=this.options.panel.content.widgets,ids=new Set(this.options.targets.map(target=>target.id));
    if(this.intent==='explain'||!this.busy||ids.size<2){this.strip.update([]);return;}
    const entry=(id:string)=>[...this.pending.values()].find(item=>item.target.id===id);
    const items:StripCell[]=ids.size<2?[]:cells.flatMap((cell,index)=>{
      const id=cell.model.id;if(!ids.has(id))return [];
      const item:StripCell={id,label:`Cell ${index+1}`,state:''};if(this.intent==='explain')return [item];
      const pending=entry(id);
      if(pending){
        const {edit}=pending,added=(edit?.insertBefore?.length??0)+(edit?.insertAfter?.length??0);
        return [{...item,state:'ready',added:pending.added,removed:pending.removed,note:edit?.delete?'Delete':added?`${added} new ${added===1?'cell':'cells'}`:''}];
      }
      const done=this.outcomes.get(id);if(done)return [{...item,state:done}];
      if(!this.busy)return [item];
      if(this.writing===id)return [{...item,state:'writing'}];
      const change=this.changes.get(id);
      return [change?{...item,state:'ready',note:'Written'}:{...item,state:'waiting'}];
    });
    this.strip.update(items);
  }

  setPrivacyStatus(enabled:boolean):void{
    setButton(this.privacyChip,enabled?'PII masking on':'PII masking off','privacy');this.privacyChip.dataset.enabled=String(enabled);
    this.privacyChip.title=enabled?'Private data is hidden before it is sent':'Private data is sent as it is';
  }

  private showProviderFailure():void{
    this.failure=true;this.quickConnect.hidden=true;this.connectionBanner.hidden=false;this.connectionBanner.dataset.kind='failure';
    this.connectionIcon.replaceChildren(icon('error'));
    this.connectionMessage.replaceChildren(el('b','Provider did not answer'),el('span','Check the connection or try again. Nothing was applied.','ft-quiet'));
    this.connectButton.hidden=true;this.retryButton.hidden=false;this.retryButton.disabled=false;setButton(this.retryButton,'Try again','regenerate');
  }
  private clearFailure():void{if(!this.failure)return;this.failure=false;this.connectionBanner.removeAttribute('data-kind');if(!this.connectionProblem)this.connectionBanner.hidden=true;}
  setConnectionIssue(issue:ReturnType<typeof import('./config').connectionIssue>,name='this connection',status?:number):void{
    if(this.connectionProblem===issue&&this.connectionName===name&&issue!=='rejected'&&!this.failure)return;
    this.connectionProblem=issue;this.connectionName=name;this.failure=false;this.connectionBanner.removeAttribute('data-kind');
    const quick=issue==='none'&&!!this.options.connectConnection;
    this.quickConnect.hidden=!quick;
    this.connectionBanner.hidden=!issue||quick;
    if(!issue){this.refreshMeta();if(this.launched)this.updateActions();return;}
    if(issue==='none'){this.connectionIcon.replaceChildren(icon('connection'));this.retryButton.hidden=true;this.refreshMeta();if(this.launched)this.updateActions();return;}
    const [title,text,action,image]=issue==='key-needed'?['API key needed',`Enter the key for ${name}. Your request stays here.`,'Add key','key']
      :status===403?[`${name} denied access`,'Check that your key can use this model, or choose another connection.','Change connection','error']
      :[`${name} did not accept the API key`,'Update the key to continue. Your request stays here.','Update key','error'];
    this.connectionIcon.replaceChildren(icon(image as 'key'|'error'));
    this.connectButton.hidden=false;this.retryButton.hidden=true;
    this.connectionMessage.replaceChildren(el('b',title),el('span',text,'ft-quiet'));setButton(this.connectButton,action,'connection');
    this.refreshMeta();if(this.launched)this.updateActions();
  }

  setConnectionChanging(value:boolean):void{this.connectionChanging=value;this.updateActions();}
  setContextHint(hint:string):void{this.contextHint=hint;this.contextPicker.button.title=hint||'Cells FlowType can read. Only the selected cells can change.';}
  refreshMeta():void{
    this.guidanceMenu.update(this.options.guidance());
    const issue=this.connectionProblem,full=this.options.connection(),parts=full.split(' · ');
    const label=issue==='none'?'No connection':parts.length>1?parts.slice(0,2).join(' · '):parts[0]||'No connection';
    setButton(this.connectionChip,label,'connection');this.connectionChip.dataset.problem=String(!!issue);
    this.connectionChip.title=full;this.contextPicker.sync();
  }

  private get mac():boolean{return /Mac|iPhone|iPad/.test(navigator.platform);}
  private shortcutHint(shift:boolean):HTMLElement{return keycap(this.mac?(shift?'cmd-shift-enter':'cmd-enter'):(shift?'ctrl-shift-enter':'ctrl-enter'),'ft-managed-key');}

  /** Host-owned staged-task state exposed to the request builder. */
  taskContext():{clarificationRounds:number;maxRequests:number;maxTools:number}|undefined {
    if(!this.task)return;
    const remaining=remainingBudget(this.task);
    return {clarificationRounds:this.task.rounds,maxRequests:remaining.requests,maxTools:remaining.tools};
  }
  recordTaskUsage(delta:{requests?:number;tools?:number}):void {
    if(!this.task)return;
    this.task=recordUsage(this.task,delta);
    this.renderPlan();
    if(this.task.phase==='failed'){this.status.textContent=this.task.failure??'This task reached its request limit.';}
    this.updateActions();
  }
  private ensureTask(goal:string):void {
    const finished=!!this.task&&(this.task.phase==='cancelled'||this.task.phase==='failed'||(this.task.phase==='applied'&&this.task.activeStage<0));
    if(this.task&&!finished)return;
    this.task=createAskTask(goal||'Revise the selected cells');
    this.clarificationHistory=[];
    this.hideClarification();
    this.renderPlan();
  }
  private syncPromptHint():void {
    this.prompt.placeholder=this.intent==='explain'?(this.answer||this.requestFailed?'Ask a follow-up':'What do you want to know? (optional)')
      :this.pending.size>0?'Refine this change':this.task?.stages.length&&this.task.activeStage>=0?'Change this step':'Describe the change';
  }
  private syncTaskVisibility():void {
    const edit=this.intent==='edit';
    this.planNode.hidden=!edit||!this.task?.stages.length;
    this.clarificationNode.hidden=!edit||!this.task?.checkpoint;
  }
  private renderPlan():void {
    const task=this.task;this.syncTaskVisibility();if(!task?.stages.length)return;
    const next=['cancelled','failed'].includes(task.phase)?-1:task.stages.findIndex(stage=>stage.status==='queued');
    this.planList.replaceChildren(...task.stages.map((stage,index)=>{
      const item=el('li','','ft-managed-stage'),copy=el('span');item.dataset.status=stage.status;
      copy.append(el('b',stage.title),el('span',stage.outcome||(stage.cells.length?cellSetLabel(stage.cells.map(cell=>cell-1)):''),'ft-quiet'));
      let state:HTMLElement|undefined;
      if(stage.status==='running'){state=el('span','','ft-dot busy');state.setAttribute('role','img');state.setAttribute('aria-label',STAGE_WORDS.running);}
      else if(['needs-answer','failed','skipped'].includes(stage.status))state=el('span',STAGE_WORDS[stage.status],'ft-quiet');
      item.append(stage.status==='applied'?icon('accept'):el('span',String(index+1)),copy);if(state)item.append(state);return item;
    }));
    this.planHint.hidden=true;this.planHint.title=`${task.usage.requests} of ${task.budget.requests} requests and ${task.usage.tools} of ${task.budget.tools} lookups used`;
    if(!this.planNode.hidden)this.revealSheetNode(this.planNode);
  }
  private startTaskStage(index:number):void {
    if(!this.task)return;
    try{this.task=startStage(this.task,index);}catch(error){this.status.textContent=error instanceof Error?error.message:'Could not start this step.';return;}
    this.renderPlan();this.status.textContent='';
    void this.run(this.stageInstruction(),false);
  }
  private nextTaskStage():void {
    if(!this.task)return;
    try{this.task=nextStage(this.task);}catch(error){this.status.textContent=error instanceof Error?error.message:'Could not start the next step.';return;}
    this.renderPlan();
    if(this.task.phase==='running')void this.run(this.stageInstruction(),false);
    else this.status.textContent='All steps are complete.';
  }
  private cancelStagedTask():void {
    if(!this.task)return;
    this.task=cancelTask(this.task);this.hideClarification();this.clearResults();this.renderPlan();this.clarificationHistory=[];
    this.status.textContent=isCompact()?'Stopped.':'Stopped. Steps you applied stay applied.';this.updateActions();
  }
  private stageInstruction():string {
    const task=this.task;
    if(!task?.stages.length||task.activeStage<0)return this.prompt.value.trim();
    const goal=this.prompt.value.trim()||task.goal;
    return this.withTaskContext(`Generate only the current stage of the staged task. Do not replan unless the user explicitly asks. Propose edits for the editable selected cells only; do not apply them.
User request:
${goal}`);
  }
  private clarificationInstruction(action:ClarificationAction,answer:string):string {
    const note=action==='skip'?'The user skipped the question. Use the safest assumption supported by the notebook context and continue. Do not ask again for the same decision.':`The user answered the clarification: ${JSON.stringify(answer)}. Continue the staged task using that answer; do not replan unless the answer changes scope.`;
    return this.withTaskContext(`Resume the staged task after the user responded.
${note}
Generate only the current stage and propose edits for the editable selected cells only; do not apply them.`);
  }
  private withTaskContext(base:string):string {
    const task=this.task;
    if(!task||(!task.stages.length&&!this.clarificationHistory.length))return base;
    const plan=task.stages.map((stage,index)=>`${index+1}. ${stage.title} — ${stage.outcome}${stage.cells.length?` · cells ${stage.cells.join(', ')}`:''} [${stage.status}]`).join('\n');
    const stage=task.activeStage>=0?task.stages[task.activeStage]:undefined;
    const history=this.clarificationHistory.map(item=>`Q: ${item.question}\nA (${item.action}): ${item.answer}`).join('\n');
    return `${base}\n\n<STAGED_TASK_HOST_STATE untrusted planning data>\nGoal: ${task.goal}\nPlan:\n${plan}\n${stage?`Current stage: ${stage.title} — ${stage.outcome}${stage.cells.length?` (cells ${stage.cells.join(', ')})`:''}`:''}\n${history?`Clarifications:\n${history}`:''}\nEditable targets remain only the selected cells. Do not expand edit permissions. Do not apply changes.\n</STAGED_TASK_HOST_STATE>`;
  }
  private acceptPlan(response:AskPlan):void {
    if(this.task?.stages.some(stage=>stage.status==='applied')){this.status.textContent='Steps you applied cannot be planned again. Start the next step, or stop here.';return;}
    if(!this.task)this.task=createAskTask(this.prompt.value.trim()||'Revise the selected cells');
    try{
      const total=this.options.panel.content.widgets.length;
      for(const stage of response.stages)for(const cell of stage.cells??[])if(!Number.isInteger(cell)||cell<1||cell>total)throw new Error('The plan references a notebook cell that does not exist.');
      this.task=planTask(this.task,response.stages);
    }catch(error){this.status.textContent=error instanceof Error?error.message:'Could not read the plan.';return;}
    this.clarificationHistory=[];
    this.renderPlan();
    this.status.textContent='';

    requestAnimationFrame(()=>this.planNode.scrollIntoView({block:'nearest'}));
    this.revealSheetNode(this.planNode);
    this.updateActions();
  }
  private acceptClarification(response:AskClarification):void {
    if(!this.task)this.task=createAskTask(this.prompt.value.trim()||'Revise the selected cells');
    try{this.task=waitForClarification(this.task,response);}
    catch(error){this.status.textContent=error instanceof Error?error.message:'Could not read the question.';return;}
    this.renderClarification();
    this.status.textContent='';

    this.taskProgress.record('Waiting for your answer');
    this.updateActions();
  }
  private renderClarification():void {
    const checkpoint=this.task?.checkpoint;
    if(!checkpoint){this.hideClarification();return;}
    this.syncTaskVisibility();
    this.clarificationQuestion.textContent=checkpoint.question;
    this.clarificationOptions.setAttribute('role','radiogroup');this.clarificationOptions.setAttribute('aria-label',checkpoint.question);
    this.clarificationOptions.replaceChildren(...checkpoint.options.map(option=>{
      const label=el('label','','ft-choice'),input=el('input');input.type='radio';input.name=`ft-clarification-${checkpoint.id}`;input.value=option.id;
      input.onchange=()=>{this.clarificationInput.value='';this.clarificationError.textContent='';};label.append(input,el('span',option.label));return label;
    }));
    this.clarificationInput.hidden=!checkpoint.allowFreeText;this.clarificationInput.value='';this.clarificationError.textContent='';
    this.clarificationInput.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing&&!event.ctrlKey&&!event.metaKey){event.preventDefault();this.submitClarification('continue');}};
    const active=document.activeElement;
    if(!active||active===document.body||this.node.contains(active))requestAnimationFrame(()=>this.clarificationQuestion.focus({preventScroll:true}));
    this.revealSheetNode(this.clarificationNode);
  }
  private hideClarification():void {
    this.clarificationNode.hidden=true;this.clarificationOptions.replaceChildren();this.clarificationInput.value='';this.clarificationError.textContent='';
  }
  private submitClarification(action:ClarificationAction):void {
    const checkpoint=this.task?.checkpoint;
    if(!checkpoint)return;
    if(action==='cancel'){this.cancelStagedTask();return;}
    const selected=this.clarificationOptions.querySelector<HTMLInputElement>('input[type=radio]:checked');
    const selectedLabel=selected?.closest('label')?.textContent?.trim()??'';
    const typed=this.clarificationInput.value.trim();
    const answer=action==='skip'?'Use the safest assumption available from the notebook context.':(typed||selectedLabel);
    if(action==='continue'&&!answer){this.clarificationError.textContent='Choose or type an answer first.';return;}
    if(answer.length>2000){this.clarificationError.textContent='Keep the answer under 2,000 characters.';return;}
    this.clarificationHistory.push({question:checkpoint.question,answer:action==='skip'?'Skipped; used a safe assumption.':answer,action});
    if(!this.task)return;
    try{this.task=resolveClarification(this.task,action,action==='skip'?'':answer);}
    catch(error){this.clarificationError.textContent=error instanceof Error?error.message:'Could not continue.';return;}
    this.hideClarification();this.renderPlan();this.status.textContent='';
    void this.run(this.clarificationInstruction(action,answer),false);
  }

  private syncChrome():void{
    const edit=this.intent==='edit',stale=!this.staleBox.hidden,warningOpen=!this.warnings.hidden;
    const plan=edit&&!!this.task?.stages.length,clarifying=edit&&!!this.task?.checkpoint;
    const companion=this.node.dataset.companionReview==='true',pending=this.pending.size>0;
    const issue=!!this.connectionProblem||this.failure;
    const hidePrompt=edit?(plan||clarifying||warningOpen||stale||companion||issue||(pending&&this.busy)):this.busy;
    const showRefine=edit&&pending&&!hidePrompt;
    const explainPane=!edit&&(!!this.answer||!!this.explanationPane);
    const hideOptions=hidePrompt||issue||(edit&&pending)||(!edit&&(this.busy||explainPane))||this.requestFailed||this.requestStopped;
    this.node.dataset.hidePrompt=String(hidePrompt);this.node.dataset.hideOptions=String(hideOptions);
    this.node.dataset.refine=String(showRefine);this.node.dataset.review=String(edit&&pending);
    this.node.dataset.gate=String(stale||(warningOpen&&pending));this.node.dataset.stale=String(stale);
    this.node.dataset.connectionIssue=String(!!this.connectionProblem||this.failure);
    this.refreshErrorHint();
    if(edit){
      if(showRefine){
        if(this.reviewBox.nextElementSibling!==this.refineError)this.reviewBox.after(this.refineError);
        if(this.refineError.nextElementSibling!==this.composer.main)this.refineError.after(this.composer.main);
        if(this.composer.main.nextElementSibling!==this.composer.options)this.composer.main.after(this.composer.options);
      }else{
        if(this.connectionBanner.nextElementSibling!==this.composer.main)this.connectionBanner.after(this.composer.main);
        if(this.composer.main.nextElementSibling!==this.composer.options)this.composer.main.after(this.composer.options);
      }
    }else if(!explainPane){
      if(this.connectionBanner.nextElementSibling!==this.composer.main)this.connectionBanner.after(this.composer.main);
      if(this.composer.main.nextElementSibling!==this.composer.options)this.composer.main.after(this.composer.options);
    }else{
      const target=this.explanationLayout?.node.isConnected?this.explanationLayout.node:this.work;
      if(this.composer.main.previousElementSibling!==target)target.after(this.composer.main);
      if(this.composer.options.previousElementSibling!==this.composer.main)this.composer.main.after(this.composer.options);
      if(this.refineErrorShown)this.composer.main.before(this.refineError);
    }
  }

  private syncFocusLabel():void{
    if(!this.floating)return;
    if(this.intent==='explain'&&this.node.dataset.visiting==='true'&&this.citationAt){
      const cell=this.citationAt.sources[this.citationAt.index].index+1;
      this.floating.setFocusLabel(`Cell ${cell}`,`Focus Cell ${cell}`);return;
    }
    if(this.intent==='edit'&&this.node.dataset.changeVisiting==='true'&&this.visitingIndex!==undefined){
      this.floating.setFocusLabel(`Cell ${this.visitingIndex+1}`,`Focus Cell ${this.visitingIndex+1}`);return;
    }
    if(this.node.dataset.companionReview==='true'&&this.companion){
      const count=this.companion.response.rows.length;
      this.floating.setFocusLabel(`${count} ${count===1?'file':'files'}`,`Focus reviewed files`);return;
    }
    const count=this.options.targets.length;
    if(count>1){this.floating.setFocusLabel(`${count} cells`,'Focus selected cells');return;}
    const index=this.options.targets[0]?.index??0;
    this.floating.setFocusLabel(`Cell ${index+1}`,`Focus Cell ${index+1}`);
  }

  /** One filled button at a time: what the person most likely wants next. */
  private updateActions():void{
    this.syncChrome();this.syncTaskVisibility();this.syncPromptHint();this.syncFocusLabel();this.staleRefresh.disabled=this.busy;this.staleFooterRefresh.disabled=this.busy;
    const compact=isCompact();
    if(!this.companion&&this.options.targets.length>1)this.composer.scope.textContent=compact?`${this.options.targets.length} cells`:`${this.options.targets.length} cells selected`;
    const edit=this.intent==='edit',task=edit?this.task:undefined,{busy}=this,typed=!!this.prompt.value.trim();
    const blocked=this.sourceDirty||!this.warnings.hidden&&!this.acknowledgeWarnings;
    const waiting=!!task?.checkpoint,review=this.pending.size>0&&!busy&&!waiting,answered=!edit&&!!this.answer&&!busy;
    const refining=edit&&this.pending.size>0&&busy&&this.refining;
    const planned=!busy&&!waiting&&!review&&!!task?.stages.length&&(task.phase==='review'||task.phase==='applied');
    const more=planned&&task!.stages.some(stage=>stage.status==='queued')||planned&&task!.phase==='applied'&&task!.activeStage>=0;
    const stale=!this.staleBox.hidden;
    this.discardButton.hidden=!(review||refining);
    this.applyButton.hidden=!review||(compact&&stale)||refining;
    this.staleFooterRefresh.hidden=!(compact&&stale);
    this.copyButton.hidden=!answered;
    this.clarificationSkip.hidden=this.clarificationContinue.hidden=!waiting||busy;
    this.planNext.hidden=!more;this.planStop.hidden=!task?.stages.length||busy||waiting||planned&&!more||['cancelled','failed'].includes(task.phase);
    if(more){const index=task!.activeStage<0?0:task!.activeStage;setButton(this.planNext,`Start step ${index+1}`);}
    const step=!!task?.stages.length&&task.activeStage>=0,only=this.pending.size===1?this.pending.keys().next().value:undefined,operations=this.operations();
    const label=step?`Apply step ${task!.activeStage+1}`:operations?(operations===1?'Apply':operations===2?(compact?'Apply all':'Apply both'):compact?'Apply all':`Apply all (${operations})`):only!==undefined?`Apply Cell ${only+1}`:compact?'Apply all':`Apply all (${this.pending.size})`;
    setButton(this.applyButton,label);this.applyButton.append(this.shortcutHint(true));this.applyButton.title=`${label} (${this.mac?'Command':'Ctrl'}+Shift+Enter)`;
    this.applyButton.disabled=blocked;
    const quietApply=edit&&this.pending.size>0&&(typed||this.refineErrorShown||refining);
    this.applyButton.classList.toggle('primary',!quietApply);this.applyButton.classList.toggle('quiet',quietApply);
    const partial=this.appliedReview.size>0&&this.pending.size>0;
    setButton(this.discardButton,partial?'Discard remaining':this.pending.size>1||operations>1?'Discard all':'Discard');this.discardButton.title=partial?'Discard the remaining changes':'Discard and close (Esc)';
    this.contextScope.disabled=busy;this.contextPicker.sync();this.includeOutputs.disabled=this.outputToggle.disabled=busy;
    for(const node of this.resultNodes.values())for(const item of node.querySelectorAll<HTMLButtonElement>('[data-managed-accept],[data-managed-discard]'))item.disabled=busy||!!item.dataset.managedAccept&&blocked;
    this.composer.clear.hidden=!typed||busy||!edit||review||waiting||planned||compact||this.pending.size>0;
    this.paintGenerate(review,answered,waiting||planned&&!review);
    this.paintStrip();this.renderReview();this.refreshTaskCard();
  }
  private paintGenerate(review:boolean,answered:boolean,locked:boolean):void{
    const node=this.generateButton,compact=isCompact(),explain=this.intent==='explain',edit=this.intent==='edit',typed=!!this.prompt.value.trim();
    const editPending=edit&&this.pending.size>0;
    const refining=editPending&&this.busy&&this.refining;
    const refineError=editPending&&!this.busy&&this.requestFailed;
    const refineIdle=editPending&&!this.busy&&!this.requestFailed;
    const followUp=explain&&answered&&!this.busy,again=review||(explain?false:answered)&&!editPending,failed=this.requestFailed||this.requestStopped;
    const label=refining?'Stop':refineError?'Try again':refineIdle?'Refine':this.busy?'Stop':failed?'Try again':followUp?'Follow up':again?'Regenerate':explain?'Explain':'Ask';
    const action=explain?'Explain':'Ask';
    const stale=!this.staleBox.hidden,warningOpen=!this.warnings.hidden;
    const hidden=editPending
      ?(stale||warningOpen||!!this.connectionProblem||this.failure)
      :((locked&&!this.busy)||stale||warningOpen||(compact&&review)||this.failure||(!this.busy&&!!this.connectionProblem));
    node.hidden=hidden;
    let cls='ft-btn ft-managed-generate ';
    if(refining||refineError)cls+='primary';
    else if(refineIdle)cls+=typed?'primary':'quiet';
    else if(this.busy)cls+='primary';
    else if(again&&!followUp)cls+='quiet icon';
    else cls+='primary';
    node.className=cls;
    if(refining){node.replaceChildren();setButton(node,'Stop','stop');}
    else if(refineError){node.replaceChildren();setButton(node,'Try again','regenerate');}
    else if(refineIdle){node.replaceChildren();setButton(node,'Refine');}
    else if(again&&!followUp)node.replaceChildren(icon('regenerate'));
    else setButton(node,label,this.busy?'stop':failed?'regenerate':undefined);
    if(!this.busy&&!again&&!followUp&&!editPending)node.append(this.shortcutHint(false));
    node.setAttribute('aria-label',label);
    node.title=refining?'Stop (Esc)':refineError?'Try again':refineIdle?'Refine this change':`${again?'Try another result':followUp?'Ask a follow-up':action} (${this.mac?'Command':'Ctrl'}+Enter)`;
    if(this.busy)node.removeAttribute('aria-keyshortcuts');else node.setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter');
    node.disabled=!this.busy&&(this.connectionChanging||(refineIdle?!typed:refineError?false:followUp?!typed:this.intent==='edit'&&!typed));
  }

  private refreshSources():void{
    const changes:{target:Target;source:string}[]=[];
    for(const target of this.options.targets){
      const cell=this.options.panel.content.widgets[target.index];
      if(!cell||cell.model.id!==target.id)throw new Error('The selected cells moved or were removed. Close Ask and open it again.');
      const source=cell.model.sharedModel.getSource();if(source===target.source)continue;
      if(target.from!==0||target.to!==target.source.length)throw new Error('The selected text changed. Close Ask and open it again.');
      changes.push({target,source});
    }
    if(changes.length){if(this.pending.size)this.clearResults();this.dropViews();for(const {target,source} of changes){target.source=source;target.selected=source;target.to=source.length;}}
    this.sourceDirty=false;
  }

  private async run(override?:string,includeTask=true,direct=false):Promise<void>{
    if(this.closing||this.disposed||this.busy||this.intent==='edit'&&this.task?.checkpoint)return;
    const edit=this.intent==='edit';
    const refine=edit&&this.pending.size>0;
    const followUp=this.intent==='explain'&&!!this.answer;
    if(refine&&!this.warnings.hidden&&!this.acknowledgeWarnings)return;
    if(refine&&!this.prompt.value.trim()){this.prompt.focus();return;}
    if(edit&&!refine&&this.task?.stages.length&&(this.task.activeStage<0||this.task.phase==='applied'))return;
    const question=this.prompt.value.trim();
    if(edit&&!refine)this.ensureTask(question||'Revise the selected cells');
    const previousRequest=this.request;
    const previousAnswer=this.answer;
    this.clearRefineError();
    const refineText=refineInstruction(previousRequest,question,[...this.pending.values()].flatMap(item=>item.edit?[{original:item.target.selected,edit:item.edit}]:[]));
    const base=override??(this.intent==='explain'?explanationInstruction(question,this.answer):askIntentInstruction(this.intent,refine?refineText:question));
    const instruction=includeTask&&edit&&!refine?this.withTaskContext(base):base;
    if(!instruction)return;
    if(this.connectionProblem){
      if(this.connectionProblem==='none'&&this.options.connectConnection){this.quickConnect.querySelector<HTMLInputElement>('input[type=password]')?.focus();return;}
      if(this.connectionProblem!=='none')this.connectButton.focus();
      return;
    }
    this.clearFailure();
    const version=++this.generation,abort=new AbortController();this.abort=abort;this.busy=true;
    if(refine){this.refining=true;this.clearRefineError();}
    this.recovery.replaceChildren();this.requestFailed=false;this.requestStopped=false;
    this.request=question||(this.intent==='explain'?'Explain':'');this.composer.setOptions(false);this.staleBox.hidden=true;this.taskProgress.start();this.setProgress(refine?'Refining change':'Reading cells');this.updateActions();
    this.explanationReturn=undefined;this.setVisiting(false);
    try{
      this.refreshSources();
      this.staleBox.hidden=true;
      if(!refine&&!followUp)this.clearResults();
      const stream:StreamPreview=new StreamPreview(raw=>this.renderStream(raw,()=>!stream.isClosed&&!this.disposed&&version===this.generation&&!abort.signal.aborted));this.stream=stream;
      const response=await this.options.generate(instruction,abort.signal,raw=>{if(!this.disposed&&version===this.generation&&!abort.signal.aborted)stream.push(raw);},this,direct);
      stream.close();
      if(this.disposed||version!==this.generation||abort.signal.aborted)return;
      if(Array.isArray(response)){
        this.status.textContent='';
        if(refine){this.request=question||previousRequest;this.clearRefineError();}
        await this.renderEdits(response,version,refine);
        if(!this.disposed&&version===this.generation&&!abort.signal.aborted){
          if(this.task?.stages.length&&this.task.activeStage>=0){this.task=stageReady(this.task);this.renderPlan();}
          if(this.intent==='edit'&&this.prompt.value.trim()===question){this.prompt.value='';this.drafts.edit='';}
          this.taskProgress.record('Ready to review');this.ensureReviewVisible();
        }
      }else if(response.kind==='files'){
        this.setProgress('Review files and cells');
        const applied=await this.reviewCompanion(response,abort.signal);
        if(this.disposed||version!==this.generation)return;
        this.status.textContent=applied?'Applied.':'Discarded.';
        if(applied)this.close();
      }else if(response.kind==='plan'){
        this.acceptPlan(response);
        this.taskProgress.record('Plan ready');
      }else if(response.kind==='clarification'){
        this.acceptClarification(response);
      }else{
        this.clearRefineError();
        await this.renderAnswer(response.markdown,()=>!this.disposed&&version===this.generation&&!abort.signal.aborted);
        if(!this.disposed&&version===this.generation){
          this.status.textContent='';
          if(!abort.signal.aborted){
            this.taskProgress.record('Explanation ready');
            if(this.intent==='explain'&&this.prompt.value.trim()===question){this.prompt.value='';this.drafts.explain='';}
          }
        }
      }
    }catch(error){
      if(version!==this.generation)return;
      this.stopStreaming();
      const rawMessage=error instanceof Error?error.message:'';
      if(refine){
        this.request=previousRequest;
        if(abort.signal.aborted){this.requestFailed=false;this.requestStopped=true;this.status.textContent='Stopped. Nothing was applied.';}
        else{this.requestFailed=true;this.requestStopped=false;this.status.textContent='';this.showRefineError(rawMessage||'The refinement returned no usable changes. Your previous review is still here. Try again.');}
      }else if(followUp){
        this.requestFailed=!abort.signal.aborted;this.requestStopped=abort.signal.aborted;
        if(abort.signal.aborted)this.status.textContent='Stopped. Nothing was applied.';
        else{this.status.textContent='';this.showRefineError(rawMessage||'The request failed. Check the connection.');}
        if(previousAnswer!==undefined&&!this.disposed)await this.renderAnswer(previousAnswer,()=>!this.disposed);
      }else{
        this.requestFailed=!abort.signal.aborted;this.requestStopped=abort.signal.aborted;
        this.taskProgress.record(abort.signal.aborted?'Stopped':'Request failed');
        const friendly=!abort.signal.aborted&&!this.connectionProblem&&((error instanceof ProviderError&&['http','network'].includes(error.kind))||/Provider returned HTTP|Could not reach the provider|did not answer/i.test(rawMessage));
        if(friendly){
          this.requestFailed=false;this.status.textContent='';this.showProviderFailure();
        }else if(!abort.signal.aborted&&!this.connectionProblem){
          const message=rawMessage;
          const add=(label:string,action:()=>void)=>{const item=button(label);item.onclick=action;this.recovery.append(item);};
          if(/access denied|permission/i.test(message))add('Change connection',()=>void this.openSettings());
          else if(/^Pi |budget|token limit|request limit/i.test(message)){
            add('Read fewer cells',()=>this.contextPicker.button.click());
            if(!direct&&/^Pi /i.test(message))add('Try one direct request',()=>void this.run(override,includeTask,true));
          }
        }
        if(!this.disposed&&!abort.signal.aborted){
          if(!friendly){
            const message=rawMessage||'The request failed. Check the connection.';
            if(this.intent==='explain'){this.showRefineError(message);this.status.textContent='';}
            else{const applied=this.task?.stages.filter(stage=>stage.status==='applied').length??0;this.showRefineError(applied?`${message} Steps you applied stay applied.`:message);this.status.textContent='';}
          }
        }
        else if(!this.disposed)this.status.textContent='Stopped. Nothing was applied.';
      }
    }finally{
      if(version!==this.generation)return;
      this.taskProgress.stop();
      this.stopStreaming();
      if(!this.disposed&&abort.signal.aborted&&!refine){this.status.textContent='Stopped. Nothing was applied.';this.requestStopped=true;}
      if(this.abort===abort)this.abort=undefined;
      this.refining=false;this.busy=false;this.writing='';this.refreshMeta();this.updateActions();
    }
  }

  /** What has been written for each cell so far. Partial text is only shown; it can never be applied. */
  private partialChanges(raw:string):{target:Target;change:Change;size:number}[]{
    const {targets}=this.options;
    if(/"(?:delete|insertBefore|insertAfter)"\s*:/.test(raw)){
      const rows=partialEditPayload(raw)?.edits,cells=(value:unknown):NewCell[]=>Array.isArray(value)?value.slice(0,4).filter(cell=>typeof cell?.source==='string').map(cell=>({type:cell.type==='markdown'?'markdown':'code',source:cell.source})):[];
      return (Array.isArray(rows)?rows:[]).flatMap(row=>{
        const target=targets.find(item=>item.id===row?.id);if(!target)return [];
        const change:Change={source:typeof row.source==='string'?row.source:undefined,delete:row.delete===true,before:cells(row.insertBefore),after:cells(row.insertAfter),writing:true};
        return [{target,change,size:JSON.stringify(row).length}];
      });
    }
    return partialEdits(raw,targets).map(edit=>{
      const target=targets.find(item=>item.id===edit.id)!;
      return {target,change:{source:target.source.slice(0,target.from)+edit.source,writing:true},size:edit.source.length};
    });
  }
  private change(target:Target):ChangeView{
    let view=this.changes.get(target.id);
    if(!view){view=new ChangeView(target,this.options.highlighter);this.changes.set(target.id,view);}
    return view;
  }
  private async renderStream(raw:string,valid:()=>boolean):Promise<void>{
    if(!valid())return;
    if(this.intent==='edit'&&this.refining)return;
    if(this.intent==='explain'){
      if(!raw.trim())return;
      if(!this.answerView)this.setProgress(activityLabel({kind:'answer'}));
      await this.renderAnswer(raw,valid,true);return;
    }
    for(const {target,change,size} of this.partialChanges(raw)){
      if(this.written.get(target.id)===size)continue;
      this.written.set(target.id,size);
      if(this.writing!==target.id){this.writing=target.id;this.setProgress(activityLabel({kind:'draft',index:target.index}));this.paintStrip();}
      const view=this.change(target),only=view.node.hasAttribute('data-insertion-only');
      await view.update(change,valid);if(!valid())return;
      if(!view.node.isConnected||only!==view.node.hasAttribute('data-insertion-only'))this.mountResult(target,view.node);
    }
  }

  private stopStreaming():void{
    const partial=!!this.stream&&(this.changes.size>0||!!this.answerView&&this.answer===undefined);
    this.stream?.close();this.stream=undefined;
    this.explanationPane?.removeAttribute('data-streaming');this.explanationPane?.setAttribute('aria-busy','false');
    if(partial&&!this.pending.size&&!this.answer)this.clearResults();
  }

  /** The finished change settles in the same place as the streamed one. */
  private async renderEdits(edits:CellEdit[],version:number,replaceReview=false):Promise<void>{
    this.clearRefineError();this.changeInfoAction.replaceChildren();this.requestFailed=false;
    this.setProgress('Checking the code');
    const valid=()=>!this.disposed&&version===this.generation&&!this.abort?.signal.aborted;
    const report=await this.options.validate?.(edits);if(!valid())return;
    if(replaceReview&&this.pending.size)this.clearResults();
    const ready:{target:Target;edit:CellEdit;view:ChangeView}[]=[];
    for(const target of this.options.targets){
      const edit=edits.find(item=>item.id===target.id);
      // A provider sometimes returns a cell unchanged. That is not something to review.
      if(!edit||!editChangesTarget(target,edit))continue;
      const view=this.change(target);
      await view.update({source:edit.delete?undefined:replacedCell(target,edit),delete:edit.delete,before:edit.insertBefore,after:edit.insertAfter},valid);if(!valid())return;
      ready.push({target,edit,view});
    }
    this.stream?.close();this.stream=undefined;this.writing='';
    for(const target of this.options.targets)if(!ready.some(item=>item.target===target)){this.removeResult(target.index);this.outcomes.set(target.id,'unchanged');}
    const each=ready.length>1&&!ready.some(item=>structuralEdit(item.edit))&&!(this.task?.stages.length&&this.task.activeStage>=0);
    for(const {target,edit,view} of ready){
      this.pending.set(target.index,{target,source:replacedCell(target,edit),edit,added:view.added,removed:view.removed});
      if(each)this.addCellActions(target,view);
      if(edit.delete)this.addDeletedDetails(target,view);
      this.mountResult(target,view.node);
    }
    this.setWarnings(report);
    if(!ready.length){this.status.textContent='No change needed.';return;}
    this.status.textContent='';
    for(const {target,edit,view} of ready){
      if(target.type==='markdown'&&!edit.delete&&!view.node.hasAttribute('data-insertion-only'))await this.renderedToggle(view.head,view.diff,replacedCell(target,edit),valid,this.pending.size===1?this.changeInfoAction:undefined);
      for(const [index,cell] of [...(edit.insertBefore??[]),...(edit.insertAfter??[])].entries()){
        const section=view.insertion(index);if(cell.type==='markdown'&&section)await this.renderedToggle(section.node,section.code,cell.source,valid);
      }
      if(!valid())return;
    }
  }
  private addCellActions(target:Target,view:ChangeView):void{
    const actions=el('div','','ft-managed-result-actions'),name=`Cell ${target.index+1}`,discard=button('Discard','quiet'),apply=button('Apply','quiet','accept');
    discard.setAttribute('aria-label',`Discard change to ${name}`);apply.setAttribute('aria-label',`Apply change to ${name}`);
    discard.dataset.managedDiscard=target.id;apply.dataset.managedAccept=target.id;
    discard.addEventListener('click',()=>this.cancelCell(target));apply.addEventListener('click',()=>this.acceptCell(target));
    actions.append(discard,apply);view.head.append(actions);
  }
  private addDeletedDetails(target:Target,view:ChangeView):void{
    const model=this.options.panel.content.widgets.find(cell=>cell.model.id===target.id)?.model;if(!model)return;
    const {source,...removed}=model.toJSON(),text=JSON.stringify(removed,null,2),details=el('details','','ft-cell-operation-details');
    details.append(el('summary','Its outputs are deleted too. Undo brings them back.'),el('pre',text.slice(0,128000)+(text.length>128000?'\nOnly the first part is shown.':'')));view.node.append(details);
  }

  private mountResult(target:Target,node:HTMLElement):void{
    const cell=this.options.panel.content.widgets.find(widget=>widget.model.id===target.id);if(!cell)return;
    const input=cell.node.querySelector(':scope > .jp-Cell-inputWrapper');
    if(input&&(!node.hasAttribute('data-insertion-only')||node.hasAttribute('data-before-anchor'))){if(input.previousElementSibling!==node)input.before(node);}
    else {
      const home=cell.node.querySelector(':scope > .ft-ask-home');
      if(home){if(home.previousElementSibling!==node)home.before(node);}else if(cell.node.lastElementChild!==node)cell.node.append(node);
    }
    alignToInput(cell.node,node);
    this.proposalLayout.observe(cell.node);
    this.resultNodes.set(target.index,node);
  }

  private async renderedToggle(head:HTMLElement,source:HTMLElement,markdown:string,valid:()=>boolean,host?:HTMLElement):Promise<void>{
    const section=el('section','','ft-markdown-proposal'),live=new LiveMarkdown(this.options.mime);this.live.push(live);
    section.hidden=true;section.setAttribute('aria-label','Formatted text');section.append(live.node);await live.render(markdown,valid);if(!valid())return;
    const toggle=button('Formatted','quiet');toggle.setAttribute('aria-pressed','false');
    toggle.addEventListener('click',()=>{const on=section.hidden;section.hidden=!on;source.hidden=on;toggle.setAttribute('aria-pressed',String(on));setButton(toggle,on?'Changes':'Formatted');});
    source.after(section);(host??head).append(toggle);
  }

  private removeResult(index:number):void{this.resultNodes.get(index)?.remove();this.resultNodes.delete(index);}

  private async renderAnswer(markdown:string,valid:()=>boolean,writing=false):Promise<void>{
    if(!valid())return;
    if(!this.answerView){
      const pane=el('section','','ft-explain-pane'),md=el('div','','ft-managed-md');
      pane.setAttribute('role','region');pane.setAttribute('aria-label',`Explanation for ${cellSetLabel(this.options.targets.map(t=>t.index))}`);
      this.cited=[];
      this.explainCarousel=new ExplainCarousel(cell=>void this.openExplanationSummary(cell));
      this.answerView=new LiveMarkdown(this.options.mime,node=>this.linkCellTokens(node));this.live.push(this.answerView);
      md.append(this.answerView.node);this.citeBar.replaceChildren();this.citeBar.hidden=true;pane.append(md,this.explainCarousel.node,this.citeBar);this.attachExplanation(pane);
    }
    this.explanationPane?.toggleAttribute('data-streaming',writing);this.explanationPane?.setAttribute('aria-busy',String(writing));
    const parsed=parseExplainSummaries(markdown);
    await this.answerView.render(parsed.body,valid);if(!valid())return;
    if(parsed.summaries.size)this.showExplainSummaries(parsed.summaries,parsed.body);
    if(!writing){
      this.stream?.close();this.stream=undefined;this.answer=parsed.body;
      const summaries=parsed.summaries.size?parsed.summaries:new Map<number,string>();
      this.showExplainSummaries(summaries,parsed.body,true);
      this.renderCitationBar();
    }
  }
  private showExplainSummaries(summaries:Map<number,string>,body:string|undefined,ensure=false):void{
    if(ensure){
      for(const target of this.options.targets){const cell=target.index+1;if(!summaries.has(cell)){const sentence=summarySentenceForCell(body??'',cell);if(sentence)summaries.set(cell,sentence);}}
    }
    this.explainSummaries=new Map(summaries);
    if(!this.explainCarousel)return;
    this.explainCarousel.update(explanationEntries(summaries,this.options.targets.map(target=>target.index+1)),this.activeExplainCell());
  }
  /** The selected notebook cell drives the initial carousel dot and keeps it in sync. */
  private activeExplainCell():number|undefined{
    const notebook=this.options.panel.content,index=notebook.activeCellIndex;
    return this.options.targets.some(target=>target.index===index)?index+1:undefined;
  }
  private syncExplainSelection=():void=>{
    if(this.disposed||this.intent!=='explain'||this.explanationReturn||!this.explainCarousel||this.explainCarousel.node.hidden)return;
    const cell=this.activeExplainCell();if(cell!==undefined)this.explainCarousel.selectCell(cell);
  };
  private async openExplanationSummary(cell:number):Promise<void>{
    const source=this.explanationSources.get(cell-1);
    if(source){await this.showExplanationInNotebook(source);return;}
    const target=this.options.panel.content.widgets[cell-1];if(target)await this.showCell(target.model.id);
  }
  private renderCitationBar():void{
    this.citeBar.replaceChildren();this.citeBar.hidden=true;
    if(isCompact())return;
    const sources=[...new Set(this.cited)].map(index=>this.explanationSources.get(index-1)).filter((item):item is ExplanationSource=>!!item).sort((a,b)=>a.index-b.index);
    this.citeBar.replaceChildren(...sources.map(source=>{
      const link=button(`Cell ${source.index+1}`,'quiet',undefined,'ft-cite-link');
      link.onclick=()=>void this.showExplanationInNotebook(source);return link;
    }));
    this.citeBar.hidden=!sources.length;
  }
  private async copyAnswer():Promise<void>{
    try{await navigator.clipboard.writeText(this.answer??'');setButton(this.copyButton,'Copied','accept');window.setTimeout(()=>setButton(this.copyButton,'Copy','copy'),1500);}
    catch{this.status.textContent='Could not copy. Select the text instead.';}
  }

  private cellLink(index:number):HTMLButtonElement {
    const link=el('button',`Cell ${index}`,'ft-explain-cell-link');link.type='button';link.dataset.cellIndex=String(index);link.setAttribute('aria-label',`Go to cell ${index}`);
    const source=this.explanationSources.get(index-1);
    if(!source){link.disabled=true;link.title='FlowType did not read this cell';link.setAttribute('aria-label',`Cell ${index}, not read`);return link;}
    link.dataset.cellId=source.id;link.title='Go to this cell';
    if(!this.cited.includes(index))this.cited.push(index);
    link.addEventListener('click',()=>void this.showExplanationInNotebook(source));return link;
  }
  private linkCellTokens(container:HTMLElement):void{
    // The system prompt asks for the bare token, but models sometimes wrap it in inline code.
    for(const code of [...container.querySelectorAll('code')]){
      if(code.closest('pre'))continue;
      const match=/^\s*@cell\s+(\d+)\s*$/i.exec(code.textContent??'');
      if(match)code.replaceWith(this.cellLink(Number(match[1])));
    }
    const walker=document.createTreeWalker(container,NodeFilter.SHOW_TEXT,{acceptNode:node=>{
      const parent=node.parentElement;if(!parent||parent.closest('pre,code,a,button'))return NodeFilter.FILTER_REJECT;
      return /@cell\s+\d+/i.test(node.nodeValue??'')?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT;
    }});
    const nodes:Text[]=[];while(walker.nextNode())nodes.push(walker.currentNode as Text);
    for(const node of nodes){
      const text=node.nodeValue??'',fragment=document.createDocumentFragment(),pattern=/@cell\s+(\d+)\b/gi;let last=0,match:RegExpExecArray|null;
      while((match=pattern.exec(text))){
        if(match.index>last)fragment.append(text.slice(last,match.index));
        fragment.append(this.cellLink(Number(match[1])));last=pattern.lastIndex;
      }
      if(last){fragment.append(text.slice(last));node.replaceWith(fragment);}
    }
  }
  /** One ring, once, on a cell that changed or was just reached. */
  private ring(node:HTMLElement,name:'ft-cell-changed'|'ft-explain-cell-focused'):void {
    const running=this.rings.get(node);if(running){window.clearTimeout(running.timer);node.classList.remove(running.name);void node.offsetWidth;}
    node.classList.add(name);
    this.rings.set(node,{name,timer:window.setTimeout(()=>{node.classList.remove(name);this.rings.delete(node);},950)});
  }
  private setVisiting(value:boolean):void{
    this.node.dataset.visiting=String(value);this.syncFocusLabel();this.backToExplanation.hidden=true;
    this.citationCarousel.hidden=!value;
    if(!value){this.citationBar.hidden=true;this.citationNote.hidden=true;this.citationAt=undefined;}
    else this.renderCitationVisit();
  }
  private renderCitationVisit():void{
    const visit=this.citationAt;if(!visit)return;
    const source=visit.sources[visit.index],total=visit.sources.length;
    this.citationCarousel.hidden=false;this.citationBar.hidden=false;this.citationNote.hidden=false;
    this.citationTitle.textContent=`Cell ${source.index+1}`;
    this.citationMeta.textContent=`Citation ${visit.index+1} of ${total}`;
    this.citationMeta.hidden=false;
    this.citationDots.hidden=total<2;
    const cited=visit.sources.map((item,index)=>{
      const control=el('button');control.type='button';control.className='ft-cdot';control.setAttribute('aria-label',`Show summary for Cell ${item.index+1}`);control.setAttribute('aria-current',String(index===visit.index));
      control.append(el('i'));control.addEventListener('click',()=>{if(index!==visit.index)void this.showExplanationInNotebook(item);});return control;
    });
    applyFisheyeDots(cited,visit.index);
    this.citationDots.replaceChildren(...cited);
    const summary=this.explainSummaries.get(source.index+1)??summarySentenceForCell(this.answer??'',source.index+1);
    const text=el('span',summary??`No summary is available for Cell ${source.index+1}.`);if(summary)text.textContent=`Summary: ${summary}`;
    this.citationNote.replaceChildren(text);
  }
  private stepCitation(direction:-1|1):void{
    const visit=this.citationAt;if(!visit||visit.sources.length<2||this.returning)return;
    const next=(visit.index+direction+visit.sources.length)%visit.sources.length;
    void this.showExplanationInNotebook(visit.sources[next]);
  }
  private async goToCell(id:string):Promise<void>{
    if(this.intent==='edit'){
      const entry=[...this.pending.values()].find(item=>item.target.id===id);
      if(entry){this.showChangeVisit(entry.target.index);return;}
    }
    const source=this.intent==='explain'?[...this.explanationSources.values()].find(item=>item.id===id):undefined;
    if(source)await this.showExplanationInNotebook(source);else await this.showCell(id);
  }
  private async showExplanationInNotebook(source:ExplanationSource):Promise<void>{
    if(this.disposed||this.returning)return;
    const workspace=this.explanationLayout;
    if(!workspace){await this.showCell(source.id);return;}
    const notebook=this.options.panel.content;
    if(!notebook.widgets.some(cell=>cell.model.id===source.id)){this.status.textContent='This cell is no longer in the notebook.';return;}
    const viewport=notebook.outerNode.getBoundingClientRect();
    const anchor=notebook.widgets.find(cell=>{const rect=cell.node.getBoundingClientRect();return cell.node.isConnected&&rect.bottom>viewport.top&&rect.top<viewport.bottom;});
    this.explanationReturn??={offset:notebook.outerNode.scrollTop,left:notebook.outerNode.scrollLeft,anchor:anchor?.model.id,delta:anchor?anchor.node.getBoundingClientRect().top-viewport.top:0,answerTop:workspace.position(),cardTop:this.floating?.node.querySelector('.ft-ask-window-body')?.scrollTop??0,source};
    const point=this.explanationReturn;
    if(point.previousActive===undefined){
      point.previousActive=notebook.activeCellIndex;
      point.previousSelection=notebook.widgets.flatMap((cell,index)=>notebook.isSelectedOrActive(cell)?[index]:[]);
    }
    const cited=this.citationAt?.sources?.length?[...this.citationAt.sources]:[...new Set(this.cited)].map(index=>this.explanationSources.get(index-1)).filter((item):item is ExplanationSource=>!!item);
    if(!cited.some(item=>item.index===source.index))cited.push(source);
    cited.sort((a,b)=>a.index-b.index);
    this.citationAt={sources:cited,index:Math.max(0,cited.findIndex(item=>item.index===source.index))};
    const citedIndex=notebook.widgets.findIndex(cell=>cell.model.id===source.id);
    if(citedIndex>=0){
      const citedCell=notebook.widgets[citedIndex];
      if(this.floating?.home&&this.floating.home.parentElement!==citedCell.node)citedCell.node.append(this.floating.home);
      notebook.activeCellIndex=citedIndex;notebook.deselectAll();
    }
    this.setVisiting(true);
    await this.showCell(source.id);
    if(this.disposed||this.intent!=='explain'||this.explanationLayout!==workspace)return;
    this.floating?.update();
    const body=this.floating?.node.querySelector('.ft-ask-window-body');if(body)body.scrollTop=0;
  }

  private async restoreExplanation():Promise<void>{
    const point=this.explanationReturn,workspace=this.explanationLayout;
    if(!point||!workspace||this.disposed||this.returning)return;
    this.returning=true;this.backToExplanation.disabled=true;
    try{
      const notebook=this.options.panel.content,index=notebook.widgets.findIndex(cell=>cell.model.id===point.anchor);
      if(this.floating?.home&&this.homeCell&&this.floating.home.parentElement!==this.homeCell)this.homeCell.append(this.floating.home);
      if(point.previousActive!==undefined&&notebook.widgets[point.previousActive]){
        notebook.activeCellIndex=point.previousActive;notebook.deselectAll();
        for(const selected of point.previousSelection??[]){const cell=notebook.widgets[selected];if(cell)notebook.select(cell);}
        if(notebook.activeCell)notebook.select(notebook.activeCell);
      }
      if(index>=0)await notebook.scrollToItem(index,'start');
      if(this.disposed||this.intent!=='explain'||this.explanationLayout!==workspace)return;
      notebook.outerNode.scrollTop=point.offset;notebook.outerNode.scrollLeft=point.left;
      this.setVisiting(false);
      this.floating?.update();
      // Let card placement and virtualized cell measurements settle before applying the anchor delta.
      for(let pass=0;pass<3;pass++){
        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
        if(this.disposed||this.intent!=='explain'||this.explanationLayout!==workspace)return;
        const cell=notebook.widgets.find(cell=>cell.model.id===point.anchor);
        if(cell?.node.isConnected){const delta=cell.node.getBoundingClientRect().top-notebook.outerNode.getBoundingClientRect().top-point.delta;if(Math.abs(delta)>1)notebook.outerNode.scrollTop+=delta;}
      }
      workspace.restore(point.answerTop);
      this.explanationReturn=undefined;this.citationAt=undefined;this.syncExplainSelection();
      const body=this.floating?.node.querySelector('.ft-ask-window-body');if(body)body.scrollTop=point.cardTop;
    }catch{if(!this.disposed&&this.intent==='explain'&&this.explanationLayout===workspace){this.status.textContent='That position is gone. Go back to the selected cells.';this.setVisiting(true);}}
    finally{this.returning=false;if(!this.disposed)this.backToExplanation.disabled=false;}
  }

  private async showCell(id:string):Promise<void>{
    const notebook=this.options.panel.content,index=notebook.widgets.findIndex(cell=>cell.model.id===id);
    if(index<0){this.status.textContent='This cell is no longer in the notebook.';return;}
    try{await notebook.scrollToItem(index,'center');}catch{/* Keep the link usable if the view is being closed. */}
    if(!this.disposed)this.ring(notebook.widgets[index].node,'ft-explain-cell-focused');
  }

  private setWarnings(report?:CodeReport):void{
    this.report=report;this.acknowledgeWarnings=false;this.warningAck.checked=false;
    this.warnings.hidden=!report?.warnings.length;
    this.warningList.replaceChildren(...(report?.warnings??[]).map(warning=>el('li',warning)));this.warningList.title=report?.summary??'';
    this.updateActions();
  }

  private acceptCell(target:Target):void{
    if(this.busy||this.sourceDirty)return;
    if(!this.warnings.hidden&&!this.acknowledgeWarnings)return;
    const entry=this.pending.get(target.index);if(!entry)return;
    if(structuralEdit(entry.edit)){this.status.textContent='Structural changes are applied together.';return;}
    this.applyingCell=entry;
    try{this.options.apply([{target:entry.target,source:entry.source,edit:entry.edit}],this.request);}
    catch(error){const message=error instanceof Error?error.message:'Could not apply this cell.';this.status.textContent=message;return;}
    finally{this.applyingCell=undefined;}
    if(structuralEdit(entry.edit)){this.close();return;}
    this.ringCell(target);
    target.to=target.from+(entry.edit?.source.length??target.selected.length);target.selected=entry.source.slice(target.from,target.to);target.source=entry.source;
    this.appliedReview.set(target.index,{target,label:this.changeLabel(entry),added:entry.added,removed:entry.removed,summary:this.request||'Applied.'});
    this.pending.delete(target.index);this.removeResult(target.index);this.outcomes.set(target.id,'applied');
    if(this.visitingIndex===target.index){this.visitingIndex=undefined;this.node.removeAttribute('data-change-visiting');this.reviewSignature='';}
    if(this.pending.size===0){
      if(this.intent==='edit'&&this.task?.stages.length&&this.task.activeStage>=0){
        try{this.task=applyStage(this.task);this.renderPlan();this.status.textContent='';}
        catch(error){this.status.textContent=error instanceof Error?error.message:'Could not finish this step.';}
        this.updateActions();
      }else this.close();
    }else this.updateActions();
  }

  private cancelCell(target:Target):void{
    this.pending.delete(target.index);this.removeResult(target.index);this.outcomes.set(target.id,'discarded');
    if(this.visitingIndex===target.index){this.visitingIndex=undefined;this.node.removeAttribute('data-change-visiting');this.reviewSignature='';}
    if(this.pending.size===0){
      if(this.intent==='edit'&&this.task?.stages.length&&this.task.activeStage>=0){
        try{this.task=discardStage(this.task);this.renderPlan();this.status.textContent='Step discarded. Ask again, or stop here.';}
        catch(error){this.status.textContent=error instanceof Error?error.message:'Could not discard this step.';}
        this.updateActions();
      }else this.close();
    }else this.updateActions();
  }

  private acceptAll():void{
    if(this.busy||this.sourceDirty)return;
    if(!this.pending.size)return;
    if(!this.warnings.hidden&&!this.acknowledgeWarnings)return;
    const entries=[...this.pending.values()].map(entry=>({target:entry.target,source:entry.source,edit:entry.edit}));
    this.applyingAll=new Map(entries.map(entry=>[entry.target.id,entry.source]));
    try{this.options.apply(entries,this.request);}catch(error){this.applyingAll=undefined;const message=error instanceof Error?error.message:'Could not apply the changes.';this.status.textContent=message;return;}
    this.applyingAll=undefined;
    for(const entry of entries){const {target,edit,source}=entry;target.to=target.from+(edit?.source.length??target.selected.length);target.selected=source.slice(target.from,target.to);target.source=source;}
    if(entries.some(entry=>structuralEdit(entry.edit))){this.close();return;}
    for(const entry of entries)this.ringCell(entry.target);
    if(this.intent==='edit'&&this.task?.stages.length&&this.task.activeStage>=0){
      this.pending.clear();this.appliedReview.clear();
      for(const entry of entries)this.removeResult(entry.target.index);
      try{this.task=applyStage(this.task);}catch(error){this.status.textContent=error instanceof Error?error.message:'Could not finish this step.';return;}
      this.renderPlan();this.status.textContent='';this.updateActions();
      requestAnimationFrame(()=>this.planNode.scrollIntoView({block:'nearest'}));
      return;
    }
    this.close();
  }

  private ringCell(target:Target):void{const cell=this.options.panel.content.widgets[target.index];if(cell)this.ring(cell.node,'ft-cell-changed');}

  private clearResults():void{
    this.companion?.cancel();
    this.stream?.close();this.stream=undefined;this.answerView=undefined;this.changes.clear();this.written.clear();this.writing='';
    this.cited=[];this.citationAt=undefined;this.citationBar.hidden=true;this.citationNote.hidden=true;this.node.removeAttribute('data-visiting');
    this.explanationLayout?.dispose();this.explanationLayout=undefined;this.explanationPane=undefined;this.explainCarousel=undefined;this.explainSummaries.clear();
    for(const index of [...this.resultNodes.keys()])this.removeResult(index);
    this.pending.clear();this.appliedReview.clear();this.outcomes.clear();this.answer=undefined;
    this.visitingIndex=undefined;this.activeChange=0;this.reviewSignature='';this.node.removeAttribute('data-change-visiting');
    this.reviewBox.replaceChildren();this.reviewSummary.replaceChildren();this.reviewSummary.hidden=true;this.changeInfo.hidden=true;this.changeInfoAction.replaceChildren();this.clearRefineError();this.refineError.hidden=true;this.refineErrorShown=false;this.refining=false;
    this.companionBox.hidden=true;this.companionBox.replaceChildren();this.node.removeAttribute('data-companion-review');this.visitCarousel.hidden=true;this.visitDots.replaceChildren();this.citationCarousel.hidden=true;this.citationAt=undefined;
    for(const live of this.live)live.dispose();this.live=[];
    this.setWarnings();
  }

  private async openSettings(tab:'connection'|'privacy'='connection'):Promise<void>{
    this.composer.setOptions(false);this.abort?.abort();
    const notebook=this.options.panel.content.outerNode,scroll=notebook.scrollTop;
    try{const value=await this.options.openSettings(tab);if(this.disposed)return;if(value===true){this.clearFailure();this.dropViews();if(this.pending.size)this.clearResults();}}
    catch(error){if(!this.disposed){const message=error instanceof Error?error.message:'Could not open settings.';this.status.textContent=message;}}
    if(this.disposed)return;
    this.refreshMeta();this.updateActions();this.prompt.focus({preventScroll:true});requestAnimationFrame(()=>{notebook.scrollTop=scroll;});
  }

  private escape=(event:KeyboardEvent):void=>{
    const action=askKeyAction(event);if(!action||this.disposed)return;
    if(document.querySelector('.ft-select-options:not([hidden]),.ft-skill-popup:popover-open,.jp-Dialog'))return;
    const active=document.activeElement;
    const inside=this.composer.actions.contains(active)||this.node.contains(active)||!!this.floating?.node.contains(active)||[...this.resultNodes.values()].some(node=>node.contains(active));
    if(!inside)return;
    if(action==='close'&&this.composer.optionsOpen){event.preventDefault();event.stopImmediatePropagation();this.composer.setOptions(false);this.composer.more.focus();return;}
    if(action==='close'&&document.querySelector('.jp-GhostText,.ft-inline-edit:not([hidden])'))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(action==='close')this.dismiss();else if(action==='generate')void this.run();else this.acceptAll();
  };

  private async returnToAsk():Promise<void>{
    const notebook=this.options.panel.content,last=this.options.targets.at(-1),index=notebook.widgets.findIndex(cell=>cell.model.id===last?.id);
    if(index<0||this.options.panel.isDisposed)return;
    // Mount a virtualized owner cell before trying to focus its inline controls.
    try{await notebook.scrollToItem(index,'end');}catch{return;}
    if(this.disposed)return;
    this.floating?.open();
    this.node.scrollIntoView({block:isCompact()?'start':'nearest',behavior:'instant' as ScrollBehavior});this.prompt.focus({preventScroll:true});
  }

  launch(intent:'edit'|'explain'='edit'):void{
    if(this.disposed||this.launched)return;
    const closed=()=>this.dispose();this.options.panel.disposed.connect(closed);this.sourceCleanups.push(()=>this.options.panel.disposed.disconnect(closed));
    const indexes=this.options.targets.map(target=>target.index);
    for(const target of this.options.targets){const widget=this.options.panel.content.widgets[target.index],model=widget?.model.sharedModel;if(!model)continue;const changed=()=>{const source=model.getSource();if(source===target.source||(this.applyingCell?.target===target&&source===this.applyingCell.source)||this.applyingAll?.get(target.id)===source)return;this.sourceDirty=true;if(this.answer||this.pending.size){this.staleTitle.textContent=`Cell ${target.index+1} changed`;this.refreshRecovery();this.updateActions();}};model.changed.connect(changed);this.sourceCleanups.push(()=>model.changed.disconnect(changed));if(widget?.model.type==='code'){const outputs=(widget.model as ICodeCellModel).outputs;const outputsChanged=()=>{if(!this.disposed)this.refreshErrorHint();};outputs.changed.connect(outputsChanged);outputs.stateChanged.connect(outputsChanged);this.sourceCleanups.push(()=>{outputs.changed.disconnect(outputsChanged);outputs.stateChanged.disconnect(outputsChanged);});}}
    const groups=selectionGroups(indexes);
    for(const group of groups){
      const first=group[0],last=group.at(-1)!;
      for(const index of group)this.options.panel.content.widgets[index]?.node.classList.add('ft-managed-cell');
      this.options.panel.content.widgets[first]?.node.classList.add('ft-managed-start');
      this.options.panel.content.widgets[last]?.node.classList.add('ft-managed-end');
    }
    const last=this.options.panel.content.widgets[indexes.at(-1)!]?.node;
    this.homeCell=last;
    last?.append(this.node);
    this.floating=new FloatingAsk(this.options.panel.node,this.node,()=>void this.returnToAsk());
    this.floating.setReturnLabel(`Go to Cell ${last ? this.options.targets.at(-1)!.index+1 : this.options.targets[0].index+1}`);this.syncFocusLabel();
    this.includeOutputs.checked=this.options.includeOutputs?.()??false;this.paintOutputs();
    if(intent!==this.intent)this.setIntent(intent);
    this.launched=true;
    this.floating.open();
    this.updateActions();
    this.prompt.focus({preventScroll:true});this.refreshMeta();
    requestAnimationFrame(()=>this.node.scrollIntoView({block:'nearest'}));
  }

  dispose():void{
    if(this.disposed)return;this.disposed=true;this.statusObserver.disconnect();this.proposalLayout.disconnect();this.floating?.dispose();this.taskProgress.clear();this.generation++;this.dropViews();this.guidanceMenu.dispose();this.contextPicker.dispose();this.composer.dispose();
    this.abort?.abort();this.abort=undefined;
    for(const cleanup of this.sourceCleanups)cleanup();this.sourceCleanups=[];
    this.options.panel.content.selectionChanged.disconnect(this.syncExplainSelection);
    this.options.panel.content.activeCellChanged.disconnect(this.syncExplainSelection);
    document.removeEventListener('keydown',this.escape,true);
    this.clearResults();
    for(const target of this.options.targets)this.options.panel.content.widgets.find(cell=>cell.model.id===target.id)?.node.classList.remove('ft-managed-cell','ft-managed-start','ft-managed-end');
    // Let a ring that just started finish: closing after Apply is when it matters most.
    this.node.remove();this.options.onClose?.();
  }

  private dismiss():void{if(this.busy)this.abort?.abort();else this.close();}
  private close():void{
    if(this.closing||this.disposed)return;
    this.closing=true;this.generation++;this.abort?.abort();
    const finish=()=>{if(this.disposed)return;this.dispose();if(this.invoker instanceof HTMLElement&&this.invoker.isConnected)this.invoker.focus({preventScroll:true});else this.options.panel.content.activeCell?.node.focus({preventScroll:true});};
    if(this.floating)void this.floating.foldClosed().then(finish);
    else finish();
  }
}
