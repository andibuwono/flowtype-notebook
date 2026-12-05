import type { Cell } from '@jupyterlab/cells';
import type { Notebook } from '@jupyterlab/notebook';

const DEFAULT_HEIGHT=360;
const MOBILE_HEIGHT=300;

/** Replace the selected cells with a compact, resizable Explain section. */
export class ExplanationLayout {
  private observer:ResizeObserver;
  private frame=0;
  private disposed=false;
  private originalSources=false;
  revealSources():void{this.originalSources=true;this.schedule();}
  private metrics?:{width:number;gutter:number};
  private originalMargin:string;
  private dragCleanup?:()=>void;
  private resizeCleanup?:()=>void;
  private resizer:HTMLElement;
  private section:HTMLElement;
  private columns:HTMLElement;
  private composerHome:HTMLElement|null;
  private composerNext:Node|null;
  private caretAt=(x:number,y:number):Range|undefined=>{
    const doc=document as Document & {caretRangeFromPoint?:(x:number,y:number)=>Range|null;caretPositionFromPoint?:(x:number,y:number)=>{offsetNode:Node;offset:number}|null};
    if(doc.caretRangeFromPoint)return doc.caretRangeFromPoint(x,y)??undefined;
    const pos=doc.caretPositionFromPoint?.(x,y);if(!pos)return;
    const range=document.createRange();range.setStart(pos.offsetNode,pos.offset);range.collapse(true);return range;
  };
  private beginSelection=(event:MouseEvent):void=>{
    if(event.button!==0)return;
    const target=event.target;
    if(!(target instanceof Element)||!target.closest('.ft-explain-pane')||target.closest('button,a,input,select,textarea,summary,[role=button]'))return;
    event.stopImmediatePropagation();
    const start=this.caretAt(event.clientX,event.clientY);if(!start)return;
    event.preventDefault();
    const selection=window.getSelection();if(!selection)return;
    try{selection.setBaseAndExtent(start.startContainer,start.startOffset,start.startContainer,start.startOffset);}catch{return;}
    const move=(moveEvent:MouseEvent):void=>{
      moveEvent.stopImmediatePropagation();
      const end=this.caretAt(moveEvent.clientX,moveEvent.clientY);if(!end)return;
      try{selection.setBaseAndExtent(start.startContainer,start.startOffset,end.startContainer,end.endOffset);}catch{/* selection can change while streaming */}
    };
    const up=(upEvent?:MouseEvent):void=>{upEvent?.stopImmediatePropagation();window.removeEventListener('mousemove',move,true);window.removeEventListener('mouseup',up,true);this.dragCleanup=undefined;};
    window.addEventListener('mousemove',move,true);window.addEventListener('mouseup',up,true);
    this.dragCleanup=up;
  };
  private height=():number=>{
    const min=window.innerWidth<=700?240:280,max=Math.max(min,Math.round(window.innerHeight*.8));
    const requested=Number(this.pane.dataset.userHeight);
    const fallback=window.innerWidth<=700?MOBILE_HEIGHT:DEFAULT_HEIGHT;
    const value=Number.isFinite(requested)&&requested>0?requested:fallback;
    return Math.max(min,Math.min(max,Math.round(value)));
  };
  private setHeight=(height:number):void=>{
    const min=window.innerWidth<=700?240:280,max=Math.max(min,Math.round(window.innerHeight*.8));
    const value=Math.max(min,Math.min(max,Math.round(height)));
    this.pane.dataset.userHeight=String(value);this.schedule();
  };
  private beginResize=(event:PointerEvent):void=>{
    if(event.button!==0)return;event.preventDefault();event.stopPropagation();
    const startY=event.clientY,start=this.columns.getBoundingClientRect().height;
    const move=(moveEvent:PointerEvent):void=>{moveEvent.preventDefault();this.setHeight(start+moveEvent.clientY-startY);};
    const up=():void=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);this.resizeCleanup=undefined;};
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);this.resizeCleanup=up;
  };
  constructor(private notebook:Notebook,private cells:readonly Cell[],private pane:HTMLElement,private composer:HTMLElement,private code?:HTMLElement){
    this.originalMargin=composer.style.marginTop;
    this.composerHome=composer.parentElement;
    this.composerNext=composer.nextSibling;
    this.resizer=document.createElement('div');this.resizer.className='ft-explain-resize';this.resizer.tabIndex=0;this.resizer.setAttribute('role','separator');this.resizer.setAttribute('aria-orientation','horizontal');this.resizer.setAttribute('aria-label','Resize explanation');this.resizer.title='Drag to resize · double-click for default';
    this.resizer.addEventListener('pointerdown',this.beginResize);
    this.resizer.addEventListener('dblclick',event=>{event.preventDefault();delete this.pane.dataset.userHeight;this.schedule();});
    this.resizer.addEventListener('keydown',event=>{if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;event.preventDefault();this.setHeight(this.height()+(event.key==='ArrowDown'?20:-20));});
    this.columns=document.createElement('div');this.columns.className='ft-explain-columns';
    if(code)this.columns.append(code);
    this.columns.append(pane);
    this.section=document.createElement('section');this.section.className='ft-explain-section';this.section.hidden=true;
    this.section.append(this.columns,this.resizer,composer);
    const last=cells.at(-1)?.node??cells[0]?.node;
    if(last?.parentElement)last.after(this.section);else notebook.node.append(this.section);
    window.addEventListener('mousedown',this.beginSelection,true);
    this.observer=new ResizeObserver(this.schedule);
    this.observer.observe(notebook.node);this.observer.observe(this.section);
    for(const cell of cells)this.observer.observe(cell.node);
    window.addEventListener('resize',this.schedule);
    this.schedule();
  }
  private schedule=():void=>{if(!this.frame&&!this.disposed)this.frame=requestAnimationFrame(()=>{this.frame=0;this.layout();});};
  private setPixels(node:HTMLElement,name:string,value:number):void{const text=`${Math.round(value*100)/100}px`;if(node.style.getPropertyValue(name)!==text)node.style.setProperty(name,text);}
  private restoreComposer():void{
    const home=this.composerHome;
    if(!home||this.composer.parentElement===home)return;
    if(this.composerNext&&this.composerNext.parentElement===home)home.insertBefore(this.composer,this.composerNext);else home.append(this.composer);
  }
  private layout():void{
    if(this.disposed||!this.notebook.node.isConnected)return;
    const first=this.cells[0]?.node,last=this.cells.at(-1)?.node;
    if(!first||!last)return;
    // max-height:0 keeps the collapsed source cells measurable for width and gutter.
    const firstRect=first.isConnected?first.getBoundingClientRect():undefined;
    if(firstRect?.width){
      const editor=this.cells.map(cell=>cell.node.querySelector<HTMLElement>('.jp-InputArea-editor')).find(node=>node&&node.getBoundingClientRect().width>0);
      let gutter=(editor?.getBoundingClientRect().left??firstRect.left)-firstRect.left;
      if(!editor){
        const style=getComputedStyle(first);
        gutter=(Number.parseFloat(style.getPropertyValue('--jp-cell-prompt-width'))||64)
          +(Number.parseFloat(style.getPropertyValue('--jp-cell-padding'))||5)+8;
      }
      this.metrics={width:firstRect.width,gutter:Math.max(0,gutter)};
    }
    const metrics=this.metrics;
    if(!metrics)return;
    const wide=metrics.width>=900&&!this.originalSources;
    if(wide){
      if(last.isConnected&&last.parentElement===this.notebook.node&&this.section.previousElementSibling!==last)last.after(this.section);
      const reveal=this.section.hidden;
      this.section.hidden=false;
      for(const cell of this.cells)cell.node.classList.add('ft-explain-reserved','ft-explain-collapsed');
      this.setPixels(this.section,'width',metrics.width);
      this.setPixels(this.section,'--ft-explain-gutter',metrics.gutter);
      this.setPixels(this.columns,'height',this.height());
      this.resizer.hidden=false;
      this.code?.classList.remove('ft-explain-code-hidden');
      if(this.code&&this.code.parentElement!==this.columns)this.columns.prepend(this.code);
      if(this.pane.parentElement!==this.columns)this.columns.append(this.pane);
      if(this.composer.parentElement!==this.section)this.section.append(this.composer);
      this.composer.style.marginTop='0';
      if(reveal)requestAnimationFrame(()=>{if(!this.disposed&&!this.section.hidden)this.section.scrollIntoView({block:'start'});});
      return;
    }
    this.section.hidden=true;
    for(const cell of this.cells)cell.node.classList.remove('ft-explain-reserved','ft-explain-collapsed');
    this.code?.classList.add('ft-explain-code-hidden');this.resizer.hidden=true;
    this.restoreComposer();
    const home=this.composerHome;
    if(home&&this.pane.parentElement!==home)home.insertBefore(this.pane,this.composer);
    for(const name of ['left','top','width','height','max-height'])if(this.pane.style.getPropertyValue(name))this.pane.style.removeProperty(name);
    this.composer.style.marginTop=this.originalMargin;
  }
  dispose():void{
    if(this.disposed)return;this.disposed=true;
    this.observer.disconnect();if(this.frame)cancelAnimationFrame(this.frame);this.dragCleanup?.();this.resizeCleanup?.();window.removeEventListener('mousedown',this.beginSelection,true);
    window.removeEventListener('resize',this.schedule);
    for(const cell of this.cells)cell.node.classList.remove('ft-explain-reserved','ft-explain-collapsed','ft-explain-cell-focused');
    this.restoreComposer();
    this.composer.style.marginTop=this.originalMargin;
    this.section.remove();this.pane.remove();this.code?.remove();
  }
}
