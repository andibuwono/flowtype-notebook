import {caretLeftIcon,caretRightIcon,stopIcon} from '@jupyterlab/ui-components';
export interface NavigationCell {id:string;label:string;node:HTMLElement}
export interface NavigationState {mode:'Ask'|'Explain';cells:NavigationCell[];busy:boolean;status:string;active:boolean}
interface NavigationOptions {panel:HTMLElement;composer:HTMLElement;floatingComposer?:boolean;state:()=>NavigationState;jump:(cell:NavigationCell)=>Promise<void>;stop:()=>void;open:()=>void}
/** One tab-local navigator. It never changes task scope or restarts a request. */
export class NotebookNavigation {
 readonly node=document.createElement('div');
 readonly inlineNode=document.createElement('div');
 private first=document.createElement('button');
 private inlinePrevious=document.createElement('button');private inlineNext=document.createElement('button');private inlineCount=document.createElement('span');private inlineTitle=document.createElement('span');
 private title=document.createElement('span');private count=document.createElement('span');private previous=document.createElement('button');private next=document.createElement('button');private action=document.createElement('button');private open=document.createElement('button');
 private index=-1;private selectedId='';private navigating=false;private frame=0;private disposed=false;private observer:ResizeObserver;
 constructor(private options:NavigationOptions){
  this.node.className='ft-notebook-navigator';this.node.hidden=true;this.node.setAttribute('role','toolbar');this.node.setAttribute('aria-label','FlowType Notebook cell navigation');
  this.title.className='ft-navigation-title';this.count.className='ft-navigation-count';this.count.setAttribute('aria-live','polite');
  this.previous.append(caretLeftIcon.element({width:'16px',height:'16px'}));this.next.append(caretRightIcon.element({width:'16px',height:'16px'}));
  for(const button of [this.previous,this.next,this.action,this.open])button.type='button';
  this.previous.addEventListener('click',()=>void this.navigate(-1));this.next.addEventListener('click',()=>void this.navigate(1));
  this.open.addEventListener('click',()=>this.options.open());this.action.append(stopIcon.element({width:'14px',height:'14px'}),document.createTextNode('Stop'));this.action.addEventListener('click',()=>this.options.stop());
  this.node.append(this.title,this.previous,this.count,this.next,this.open,this.action);document.body.append(this.node);
  this.inlineNode.className='ft-notebook-navigation-inline';this.inlineNode.hidden=true;this.inlineNode.setAttribute('role','toolbar');this.inlineNode.setAttribute('aria-label','FlowType Notebook inline cell navigation');
  this.inlinePrevious.type=this.inlineNext.type='button';this.inlinePrevious.append(caretLeftIcon.element({width:'16px',height:'16px'}));this.inlineNext.append(caretRightIcon.element({width:'16px',height:'16px'}));this.inlineCount.className='ft-navigation-count';
  this.inlinePrevious.addEventListener('click',()=>void this.navigate(-1));this.inlineNext.addEventListener('click',()=>void this.navigate(1));this.first.type='button';this.first.textContent='Review first change';this.first.onclick=()=>{this.index=-1;this.selectedId='';void this.navigate(1);};this.inlineNode.append(this.first,this.inlineTitle,this.inlinePrevious,this.inlineCount,this.inlineNext);options.composer.append(this.inlineNode);
  window.addEventListener('scroll',this.schedule,true);window.addEventListener('resize',this.schedule);window.visualViewport?.addEventListener('resize',this.schedule);window.visualViewport?.addEventListener('scroll',this.schedule);
  this.observer=new ResizeObserver(this.schedule);this.observer.observe(options.panel);this.observer.observe(options.composer);
  this.schedule();
 }
 update():void{this.schedule();}
 private schedule=():void=>{if(!this.frame&&!this.disposed)this.frame=requestAnimationFrame(()=>{this.frame=0;this.paint();});};
 private paint():void{
  if(this.disposed)return;const state=this.options.state(),panel=this.options.panel.getBoundingClientRect(),viewport=window.visualViewport;
  const top=viewport?.offsetTop??0,bottom=top+(viewport?.height??window.innerHeight),left=viewport?.offsetLeft??0,right=left+(viewport?.width??window.innerWidth);
  const visible=this.options.panel.isConnected&&panel.width>100&&panel.height>80&&panel.bottom>top+80&&panel.top<bottom-80&&panel.right>left&&panel.left<right;
  const composer=this.options.composer.getBoundingClientRect();
  const inlineVisible=composer.width>0&&composer.top>=Math.max(top,panel.top)&&composer.bottom<=Math.min(bottom,panel.bottom);
  this.node.hidden=!!this.options.floatingComposer||!visible||!state.active||inlineVisible;
  const cells=state.cells;
  this.first.hidden=state.mode!=='Ask'||state.busy||!!this.selectedId;this.inlineNode.hidden=!state.active||!cells.length;this.inlineNode.style.visibility=this.node.hidden?'visible':'hidden';this.inlineNode.setAttribute('aria-hidden',String(!this.node.hidden));this.inlineTitle.textContent=state.mode==='Ask'?'Changes':'Source cells';this.index=cells.findIndex(cell=>cell.id===this.selectedId);
  const singleChange=state.mode==='Ask'&&cells.length===1;
  for(const control of [this.inlineTitle,this.inlinePrevious,this.inlineCount,this.inlineNext])control.hidden=singleChange;
  this.first.textContent=singleChange?'Review change':'Review first change';
  if(singleChange){
   const header=cells[0].node.querySelector('.ft-managed-result-head')?.getBoundingClientRect();
   this.first.hidden=false;
   this.inlineNode.hidden=!state.active||state.busy||!!header&&header.height>0&&header.top>=Math.max(top,panel.top)&&header.bottom<=Math.min(bottom,panel.bottom);
  }
  // Follow what is on screen only until the user explicitly navigates.
  if(this.index<0)this.index=cells.findIndex(cell=>{const rect=cell.node.getBoundingClientRect();return rect.bottom>Math.max(top,panel.top)+50&&rect.top<Math.min(bottom,panel.bottom)-60;});
  this.title.textContent=[state.mode,state.busy?(state.status||'Working…'):state.status].filter(Boolean).join(' · ');this.title.title=state.status;
  const count=cells.length?`${this.index<0?'–':this.index+1} / ${cells.length}`:'No changes yet';if(this.count.textContent!==count)this.count.textContent=count;if(this.inlineCount.textContent!==count)this.inlineCount.textContent=count;
  this.previous.setAttribute('aria-label',state.mode==='Ask'?'Previous edited cell':'Previous referenced cell');this.next.setAttribute('aria-label',state.mode==='Ask'?'Next edited cell':'Next referenced cell');
  this.previous.title=this.previous.getAttribute('aria-label')!;this.next.title=this.next.getAttribute('aria-label')!;this.previous.disabled=this.next.disabled=!cells.length||this.navigating;
  this.inlinePrevious.setAttribute('aria-label',this.previous.getAttribute('aria-label')!);this.inlineNext.setAttribute('aria-label',this.next.getAttribute('aria-label')!);this.inlinePrevious.title=this.previous.title;this.inlineNext.title=this.next.title;this.inlinePrevious.disabled=this.inlineNext.disabled=this.navigating;
  if(this.node.hidden)return;
  this.open.textContent=state.mode==='Ask'?'Open Ask':'Open explanation';this.action.hidden=!state.busy;
  const x=Math.max(left+8,panel.left+8),width=Math.max(100,Math.min(panel.right,right)-x-8);
  this.node.style.left=`${x}px`;this.node.style.maxWidth=`${width}px`;this.node.style.bottom=`${Math.max(8,window.innerHeight-Math.min(bottom,panel.bottom)+8)}px`;
 }
 private async navigate(direction:number):Promise<void>{
  if(this.navigating)return;const cells=this.options.state().cells;if(!cells.length)return;
  let index=cells.findIndex(cell=>cell.id===this.selectedId);if(index<0)index=this.index;
  index=index<0?(direction>0?0:cells.length-1):(index+direction+cells.length)%cells.length;
  this.selectedId=cells[index].id;this.index=index;this.navigating=true;this.node.setAttribute('aria-busy','true');this.inlineNode.setAttribute('aria-busy','true');this.schedule();
  try{await this.options.jump(cells[index]);}finally{this.navigating=false;if(!this.disposed)this.paint();this.node.setAttribute('aria-busy','false');this.inlineNode.setAttribute('aria-busy','false');}
 }
 dispose():void{if(this.disposed)return;this.disposed=true;if(this.frame)cancelAnimationFrame(this.frame);this.observer.disconnect();window.removeEventListener('scroll',this.schedule,true);window.removeEventListener('resize',this.schedule);window.visualViewport?.removeEventListener('resize',this.schedule);window.visualViewport?.removeEventListener('scroll',this.schedule);this.node.remove();this.inlineNode.remove();}
}
