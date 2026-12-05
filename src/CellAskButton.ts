import type { INotebookTracker,NotebookPanel } from '@jupyterlab/notebook';
import type { IDisposable } from '@lumino/disposable';
import { tableRowsIcon } from '@jupyterlab/ui-components';
import { flowTypeGlyph } from './icons/FlowTypeIcon';

const element=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''):HTMLElementTagNameMap[K]=>{const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node as HTMLElementTagNameMap[K];};

/** Cell-level entry point for the managed Ask/Explain surface. */
export class CellAskButton implements IDisposable {
  private node=document.createElement('button');
  private selectNode=document.createElement('button');
  private selectBar=element('div','','ft-cell-select-bar');
  private selectCount=element('span','No cells','ft-cell-select-count');
  private selectAsk=element('button','Ask 1 cell','ft-cell-select-ask');
  private rail=element('div','','ft-cell-entry-rail');
  private observedCell?:HTMLElement;
  private cellObserver=new MutationObserver(()=>this.schedule());
  private sizeObserver=new ResizeObserver(()=>this.schedule());
  private selecting=false;
  private frame=0;
  private panel?:NotebookPanel;
  private panelCleanup?:()=>void;
  isDisposed=false;
  constructor(private tracker:INotebookTracker,private ask:()=>void,private open:()=>boolean){
    this.node.type='button';this.node.className='ft-cell-ask ft-cell-ask-float';this.node.append(flowTypeGlyph(16));this.node.hidden=true;
    this.node.title='Ask FlowType Notebook about this cell';this.node.setAttribute('aria-label','Ask FlowType Notebook about this cell');
    this.node.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();this.ask();});
    this.selectNode.type='button';this.selectNode.className='ft-cell-select';this.selectNode.hidden=true;
    this.selectNode.title='Select multiple cells';this.selectNode.setAttribute('aria-label','Select multiple cells');
    const selectIcon=tableRowsIcon.element({height:'14px',width:'14px'});selectIcon.classList.add('ft-cell-select-icon');
    this.selectNode.append(selectIcon,document.createTextNode('Select'));
    this.selectNode.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();this.setSelecting(!this.selecting);});
    this.buildSelectionBar();
    document.body.append(this.node,this.selectNode,this.selectBar);
    this.tracker.currentChanged.connect(this.watch);
    window.addEventListener('scroll',this.schedule,true);window.addEventListener('resize',this.schedule);window.addEventListener('focus',this.schedule);document.addEventListener('visibilitychange',this.schedule);
    this.watch();
  }
  private buildSelectionBar():void{
    this.selectBar.hidden=true;this.selectBar.setAttribute('role','region');this.selectBar.setAttribute('aria-label','Select cells for FlowType Notebook');
    const copy=element('div','','ft-cell-select-copy');
    copy.append(element('strong','Select cells'),element('span','Tap cells to add them','ft-cell-select-hint'));
    const cancel=element('button','Cancel','ft-cell-select-cancel');cancel.type='button';
    this.selectAsk.type='button';
    const actions=element('div','','ft-cell-select-actions');actions.append(cancel,this.selectAsk);
    cancel.addEventListener('click',()=>this.setSelecting(false,true));
    this.selectAsk.addEventListener('click',()=>{if(!this.selecting||!this.selectedCount())return;this.setSelecting(false,false);this.ask();});
    this.selectBar.append(copy,this.selectCount,actions);
  }
  private watch=():void=>{
    if(this.selecting)this.setSelecting(false,true);
    this.panelCleanup?.();this.panelCleanup=undefined;
    const panel=this.tracker.currentWidget;this.panel=panel??undefined;
    if(panel){
      const update=()=>{this.updateSelectionBar();this.schedule();};
      this.sizeObserver.disconnect();this.sizeObserver.observe(panel.content.node);void panel.revealed.then(()=>this.schedule());
      panel.content.activeCellChanged.connect(update);panel.content.selectionChanged.connect(update);
      panel.content.node.addEventListener('mousedown',this.cellDown,true);
      panel.content.node.addEventListener('click',this.cellClick,true);
      this.panelCleanup=()=>{
        panel.content.activeCellChanged.disconnect(update);panel.content.selectionChanged.disconnect(update);
        panel.content.node.removeEventListener('mousedown',this.cellDown,true);
        panel.content.node.removeEventListener('click',this.cellClick,true);
      };
    }
    this.schedule();
  };
  private cellDown=(event:MouseEvent):void=>{
    if(!this.selecting)return;
    const target=event.target as HTMLElement|null;
    if(!target?.closest('.jp-Notebook .jp-Cell')||target.closest('.ft-cell-select-bar,.ft-cell-select,.ft-cell-ask'))return;
    event.preventDefault();event.stopPropagation();
  };
  private cellClick=(event:MouseEvent):void=>{
    if(!this.selecting)return;
    const target=event.target as HTMLElement|null;
    if(!target||target.closest('.ft-cell-select-bar,.ft-cell-select,.ft-cell-ask'))return;
    const cellNode=target.closest<HTMLElement>('.jp-Notebook .jp-Cell');
    if(!cellNode)return;
    const notebook=this.panel?.content;if(!notebook)return;
    const cell=notebook.widgets.find(item=>item.node===cellNode);if(!cell)return;
    event.preventDefault();event.stopPropagation();
    if(cell===notebook.activeCell){this.updateSelectionBar();return;}
    if(notebook.isSelected(cell))notebook.deselect(cell);else notebook.select(cell);
    this.updateSelectionBar();
  };
  private selectedCount():number{
    const notebook=this.panel?.content;if(!notebook)return 0;
    return notebook.widgets.filter(cell=>notebook.isSelectedOrActive(cell)).length;
  }
  private updateSelectionBar():void{
    const count=this.selectedCount();
    this.selectCount.textContent=count?`${count} selected`:'No cells';
    this.selectAsk.textContent=count===1?'Ask 1 cell':`Ask ${count} cells`;
    this.selectAsk.disabled=count===0;
  }
  private setSelecting(value:boolean,clear=true):void{
    if(this.selecting===value)return;
    const notebook=this.panel?.content;
    this.selecting=value;
    notebook?.node.classList.toggle('ft-mobile-selecting',value);
    if(value){
      if(notebook){notebook.mode='command';notebook.deselectAll();if(notebook.activeCell)notebook.select(notebook.activeCell);}
    }else if(clear)notebook?.deselectAll();
    this.selectBar.hidden=!value;
    this.selectNode.classList.toggle('on',value);
    this.updateSelectionBar();
    this.schedule();
  }
  private schedule=():void=>{if(this.frame||this.isDisposed)return;this.frame=requestAnimationFrame(()=>{this.frame=0;this.position();});};
  refresh():void{this.schedule();}
  private detach():void{if(this.node.parentElement)this.node.remove();}
  private attach(parent:HTMLElement,first:boolean):void{
    if(this.node.parentElement===parent)return;
    if(first)parent.prepend(this.node);else parent.append(this.node);
  }
  private hideAll():void{
    if(this.selecting)this.setSelecting(false,true);
    this.detach();this.rail.parentElement?.classList.remove('ft-entry-cell');this.rail.remove();this.node.hidden=true;this.selectNode.hidden=true;this.selectBar.hidden=true;
  }
  private position():void{
    const panel=this.panel;
    if(!panel||panel.isDisposed||!panel.isVisible||panel.context.model.readOnly||this.open()){this.hideAll();return;}
    const cell=panel.content.activeCell;
    if(!cell||!cell.node.isConnected||!['code','markdown'].includes(cell.model.type)){this.hideAll();return;}
    if(this.observedCell!==cell.node){this.cellObserver.disconnect();this.observedCell=cell.node;this.cellObserver.observe(cell.node,{childList:true,subtree:true});}
    const touch=window.innerWidth<=700||window.matchMedia('(pointer:coarse)').matches;
    if(touch){
      if(this.selecting){this.detach();this.node.hidden=true;this.selectNode.hidden=true;this.selectBar.hidden=false;return;}
      this.mountRail(cell.node);this.attach(this.rail,false);this.rail.prepend(this.selectNode);
      this.node.classList.add('ft-cell-ask-float');this.node.classList.remove('ft-cell-ask-toolbar');
      this.node.style.removeProperty('left');this.node.style.removeProperty('top');this.node.style.removeProperty('--ft-ask-size');
      this.node.hidden=false;this.selectNode.hidden=false;this.selectBar.hidden=true;
      return;
    }
    if(this.selecting)this.setSelecting(false,true);
    this.selectBar.hidden=true;this.selectNode.hidden=true;
    // Desktop: live inside the native cell toolbar so it cannot cover other cell commands.
    const toolbar=cell.node.querySelector<HTMLElement>('.jp-cell-toolbar');
    if(toolbar){this.rail.parentElement?.classList.remove('ft-entry-cell');this.rail.remove();this.attach(toolbar,true);}
    else {this.mountRail(cell.node);this.attach(this.rail,false);}
    this.node.classList.remove('ft-cell-ask-float');this.node.classList.add('ft-cell-ask-toolbar');
    this.node.style.removeProperty('left');this.node.style.removeProperty('top');this.node.style.removeProperty('--ft-ask-size');
    this.node.hidden=false;
  }
  private mountRail(cell:HTMLElement):void{if(this.rail.parentElement!==cell){this.rail.parentElement?.classList.remove('ft-entry-cell');cell.append(this.rail);}cell.classList.add('ft-entry-cell');}
  dispose():void{
    if(this.isDisposed)return;this.isDisposed=true;
    this.tracker.currentChanged.disconnect(this.watch);
    this.panelCleanup?.();this.panelCleanup=undefined;
    window.removeEventListener('scroll',this.schedule,true);window.removeEventListener('resize',this.schedule);
    if(this.frame)cancelAnimationFrame(this.frame);
    this.cellObserver.disconnect();this.sizeObserver.disconnect();this.rail.parentElement?.classList.remove('ft-entry-cell');this.rail.remove();
    window.removeEventListener('focus',this.schedule);document.removeEventListener('visibilitychange',this.schedule);
    this.node.remove();this.selectNode.remove();this.selectBar.remove();
  }
}
