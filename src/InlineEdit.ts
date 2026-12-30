import { alignToInput, inputBounds } from './CellGeometry';
import type { Cell } from '@jupyterlab/cells';
import type { CodeEditor } from '@jupyterlab/codeeditor';
import type { IEditorLanguage, IEditorLanguageRegistry } from '@jupyterlab/codemirror';
import type { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import {safeMarkdown} from './SafeMarkdown';
import type { IRenderMimeRegistry } from '@jupyterlab/rendermime';
import {counts} from './CellStrip';
import {lineCounts,lineDiff} from './diff';
import {COMPACT} from './Compact';
import {keyboardInset,VIEWPORT_EVENT} from './ViewportInset';
import {button,iconButton} from './icons/icons';
import { keycap } from './Keycap';

const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''):HTMLElementTagNameMap[K]=>{const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node as HTMLElementTagNameMap[K];};

/** Automatic multiline edit preview. Alt+Enter accepts; Esc rejects; Tab is never captured. */
export class InlineEdit {
  private node=el('section','','ft ft-panel ft-inline-edit');private header=el('div','','ft-head');private count=el('span');private body=el('div','','ft-inline-edit-diff');private footer=el('div','','ft ft-foot ft-inline-edit-foot');
  private cancelButton=button('Dismiss','quiet');private acceptButton=button('Accept','primary','accept');
  private panel?:NotebookPanel;private cell?:Cell;private editor?:CodeEditor.IEditor;private before='';private after='';private cleanup?:()=>void;private frame=0;private selection="";private applying=false;private disposed=false;
  private cellType:'code'|'markdown'='code';private mimeType='text/x-python';private renderToken=0;
  constructor(private tracker:INotebookTracker,private suspend:(value:boolean)=>void,private languages:IEditorLanguageRegistry,private mime:IRenderMimeRegistry){
    this.node.hidden=true;this.node.setAttribute('role','dialog');this.node.setAttribute('aria-label','Suggested change');
    const close=iconButton('Dismiss','dismiss');close.addEventListener('click',()=>this.cancel(true));
    this.header.append(el('span','Suggested change','ft-strong'),this.count,el('span','','ft-grow'),close);
    this.cancelButton.append(keycap('esc'));this.acceptButton.append(keycap('alt-enter'));
    this.cancelButton.addEventListener('click',()=>this.cancel(true));this.acceptButton.addEventListener('click',()=>this.accept());
    this.footer.append(this.cancelButton,this.acceptButton);
    this.node.append(this.header,this.body,this.footer);document.body.append(this.node);
    document.addEventListener('keydown',this.keydown,true);
    document.addEventListener('pointerdown',this.outside,true);
    window.addEventListener('resize',this.reposition);window.addEventListener(VIEWPORT_EVENT,this.reposition);window.addEventListener('scroll',this.reposition,true);window.visualViewport?.addEventListener('resize',this.reposition);window.visualViewport?.addEventListener('scroll',this.reposition);
  }
  private outside=(event:PointerEvent):void=>{
    if(this.node.hidden||this.node.contains(event.target as Node)||this.footer.contains(event.target as Node))return;
    this.cancel(false);
  };
  private keydown=(event:KeyboardEvent):void=>{
    if(this.node.hidden)return;
    if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();this.cancel(true);}
    else if(event.altKey&&event.key==='Enter'){event.preventDefault();event.stopImmediatePropagation();this.accept();}
  };
  private listen():void{
    this.cleanup?.();
    const cell=this.cell,panel=this.panel;
    if(!cell||!panel)return;
    const changed=()=>{if(!this.applying&&cell.model.sharedModel.getSource()!==this.before)this.cancel(false);};
    const active=()=>{if(panel.content.activeCell!==cell)this.cancel(false);};
    const editor=this.editor!;const moved=()=>{if(JSON.stringify(editor.getSelections())!==this.selection)this.cancel(false);};
    editor.model.selections.changed.connect(moved);cell.model.sharedModel.changed.connect(changed);panel.content.activeCellChanged.connect(active);
    this.cleanup=()=>{editor.model.selections.changed.disconnect(moved);cell.model.sharedModel.changed.disconnect(changed);panel.content.activeCellChanged.disconnect(active);};
  }
  private position():void{
    if(this.node.hidden)return;
    const anchor=this.cell?.node;if(!anchor?.isConnected)return;
    const rect=inputBounds(anchor)??anchor.getBoundingClientRect(),margin=8,width=Math.min(rect.width,window.innerWidth-margin*2);
    const touch=window.matchMedia(COMPACT+',(pointer:coarse)').matches;
    if(window.innerWidth<=700||touch){
      if(this.node.parentElement!==anchor){
        const input=anchor.querySelector(':scope > .jp-Cell-inputWrapper');
        if(input)input.after(this.node);else anchor.append(this.node);
      }
      this.node.classList.add('ft-inline-edit-touch');
      if(this.footer.parentElement!==document.body){document.body.append(this.footer);this.footer.classList.add('ft-inline-dock');}
      this.node.style.cssText='';alignToInput(anchor,this.node);
      const bottom=keyboardInset();
      this.footer.style.setProperty('--ft-dock-bottom',`${bottom}px`);
      this.footer.hidden=this.node.hidden;
      return;
    }
    this.node.classList.remove('ft-inline-edit-touch');
    if(this.footer.parentElement!==this.node){this.node.append(this.footer);this.footer.classList.remove('ft-inline-dock');}
    this.footer.style.removeProperty('--ft-dock-bottom');this.footer.hidden=false;
    if(this.node.parentElement!==document.body){document.body.append(this.node);this.node.style.marginInline='0';this.node.style.marginLeft='0';this.node.style.marginRight='0';}
    // Keep the preview beside the cell, never over it: pick the larger free side and fit inside that space.
    const chrome=this.header.getBoundingClientRect().height+this.footer.getBoundingClientRect().height;
    const natural=Math.max(120,chrome+Math.max(this.body.scrollHeight,this.body.getBoundingClientRect().height));
    const desired=Math.min(natural,520,Math.max(120,window.innerHeight*0.58));
    const below=Math.max(0,window.innerHeight-margin-(rect.bottom+margin)),above=Math.max(0,rect.top-margin-margin);
    const minimum=Math.min(desired,160),placeBelow=below>=minimum||(above<minimum&&below>=above);
    const height=Math.max(1,Math.min(desired,placeBelow?below:above));
    const top=placeBelow?rect.bottom+margin:rect.top-margin-height;
    this.node.style.left=`${Math.max(margin,Math.min(rect.left,window.innerWidth-width-margin))}px`;
    this.node.style.top=`${Math.max(margin,Math.min(top,window.innerHeight-margin-height))}px`;
    this.node.style.width=`${width}px`;this.node.style.right='auto';this.node.style.bottom='auto';
    this.node.style.maxHeight=`${height}px`;
  }
  private revealAboveDock():void{
    if(this.node.hidden||!this.node.classList.contains('ft-inline-edit-touch'))return;
    const dock=this.footer.getBoundingClientRect().height||61,limit=window.innerHeight-dock-8;
    const rect=this.node.getBoundingClientRect();if(rect.bottom<=limit)return;
    const by=rect.bottom-limit;
    let scroller:HTMLElement|null=null;
    for(let item=this.node.parentElement;item&&item!==document.body;item=item.parentElement){
      const style=getComputedStyle(item);if(/(auto|scroll)/.test(style.overflowY)&&item.scrollHeight>item.clientHeight){scroller=item;break;}
    }
    if(scroller)scroller.scrollTop+=by;else window.scrollBy(0,by);
  }
  private reposition=():void=>{if(this.frame||this.node.hidden)return;this.frame=requestAnimationFrame(()=>{this.frame=0;this.position();});};
  private async render(before:string,after:string):Promise<void>{
    const token=++this.renderToken;
    const rows=lineDiff(before,after),{added,removed}=lineCounts(rows);
    const fragment=document.createDocumentFragment();
    const markdown=this.cellType==='markdown';
    const language=markdown?null:this.languages.findByMIME(this.mimeType);
    for(const row of rows){
      if(token!==this.renderToken||this.disposed)return;
      const line=el('div','','ft-inline-edit-row ft-inline-edit-'+row.kind);
      line.append(el('span',row.kind==='add'?'+':row.kind==='remove'?'−':' ','ft-inline-edit-sign'));
      if(markdown){
        const target=el('div','','ft-inline-edit-md');
        await this.renderMarkdown(row.text||' ',target);
        line.append(target);
      } else {
        const target=el('span','','ft-inline-edit-code');
        await this.renderCode(row.text||'',language,target);
        line.append(target);
      }
      fragment.append(line);
    }
    if(token!==this.renderToken||this.disposed)return;
    this.body.replaceChildren(fragment);
    this.count.replaceChildren(counts(added,removed));this.position();
    requestAnimationFrame(()=>this.revealAboveDock());
  }
  private async renderCode(text:string,language:IEditorLanguage|null,target:HTMLElement):Promise<void>{
    if(!text){target.textContent=' ';return;}
    try{await this.languages.highlight(text,language,target);}
    catch{target.textContent=text;}
  }
  private async renderMarkdown(text:string,target:HTMLElement):Promise<void>{
    if(!text){target.textContent=' ';return;}
    const view=safeMarkdown(this.mime);
    try{
      await view.render(text);
      target.replaceChildren(...Array.from(view.renderer.node.childNodes).map(node=>node.cloneNode(true)));
    }catch{target.textContent=text;}
    finally{view.renderer.dispose();}
  }
  /** Present a provider result as an automatic inline diff. */
  present(cell:Cell,editor:CodeEditor.IEditor,before:string,after:string):void{
    if(this.disposed||before===after)return;
    const panel=this.tracker.currentWidget;
    if(!panel||panel.content.activeCell!==cell)return;
    this.reset(false);
    this.panel=panel;this.cell=cell;this.editor=editor;this.selection=JSON.stringify(editor.getSelections());this.before=before;this.after=after;this.suspend(true);
    this.cellType=cell.model.type==='markdown'?'markdown':'code';this.mimeType=editor.model.mimeType||'text/x-python';
    this.node.hidden=false;this.footer.hidden=false;this.count.textContent='';this.body.replaceChildren();
    void this.render(before,after);this.acceptButton.disabled=false;this.position();this.listen();
  }
  private accept():void{
    if(this.node.hidden||!this.cell||!this.after)return;
    if(this.tracker.currentWidget!==this.panel||this.panel?.content.activeCell!==this.cell||JSON.stringify(this.editor?.getSelections())!==this.selection||this.cell.model.sharedModel.getSource()!==this.before){this.cancel(true);return;}
    this.applying=true;
    try{this.cell.model.sharedModel.setSource(this.after);this.cancel(true);}finally{this.applying=false;}
  }
  cancel(focus=false):void{this.reset(focus);}
  private reset(focus:boolean):void{
    this.renderToken++;
    this.cleanup?.();this.cleanup=undefined;
    this.node.hidden=true;this.node.classList.remove('ft-inline-edit-touch');if(this.footer.parentElement!==this.node)this.node.append(this.footer);this.footer.classList.remove('ft-inline-dock');this.footer.style.removeProperty('--ft-dock-bottom');this.footer.hidden=false;if(this.node.parentElement!==document.body){document.body.append(this.node);this.node.style.marginInline='0';this.node.style.marginLeft='0';this.node.style.marginRight='0';}this.body.replaceChildren();this.acceptButton.disabled=true;
    this.suspend(false);this.after='';const editor=this.editor;this.panel=undefined;this.cell=undefined;this.editor=undefined;
    if(focus)editor?.focus();
  }
  dispose():void{
    if(this.disposed)return;this.disposed=true;this.reset(false);
    document.removeEventListener('keydown',this.keydown,true);document.removeEventListener('pointerdown',this.outside,true);window.removeEventListener('resize',this.reposition);window.removeEventListener('scroll',this.reposition,true);window.visualViewport?.removeEventListener('resize',this.reposition);window.visualViewport?.removeEventListener('scroll',this.reposition);
    if(this.frame)cancelAnimationFrame(this.frame);this.node.remove();
  }
}
