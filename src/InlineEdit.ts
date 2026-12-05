import { alignToInput, inputBounds } from './CellGeometry';
import type { Cell } from '@jupyterlab/cells';
import type { CodeEditor } from '@jupyterlab/codeeditor';
import type { IEditorLanguage, IEditorLanguageRegistry } from '@jupyterlab/codemirror';
import type { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import {safeMarkdown} from './SafeMarkdown';
import type { IRenderMimeRegistry } from '@jupyterlab/rendermime';
import { closeIcon } from '@jupyterlab/ui-components';
import { lineDiff } from './diff';
import { keycap } from './Keycap';

const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''):HTMLElementTagNameMap[K]=>{const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node as HTMLElementTagNameMap[K];};

/** Automatic multiline edit preview. Alt+Enter accepts; Esc rejects; Tab is never captured. */
export class InlineEdit {
  private node=el('section','','ft-inline-edit');private header=el('div','','ft-inline-edit-header');private title=el('strong','FlowType Notebook · Proposed edit');private count=el('span','','ft-inline-edit-count');private status=el('p','','ft-inline-edit-status');private body=el('div','','ft-inline-edit-diff');private footer=el('div','','ft-inline-edit-footer');
  private cancelButton=el('button','','jp-mod-styled');private acceptButton=el('button','','jp-mod-styled jp-mod-accept');
  private panel?:NotebookPanel;private cell?:Cell;private editor?:CodeEditor.IEditor;private before='';private after='';private cleanup?:()=>void;private frame=0;private selection="";private applying=false;private disposed=false;
  private cellType:'code'|'markdown'='code';private mimeType='text/x-python';private renderToken=0;
  constructor(private tracker:INotebookTracker,private suspend:(value:boolean)=>void,private languages:IEditorLanguageRegistry,private mime:IRenderMimeRegistry){
    this.node.hidden=true;this.node.setAttribute('role','dialog');this.node.setAttribute('aria-label','Proposed FlowType Notebook edit');
    const close=el('button','','ft-inline-edit-close');close.type='button';close.setAttribute('aria-label','Cancel proposed edit');close.append(closeIcon.element({height:'16px',width:'16px'}));close.addEventListener('click',()=>this.cancel(true));
    this.header.append(this.title,this.count,close);
    this.cancelButton.type='button';this.acceptButton.type='button';
    this.cancelButton.append(document.createTextNode('Cancel '),keycap('esc','ft-inline-edit-key'));
    this.acceptButton.append(document.createTextNode('Accept '),keycap('alt-enter','ft-inline-edit-key'));
    this.cancelButton.addEventListener('click',()=>this.cancel(true));this.acceptButton.addEventListener('click',()=>this.accept());
    this.footer.append(this.cancelButton,this.acceptButton);
    this.node.append(this.header,this.status,this.body,this.footer);document.body.append(this.node);
    document.addEventListener('keydown',this.keydown,true);
    document.addEventListener('pointerdown',this.outside,true);
    window.addEventListener('resize',this.reposition);window.addEventListener('scroll',this.reposition,true);
  }
  private outside=(event:PointerEvent):void=>{
    if(this.node.hidden||this.node.contains(event.target as Node))return;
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
    if(window.innerWidth<=700){
      if(this.node.parentElement!==anchor){
        const input=anchor.querySelector(':scope > .jp-Cell-inputWrapper');
        if(input)input.after(this.node);else anchor.append(this.node);
      }
      this.node.style.cssText='';alignToInput(anchor,this.node);return;
    }
    if(this.node.parentElement!==document.body){document.body.append(this.node);this.node.style.marginInline='0';this.node.style.marginLeft='0';this.node.style.marginRight='0';}
    const touch=window.matchMedia('(pointer:coarse)').matches;
    const height=Math.min(420,this.node.getBoundingClientRect().height||220);
    let top=rect.bottom+margin;
    if(top+height>window.innerHeight-(touch?36:margin))top=Math.max(margin,rect.top-height-margin);
    this.node.style.left=`${Math.max(margin,Math.min(rect.left,window.innerWidth-width-margin))}px`;
    this.node.style.top=`${top}px`;this.node.style.width=`${width}px`;this.node.style.right='auto';this.node.style.bottom='auto';this.node.style.maxHeight='min(58vh,520px)';
  }
  private reposition=():void=>{if(this.frame||this.node.hidden)return;this.frame=requestAnimationFrame(()=>{this.frame=0;this.position();});};
  private async render(before:string,after:string):Promise<void>{
    const token=++this.renderToken;
    const changes=lineDiff(before,after),rows=changes;let additions=0,removals=0;
    const fragment=document.createDocumentFragment();
    const markdown=this.cellType==='markdown';
    const language=markdown?null:this.languages.findByMIME(this.mimeType);
    for(const row of rows){
      if(token!==this.renderToken||this.disposed)return;
      if(row.kind==='add')additions++;if(row.kind==='remove')removals++;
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
    this.count.textContent=`+${additions} −${removals} lines`;this.status.hidden=true;this.position();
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
    this.node.hidden=false;this.count.textContent='';this.body.replaceChildren();this.title.textContent='FlowType Notebook · Proposed edit';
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
    this.node.hidden=true;if(this.node.parentElement!==document.body){document.body.append(this.node);this.node.style.marginInline='0';this.node.style.marginLeft='0';this.node.style.marginRight='0';}this.body.replaceChildren();this.status.hidden=true;this.acceptButton.disabled=true;
    this.suspend(false);this.after='';const editor=this.editor;this.panel=undefined;this.cell=undefined;this.editor=undefined;
    if(focus)editor?.focus();
  }
  dispose():void{
    if(this.disposed)return;this.disposed=true;this.reset(false);
    document.removeEventListener('keydown',this.keydown,true);document.removeEventListener('pointerdown',this.outside,true);window.removeEventListener('resize',this.reposition);window.removeEventListener('scroll',this.reposition,true);
    if(this.frame)cancelAnimationFrame(this.frame);this.node.remove();
  }
}
