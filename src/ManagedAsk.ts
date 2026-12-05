import {renderLineReview} from './LineReview';
import {AskComposer} from './AskComposer';
import type {Guidance} from './Guidance';
import { alignToInput } from './CellGeometry';
import {activityLabel} from './AskSurface';
import {structuralEdit,type CellOperationEntry} from './CellOperations';
import {NotebookNavigation,type NavigationCell} from './NotebookNavigation';
import {FloatingAsk} from './FloatingAsk';
import {taskSummary} from './TaskSummary';
import {compactEdits} from './AskEdits';
import { caretLeftIcon,closeIcon,copyIcon,ellipsesIcon,historyIcon,lockIcon,settingsIcon } from '@jupyterlab/ui-components';
import type { IRenderMimeRegistry } from '@jupyterlab/rendermime';
import {safeMarkdown} from './SafeMarkdown';
import type { NotebookPanel } from '@jupyterlab/notebook';
import type { Widget } from '@lumino/widgets';
import { askIntentInstruction,type AskIntent } from './AskIntent';
import {explanationInstruction,type AskClarification,type AskPlan,type AskResponse} from './AskSidekick';
import {applyStage,cancelTask,createAskTask,discardStage,nextStage,planTask,recordUsage,remainingBudget,resolveClarification,stageLabel,stageReady,startStage,waitForClarification,type AskTaskState,type ClarificationAction} from './AskTask';
import type { CodeReport } from './CodeCheck';
import { appendCodeLines,type PreviewHighlighter } from './CodePreview';
import { lineDiff } from './diff';
import { selectionGroups } from './EditHistory';
import { editChangesTarget,partialEdits,replacedCell,type CellEdit,type Target } from './notebookEdits';
import {StreamPreview} from './StreamPreview';
import {TaskProgress,elapsedLabel} from './TaskProgress';
import type { AskSurface } from './AskSurface';
import { askKeyAction } from './completion/AskKeys';
import { SelectMenu } from './SelectMenu';
import { ExplainWorkspace } from './ExplainWorkspace';
import {explanationSources,type ExplanationSource} from './ExplanationSources';
import { cellSetLabel } from './UIFormat';
import { flowTypeGlyph } from './icons/FlowTypeIcon';
import { keycap } from './Keycap';

const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''):HTMLElementTagNameMap[K]=>{const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node as HTMLElementTagNameMap[K];};

export interface ManagedAskOptions {
  targets:Target[];
  panel:NotebookPanel;
  mime:IRenderMimeRegistry;
  generate:(instruction:string,signal:AbortSignal,update:(raw:string)=>void,surface:AskSurface,direct?:boolean)=>Promise<AskResponse|import("./CompanionFiles").FileReview>;
  validate?:(edits:CellEdit[])=>Promise<CodeReport>;
  highlighter?:PreviewHighlighter;
  apply:(entries:CellOperationEntry[])=>void;
  openSettings:(tab?:'connection'|'privacy')=>Promise<unknown>;
  openHistory:()=>Promise<void>;
  retry:()=>void;
  connection:()=>string;
  usage:()=>string;
  guidance:()=>Guidance;
  privacy:()=>boolean;
  onClose?:()=>void;
}

interface ModeView {
  progress:ReturnType<TaskProgress['snapshot']>;
  nodes:Map<number,HTMLElement>;pending:Map<number,{target:Target;source:string;edit?:CellEdit}>;
  answer?:string;pane?:HTMLElement;renderers:Widget[];report?:CodeReport;ack:boolean;status:string;hint:string;
  workspace?:ExplainWorkspace;sources?:Map<number,ExplanationSource>;
}
interface ExplanationReturn {offset:number;left:number;anchor?:string;delta:number;answerTop:number;cardTop:number;source:ExplanationSource}

const phoneActionLabels:Readonly<Record<string,string>>={
  'Propose changes':'Suggest edit',
  'Explain selection':'Explain',
  'Regenerate stage':'Retry stage',
  'Refine edit':'Refine'
};

/** Compact Ask/Explain surface attached to the FlowType Notebook-managed cell or selection. */
export class ManagedAsk implements AskSurface {
  readonly selectedSkill=el('select');
  private guidanceRow=el('details','','ft-guidance');
  private guidanceTitle=el('summary');
  private preferenceText=el('p','','ft-caption');
  private skillPicker?:SelectMenu;
  private composer=new AskComposer();
  readonly prompt=this.composer.prompt;
  readonly purpose=el('select','','ft-managed-purpose');
  readonly contextScope=el('select','','ft-managed-context-select');
  readonly includeOutputs=el('input');
  readonly status=el('span','','ft-managed-status');
  readonly node=el('section','','ft-managed-bar');
  private tabs=this.composer.tabs;
  private askTab=this.composer.ask;
  private explainTab=this.composer.explain;
  private generateButton=this.composer.generate;
  private connectionChip=el('button','','ft-managed-chip ft-managed-connection');
  private connectionDot=el('span','','ft-managed-dot');
  private connectionLabel=el('span','','ft-managed-connection-label');
  private contextHint=el('p','','ft-managed-hint');
  private piiChip=el('button','','ft-managed-chip ft-managed-pii');
  private tokens=el('span','','ft-managed-chip ft-managed-tokens');
  private historyButton=el('button','','ft-managed-icon');
  private settingsButton=el('button','','ft-managed-icon');
  private closeButton=el('button','','ft-task-close');
  private cancelButton=el('button','Cancel','ft-managed-cancel');
  private acceptAllButton=el('button','','ft-managed-accept');
  private connectionBanner=el('div','','ft-managed-connection-banner');
  private connectionMessage=el('div');
  private warnings=el('div','','ft-managed-warnings');
  private warningList=el('ul','','ft-managed-warning-list');
  private warningAckLabel=el('label','','ft-managed-warning-ack');
  private warningAck=el('input');
  private pending=new Map<number,{target:Target;source:string;edit?:CellEdit}>();
  private resultNodes=new Map<number,HTMLElement>();
  private renderers:Widget[]=[];
  private abort?:AbortController;
  private disposed=false;
  private busy=false;
  private recovery=el('div','','ft-recovery');
  private connectionChanging=false;
  private connectionProblem:ReturnType<typeof import('./config').connectionIssue>;
  private connectionName='this connection';
  private intent:'edit'|'explain'='edit';
  private drafts={edit:'',explain:''};
  private views=new Map<'edit'|'explain',ModeView>();
  private navigation?:NotebookNavigation;
  private floating?:FloatingAsk;
  private taskCard=el('section','','ft-task-card');
  private taskTitle=el('strong','','ft-task-title');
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
  private activityMeta=el('li');
  private lastPhase='';
  private requestFailed=false;
  private requestStopped=false;
  private report?:CodeReport;
  private generation=0;
  private sourceDirty=false;
  private contextPicker!:SelectMenu;
  private chips=el('div','','ft-managed-chips');
  private phoneHeader=el('div','','ft-phone-header');
  private phoneMode=el('select');
  private phoneModeMenu!:SelectMenu;
  private phoneScope=el('span','','ft-phone-scope');
  private phoneOptionsTitle=el('strong','Options','ft-phone-options-title');
  private editingResult=false;
  private phoneActions=el('div','','ft-phone-actions');
  private toolsRow=el('div','','ft-managed-tools');
  private composerControls=this.composer.controls;
  private phoneLayout?:boolean;
  private more=el('button','','ft-managed-icon ft-managed-more');
  private morePanel=el('div','','ft-managed-extra-panel');
  private acknowledgeWarnings=false;
  private answer?:string;
  private task?:AskTaskState;
  private clarificationHistory:{question:string;answer:string;action:ClarificationAction}[]=[];
  private planNode=el('section','','ft-managed-plan');
  private planHeading=el('div','','ft-managed-plan-head');
  private planList=el('ol','','ft-managed-stage-list');
  private planActions=el('div','','ft-managed-plan-actions');
  private planHint=el('p','','ft-managed-caption ft-managed-plan-hint');
  private clarificationNode=el('section','','ft-managed-clarification');
  private clarificationQuestion=el('p','','ft-managed-clarification-question');
  private clarificationOptions=el('div','','ft-managed-clarification-options');
  private clarificationInput=el('textarea','','ft-managed-clarification-input');
  private clarificationActions=el('div','','ft-managed-clarification-actions');
  private clarificationError=el('p','','ft-managed-caption ft-managed-clarification-error');
  private frameApplied=false;
  private sourceCleanups:(()=>void)[]=[];
  private explanationLayout?:ExplainWorkspace;
  private explanationSources=new Map<number,ExplanationSource>();
  private explanationReturn?:ExplanationReturn;
  private backToExplanation=el('button','','ft-explain-back ft-managed-small');
  private returning=false;
  private explanationPane?:HTMLElement;
  private highlightTimer?:number;
  private cellPulseTimers=new Map<HTMLElement,number>();
  private outputToggle=el('button','','ft-managed-chip ft-managed-outputs');
  private stream?:StreamPreview;
  private streamMarkdown?:ReturnType<typeof safeMarkdown>;
  private streamSources=new Map<string,HTMLPreElement>();
  private markdownStreams=new Map<string,ReturnType<typeof safeMarkdown>>();
  private elapsed=el('span','','ft-managed-elapsed');
  private activity=el('details','','ft-managed-activity');
  private activityList=el('ol','','ft-managed-activity-list');
  private activitySignature='';
  private taskProgress=new TaskProgress(state=>{
    this.elapsed.hidden=!state.running&&!state.steps.length;
    this.elapsed.textContent=elapsedLabel(state.elapsed);
    this.activityMeta.textContent=[state.request,this.options.usage()].filter(Boolean).join(' · ');
    this.activity.hidden=!state.steps.length;
    const signature=state.steps.join('\n');if(signature!==this.activitySignature){
      const following=this.activityList.scrollHeight-this.activityList.scrollTop-this.activityList.clientHeight<8;
      this.activitySignature=signature;this.activityList.replaceChildren(...state.steps.map(step=>el('li',step)),this.activityMeta);
      if(following)requestAnimationFrame(()=>{if(!this.disposed)this.activityList.scrollTop=this.activityList.scrollHeight;});
    }
    this.refreshTaskCard();
  });

  constructor(private options:ManagedAskOptions){
    this.connectionProblem=undefined;
    this.node.setAttribute('role','region');this.node.setAttribute('aria-label','FlowType Notebook Ask');
    this.purpose.hidden=true;const editOption=el('option','Edit'),explainOption=el('option','Explain');editOption.value='edit';explainOption.value='explain';this.purpose.append(editOption,explainOption);
    for(const [value,label] of [['off','Selected cells only'],['previous','Previous cells'],['surrounding','Previous + after cells'],['whole','Whole notebook']]){const option=el('option',label);option.value=value;this.contextScope.append(option);}
    this.contextScope.setAttribute('aria-label','Ask context scope');
    this.includeOutputs.hidden=true;this.includeOutputs.type='checkbox';this.includeOutputs.setAttribute('aria-label','Include output / error');
    this.warningAck.type='checkbox';
    this.buildBar();
    this.statusObserver.observe(this.status,{childList:true,characterData:true,subtree:true});
    this.setExplanationSources(explanationSources(options.targets,undefined,[]));
    this.setGenerate(false);
    this.setPrivacyStatus(options.privacy());
    this.refreshMeta();
    this.setIntent('edit');
    this.prompt.addEventListener('input',()=>{this.drafts[this.intent]=this.prompt.value;this.updateActions();});
    this.prompt.addEventListener('keydown',event=>{const action=askKeyAction(event);if(action){event.preventDefault();event.stopPropagation();if(action==='close')this.dismiss();else if(action==='apply')this.acceptAll();else void this.run();}});
    this.node.addEventListener('keydown',event=>{const action=askKeyAction(event);if(action){event.preventDefault();event.stopPropagation();if(action==='close')this.dismiss();else if(action==='apply')this.acceptAll();else void this.run();}});
    this.contextScope.addEventListener('change',()=>{this.clearResults();this.dropViews();this.setContextHint('Read-only context · applied on next generation');this.status.textContent='';});
    this.includeOutputs.addEventListener('change',()=>{const on=this.includeOutputs.checked;this.outputToggle.setAttribute('aria-pressed',String(on));this.outputToggle.title=`Outputs ${on?'included':'excluded'} · include selected cell outputs and errors`;this.more.title=`PII ${this.piiChip.dataset.enabled==='true'?'on':'off'} · Outputs ${on?'included':'excluded'}`;this.clearResults();this.dropViews();this.setContextHint('Read-only context · applied on next generation');});
    document.addEventListener('keydown',this.escape,true);
  }

  private buildBar():void{
    this.backToExplanation.type='button';this.backToExplanation.hidden=true;this.backToExplanation.append(caretLeftIcon.element({width:'16px',height:'16px'}),document.createTextNode('Back to explanation'));this.backToExplanation.addEventListener('click',()=>void this.restoreExplanation());
    this.askTab.addEventListener('click',()=>this.setIntent('edit'));this.explainTab.addEventListener('click',()=>this.setIntent('explain'));
    this.phoneMode.setAttribute('aria-label','Task mode');
    this.phoneMode.add(new Option('Ask','edit'));this.phoneMode.add(new Option('Explain','explain'));
    this.phoneScope.textContent=cellSetLabel(this.options.targets.map(t=>t.index));
    this.phoneHeader.append(this.phoneMode,this.phoneScope,this.phoneOptionsTitle);
    this.phoneModeMenu=new SelectMenu(this.phoneMode);
    this.phoneMode.addEventListener('change',()=>this.setIntent(this.phoneMode.value==='explain'?'explain':'edit'));
    this.askTab.title='Ask: propose edits to the selected cells';this.explainTab.title='Explain: read-only answer about the selected cells';
    this.prompt.rows=3;this.prompt.setAttribute('aria-label','Ask FlowType Notebook');this.prompt.placeholder='Describe the change…';
    const main=this.composer.main;main.append(this.guidanceRow);
    this.selectedSkill.setAttribute('aria-label','Task skill');
    this.guidanceRow.append(this.guidanceTitle,this.preferenceText,this.selectedSkill);
    this.skillPicker=new SelectMenu(this.selectedSkill);
    this.selectedSkill.onchange=()=>this.refreshGuidance();
    this.refreshGuidance();
    this.generateButton.type='button';this.generateButton.addEventListener('click',()=>{if(this.busy){this.abort?.abort();return;}
      if(this.node.dataset.reading==='true'){
        this.editingResult=true;this.setGenerate(false);this.prompt.focus({preventScroll:true});this.prompt.scrollIntoView({block:'nearest'});return;
      }
      void this.run();});
    this.connectionChip.type='button';this.connectionChip.title='Open FlowType Notebook settings';this.connectionChip.append(this.connectionDot,this.connectionLabel);this.connectionChip.addEventListener('click',()=>void this.openSettings());
    this.piiChip.type='button';this.piiChip.title='Open FlowType Notebook privacy settings';this.piiChip.addEventListener('click',()=>void this.openSettings('privacy'));
    const contextLabel=el('label','','ft-managed-chip ft-managed-context');
    contextLabel.append(el('span','Read context','ft-managed-context-label'),this.contextScope);contextLabel.title='Additional notebook context is read-only';this.contextPicker=new SelectMenu(this.contextScope);
    this.outputToggle.type='button';this.outputToggle.setAttribute('aria-pressed','false');this.outputToggle.setAttribute('aria-label','Include outputs and errors');this.outputToggle.title='Outputs excluded · include selected cell outputs and errors';
    this.outputToggle.append(el('span','Outputs','ft-output-label'));
    this.outputToggle.addEventListener('click',()=>{this.includeOutputs.checked=!this.includeOutputs.checked;this.includeOutputs.dispatchEvent(new Event('change'));});
    this.historyButton.type=this.settingsButton.type='button';this.historyButton.title='Session edit history';this.historyButton.setAttribute('aria-label','Session edit history');this.historyButton.append(historyIcon.element({height:'15px',width:'15px'}));this.historyButton.addEventListener('click',()=>void this.options.openHistory());
    this.settingsButton.title='FlowType Notebook settings';this.settingsButton.setAttribute('aria-label','FlowType Notebook settings');this.settingsButton.append(settingsIcon.element({height:'15px',width:'15px'}));this.settingsButton.addEventListener('click',()=>void this.openSettings());
    this.closeButton.type='button';this.closeButton.title='Close FlowType Notebook';
    this.closeButton.setAttribute('aria-label','Close FlowType Notebook');
    this.closeButton.append(closeIcon.element({height:'18px',width:'18px'}));
    this.closeButton.addEventListener('click',()=>this.close());
    this.cancelButton.type='button';this.acceptAllButton.type='button';this.cancelButton.setAttribute('aria-keyshortcuts','Escape');this.cancelButton.title='Discard / close (Esc)';this.acceptAllButton.setAttribute('aria-keyshortcuts','Control+Shift+Enter Meta+Shift+Enter');
    this.cancelButton.addEventListener('click',()=>this.close());this.acceptAllButton.addEventListener('click',()=>{if(this.answer)this.close();else this.acceptAll();});
    const chips=this.chips;
    chips.append(this.connectionChip,contextLabel,this.piiChip,this.outputToggle,this.tokens);
    const identity=el('div','','ft-managed-identity'),identityMark=el('span','','ft-managed-identity-mark');identityMark.append(flowTypeGlyph());identity.append(identityMark);identity.title='FlowType Notebook';identity.setAttribute('role','img');identity.setAttribute('aria-label','FlowType Notebook');
    const tools=this.toolsRow;
    tools.append(this.historyButton,this.settingsButton,this.cancelButton,this.acceptAllButton);
    this.more.type='button';this.more.setAttribute('aria-label','More context options');this.more.setAttribute('aria-expanded','false');this.more.append(ellipsesIcon.element({height:'16px',width:'16px'}));this.more.addEventListener('click',()=>{this.setMore(this.morePanel.hidden);});
    this.morePanel.hidden=true;this.morePanel.setAttribute('role','group');this.morePanel.setAttribute('aria-label','More context options');chips.append(this.more);
    chips.prepend(identity);const meta=el('div','','ft-managed-meta');meta.append(chips,tools);
    this.connectionBanner.hidden=true;this.connectionBanner.setAttribute('role','status');
    const connect=el('button','Add connection','ft-managed-banner-action'),retry=el('button','Retry once','ft-managed-banner-action');
    connect.type=retry.type='button';connect.addEventListener('click',()=>void this.openSettings());retry.addEventListener('click',()=>{this.options.retry();this.refreshMeta();});
    this.connectionMessage.append(el('strong','Connect when you’re ready'));
    this.connectionBanner.append(this.connectionMessage,connect,retry);
    this.warnings.hidden=true;this.warningAckLabel.append(this.warningAck,document.createTextNode('Apply despite code warnings'));this.warningAck.addEventListener('change',()=>{this.acknowledgeWarnings=this.warningAck.checked;this.updateActions();});
    this.warnings.append(this.warningList,this.warningAckLabel);
    this.contextHint.hidden=true;
    const scope=el('div',`${cellSetLabel(this.options.targets.map(t=>t.index))} · proposed edits only`,'ft-managed-scope');scope.dataset.scope='targets';
    this.elapsed.hidden=true;this.activity.hidden=true;const disclosure=el('summary');disclosure.title='Task activity';disclosure.append(this.taskTitle,this.elapsed);this.activity.append(disclosure,this.activityList);
    const progress=el('div','','ft-managed-progress');progress.append(this.status);
    this.taskTitle.setAttribute('role','status');this.taskTitle.setAttribute('aria-live','polite');
    this.taskCard.append(this.activity,progress,this.recovery);
    this.planNode.hidden=true;this.planNode.append(this.planHeading,this.planList,this.planHint,this.planActions);
    this.clarificationNode.hidden=true;this.clarificationInput.rows=2;this.clarificationInput.setAttribute('aria-label','Clarification answer');this.clarificationNode.append(this.clarificationQuestion,this.clarificationOptions,this.clarificationInput,this.clarificationError,this.clarificationActions);
    this.node.append(this.phoneHeader,this.backToExplanation,this.connectionBanner,scope,this.taskCard,this.planNode,main,this.clarificationNode,meta,this.morePanel,this.contextHint,this.warnings,this.purpose,this.includeOutputs,this.phoneActions);
    this.arrangeExtras();window.addEventListener('resize',this.arrangeExtras);document.addEventListener('pointerdown',this.outsideMore,true);
    this.status.setAttribute('role','status');this.status.setAttribute('aria-live','polite');
  }

  private closeMore():void{this.setMore(false);}
  private setMore(open:boolean):void{
    this.morePanel.hidden=!open;this.node.dataset.optionsOpen=String(open&&this.phoneLayout);
    this.more.setAttribute('aria-expanded',String(open));
    this.more.setAttribute('aria-label',this.phoneLayout?(open?'Back to task':'Notebook task options'):'More context options');
    this.more.replaceChildren((open&&this.phoneLayout?caretLeftIcon:ellipsesIcon).element({width:'16px',height:'16px'}));
  }
  private arrangeExtras=():void=>{
    const phone=matchMedia('(max-width:700px)').matches;
    this.more.hidden=!phone;
    if(this.phoneLayout!==phone){
      this.phoneLayout=phone;
      if(phone){
        this.phoneHeader.append(this.more,this.closeButton);
        this.phoneHeader.after(this.morePanel);
        this.morePanel.prepend(this.connectionChip,this.contextScope.closest('label')!);
        this.more.setAttribute('aria-label','Notebook task options');
        this.morePanel.append(this.piiChip,this.outputToggle,this.tokens,this.historyButton,this.settingsButton,this.cancelButton);
        this.phoneActions.append(this.backToExplanation,this.generateButton,this.acceptAllButton);
      }else{
        this.phoneHeader.after(this.backToExplanation);this.composerControls.parentElement!.prepend(this.tabs);
        this.chips.append(this.connectionChip,this.contextScope.closest('label')!,this.piiChip,this.outputToggle,this.tokens,this.more);
        this.chips.parentElement!.after(this.morePanel);
        this.more.setAttribute('aria-label','More context options');
        this.toolsRow.append(this.historyButton,this.settingsButton,this.cancelButton,this.acceptAllButton,this.closeButton);
        this.composerControls.append(this.generateButton);
      }
      this.closeMore();this.setGenerate(this.busy);
    }
  };
  private outsideMore=(event:PointerEvent):void=>{if(event.target instanceof Element&&event.target.closest('.ft-select-options'))return;if(!this.morePanel.hidden&&!this.more.contains(event.target as Node)&&!this.morePanel.contains(event.target as Node))this.closeMore();};

  private setIntent(value:'edit'|'explain'):void{
    if(this.frameApplied&&value===this.intent)return;
    this.drafts[this.intent]=this.prompt.value;
    this.closeMore();this.abort?.abort();this.stopStreaming();this.abort=undefined;this.generation++;this.busy=false;
    this.editingResult=false;this.stashView();this.taskProgress.clear();this.intent=value;this.purpose.value=value;this.phoneMode.value=value;this.phoneModeMenu.sync();
    this.recovery.replaceChildren();this.requestFailed=false;this.requestStopped=false;this.lastPhase='';
    this.prompt.value=this.drafts[value];
    const scope=this.node.querySelector('[data-scope=targets]');if(scope)scope.textContent=`${value==='explain'?'Explain':'Edit'} ${cellSetLabel(this.options.targets.map(t=>t.index)).toLowerCase()}`;
    this.prompt.placeholder=value==='explain'?'Ask a question or refine the explanation…':'Describe the change…';
    this.composer.select(value);
    this.syncTaskVisibility();
    this.backToExplanation.hidden=value!=='explain'||!this.explanationReturn;
    this.status.textContent='';const view=this.views.get(value);this.views.delete(value);if(view)this.restoreView(view);
    this.updateActions();
  }

  private stashView():void{
    if(this.resultNodes.size)this.views.set(this.intent,{progress:this.taskProgress.snapshot(),nodes:new Map(this.resultNodes),pending:new Map(this.pending),answer:this.answer,pane:this.explanationPane,renderers:this.renderers,report:this.report,ack:this.acknowledgeWarnings,hint:this.contextHint.textContent??'',status:this.status.textContent==='Generating…'?'':this.status.textContent??'',workspace:this.explanationLayout,sources:new Map(this.explanationSources)});
    const workspace=this.explanationLayout;workspace?.detach();this.explanationLayout=undefined;this.explanationPane=undefined;
    if(workspace)this.resultNodes.clear();else for(const index of [...this.resultNodes.keys()]){const target=this.options.targets.find(t=>t.index===index);if(target)this.restoreResult(target);}
    this.pending.clear();this.answer=undefined;this.renderers=[];this.report=undefined;this.warnings.hidden=true;
  }
  private restoreView(view:ModeView):void{
    this.taskProgress.restore(view.progress);this.pending=new Map(view.pending);this.answer=view.answer;this.renderers=view.renderers;
    if(view.sources)this.explanationSources=view.sources;
    this.explanationLayout=view.workspace;
    if(view.pane){this.attachExplanation(view.pane);}else for(const [index,node] of view.nodes){const target=this.options.targets.find(t=>t.index===index);if(target)this.mountResult(target,node);}
    this.setWarnings(view.report);this.acknowledgeWarnings=view.ack;this.warningAck.checked=view.ack;
    this.setContextHint(view.hint);this.status.textContent=this.sourceDirty?'Source changed · regenerate to refresh this result':view.status;
  }
  private dropViews():void{for(const view of this.views.values()){view.workspace?.dispose();for(const renderer of view.renderers)renderer.dispose();for(const node of view.nodes.values())node.remove();}this.views.clear();}
  private attachExplanation(node:HTMLElement):void{
    const last=Math.max(...this.options.targets.map(t=>t.index));
    this.explanationPane=node;
    this.explanationLayout??=new ExplainWorkspace(node);
    this.explanationLayout.attach(this.taskCard);
    this.resultNodes.set(last,node);
  }

  setExplanationSources(sources:readonly ExplanationSource[],append=false):void{
    if(!append)this.explanationSources.clear();
    for(const source of sources){const previous=this.explanationSources.get(source.index);if(!previous||previous.kind!=='selected')this.explanationSources.set(source.index,source);}
  }

  get isClosing():boolean{return this.closing;}
  get currentIntent():AskIntent{return this.intent;}
  setProgress(phase:string):void{if(this.disposed)return;this.lastPhase=phase;if(this.status.textContent!==phase)this.status.textContent=phase;this.taskProgress.record(phase);this.refreshTaskCard();this.navigation?.update();}

  private refreshTaskCard():void{
    if(this.disposed)return;
    const summary=taskSummary({busy:this.busy,waiting:this.intent==='edit'&&!!this.task?.checkpoint,changes:this.pending.size,answer:!!this.answer,stages:this.intent==='edit'?this.task?.stages.length??0:0,appliedStages:this.task?.stages.filter(stage=>stage.status==='applied').length??0,phase:this.status.textContent||this.lastPhase,failed:this.requestFailed,stopped:this.requestStopped});
    const structural=summary.state==='review'&&[...this.pending.values()].some(item=>structuralEdit(item.edit));
    const entries=structural?[...this.pending.values()]:[];
    const operations=structural?[
      [entries.filter(item=>item.edit&&!item.edit.delete&&item.source!==item.target.source).length,'edited'],
      [entries.reduce((count,item)=>count+(item.edit?.insertBefore?.length??0)+(item.edit?.insertAfter?.length??0),0),'new'],
      [entries.filter(item=>item.edit?.delete).length,'deleted']
    ].filter(([count])=>count).map(([count,action])=>`${count} ${action}`).join(' · '):'';
    const label=operations||summary.label.replace(/^Request [0-9]+\/[0-9]+ · /,'');
    if(this.taskTitle.textContent!==label)this.taskTitle.textContent=label;
    this.taskCard.dataset.state=summary.state;
    this.taskCard.hidden=this.activity.hidden&&!this.status.textContent&&!this.recovery.childElementCount;
    this.status.hidden=!this.status.textContent||this.status.textContent===summary.label&&!this.sourceDirty;
    this.activity.title=summary.label;
    this.floating?.update(this.intent==='explain'?'Explain':'Ask',summary.label);
  }

  setPrivacyStatus(enabled:boolean):void{
    this.piiChip.replaceChildren(lockIcon.element({height:'12px',width:'12px'}),document.createTextNode(enabled?'PII on':'PII off'));
    this.more.title=`PII ${enabled?'on':'off'} · Outputs ${this.includeOutputs.checked?'included':'excluded'}`;this.piiChip.dataset.enabled=String(enabled);this.piiChip.title='Open privacy settings for local masking rules';
  }

  setConnectionIssue(issue:ReturnType<typeof import('./config').connectionIssue>,name='this connection',status?:number):void{
    if(this.connectionProblem===issue&&this.connectionName===name&&issue!=='rejected')return;
    this.connectionProblem=issue;this.connectionName=name;
    const buttons=this.connectionBanner.querySelectorAll<HTMLButtonElement>('.ft-managed-banner-action');
    buttons[1].hidden=issue!=='rejected';
    if(issue==='none'){
      this.connectionBanner.hidden=false;this.connectionMessage.replaceChildren(el('strong','Connect when you’re ready'),el('p','Write your request first. Add a provider when you’re ready to generate.','ft-managed-caption'));buttons[0].textContent='Add connection';
    }else if(issue==='key-needed'){
      this.connectionBanner.hidden=false;this.connectionMessage.replaceChildren(el('strong','API key needed'),el('p',`Enter the key for ${name}. Your request stays here while you do.`,'ft-managed-caption'));buttons[0].textContent='Update key';
    }else if(issue==='rejected'){
      this.connectionBanner.hidden=false;this.connectionMessage.replaceChildren(el('strong','Connection needs attention'),el('p','The key was rejected or access was denied. Update it or retry; your request stays here.','ft-managed-caption'));buttons[0].textContent=status===403?'Change connection':'Update key';
      this.connectionMessage.replaceChildren(el('strong',status===403?'Provider denied access':'API key rejected'),el('p',status===403?'Check model permissions or choose another connection.':'Update this connection’s key to continue.','ft-managed-caption'));
    }else this.connectionBanner.hidden=true;
    this.refreshMeta();
  }

  setConnectionChanging(value:boolean):void{this.connectionChanging=value;this.setGenerate(this.busy);}
  setContextHint(hint:string):void{this.contextHint.hidden=true;this.contextHint.textContent=hint;this.contextPicker.button.title=hint||'Additional notebook context is read-only';}
  private refreshGuidance():void{
    const {preferences,skills}=this.options.guidance();
    const selected=this.selectedSkill.value,disabled=this.selectedSkill.selectedIndex===1;
    this.selectedSkill.replaceChildren(new Option('Auto · match task',''),new Option('No skill',''),...skills.map(s=>new Option(s.name,s.name)));
    const skill=skills.find(s=>s.name===selected);
    this.selectedSkill.selectedIndex=skill?skills.indexOf(skill)+2:disabled?1:0;
    this.guidanceTitle.textContent=[preferences?'Using saved preferences':'Guidance',skill?.name].filter(Boolean).join(' · ');
    this.preferenceText.textContent=[preferences,skill?.instructions].filter(Boolean).join(' · ');
    this.guidanceRow.hidden=!preferences&&!skills.length;
    this.skillPicker?.sync();
  }
  refreshMeta():void{
    this.refreshGuidance();
    const issue=this.connectionProblem;
    this.connectionDot.dataset.problem=issue??'ok';
    const full=this.options.connection();
    const [name,model]=full.split(' · ');
    this.connectionLabel.textContent=issue==='none'?'No connection':name;
    if(issue!=='none'&&model&&name!=='Mock provider')this.connectionLabel.append(el('span',model,'ft-connection-model'));
    this.connectionChip.title=issue==='none'?full:`${full} · ${issue==='key-needed'?'API key needed':'Connection needs attention'}`;
    this.contextPicker.sync();this.tokens.textContent=this.options.usage();this.tokens.hidden=!this.tokens.textContent.trim()||/not reported/i.test(this.tokens.textContent);
  }

  private setGenerate(busy:boolean):void{
    this.refreshTaskCard();
    const staged=this.intent==='edit'&&!busy&&!!this.task?.stages.length&&this.task.activeStage>=0&&this.task.phase!=='applied';
    const reading=!!this.phoneLayout&&!busy&&!this.editingResult&&(!!this.answer||this.pending.size>0);
    this.node.dataset.reading=String(reading);
    this.node.dataset.singleResult=String(this.pending.size===1);
    if(reading&&this.activity.parentElement!==this.morePanel)this.morePanel.append(this.activity);
    else if(!reading&&this.activity.parentElement!==this.taskCard)this.taskCard.prepend(this.activity);
    const label=busy?'Stop':reading?(this.intent==='explain'?'Follow up':'Refine edit'):this.intent==='edit'&&this.task?.checkpoint?'Waiting':staged?(this.pending.size||this.answer?'Regenerate stage':'Generate stage'):this.intent==='explain'&&this.answer&&this.prompt.value.trim()?'Refine':this.pending.size||this.answer?'Regenerate':this.intent==='explain'?'Explain selection':'Propose changes';
    this.generateButton.replaceChildren(document.createTextNode(this.phoneLayout?(phoneActionLabels[label]??label):label));
    this.generateButton.classList.toggle('ft-stopping',busy);
    const stagedLock=!!this.task?.checkpoint||(!!this.task?.stages.length&&this.task.activeStage<0)||(this.task?.phase==='applied'&&this.task.activeStage>=0);
    this.generateButton.disabled=this.connectionChanging||this.intent==='edit'&&stagedLock||(!busy&&this.intent!=='explain'&&!this.prompt.value.trim());
    if(reading){this.generateButton.title='Open prompt';this.generateButton.removeAttribute('aria-keyshortcuts');}
    else if(!busy){this.generateButton.append(this.shortcutHint(false));this.generateButton.title=`${label} (${this.mac?'Command':'Ctrl'}+Enter)`;this.generateButton.setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter');}
  }
  private get mac():boolean{return /Mac|iPhone|iPad/.test(navigator.platform);}
  private shortcutHint(shift:boolean,escape=false):HTMLElement{
    const kind=escape?'esc':this.mac?(shift?'cmd-shift-enter':'cmd-enter'):(shift?'ctrl-shift-enter':'ctrl-enter');
    return keycap(kind,'ft-managed-key');
  }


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
    if(this.task.phase==='failed'){this.status.textContent=this.task.failure??'Task budget exhausted.';this.contextHint.hidden=true;}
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
    if(this.intent==='edit'&&this.task?.checkpoint){this.prompt.placeholder='Waiting for your answer…';return;}
    if(this.intent==='edit'&&this.task?.stages.length&&this.task.activeStage>=0){this.prompt.placeholder='Refine the current stage…';return;}
    this.prompt.placeholder=this.intent==='explain'?(this.answer?'What would you like explained further?':'What would you like to understand?'):'What should change in these cells?';
  }
  private syncTaskVisibility():void {
    const edit=this.intent==='edit';
    this.planNode.hidden=!edit||!this.task?.stages.length;
    this.clarificationNode.hidden=!edit||!this.task?.checkpoint;
  }
  private renderPlan():void {
    const task=this.task;
    if(!task?.stages.length){this.planNode.hidden=true;this.syncTaskVisibility();return;}
    this.syncTaskVisibility();
    this.planHeading.replaceChildren(...[
      el('strong',stageLabel(task),'ft-managed-plan-title'),
      el('span',`${task.usage.requests}/${task.budget.requests} requests · ${task.usage.tools}/${task.budget.tools} tools`,'ft-managed-caption')
    ]);
    this.planList.replaceChildren(...task.stages.map((stage,index)=>{
      const item=el('li','','ft-managed-stage');item.dataset.status=stage.status;
      const copy=el('span','','ft-managed-stage-copy');
      copy.append(el('strong',`${index+1}. ${stage.title}`),el('span',stage.outcome,'ft-managed-stage-outcome'));
      item.append(copy,el('span',stage.status==='needs-answer'?'Needs answer':stage.status,'ft-managed-stage-state'));
      return item;
    }));
    this.planHint.textContent=task.phase==='review'&&task.activeStage<0
      ?'Choose Start stage 1. The message box is for an optional refinement.'
      :task.phase==='running'
        ?'Message box: refine this stage. Generate: regenerate it. Cancel task discards the current preview; applied stages remain.'
        :task.phase==='waiting'
          ?'Answer above. The request is paused; no request or tokens are used while waiting.'
          :task.phase==='applied'&&task.activeStage>=0
            ?'Stage applied. Choose Next stage, or Cancel task to stop. Applied stages remain.'
            :task.phase==='applied'
              ?'All stages are applied.'
              :'Cancel task discards the current preview; applied stages remain.';
    const actions:HTMLElement[]=[];
    if(task.phase==='review'&&task.activeStage<0&&task.stages[0]){
      const start=el('button','Start stage 1','ft-managed-small ft-managed-small-accept');start.type='button';
      start.addEventListener('click',()=>this.startTaskStage(0));actions.push(start);
    }else if(task.phase==='applied'&&task.activeStage>=0&&task.stages[task.activeStage]){
      const next=el('button',`Next stage: ${task.stages[task.activeStage].title}`,'ft-managed-small ft-managed-small-accept');next.type='button';
      next.addEventListener('click',()=>this.nextTaskStage());actions.push(next);
    }
    const cancel=el('button','Cancel task','ft-managed-small');cancel.type='button';cancel.addEventListener('click',()=>this.cancelStagedTask());actions.push(cancel);
    this.planActions.replaceChildren(...actions);
  }
  private startTaskStage(index:number):void {
    if(!this.task)return;
    try{this.task=startStage(this.task,index);}catch(error){this.status.textContent=error instanceof Error?error.message:'Could not start the stage.';return;}
    this.renderPlan();this.status.textContent='';this.contextHint.hidden=true;
    void this.run(this.stageInstruction(),false);
  }
  private nextTaskStage():void {
    if(!this.task)return;
    try{this.task=nextStage(this.task);}catch(error){this.status.textContent=error instanceof Error?error.message:'Could not start the next stage.';return;}
    this.renderPlan();
    if(this.task.phase==='running')void this.run(this.stageInstruction(),false);
    else this.status.textContent='All stages are complete.';
  }
  private cancelStagedTask():void {
    if(!this.task)return;
    this.task=cancelTask(this.task);this.hideClarification();this.clearResults();this.renderPlan();this.clarificationHistory=[];
    this.status.textContent='Task cancelled. The current preview was discarded; applied stages remain.';this.contextHint.hidden=true;this.updateActions();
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
    if(this.task?.stages.some(stage=>stage.status==='applied')){this.status.textContent='Applied stages cannot be replaced by a new plan. Start the next stage or cancel the task.';this.contextHint.hidden=true;return;}
    if(!this.task)this.task=createAskTask(this.prompt.value.trim()||'Revise the selected cells');
    try{
      const total=this.options.panel.content.widgets.length;
      for(const stage of response.stages)for(const cell of stage.cells??[])if(!Number.isInteger(cell)||cell<1||cell>total)throw new Error('The plan references a notebook cell that does not exist.');
      this.task=planTask(this.task,response.stages);
    }catch(error){this.status.textContent=error instanceof Error?error.message:'Could not read the stage plan.';this.contextHint.hidden=true;return;}
    this.clarificationHistory=[];
    this.renderPlan();
    this.status.textContent='Plan ready. Start a stage when you are ready.';
    this.contextHint.hidden=true;
    requestAnimationFrame(()=>this.planNode.scrollIntoView({block:'nearest'}));
    this.updateActions();
  }
  private acceptClarification(response:AskClarification):void {
    if(!this.task)this.task=createAskTask(this.prompt.value.trim()||'Revise the selected cells');
    try{this.task=waitForClarification(this.task,response);}
    catch(error){this.status.textContent=error instanceof Error?error.message:'Could not open the clarification.';this.contextHint.hidden=true;return;}
    this.renderClarification();
    this.status.textContent='Waiting for your answer';
    this.contextHint.hidden=true;
    this.taskProgress.record('Waiting for your answer');
    this.updateActions();
  }
  private renderClarification():void {
    const checkpoint=this.task?.checkpoint;
    if(!checkpoint){this.hideClarification();return;}
    this.syncTaskVisibility();
    this.clarificationQuestion.textContent=checkpoint.question;
    this.clarificationQuestion.tabIndex=-1;
    this.clarificationOptions.replaceChildren();
    const name=`ft-clarification-${checkpoint.id}`;
    for(const option of checkpoint.options){
      const label=el('label','','ft-managed-clarification-option');
      const input=el('input');input.type='radio';input.name=name;input.value=option.id;
      label.append(input,el('span',option.label));this.clarificationOptions.append(label);
    }
    this.clarificationInput.hidden=!checkpoint.allowFreeText;
    this.clarificationInput.value='';
    this.clarificationInput.placeholder=checkpoint.allowFreeText?'Type your answer…':'';
    const actions:HTMLElement[]=[];
    const submit=(action:ClarificationAction)=>()=>this.submitClarification(action);
    const cont=el('button','Continue','ft-managed-small ft-managed-small-accept');cont.type='button';cont.addEventListener('click',submit('continue'));
    const skip=el('button','Skip with a safe assumption','ft-managed-small');skip.type='button';skip.addEventListener('click',submit('skip'));
    const cancel=el('button','Cancel task','ft-managed-small');cancel.type='button';cancel.addEventListener('click',submit('cancel'));
    actions.push(cont,skip,cancel);
    this.clarificationActions.replaceChildren(...actions);
    this.clarificationError.textContent='';
    const active=document.activeElement;
    if(!active||active===document.body||this.node.contains(active))requestAnimationFrame(()=>this.clarificationQuestion.focus({preventScroll:true}));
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
    if(action==='continue'&&!answer){this.clarificationError.textContent='Choose an option or type an answer first.';return;}
    if(answer.length>2000){this.clarificationError.textContent='Keep the answer under 2,000 characters.';return;}
    this.clarificationHistory.push({question:checkpoint.question,answer:action==='skip'?'Skipped; used a safe assumption.':answer,action});
    if(!this.task)return;
    try{this.task=resolveClarification(this.task,action,action==='skip'?'':answer);}
    catch(error){this.clarificationError.textContent=error instanceof Error?error.message:'Could not resume the task.';return;}
    this.hideClarification();this.renderPlan();this.status.textContent='';this.contextHint.hidden=true;
    void this.run(this.clarificationInstruction(action,answer),false);
  }

  private updateActions():void{
    this.syncTaskVisibility();this.syncPromptHint();
    for(const button of this.planActions.querySelectorAll<HTMLButtonElement>('button'))button.disabled=this.busy;
    const blocked=this.sourceDirty||!this.warnings.hidden&&!this.acknowledgeWarnings;
    const waiting=this.intent==='edit'&&!!this.task?.checkpoint;
    this.acceptAllButton.hidden=this.pending.size===0&&!this.answer||waiting;
    this.cancelButton.hidden=this.pending.size===0||!!this.answer||waiting;
    this.cancelButton.replaceChildren(document.createTextNode(this.pending.size===1?'Discard':this.pending.size?'Discard all':'Close'),this.shortcutHint(false,true));
    const staged=!!this.task?.stages.length&&this.task.activeStage>=0;
    this.acceptAllButton.replaceChildren(document.createTextNode(this.phoneLayout&&!this.answer&&this.pending.size===1&&!staged?'Apply':this.answer?'Done':staged?`Apply stage (${this.pending.size})`:this.pending.size===1?'Apply change':`Apply all (${this.pending.size})`),this.shortcutHint(!this.answer,!!this.answer));
    this.acceptAllButton.setAttribute('aria-keyshortcuts',this.answer?'Escape':'Control+Shift+Enter Meta+Shift+Enter');
    this.acceptAllButton.title=this.answer?'Close (Esc)':'Apply all (Ctrl/Command+Shift+Enter)';
    this.cancelButton.parentElement?.classList.toggle('ft-managed-tools-idle',this.pending.size===0&&!this.answer);
    this.acceptAllButton.disabled=!this.answer&&(this.busy||this.pending.size===0||blocked||!!this.task?.checkpoint);
    for(const item of this.pending.values()){
      const actions=this.resultNodes.get(item.target.index)?.querySelector<HTMLElement>('.ft-managed-result-actions');
      if(actions)actions.hidden=this.pending.size===1;
    }
    this.prompt.readOnly=false;this.askTab.disabled=this.explainTab.disabled=false;
    this.contextScope.disabled=this.busy;this.contextPicker.sync();
    this.includeOutputs.disabled=this.busy;this.outputToggle.disabled=this.busy;
    for(const node of this.resultNodes.values())for(const button of node.querySelectorAll<HTMLButtonElement>('[data-managed-accept],[data-managed-discard]'))button.disabled=this.busy||!!button.dataset.managedAccept&&blocked;
    this.setGenerate(this.busy);this.navigation?.update();
  }

  private refreshSources():void{
    const changes:{target:Target;source:string}[]=[];
    for(const target of this.options.targets){
      const cell=this.options.panel.content.widgets[target.index];
      if(!cell||cell.model.id!==target.id)throw new Error('Selected cells moved or were removed. Reopen FlowType Notebook to capture the selection.');
      const source=cell.model.sharedModel.getSource();if(source===target.source)continue;
      if(target.from!==0||target.to!==target.source.length)throw new Error('The selected text changed. Reopen FlowType Notebook to capture the selection.');
      changes.push({target,source});
    }
    if(changes.length){if(this.pending.size)this.clearResults();this.dropViews();for(const {target,source} of changes){target.source=source;target.selected=source;target.to=source.length;}}
    this.sourceDirty=false;
  }

  private async run(override?:string,includeTask=true,direct=false):Promise<void>{
    if(this.closing||this.disposed||this.busy||this.intent==='edit'&&this.task?.checkpoint)return;
    if(this.intent==='edit'&&this.task?.stages.length&&(this.task.activeStage<0||this.task.phase==='applied'))return;
    const question=this.prompt.value.trim();
    if(this.intent==='edit')this.ensureTask(question||'Revise the selected cells');
    const base=override??(this.intent==='explain'?explanationInstruction(question,this.answer):askIntentInstruction(this.intent,question));
    const instruction=includeTask&&this.intent==='edit'?this.withTaskContext(base):base;
    if(!instruction)return;
    if(this.connectionProblem){void this.openSettings();return;}
    this.editingResult=false;
    const version=++this.generation,abort=new AbortController();this.abort=abort;this.busy=true;this.setGenerate(true);
    this.recovery.replaceChildren();this.requestFailed=false;this.requestStopped=false;
    this.taskProgress.start();this.setProgress('Preparing context…');this.contextHint.hidden=true;this.updateActions();
    this.explanationReturn=undefined;this.backToExplanation.hidden=true;
    try{
      this.refreshSources();
      this.clearResults();
      const stream:StreamPreview=new StreamPreview(raw=>this.renderStream(raw,version,abort.signal,()=>!stream.isClosed));this.stream=stream;
      const response=await this.options.generate(instruction,abort.signal,raw=>{if(!this.disposed&&version===this.generation&&!abort.signal.aborted)stream.push(raw);},this,direct);
      stream.close();
      if(this.disposed||version!==this.generation||abort.signal.aborted)return;
      if(Array.isArray(response)){
        this.status.textContent='';
        await this.renderEdits(response,version);
        if(!this.disposed&&version===this.generation&&!abort.signal.aborted){
          if(this.task?.stages.length&&this.task.activeStage>=0){this.task=stageReady(this.task);this.renderPlan();}
          this.taskProgress.record('Proposal ready for review');
        }
      }else if(response.kind==='files'){
        this.setProgress('Review files and notebook cells');
        const applied=await response.review(abort.signal);
        if(this.disposed||version!==this.generation)return;
        this.status.textContent=applied?'Changes applied.':'Proposal discarded.';
        if(applied)this.close();
      }else if(response.kind==='plan'){
        this.acceptPlan(response);
        this.taskProgress.record('Plan ready');
      }else if(response.kind==='clarification'){
        this.acceptClarification(response);
      }else{
        this.setProgress('Rendering explanation…');
        await this.renderAnswer(response.markdown,version);
        if(!this.disposed&&version===this.generation){this.status.textContent='';if(!abort.signal.aborted)this.taskProgress.record('Explanation ready');}
      }
    }catch(error){
      if(version!==this.generation)return;
      this.stopStreaming();
      this.requestFailed=!abort.signal.aborted;this.requestStopped=abort.signal.aborted;
      this.taskProgress.record(abort.signal.aborted?'Stopped':'Request failed');
      if(!abort.signal.aborted&&!this.connectionProblem){
        const message=error instanceof Error?error.message:'';
        const add=(label:string,action:()=>void)=>{const button=el('button',label,'ft-managed-small');button.type='button';button.onclick=action;this.recovery.append(button);};
        if(/access denied|permission/i.test(message))add('Change connection',()=>void this.openSettings());
        else if(/^Pi |budget|token limit|request limit/i.test(message)){
          add('Refine scope',()=>this.contextPicker.button.click());
          if(!direct&&/^Pi /i.test(message))add('Try Direct Ask',()=>void this.run(override,includeTask,true));
        }else add('Retry',()=>void this.run(override,includeTask,direct));
      }
      if(!this.disposed&&!abort.signal.aborted){const message=error instanceof Error?error.message:'Generation failed. Check connection and CORS.';const applied=this.task?.stages.filter(stage=>stage.status==='applied').length??0;this.status.textContent=applied?`${message} Earlier stages applied: ${applied}.`:message;this.contextHint.hidden=true;this.contextHint.textContent=message;}
      else if(!this.disposed)this.status.textContent='Stopped';
    }finally{
      if(version!==this.generation)return;
      this.taskProgress.stop();
      this.stopStreaming();
      if(!this.disposed&&abort.signal.aborted){this.status.textContent='Stopped';this.requestStopped=true;}
      if(this.abort===abort)this.abort=undefined;
      this.busy=false;this.setGenerate(false);this.updateActions();this.refreshMeta();
    }
  }

  private async renderStream(raw:string,version:number,signal:AbortSignal,active:()=>boolean):Promise<void>{
    const valid=()=>active()&&!this.disposed&&version===this.generation&&!signal.aborted;
    if(!valid())return;
    if(this.intent==='explain'){
      if(!raw.trim())return;
      if(!this.streamMarkdown){this.setProgress(activityLabel({kind:'answer'}));await this.renderAnswer(raw,version,true,valid);}
      else {const view=this.streamMarkdown;await view.render(raw);if(valid()&&this.streamMarkdown===view)this.linkCellTokens(view.renderer.node);}
      return;
    }
    // A partial replacement is source, not a deletion of the cell's unfinished tail.
    // Only the final validated response becomes an applicable, complete line diff.
    for(const edit of partialEdits(raw,this.options.targets)){
      const target=this.options.targets.find(target=>target.id===edit.id)!;
      let pre=this.streamSources.get(edit.id);
      if(!pre){
        this.setProgress(activityLabel({kind:'draft',index:target.index}));
        const node=el('section','','ft-managed-result');node.dataset.streaming='true';node.setAttribute('aria-busy','true');
        const head=el('div','','ft-managed-result-head');head.append(el('strong',`Cell ${target.index+1} · ${compactEdits(this.options.targets)?'Generating changes…':'Generating replacement…'}`));
        pre=el('pre','','ft-managed-stream-code');node.append(head,pre);this.streamSources.set(edit.id,pre);this.mountResult(target,node);
      }
      const draft=replacedCell(target,edit);
      if(pre.textContent!==draft)pre.textContent=draft;
      if(target.type==='markdown'){
        let view=this.markdownStreams.get(edit.id);
        if(!view){view=this.markdownProposal(pre.parentElement!,true);this.markdownStreams.set(edit.id,view);}
        await view.render(draft);if(!valid())return;
      }
    }
  }

  private stopStreaming():void{
    this.stream?.close();this.stream=undefined;
    if(this.streamMarkdown||this.streamSources.size)this.clearResults();
  }

  private async renderEdits(edits:CellEdit[],version:number):Promise<void>{
    this.setProgress('Validating changes…');
    const report=await this.options.validate?.(edits);
    if(this.disposed||version!==this.generation||this.abort?.signal.aborted)return;
    const prepared:{target:Target;source:string;node:HTMLElement;edit:CellEdit}[]=[];
    for(const target of this.options.targets){
      const edit=edits.find(edit=>edit.id===target.id);if(!edit)continue;
      const source=replacedCell(target,edit);
      // A provider sometimes returns a cell unchanged. Do not create an
      // Accept/Discard pair for a proposal that would change nothing.
      if(!editChangesTarget(target,edit))continue;
      const node=await this.buildDiff(target,edit,!edits.some(structuralEdit));
      if(this.disposed||version!==this.generation||this.abort?.signal.aborted)return;
      prepared.push({target,source,node,edit});
    }
    this.clearResults();this.setWarnings(report);
    for(const item of prepared){
      this.pending.set(item.target.index,{target:item.target,source:item.source,edit:item.edit});this.mountResult(item.target,item.node);this.pulseCell(item.target);
      if(item.target.type==='markdown'&&!item.edit.delete&&!item.node.dataset.insertionOnly)await this.markdownProposal(item.node,false).render(item.source);
      const inserts=[...(item.edit.insertBefore??[]),...(item.edit.insertAfter??[])];
      const sections=item.node.querySelectorAll<HTMLElement>('.ft-cell-operation-insert');
      for(let index=0;index<inserts.length;index++)if(inserts[index].type==='markdown')await this.markdownProposal(sections[index],false).render(inserts[index].source);
      if(this.disposed||version!==this.generation||this.abort?.signal.aborted)return;
    }
    this.updateActions();
    if(!prepared.length){this.status.textContent='No changes proposed.';return;}
    this.status.textContent='';
    requestAnimationFrame(()=>this.node.scrollIntoView({block:'nearest'}));
  }

  private async buildDiff(target:Target,edit:CellEdit,allowPartial=true):Promise<HTMLElement>{
    const node=el('div','','ft-managed-result');
    // Show the full cell source with additions/removals marked, so the reviewer keeps the whole context.
    const insertionOnly=!edit.delete&&edit.source===target.selected&&structuralEdit(edit);if(insertionOnly){node.dataset.insertionOnly='true';if(edit.insertBefore?.length&&!edit.insertAfter?.length)node.dataset.beforeAnchor='true';}
    const proposedSource=edit.delete?'':replacedCell(target,edit);
    const changes=edit.delete
      ? target.source.split('\n').map(text=>({kind:'remove' as const,text}))
      : insertionOnly?[]:lineDiff(target.source,proposedSource);
    const additions=changes.filter(line=>line.kind==='add').length,removals=changes.filter(line=>line.kind==='remove').length;
    const head=el('div','','ft-managed-result-head');
    const count=el('span','','ft-managed-count');let changed=0;
    if(additions){count.append(el('span',`+${additions}`,'ft-managed-add-count'));changed++;}
    if(removals){if(additions)count.append(document.createTextNode(' '));count.append(el('span',`−${removals}`,'ft-managed-remove-count'));changed++;}
    count.append(document.createTextNode(changed?(additions+removals===1?' line':' lines'):'No change'));
    if(insertionOnly){const inserted=(edit.insertBefore?.length??0)+(edit.insertAfter?.length??0);count.textContent=`${inserted} inserted ${inserted===1?'cell':'cells'}`;}
    head.append(el('strong',`Cell ${target.index+1} · ${edit.delete?'Delete cell':'Proposed change'}${target.selected!==target.source?' · replace selection':''}`),count);
    if(target.type==='markdown')head.append(el('span','markdown','ft-managed-badge'));
    const actions=el('div','','ft-managed-result-actions');
    const cancel=el('button','Discard','ft-managed-small'),accept=el('button','Apply','ft-managed-small ft-managed-small-accept');
    accept.setAttribute('aria-label',`Apply change to cell ${target.index+1}`);cancel.setAttribute('aria-label',`Discard change to cell ${target.index+1}`);
    accept.dataset.managedAccept=target.id;cancel.dataset.managedDiscard=target.id;cancel.type=accept.type='button';
    cancel.addEventListener('click',()=>this.cancelCell(target));accept.addEventListener('click',()=>this.acceptCell(target));
    actions.append(cancel,accept);
    if(allowPartial&&!(this.task?.stages.length&&this.task.activeStage>=0))head.append(actions);
    node.append(head);
    const diff=el('div','','ft-managed-diff');
    let oldLines:HTMLElement[]|undefined,newLines:HTMLElement[]|undefined;
    if(this.options.highlighter&&changes.length){[oldLines,newLines]=await Promise.all([this.options.highlighter.lines(target.source,target),this.options.highlighter.lines(proposedSource,target)]);}
    renderLineReview(diff,changes,oldLines,newLines);
    if(!insertionOnly)node.append(diff);
    if(structuralEdit(edit)){
      node.dataset.structural='true';
      const note=el('p','Structural Apply finishes this Ask. Reopen Ask to capture the updated cells for another stage. Undo last Ask restores the complete operation.','ft-managed-caption');node.append(note);
      if(edit.delete){
        const model=this.options.panel.content.widgets.find(cell=>cell.model.id===target.id)?.model;
        if(model){const {source,...removed}=model.toJSON(),details=el('details','','ft-cell-operation-details');details.append(el('summary','Outputs and metadata removed with this cell (retained for Undo)'));const pre=el('pre');const text=JSON.stringify(removed,null,2);pre.textContent=text.slice(0,128000)+(text.length>128000?'\nPreview truncated; Undo retains the complete cell.':'');details.append(pre);node.append(details);}
      }
      for(const [key,where] of [['insertBefore','before'],['insertAfter','after']] as const){
        for(const cell of edit[key]??[]){
          const section=el('section','','ft-cell-operation ft-cell-operation-insert');section.append(el('strong',`Insert ${cell.type} cell ${where} Cell ${target.index+1}`));const pre=el('pre','','ft-managed-stream-code');
          if(this.options.highlighter){const lines=await this.options.highlighter.lines(cell.source,{...target,type:cell.type});appendCodeLines(pre,lines);}else pre.textContent=cell.source;
          section.append(pre);node.append(section);
        }
      }
    }
    return node;
  }

  private mountResult(target:Target,node:HTMLElement):void{
    const cell=this.options.panel.content.widgets.find(widget=>widget.model.id===target.id);if(!cell)return;
    node.classList.add('ft-cell-proposal');
    const input=cell.node.querySelector(':scope > .jp-Cell-inputWrapper');
    if(input&&(!node.dataset.insertionOnly||node.dataset.beforeAnchor))input.before(node);
    else {
      const home=cell.node.querySelector(':scope > .ft-ask-home');
      if(home)home.before(node);else cell.node.append(node);
    }
    alignToInput(cell.node,node);
    this.proposalLayout.observe(cell.node);
    this.resultNodes.set(target.index,node);
  }

  private markdownProposal(parent:HTMLElement,streaming:boolean):ReturnType<typeof safeMarkdown>{
    const section=el('section','','ft-markdown-proposal');section.setAttribute('aria-label','Rendered Markdown proposal');
    const diff=parent.querySelector<HTMLElement>(':scope > .ft-managed-diff');
    const raw=parent.querySelector<HTMLElement>(':scope > .ft-managed-stream-code');
    if(raw)raw.hidden=true;
    if(diff&&!streaming){
      const toggle=el('button','Rendered','ft-managed-small');toggle.type='button';toggle.setAttribute('aria-pressed','false');
      toggle.addEventListener('click',()=>{const rendered=section.hidden;section.hidden=!rendered;diff.hidden=rendered;toggle.textContent=rendered?'Diff':'Rendered';toggle.setAttribute('aria-pressed',String(rendered));});
      parent.querySelector('.ft-managed-result-head')?.append(toggle);section.hidden=true;
    }else if(raw&&!streaming){
      const toggle=el('button','Show Markdown source','ft-managed-small');toggle.type='button';
      toggle.addEventListener('click',()=>{const showSource=raw.hidden;section.hidden=showSource;raw.hidden=!showSource;toggle.textContent=showSource?'Show rendered Markdown':'Show Markdown source';});
      parent.append(toggle);
    }else section.append(el('strong',streaming?'Rendered preview · generating…':'Rendered preview','ft-managed-caption'));
    const view=safeMarkdown(this.options.mime);section.append(view.renderer.node);parent.append(section);this.renderers.push(view.renderer);return view;
  }

  private restoreResult(target:Target):void{
    const node=this.resultNodes.get(target.index);node?.remove();this.resultNodes.delete(target.index);
  }

  private async renderAnswer(markdown:string,version:number,streaming=false,active=()=>true):Promise<void>{
    if(!active())return;
    const position=this.explanationLayout?.position();
    if(!streaming)this.clearResults();
    const notebook=this.options.panel.content;
    const target=this.options.targets.at(-1)!;
    const node=el('section','','ft-managed-result ft-managed-insight ft-explain-pane');
    node.setAttribute('role','region');node.setAttribute('aria-label',`Explanation for ${cellSetLabel(this.options.targets.map(t=>t.index))}`);
    if(streaming){node.dataset.streaming='true';node.setAttribute('aria-busy','true');}
    const head=el('div','','ft-managed-result-head ft-explain-toolbar');
    head.append(el('strong',streaming?'Generating explanation…':'Explanation'));
    if(!streaming){
      const actions=el('div','','ft-managed-result-actions ft-managed-actions-subtle');
      const copy=el('button','','ft-managed-small'),copyLabel=el('span','Copy');copy.type='button';copy.append(copyIcon.element({height:'16px',width:'16px'}),copyLabel);
      copy.addEventListener('click',()=>{if(!navigator.clipboard){this.status.textContent='Select the explanation text to copy.';return;}void navigator.clipboard.writeText(markdown).then(()=>{copyLabel.textContent='Copied';}).catch(()=>{this.status.textContent='Copy unavailable. Select the explanation text to copy.';});});
      actions.append(copy);head.append(actions);
    }
    node.append(head);
    const md=el('div','','ft-managed-md');md.setAttribute('aria-label','Explanation text');node.append(md);

    this.attachExplanation(node);
    if(position!==undefined)this.explanationLayout?.restore(position);
    const view=safeMarkdown(this.options.mime);this.renderers.push(view.renderer);md.append(view.renderer.node);
    if(streaming)this.streamMarkdown=view;else this.answer=markdown;
    await view.render(markdown);
    if(!active()||this.disposed||version!==this.generation||this.abort?.signal.aborted)return;
    this.linkCellTokens(md);
    if(position!==undefined)this.explanationLayout?.restore(position);
    if(!this.disposed&&version===this.generation){
      this.updateActions();
    }
  }

  private cellLink(index:number):HTMLButtonElement {
    const link=el('button',`Cell ${index}`,'ft-explain-cell-link');link.type='button';link.dataset.cellIndex=String(index);link.setAttribute('aria-label',`Go to cell ${index}`);
    const source=this.explanationSources.get(index-1);
    if(!source){link.disabled=true;link.title='Cell was not included in this request context';link.setAttribute('aria-label',`Cell ${index} unavailable in request context`);return link;}
    link.dataset.cellId=source.id;link.title='Show original cell in notebook';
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
  private pulseCell(target:Target):void {
    const cell=this.options.panel.content.widgets[target.index];if(!cell)return;
    const node=cell.node,previous=this.cellPulseTimers.get(node);if(previous)window.clearTimeout(previous);
    node.classList.remove('ft-cell-changed');void node.offsetWidth;node.classList.add('ft-cell-changed');
    const timer=window.setTimeout(()=>{node.classList.remove('ft-cell-changed');this.cellPulseTimers.delete(node);},2200);
    this.cellPulseTimers.set(node,timer);
  }
  private async showExplanationInNotebook(source:ExplanationSource):Promise<void>{
    if(this.disposed||this.returning||!this.explanationLayout)return;
    const workspace=this.explanationLayout;
    const notebook=this.options.panel.content;
    if(!notebook.widgets.some(cell=>cell.model.id===source.id)){this.status.textContent='Referenced cell is no longer available.';return;}
    const viewport=notebook.outerNode.getBoundingClientRect();
    const anchor=notebook.widgets.find(cell=>{const rect=cell.node.getBoundingClientRect();return cell.node.isConnected&&rect.bottom>viewport.top&&rect.top<viewport.bottom;});
    this.explanationReturn??={offset:notebook.outerNode.scrollTop,left:notebook.outerNode.scrollLeft,anchor:anchor?.model.id,delta:anchor?anchor.node.getBoundingClientRect().top-viewport.top:0,answerTop:this.explanationLayout.position(),cardTop:this.floating?.node.querySelector('.ft-ask-window-body')?.scrollTop??0,source};
    this.backToExplanation.hidden=false;
    await this.highlightCell(source.id,false);
    if(this.disposed||this.intent!=='explain'||this.explanationLayout!==workspace)return;
    this.floating?.update('Explain','Viewing referenced cell');
    const body=this.floating?.node.querySelector('.ft-ask-window-body');if(body)body.scrollTop=0;
  }

  private async restoreExplanation():Promise<void>{
    const point=this.explanationReturn,workspace=this.explanationLayout;
    if(!point||!workspace||this.disposed||this.returning)return;
    this.returning=true;this.backToExplanation.disabled=true;
    try{
      const notebook=this.options.panel.content,index=notebook.widgets.findIndex(cell=>cell.model.id===point.anchor);
      if(index>=0)await notebook.scrollToItem(index,'start');
      if(this.disposed||this.intent!=='explain'||this.explanationLayout!==workspace)return;
      notebook.outerNode.scrollTop=point.offset;notebook.outerNode.scrollLeft=point.left;
      this.backToExplanation.hidden=true;
      this.floating?.update('Explain','Explanation ready');
      // Let card placement and virtualized cell measurements settle before applying the anchor delta.
      for(let pass=0;pass<3;pass++){
        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
        if(this.disposed||this.intent!=='explain'||this.explanationLayout!==workspace)return;
        const cell=notebook.widgets.find(cell=>cell.model.id===point.anchor);
        if(cell?.node.isConnected){const delta=cell.node.getBoundingClientRect().top-notebook.outerNode.getBoundingClientRect().top-point.delta;if(Math.abs(delta)>1)notebook.outerNode.scrollTop+=delta;}
      }
      workspace.restore(point.answerTop);
      this.explanationReturn=undefined;
      const body=this.floating?.node.querySelector('.ft-ask-window-body');if(body)body.scrollTop=point.cardTop;
    }catch{if(!this.disposed&&this.intent==='explain'&&this.explanationLayout===workspace){this.status.textContent='The original position is no longer available. Return to the selected cells.';this.backToExplanation.hidden=false;}}
    finally{this.returning=false;if(!this.disposed)this.backToExplanation.disabled=false;}
  }

  private async highlightCell(id:string,activate=true):Promise<void>{
    const notebook=this.options.panel.content,cell=notebook.widgets.find(c=>c.model.id===id);
    if(!cell){this.status.textContent='This cell is no longer available. Reopen Explain for the current selection.';return;}
    if(this.highlightTimer)window.clearTimeout(this.highlightTimer);
    for(const c of notebook.widgets)c.node.classList.remove('ft-explain-cell-focused');
    const index=notebook.widgets.indexOf(cell);if(activate)notebook.activeCellIndex=index;
    try{await notebook.scrollToItem(index,'center');}catch{/* Keep the reference usable if the view is being closed. */}
    if(this.disposed)return;
    cell.node.classList.add('ft-explain-cell-focused');
    this.highlightTimer=window.setTimeout(()=>{cell.node.classList.remove('ft-explain-cell-focused');this.highlightTimer=undefined;},2000);
  }

  private setWarnings(report?:CodeReport):void{
    this.report=report;
    this.acknowledgeWarnings=false;this.warningAck.checked=false;
    if(!report||!report.warnings.length){this.warnings.hidden=true;this.warningList.replaceChildren();this.updateActions();return;}
    this.warnings.hidden=false;this.warningList.replaceChildren();
    for(const warning of report.warnings)this.warningList.append(el('li',warning));
    const summary=report.summary?el('p',report.summary,'ft-managed-caption'):undefined;
    this.warnings.replaceChildren(...(summary?[summary]:[]),this.warningList,this.warningAckLabel);
    this.updateActions();
  }

  private acceptCell(target:Target):void{
    if(this.busy||this.sourceDirty)return;
    if(!this.warnings.hidden&&!this.acknowledgeWarnings)return;
    const entry=this.pending.get(target.index);if(!entry)return;
    try{this.options.apply([{target:entry.target,source:entry.source,edit:entry.edit}]);}
    catch(error){const message=error instanceof Error?error.message:'Could not apply this cell.';this.status.textContent=message;this.contextHint.hidden=true;this.contextHint.textContent=message;return;}
    if(structuralEdit(entry.edit)){this.close();return;}
    this.pulseCell(target);
    target.to=target.from+(entry.edit?.source.length??target.selected.length);target.selected=entry.source.slice(target.from,target.to);target.source=entry.source;this.sourceDirty=false;
    this.pending.delete(target.index);this.restoreResult(target);
    if(this.pending.size===0){
      if(this.intent==='edit'&&this.task?.stages.length&&this.task.activeStage>=0){
        try{this.task=applyStage(this.task);this.renderPlan();this.status.textContent='Stage applied.';}
        catch(error){this.status.textContent=error instanceof Error?error.message:'Could not mark the stage applied.';}
        this.updateActions();
      }else this.close();
    }else this.updateActions();
  }

  private cancelCell(target:Target):void{
    this.pending.delete(target.index);this.restoreResult(target);
    if(this.pending.size===0){
      if(this.intent==='edit'&&this.task?.stages.length&&this.task.activeStage>=0){
        try{this.task=discardStage(this.task);this.renderPlan();this.status.textContent='Stage discarded. Start it again when ready.';}
        catch(error){this.status.textContent=error instanceof Error?error.message:'Could not discard the stage.';}
        this.updateActions();
      }else this.close();
    }else this.updateActions();
  }

  private acceptAll():void{
    if(this.busy||this.sourceDirty)return;
    if(!this.pending.size)return;
    if(!this.warnings.hidden&&!this.acknowledgeWarnings)return;
    const entries=[...this.pending.values()].map(entry=>({target:entry.target,source:entry.source,edit:entry.edit}));
    try{this.options.apply(entries);}catch(error){const message=error instanceof Error?error.message:'Could not apply the changes.';this.status.textContent=message;this.contextHint.hidden=true;this.contextHint.textContent=message;return;}
    if(entries.some(entry=>structuralEdit(entry.edit))){this.close();return;}
    for(const entry of entries)this.pulseCell(entry.target);
    if(this.intent==='edit'&&this.task?.stages.length&&this.task.activeStage>=0){
      this.pending.clear();
      for(const entry of entries)this.restoreResult(entry.target);
      try{this.task=applyStage(this.task);}catch(error){this.status.textContent=error instanceof Error?error.message:'Could not mark the stage applied.';return;}
      this.renderPlan();this.status.textContent='Stage applied.';this.contextHint.hidden=true;this.updateActions();
      requestAnimationFrame(()=>this.planNode.scrollIntoView({block:'nearest'}));
      return;
    }
    this.close();
  }

  private clearResults():void{
    this.stream?.close();this.stream=undefined;this.streamMarkdown=undefined;this.streamSources.clear();this.markdownStreams.clear();
    this.explanationLayout?.dispose();this.explanationLayout=undefined;this.explanationPane=undefined;
    if(this.highlightTimer)window.clearTimeout(this.highlightTimer);this.highlightTimer=undefined;
    for(const target of [...this.resultNodes.keys()]){const targetData=this.options.targets.find(item=>item.index===target);if(targetData)this.restoreResult(targetData);}
    this.pending.clear();this.answer=undefined;
    for(const renderer of this.renderers)renderer.dispose();this.renderers=[];
    this.report=undefined;this.warnings.hidden=true;this.updateActions();
  }

  private async openSettings(tab:'connection'|'privacy'='connection'):Promise<void>{
    this.closeMore();this.abort?.abort();
    const notebook=this.options.panel.content.outerNode,scroll=notebook.scrollTop;
    try{const value=await this.options.openSettings(tab);if(this.disposed)return;if(value===true){this.dropViews();if(this.pending.size)this.clearResults();}}
    catch(error){if(!this.disposed){const message=error instanceof Error?error.message:'Could not open FlowType Notebook settings.';this.status.textContent=message;this.contextHint.hidden=true;this.contextHint.textContent=message;}}
    if(this.disposed)return;
    this.refreshMeta();this.prompt.focus({preventScroll:true});requestAnimationFrame(()=>{notebook.scrollTop=scroll;});
  }

  private escape=(event:KeyboardEvent):void=>{
    const action=askKeyAction(event);if(!action||this.disposed)return;
    if(document.querySelector('.ft-select-options:not([hidden]),.jp-Dialog'))return;
    if(action==='close'&&!this.morePanel.hidden){event.preventDefault();event.stopImmediatePropagation();this.closeMore();this.more.focus();return;}
    const active=document.activeElement;
    const inFlowType=this.phoneActions.contains(active)||this.node.contains(active)||!!this.floating?.node.contains(active)||!!this.navigation?.node.contains(active)||!!this.explanationPane?.contains(active)||[...this.resultNodes.values()].some(node=>node.contains(active));
    if(!inFlowType)return;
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
    this.node.scrollIntoView({block:this.phoneLayout?'start':'nearest'});this.prompt.focus({preventScroll:true});this.navigation?.update();
  }

  private navigationCells():NavigationCell[]{
    const widgets=this.options.panel.content.widgets,ids=new Set<string>();
    if(this.intent==='explain'){
      for(const target of this.options.targets)ids.add(target.id);
      for(const link of this.explanationPane?.querySelectorAll<HTMLElement>('[data-cell-id]')??[])if(link.dataset.cellId)ids.add(link.dataset.cellId);
    }else for(const entry of this.pending.values())ids.add(entry.target.id);
    return widgets.flatMap((cell,index)=>ids.has(cell.model.id)?[{id:cell.model.id,label:`Cell ${index+1}`,node:cell.node}]:[]);
  }

  launch():void{
    if(this.disposed||this.frameApplied)return;
    this.frameApplied=true;
    const closed=()=>this.dispose();this.options.panel.disposed.connect(closed);this.sourceCleanups.push(()=>this.options.panel.disposed.disconnect(closed));
    const indexes=this.options.targets.map(target=>target.index);
    for(const target of this.options.targets){const model=this.options.panel.content.widgets[target.index]?.model.sharedModel;if(!model)continue;const changed=()=>{if(model.getSource()===target.source)return;this.sourceDirty=true;if(this.answer||this.pending.size){this.status.textContent=`Source changed in cell ${target.index+1} · regenerate to refresh`;this.updateActions();}};model.changed.connect(changed);this.sourceCleanups.push(()=>model.changed.disconnect(changed));}
    const groups=selectionGroups(indexes);
    for(const group of groups){
      const first=group[0],last=group.at(-1)!;
      for(const index of group)this.options.panel.content.widgets[index]?.node.classList.add('ft-managed-cell');
      this.options.panel.content.widgets[first]?.node.classList.add('ft-managed-start');
      this.options.panel.content.widgets[last]?.node.classList.add('ft-managed-end');
    }
    const last=this.options.panel.content.widgets[indexes.at(-1)!]?.node;
    last?.append(this.node);
    this.floating=new FloatingAsk(this.options.panel.node,this.node,()=>void this.returnToAsk());
    this.navigation=new NotebookNavigation({panel:this.options.panel.node,composer:this.node,floatingComposer:true,state:()=>({mode:this.intent==='explain'?'Explain':'Ask',cells:this.navigationCells(),busy:this.busy,status:this.status.textContent||(this.task?.checkpoint?'Needs answer':this.pending.size?'Ready for review':this.answer?'Ready':this.task?.stages.length?stageLabel(this.task):''),active:!this.disposed}),jump:async cell=>{if(this.intent==='explain'){const source=[...this.explanationSources.values()].find(source=>source.id===cell.id);if(source)await this.showExplanationInNotebook(source);}else await this.highlightCell(cell.id,false);},stop:()=>this.abort?.abort(),open:()=>void this.returnToAsk()});
    this.floating.setNavigation(this.navigation.inlineNode);
    this.floating.open();
    this.refreshTaskCard();
    this.prompt.focus({preventScroll:true});this.refreshMeta();
    requestAnimationFrame(()=>this.node.scrollIntoView({block:'nearest'}));
  }

  dispose():void{
    if(this.disposed)return;this.disposed=true;this.statusObserver.disconnect();this.proposalLayout.disconnect();this.navigation?.dispose();this.floating?.dispose();this.taskProgress.clear();this.generation++;this.dropViews();this.skillPicker?.dispose();this.contextPicker.dispose();this.phoneModeMenu.dispose();window.removeEventListener('resize',this.arrangeExtras);document.removeEventListener('pointerdown',this.outsideMore,true);
    this.abort?.abort();this.abort=undefined;
    for(const cleanup of this.sourceCleanups)cleanup();this.sourceCleanups=[];
    document.removeEventListener('keydown',this.escape,true);
    this.clearResults();
    for(const target of this.options.targets){const node=this.options.panel.content.widgets.find(cell=>cell.model.id===target.id)?.node;if(!node)continue;node.classList.remove('ft-managed-cell','ft-managed-start','ft-managed-end','ft-managed-resulting');}
    for(const timer of this.cellPulseTimers.values())window.clearTimeout(timer);this.cellPulseTimers.clear();
    this.planNode.remove();this.node.remove();this.options.onClose?.();
  }

  private dismiss():void{if(this.busy)this.abort?.abort();else this.close();}
  private close():void{
    if(this.closing||this.disposed)return;
    this.closing=true;this.generation++;this.abort?.abort();
    const finish=()=>{if(this.disposed)return;this.dispose();if(this.invoker instanceof HTMLElement&&this.invoker.isConnected)this.invoker.focus({preventScroll:true});else this.options.panel.content.activeCell?.node.focus({preventScroll:true});};
    const card=this.floating?.node;
    if(!card?.animate||matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
    card.inert=true;
    void card.animate([{opacity:1},{opacity:0}],{duration:90,easing:'ease-in'}).finished.then(finish,finish);
  }
}
