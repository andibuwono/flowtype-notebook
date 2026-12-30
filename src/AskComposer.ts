import {COMPACT,isCompact} from './Compact';
import {flowTypeGlyph} from './icons/FlowTypeIcon';
import {icon,iconButton} from './icons/icons';

const make=(className:string)=>{const node=document.createElement('div');node.className=className;return node;};

/** The Ask and Explain frame shared by notebooks and files: header, request, options and actions. */
export class AskComposer {
  readonly header=make('ft-head');
  readonly tabs=make('ft-tabs');
  readonly ask=document.createElement('button');
  readonly explain=document.createElement('button');
  /** What the task works on, such as "Cell 2" or "Lines 3–4". */
  readonly scope=document.createElement('span');
  readonly main=make('ft-managed-main ft-promptbox');
  readonly prompt=document.createElement('textarea');
  readonly foot=make('ft-foot');
  readonly options=make('ft-options ft-optionsrow');
  readonly actions=make('ft-phone-actions ft-actions ft');
  readonly clear=document.createElement('button');
  readonly generate=document.createElement('button');
  readonly optionsToggle=document.createElement('button');
  readonly more=iconButton('More options','more','ft-managed-more');
  readonly close=iconButton('Close','dismiss','ft-task-close');
  private space=make('ft-grow');
  private media=matchMedia(COMPACT);
  private tools:HTMLElement[]=[];

  constructor(){
    const brand=document.createElement('span');brand.className='ft-brand';brand.setAttribute('role','img');brand.setAttribute('aria-label','FlowType');brand.append(flowTypeGlyph(18));
    this.tabs.setAttribute('role','tablist');this.tabs.setAttribute('aria-label','Ask or Explain');
    for(const [button,label,name,title] of [[this.ask,'Ask','ask','Ask for a change to these cells'],[this.explain,'Explain','explain','Explain this code without changing it']] as const){
      button.type='button';button.className='ft-tab ft-managed-tab';button.setAttribute('role','tab');button.setAttribute('aria-label',label);button.title=title;
      const text=document.createElement('span');text.textContent=label;button.append(icon(name),text);this.tabs.append(button);
    }
    this.tabs.addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      const next=event.key==='Home'?this.ask:event.key==='End'?this.explain:document.activeElement===this.ask?this.explain:this.ask;
      event.preventDefault();next.click();next.focus();
    });
    this.scope.className='ft-scope ft-target';
    this.prompt.className='ft-managed-prompt';this.prompt.rows=1;this.main.append(this.prompt);
    this.clear.type='button';this.clear.className='ft-btn quiet ft-managed-clear';this.clear.textContent='Clear';this.clear.hidden=true;
    this.clear.addEventListener('click',()=>{this.prompt.value='';this.prompt.dispatchEvent(new Event('input',{bubbles:true}));this.prompt.focus();});
    this.generate.type='button';this.generate.className='ft-btn primary ft-managed-generate';
    this.actions.append(this.clear,this.generate);
    this.optionsToggle.type='button';this.optionsToggle.className='ft-btn quiet ft-options-toggle';
    const moreIcon=icon('more'),moreLabel=document.createElement('span');moreLabel.textContent='Options';this.optionsToggle.append(moreIcon,moreLabel);
    this.optionsToggle.setAttribute('aria-expanded','false');
    this.optionsToggle.onclick=()=>this.setOptions(!this.optionsOpen);
    this.more.onclick=()=>this.setOptions(!this.optionsOpen);
    this.header.append(brand,this.tabs,this.scope,this.space,this.more,this.close);
    this.foot.append(this.optionsToggle,this.actions);
    this.media.addEventListener('change',this.arrange);this.select('edit');
  }

  /** History and settings sit in the header; a phone keeps them with the other options. */
  setTools(tools:HTMLElement[]):void{this.tools=tools;this.arrange();}
  private arrange=():void=>{
    const compact=isCompact();this.more.hidden=!compact;this.optionsToggle.hidden=!compact;
    if(compact)this.options.append(...this.tools);else this.space.after(...this.tools);
    this.setOptions(false);
  };
  get optionsOpen():boolean{return this.options.dataset.open==='true';}
  setOptions(open:boolean):void{
    this.options.dataset.open=String(open);
    this.more.setAttribute('aria-expanded',String(open));this.optionsToggle.setAttribute('aria-expanded',String(open));
  }

  select(mode:'edit'|'explain'):void{
    for(const tab of [this.ask,this.explain]){
      const selected=tab===(mode==='edit'?this.ask:this.explain);
      tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
    }
  }
  dispose():void{this.media.removeEventListener('change',this.arrange);}
}
