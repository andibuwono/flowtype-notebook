import type { INotebookTracker,NotebookPanel } from '@jupyterlab/notebook';
import type { IDisposable } from '@lumino/disposable';
import {COMPACT} from './Compact';
import { flowTypeGlyph } from './icons/FlowTypeIcon';
import {button,icon,iconButton,setButton} from './icons/icons';

const element=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''):HTMLElementTagNameMap[K]=>{const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node as HTMLElementTagNameMap[K];};

/** Cell-level entry point for the managed Ask/Explain surface. */
export class CellAskButton implements IDisposable {
  private node=element('div','','ft ft-cell-ask-home');
  private askButton=element('button','','ft-btn quiet icon ft-cell-ask');
  private toolbarButton=document.createElement('jp-button') as HTMLElement;
  private selectNode=button('Select','','select','ft-cell-select ft-select-launch');
  private selectBar=element('div','','ft ft-cell-select-bar ft-selectionbar');
  private selectCount=element('div','','ft-cell-select-count ft-selection-top rowtop');
  private selectText=element('span','','ft-strong');
  private selectAsk=button('Ask','primary','ask','ft-cell-select-ask');
  private selectExplain=button('Explain','','explain','ft-cell-select-explain');
  private launcherAsk=button('Ask','','ask','ft-launcher-ask');
  private launcherExplain=button('Explain','','explain','ft-launcher-explain');
  private launcherActions=element('div','','flow-actions ft-launcher-actions');
  private rail=element('div','','ft ft-cell-entry-rail ft-launcherbar');
  private launcherOpen=false;
  private touch=false;
  private observedCell?:HTMLElement;
  private cellObserver=new MutationObserver(()=>this.schedule());
  private sizeObserver=new ResizeObserver(()=>this.schedule());
  private selecting=false;
  private frame=0;
  private panel?:NotebookPanel;
  private panelCleanup?:()=>void;
  private retryTimers:number[]=[];
  isDisposed=false;
  constructor(private tracker:INotebookTracker,private ask:(mode?:'edit'|'explain')=>void,private open:()=>boolean){
    this.askButton.type='button';this.askButton.append(flowTypeGlyph(16));this.node.append(this.askButton);this.node.hidden=true;
    this.askButton.title='Ask FlowType about this cell';this.askButton.setAttribute('aria-label','Ask FlowType Notebook about this cell');
    this.toolbarButton.className='jp-ToolbarButtonComponent ft-toolbar-ask';
    this.toolbarButton.setAttribute('appearance','stealth');this.toolbarButton.setAttribute('role','button');this.toolbarButton.tabIndex=0;
    this.toolbarButton.title='Ask FlowType about this cell';this.toolbarButton.setAttribute('aria-label','Ask FlowType Notebook about this cell');
    this.toolbarButton.append(flowTypeGlyph(16));
    this.toolbarButton.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();this.ask();});
    this.askButton.addEventListener('click',event=>{
      event.preventDefault();event.stopPropagation();
      if(this.touch&&!this.selecting){if(this.launcherOpen)this.closeLauncher();else this.openLauncher();return;}
      this.closeLauncher();this.ask();
    });
    this.selectNode.hidden=true;this.selectNode.title='Choose cells';this.selectNode.setAttribute('aria-label','Select multiple cells');
    this.selectNode.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();if(!this.selecting)this.closeLauncher();this.setSelecting(!this.selecting);});
    this.launcherAsk.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();this.closeLauncher();this.ask('edit');});
    this.launcherExplain.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();this.closeLauncher();this.ask('explain');});
    this.launcherActions.hidden=true;this.launcherActions.append(this.selectNode,this.launcherAsk,this.launcherExplain);
    this.rail.append(this.launcherActions,this.node);
    this.buildSelectionBar();
    document.body.append(this.rail,this.selectBar);
    this.tracker.currentChanged.connect(this.watch);
    this.tracker.widgetAdded.connect(this.onWidgetAdded);
    this.tracker.activeCellChanged.connect(this.onActiveCell);
    this.tracker.selectionChanged.connect(this.schedule);
    window.addEventListener('scroll',this.schedule,true);window.addEventListener('resize',this.schedule);window.addEventListener('focus',this.schedule);document.addEventListener('visibilitychange',this.schedule);
    this.watch();this.retry();
  }
  private retry=(delays:number[]=[0,120,350,900]):void=>{
    for(const timer of this.retryTimers)window.clearTimeout(timer);
    this.retryTimers=delays.map(delay=>window.setTimeout(()=>{if(!this.isDisposed)this.schedule();},delay));
  };
  private onWidgetAdded=():void=>{
    if(!this.panel||this.panel.isDisposed)this.watch();else this.schedule();
    this.retry();
  };
  private onActiveCell=():void=>{
    if(this.tracker.currentWidget!==this.panel)this.watch();
    else {this.updateSelectionBar();this.schedule();this.retry([0,80,240]);}
  };
  private buildSelectionBar():void{
    this.selectBar.hidden=true;this.selectBar.setAttribute('role','region');this.selectBar.setAttribute('aria-label','Select cells for FlowType Notebook');
    const cancel=iconButton('Cancel selection','dismiss','ft-cell-select-cancel'),all=button('Select all','quiet');
    const space=element('span','','ft-grow');
    cancel.addEventListener('click',()=>this.setSelecting(false,true));
    all.addEventListener('click',()=>{const notebook=this.panel?.content;for(const cell of notebook?.widgets??[])notebook!.select(cell);this.updateSelectionBar();});
    const start=(mode:'edit'|'explain')=>{if(!this.selecting||!this.selectedCount())return;this.setSelecting(false,false);this.ask(mode);};
    this.selectAsk.addEventListener('click',()=>start('edit'));this.selectExplain.addEventListener('click',()=>start('explain'));
    this.selectText.setAttribute('role','status');this.selectCount.append(this.selectText,space,all,cancel);
    const row=element('div','','ft-cell-select-actions rowrow');row.append(this.selectExplain,this.selectAsk);
    this.selectBar.append(this.selectCount,row);
  }
  private watch=():void=>{
    if(this.selecting)this.setSelecting(false,true);
    this.panelCleanup?.();this.panelCleanup=undefined;
    const panel=this.tracker.currentWidget;this.panel=panel??undefined;
    if(panel){
      const update=()=>{this.updateSelectionBar();this.schedule();};
      const refresh=()=>{this.schedule();this.retry([0,100,350]);};
      this.sizeObserver.disconnect();this.sizeObserver.observe(panel.content.node);
      void panel.revealed.then(refresh).catch(()=>{});
      void panel.context.ready.then(refresh).catch(()=>{});
      panel.content.activeCellChanged.connect(update);panel.content.selectionChanged.connect(update);
      panel.content.node.addEventListener('mousedown',this.cellDown,true);
      panel.content.node.addEventListener('click',this.cellClick,true);
      this.panelCleanup=()=>{
        panel.content.activeCellChanged.disconnect(update);panel.content.selectionChanged.disconnect(update);
        panel.content.node.removeEventListener('mousedown',this.cellDown,true);
        panel.content.node.removeEventListener('click',this.cellClick,true);
      };
    }
    this.schedule();this.retry();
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
    this.selectText.textContent=count?`${count} selected`:'Select cells to include';
    this.selectAsk.disabled=this.selectExplain.disabled=count===0;
    this.paintSelectionChecks();
  }
  private paintSelectionChecks():void{
    const notebook=this.panel?.content;if(!notebook)return;
    if(!this.selecting){for(const mark of notebook.node.querySelectorAll('.ft-cell-select-mark'))mark.remove();return;}
    for(const cell of notebook.node.querySelectorAll<HTMLElement>('.jp-Cell')){
      let mark=cell.querySelector<HTMLElement>(':scope > .ft-cell-select-mark');
      if(!mark){mark=element('span','','ft-cell-select-mark');mark.setAttribute('aria-hidden','true');mark.append(icon('accept'));cell.append(mark);}
      mark.classList.toggle('selected',cell.matches('.jp-mod-selected,.jp-mod-active'));
    }
  }
  private setSelecting(value:boolean,clear=true):void{
    if(this.selecting===value)return;
    const notebook=this.panel?.content;
    if(value)this.closeLauncher();
    this.selecting=value;
    notebook?.node.classList.toggle('ft-mobile-selecting',value);
    if(value){
      if(notebook){notebook.mode='command';notebook.deselectAll();if(notebook.activeCell)notebook.select(notebook.activeCell);}
    }else if(clear)notebook?.deselectAll();
    this.selectBar.hidden=!value;
    this.updateSelectionBar();
    this.schedule();
  }
  private schedule=():void=>{if(this.frame||this.isDisposed)return;this.frame=requestAnimationFrame(()=>{this.frame=0;this.position();this.paintSelectionChecks();});};
  refresh():void{this.schedule();}
  private detach():void{if(this.node.parentElement)this.node.remove();}
  private attach(parent:HTMLElement,first:boolean):void{
    if(this.node.parentElement===parent)return;
    if(first)parent.prepend(this.node);else parent.append(this.node);
  }
  private openLauncher():void{
    if(!this.touch||this.selecting||this.launcherOpen)return;
    this.launcherOpen=true;this.launcherActions.hidden=false;this.selectNode.hidden=false;this.rail.classList.add('open');
    this.askButton.setAttribute('aria-label','Close FlowType actions');this.askButton.title='Close FlowType actions';this.schedule();
  }
  private closeLauncher():void{
    if(!this.launcherOpen)return;
    this.launcherOpen=false;this.launcherActions.hidden=true;this.rail.classList.remove('open');
    if(this.touch){this.askButton.setAttribute('aria-label','Open FlowType actions');this.askButton.title='Open FlowType actions';}
    this.schedule();
  }
  private hideAll():void{
    if(this.selecting)this.setSelecting(false,true);
    this.closeLauncher();
    this.detach();this.rail.parentElement?.classList.remove('ft-entry-cell');this.rail.remove();this.node.hidden=true;this.selectNode.hidden=true;this.selectBar.hidden=true;
  }
  private position():void{
    const panel=this.panel;
    if(!panel||panel.isDisposed||!panel.isVisible||panel.context.model.readOnly||this.open()){this.hideAll();return;}
    const notebook=panel.content,active=notebook.activeCell;
    const visible=(node:HTMLElement)=>node.isConnected&&node.getBoundingClientRect().width>0;
    const fallback=notebook.widgets.find(item=>visible(item.node)&&['code','markdown'].includes(item.model.type)&&!item.node.classList.contains('lm-mod-hidden'));
    const cell=active&&active.node.isConnected?active:fallback??active;
    if(!cell||!cell.node.isConnected||!['code','markdown'].includes(cell.model.type)){this.hideAll();return;}
    if(this.observedCell!==cell.node){this.cellObserver.disconnect();this.observedCell=cell.node;this.cellObserver.observe(cell.node,{childList:true,subtree:true});}
    // Touch mode requires a coarse primary pointer; a narrow desktop window keeps the native toolbar item.
    const touch=window.matchMedia('(pointer:coarse)').matches&&window.matchMedia(COMPACT).matches;
    this.touch=touch;
    if(touch){
      this.node.className='ft ft-cell-ask-home';
      if(this.askButton.parentElement!==this.node)this.node.replaceChildren(this.askButton);
      if(this.selecting){this.closeLauncher();this.rail.parentElement?.classList.remove('ft-entry-cell');this.rail.remove();this.node.hidden=true;this.selectNode.hidden=true;this.selectBar.hidden=false;return;}
      if(this.node.parentElement!==this.rail)this.rail.append(this.node);
      if(this.rail.parentElement!==document.body){this.rail.parentElement?.classList.remove('ft-entry-cell');document.body.append(this.rail);}
      this.rail.classList.add('ft-launcherbar-touch');
      this.askButton.classList.add('ft-cell-ask-float','ft-fab');
      this.launcherActions.hidden=!this.launcherOpen;this.selectNode.hidden=false;
      if(this.launcherOpen){this.askButton.setAttribute('aria-label','Close FlowType actions');this.askButton.title='Close FlowType actions';}
      else{this.askButton.setAttribute('aria-label','Open FlowType actions');this.askButton.title='Open FlowType actions';}
      this.node.hidden=false;this.selectBar.hidden=true;
      return;
    }
    this.closeLauncher();
    if(this.selecting)this.setSelecting(false,true);
    this.selectBar.hidden=true;this.selectNode.hidden=true;this.launcherActions.hidden=true;
    // Desktop: use JupyterLab's native cell-toolbar item and button components.
    this.node.className='lm-Widget jp-CommandToolbarButton jp-Toolbar-item ft ft-cell-ask-home';
    if(this.toolbarButton.parentElement!==this.node)this.node.replaceChildren(this.toolbarButton);
    const toolbar=cell.node.querySelector<HTMLElement>('.jp-cell-toolbar');
    if(toolbar){this.rail.parentElement?.classList.remove('ft-entry-cell');this.rail.remove();this.attach(toolbar,true);}
    else {this.mountRail(cell.node);this.attach(this.rail,false);if(this.node.parentElement!==this.rail)this.rail.append(this.node);}
    this.rail.classList.remove('ft-launcherbar-touch');
    this.askButton.classList.remove('ft-cell-ask-float','ft-fab');
    this.toolbarButton.title='Ask FlowType about this cell';this.toolbarButton.setAttribute('aria-label','Ask FlowType Notebook about this cell');
    this.node.hidden=false;
  }
  private mountRail(cell:HTMLElement):void{if(this.rail.parentElement!==cell){this.rail.parentElement?.classList.remove('ft-entry-cell');cell.append(this.rail);}cell.classList.add('ft-entry-cell');}
  dispose():void{
    if(this.isDisposed)return;this.isDisposed=true;
    this.tracker.currentChanged.disconnect(this.watch);
    this.tracker.widgetAdded.disconnect(this.onWidgetAdded);
    this.tracker.activeCellChanged.disconnect(this.onActiveCell);
    this.tracker.selectionChanged.disconnect(this.schedule);
    for(const timer of this.retryTimers)window.clearTimeout(timer);this.retryTimers=[];
    this.panelCleanup?.();this.panelCleanup=undefined;
    window.removeEventListener('scroll',this.schedule,true);window.removeEventListener('resize',this.schedule);
    if(this.selecting)this.panel?.content.node.classList.remove('ft-mobile-selecting');
    for(const mark of this.panel?.content.node.querySelectorAll('.ft-cell-select-mark')??[])mark.remove();
    if(this.frame)cancelAnimationFrame(this.frame);
    this.closeLauncher();
    this.cellObserver.disconnect();this.sizeObserver.disconnect();this.rail.parentElement?.classList.remove('ft-entry-cell');this.rail.remove();
    window.removeEventListener('focus',this.schedule);document.removeEventListener('visibilitychange',this.schedule);
    this.node.remove();this.selectNode.remove();this.selectBar.remove();
  }
}
