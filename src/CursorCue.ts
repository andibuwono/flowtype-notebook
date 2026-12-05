import type { CodeEditor } from '@jupyterlab/codeeditor';
import { keycap } from './Keycap';

export type InlinePhase='idle'|'waiting'|'requesting'|'streaming'|'ready'|'empty'|'error';
export interface InlineStatus {phase:InlinePhase;editor?:CodeEditor.IEditor;message?:string;anchor?:{source:string;cursor:number}}

/** Viewport coordinates keep the cue outside notebook source and editor layout. */
export function cuePosition(cursor:{left:number;top:number;bottom:number},size:{width:number;height:number},viewport:{width:number;height:number}):{left:number;top:number} {
  const left=Math.max(8,Math.min(cursor.left+10,viewport.width-size.width-8));
  const above=cursor.top-size.height-6;
  return {left,top:Math.max(8,Math.min(above>=8?above:cursor.bottom+6,viewport.height-size.height-8))};
}

export class CursorCue {
  private node=document.createElement('div');
  private editor?:CodeEditor.IEditor;
  private cleanup?:()=>void;
  private frame=0;
  private timer?:ReturnType<typeof setTimeout>;
  private anchor?:{editor:CodeEditor.IEditor;source:string;cursor:number};
  atAnchor(editor:CodeEditor.IEditor):boolean {
    const a=this.anchor;
    return !!a&&a.editor===editor&&editor.getSelections().length===1&&editor.model.sharedModel.getSource()===a.source&&
      editor.getOffsetAt(editor.getSelection().start)===a.cursor&&editor.getOffsetAt(editor.getSelection().end)===a.cursor;
  }
  constructor(private accept:(editor:CodeEditor.IEditor)=>boolean,private dismiss:(editor:CodeEditor.IEditor)=>void){
    this.node.className='ft-cursor-cue';this.node.hidden=true;
    this.node.setAttribute('role','status');this.node.setAttribute('aria-live','polite');
    document.body.append(this.node);
    window.addEventListener('pointerdown',this.keepEditorFocus,true);
    document.addEventListener('scroll',this.reposition,true);window.addEventListener('resize',this.reposition);
  }
  // JupyterLab clears its native candidate on document-level pointerdown.
  // Keep it live until a touch control receives its click.
  private keepEditorFocus=(event:PointerEvent)=>{
    if(event.target instanceof HTMLButtonElement&&this.node.contains(event.target)){
      event.preventDefault();event.stopPropagation();
    }
  };
  private reposition=()=>{
    if(this.frame || !this.editor)return;
    this.frame=requestAnimationFrame(()=>{this.frame=0;this.position();});
  };
  private position():void {
    const editor=this.editor;
    if(!editor || !editor.hasFocus() || !editor.host.isConnected){this.hide();return;}
    const cursor=editor.getCoordinateForPosition(editor.getCursorPosition()),host=editor.host.getBoundingClientRect();
    if(editor.host.classList.contains('jp-mod-completer-active') || !cursor || cursor.bottom<Math.max(host.top,0) || cursor.top>Math.min(host.bottom,window.innerHeight)){this.node.hidden=true;return;}
    this.node.hidden=false;
    const point=cuePosition(cursor,this.node.getBoundingClientRect(),{width:window.innerWidth,height:window.innerHeight});
    this.node.style.left=`${point.left}px`;this.node.style.top=`${point.top}px`;
  }
  private readyHint():HTMLElement{
    const hint=document.createElement('span');hint.className='ft-cue-hint';
    const screen=document.createElement('span');screen.className='ft-sr-only';screen.textContent='Suggestion ready. Alt+Enter accepts. Escape cancels.';
    hint.append(screen,keycap('alt-enter','ft-cue-key'),document.createTextNode('accept'),keycap('esc','ft-cue-key'),document.createTextNode('cancel'));
    return hint;
  }
  update=(status:InlineStatus):void=>{
    this.hide();
    if(status.phase==='idle' || !status.editor)return;
    const editor=status.editor;this.editor=editor;
    const labels:Record<Exclude<InlinePhase,'idle'>,string>={waiting:'Waiting…',requesting:'Suggesting…',streaming:'Suggesting…',ready:'Suggestion ready',empty:'No suggestion',error:status.message ?? 'Check FlowType Notebook settings'};
    const coarse=window.matchMedia('(pointer:coarse)').matches;
    if(status.phase==='ready'){
      if(coarse){
        this.node.replaceChildren();
        for(const label of ['Accept','Dismiss']){
          const button=document.createElement('button');button.type='button';button.textContent=label;
          button.onclick=()=>{if(label==='Accept')this.accept(editor);else this.dismiss(editor);};
          this.node.append(button);
        }
      }else this.node.replaceChildren(this.readyHint());
    }else this.node.replaceChildren(document.createTextNode(`FlowType Notebook · ${labels[status.phase]}`));
    this.node.dataset.phase=status.phase;this.node.hidden=false;
    const {source,cursor}=status.anchor??{source:editor.model.sharedModel.getSource(),cursor:editor.getOffsetAt(editor.getCursorPosition())};
    this.anchor={editor,source,cursor};
    if(!this.atAnchor(editor)){this.hide();return;}
    const changed=()=>{if(!this.atAnchor(editor)){this.hide();queueMicrotask(()=>{if(!this.anchor)this.dismiss(editor);});}};
    const blur=()=>queueMicrotask(()=>{if(!editor.hasFocus())this.hide();});
    editor.model.sharedModel.changed.connect(changed);editor.model.selections.changed.connect(changed);editor.host.addEventListener('focusout',blur);
    const visibility=new MutationObserver(this.reposition);visibility.observe(editor.host,{attributes:true,attributeFilter:['class']});
    this.cleanup=()=>{visibility.disconnect();editor.model.sharedModel.changed.disconnect(changed);editor.model.selections.changed.disconnect(changed);editor.host.removeEventListener('focusout',blur);};
    if(status.phase==='empty' || status.phase==='error')this.timer=setTimeout(()=>this.hide(),4000);
    this.node.hidden=true;this.reposition();
  };
  hide():void{this.anchor=undefined;this.cleanup?.();this.cleanup=undefined;clearTimeout(this.timer);this.timer=undefined;this.node.hidden=true;this.editor=undefined;}
  dispose():void{window.removeEventListener('pointerdown',this.keepEditorFocus,true);this.hide();cancelAnimationFrame(this.frame);document.removeEventListener('scroll',this.reposition,true);window.removeEventListener('resize',this.reposition);this.node.remove();}
}
