import { alignToInput } from './CellGeometry';
import {isCompact,reducedMotion} from './Compact';
import {button,setButton} from './icons/icons';
import {fitAskWindow,shouldFloatAsk,type WindowViewport} from './WindowGeometry';
import {keyboardInset,VIEWPORT_EVENT} from './ViewportInset';

/** One cell-width card, inline at its selection until scrolling would hide it. */
export class FloatingAsk {
 readonly node=document.createElement('section');
 readonly home=document.createElement('div');
 private actions:HTMLElement;
 private actionHome=document.createElement('div');
 private returnButton=button('Go to target','quiet','jump','ft-phone-return');
 private note=document.createElement('span');
 private body=document.createElement('div');
 private observer:ResizeObserver;
 private visibility:MutationObserver;
 private motion?:Animation;
 private fold?:Animation;
 private closing=false;
 /** Where the empty slot came to rest after floating. Unset until its fold has finished. */
 private restedAt?:number;
 private columnInsets={left:0,right:0};
 private frame=0;private disposed=false;private floating=false;
 private scrolls:{node:HTMLElement;top:number;left:number}[]=[];
 private placementState='';
 constructor(private panel:HTMLElement,content:HTMLElement,openTask:()=>void,private onPlacement?:(placement:string)=>void){
  this.node.className='ft ft-ask-window';this.node.dataset.placement='inline';
  this.node.setAttribute('role','region');this.node.setAttribute('aria-label','FlowType');
  this.home.className='ft-ask-home';content.before(this.home);
  this.body.className='ft-ask-window-body';this.body.append(content);this.node.append(this.body);this.home.append(this.node);
  this.actions=content.querySelector<HTMLElement>('.ft-phone-actions')!;
  this.actionHome.className='ft-phone-action-home';
  this.actions.before(this.actionHome);this.actionHome.append(this.actions);
  this.returnButton.title='Go to target';this.returnButton.setAttribute('aria-label','Go to target');this.returnButton.onclick=openTask;this.actions.prepend(this.returnButton);
  this.note.className='ft-meta ft-placement-note';this.note.textContent='Draft kept · target is above';
  const foot=content.querySelector<HTMLElement>('.ft-foot');if(foot)foot.prepend(this.note);
  this.observer=new ResizeObserver(this.schedule);this.observer.observe(this.node);this.observer.observe(this.home);this.observer.observe(panel);
  if(this.home.parentElement)this.observer.observe(this.home.parentElement);
  this.visibility=new MutationObserver(this.schedule);this.visibility.observe(panel,{attributes:true,attributeFilter:['class','style','hidden']});
  window.addEventListener('scroll',this.schedule,true);window.addEventListener('resize',this.schedule);window.addEventListener(VIEWPORT_EVENT,this.schedule);window.visualViewport?.addEventListener('resize',this.schedule);window.visualViewport?.addEventListener('scroll',this.schedule);
  this.animateHeight(0,this.node.offsetHeight);
  this.schedule();
 }
 private animateHeight(from:number,to:number):Animation|undefined {
  this.fold?.cancel();
  if(from===to||!this.home.animate||reducedMotion())return;
  this.fold=this.home.animate([{height:from+'px',overflow:'clip'},{height:to+'px',overflow:'clip'}],{duration:180,easing:'cubic-bezier(.2,0,0,1)'});
  return this.fold;
 }
 async foldClosed():Promise<void>{
  this.closing=true;this.node.inert=true;this.restoreActions();
  const height=this.home.getBoundingClientRect().height;
  this.home.style.height='0px';this.home.style.overflow='clip';
  const fold=this.animateHeight(height,0);
  const fade=!reducedMotion()
   ?this.node.animate([{opacity:1},{opacity:0}],{duration:120,fill:'forwards'}):undefined;
  await Promise.allSettled([fold?.finished,fade?.finished]);
 }
 private viewport():WindowViewport {const v=window.visualViewport;return {left:v?.offsetLeft??0,top:v?.offsetTop??0,width:v?.width??innerWidth,height:v?.height??innerHeight};}
 private schedule=():void=>{if(!this.frame&&!this.disposed)this.frame=requestAnimationFrame(()=>{this.frame=0;this.place();});};
 private report(placement:string):void{const state=placement+'|'+(this.node.dataset.targetVisible??'');if(state===this.placementState)return;this.placementState=state;this.onPlacement?.(placement);}
 setReturnLabel(label:string):void{setButton(this.returnButton,label,'jump');this.returnButton.title=label;this.returnButton.setAttribute('aria-label',label);}
 private move(parent:HTMLElement):void {
  if(this.node.parentElement===parent)return;
  this.scrolls=[...this.node.querySelectorAll<HTMLElement>('.ft-ask-window-body,.ft-managed-md,.ft-managed-activity-list,textarea')].map(node=>({node,top:node.scrollTop,left:node.scrollLeft}));
  const active=document.activeElement instanceof HTMLElement&&this.node.contains(document.activeElement)?document.activeElement:undefined;
  parent.append(this.node);active?.focus({preventScroll:true});
 }
 private restoreScroll():void{for(const scroll of this.scrolls){scroll.node.scrollTop=scroll.top;scroll.node.scrollLeft=scroll.left;}this.scrolls=[];}
 private place():void {
  if(this.disposed||this.closing)return;
  const panel=this.panel.getBoundingClientRect(),viewport=this.viewport();
  this.node.hidden=!this.panel.isConnected||panel.width===0||panel.height===0||!!this.panel.closest('.lm-mod-hidden');if(this.node.hidden){this.restoreActions();return;}
  const notebook=this.panel.querySelector('.jp-Notebook')?.getBoundingClientRect()??panel;
  const top=Math.max(viewport.top,notebook.top),bottom=Math.min(viewport.top+viewport.height,notebook.bottom)-8;
  const left=Math.max(viewport.left,panel.left)+8,right=Math.min(viewport.left+viewport.width,panel.right)-8;
  if(bottom-top<80||right-left<80){this.node.hidden=true;this.restoreActions();return;}
  const phone=isCompact();
  const owner=this.home.parentElement;
  if(owner)alignToInput(owner,this.home);
  const home=this.home.getBoundingClientRect();
  if(home.width>0)this.columnInsets={left:home.left-notebook.left,right:notebook.right-home.right};
  const column=home.width?home:{left:notebook.left+this.columnInsets.left,right:notebook.right-this.columnInsets.right};
  if(phone){
   this.motion?.cancel();this.floating=false;this.restoreActions();
   // Mobile task card: one full-width pinned bottom sheet above the keyboard.
   this.node.dataset.placement='sheet';this.move(document.body);
   this.node.style.cssText='';this.home.style.height='0px';this.home.style.overflow='clip';
   const bottom=keyboardInset();
   const visualHeight=Math.max(120,Math.round(window.visualViewport?.height??viewport.height));
   const maxHeight=Math.max(140,Math.min(visualHeight*.78,visualHeight-80));
   Object.assign(this.node.style,{left:'0px',right:'0px',bottom:`${bottom}px`,width:'100%',maxHeight:`${maxHeight}px`});
   const targetVisible=this.home.isConnected&&home.bottom>=viewport.top&&home.top<=viewport.top+viewport.height;
   this.node.dataset.targetVisible=String(targetVisible);
   this.restoreScroll();this.report('sheet');return;
  }
  this.restoreActions();
  // Collapsing the slot can move it back into view by itself. Only scrolling brings the card back.
  if(this.floating&&this.fold?.playState!=='running')this.restedAt??=this.home.isConnected?home.top:Infinity;
  const settled=this.floating&&(this.restedAt===undefined||Math.abs(home.top-this.restedAt)<=8);
  const floating=!this.home.isConnected||settled||shouldFloatAsk(home.top,top,bottom,this.floating);
  const moving=floating!==this.floating;
  const previous=moving?this.node.getBoundingClientRect():undefined;
  if(moving)this.motion?.cancel();
  if(floating){
   if(!this.floating){
    const height=this.home.getBoundingClientRect().height;
    this.restedAt=undefined;
    this.home.style.height='0px';this.move(document.body);void this.animateHeight(height,0)?.finished.then(this.schedule,()=>{});
   }
   this.floating=true;this.node.dataset.placement='floating';
   // The full card follows its notebook column, including horizontal resize.
   const width=column.right-column.left;
   const maxHeight=Math.max(80,Math.min(bottom-top,(bottom-top)*.65));
   const bounds=fitAskWindow({left:column.left,top:bottom-maxHeight,width:Math.min(width,right-left),height:maxHeight},{left:left-8,top:top-8,width:right-left+16,height:bottom-top+16});
   Object.assign(this.node.style,{left:`${bounds.left}px`,bottom:`${innerHeight-bottom}px`,width:`${bounds.width}px`,maxHeight:`${maxHeight}px`});
   this.report('floating');
  }else{
   const height=this.home.getBoundingClientRect().height;
   this.floating=false;this.node.dataset.placement='inline';this.move(this.home);
   this.node.style.cssText='';this.home.style.height='';
   if(moving)this.animateHeight(height,this.node.offsetHeight);
   this.report('inline');
  }
  this.restoreScroll();
  if(previous&&this.body.animate&&!reducedMotion()&&viewport.height>=innerHeight-80){
   const current=this.node.getBoundingClientRect(),dy=previous.top-current.top;
   const first=Math.abs(dy)<current.height?{transform:`translateY(${dy}px)`}:{opacity:0.35};
   this.motion=this.body.animate([first,{transform:'translateY(0)',opacity:1}],{duration:120,easing:'ease-out'});
  }
 }
 private restoreActions():void {
  if(this.actions.parentElement===this.actionHome)return;
  this.actionHome.append(this.actions);this.actions.classList.remove('ft-phone-docked');
  this.actions.style.cssText='';this.actionHome.style.minHeight='';
 }
 update():void{this.schedule();}
 /** Explicit return also mounts naturally when called after scrollToItem. */
 open():void{if(this.closing)return;if(isCompact()){this.home.scrollIntoView({block:'center',behavior:'smooth'});this.schedule();return;}if(this.home.isConnected){const wasFloating=this.floating;this.floating=false;this.node.dataset.placement='inline';this.move(this.home);this.node.style.cssText='';this.home.style.height='';this.restoreScroll();if(wasFloating)this.animateHeight(0,this.node.offsetHeight);this.home.scrollIntoView({block:'nearest'});}this.schedule();}
 dispose():void {if(this.disposed)return;this.disposed=true;this.motion?.cancel();this.fold?.cancel();if(this.frame)cancelAnimationFrame(this.frame);this.observer.disconnect();this.visibility.disconnect();window.removeEventListener('scroll',this.schedule,true);window.removeEventListener('resize',this.schedule);window.removeEventListener(VIEWPORT_EVENT,this.schedule);window.visualViewport?.removeEventListener('resize',this.schedule);window.visualViewport?.removeEventListener('scroll',this.schedule);this.actions.remove();this.node.remove();this.home.remove();}
}
