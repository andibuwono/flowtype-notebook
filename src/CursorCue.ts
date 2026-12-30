import type { CodeEditor } from '@jupyterlab/codeeditor';
import {COMPACT} from './Compact';
import {keyboardInset,VIEWPORT_EVENT} from './ViewportInset';
import {button,icon} from './icons/icons';
import {keycap} from './Keycap';

export type InlinePhase='idle'|'waiting'|'requesting'|'streaming'|'ready'|'empty'|'error';
export interface InlineStatus {phase:InlinePhase;editor?:CodeEditor.IEditor;message?:string;anchor?:{source:string;cursor:number}}
type Box={left:number;top:number;right:number;bottom:number};
const overlapArea=(a:Box,b:Box):number=>Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));

/** Code lines that are visible around the editor, so the cue never covers nearby source. */
function visibleCode(editor:CodeEditor.IEditor):Box[] {
  const cell=editor.host.closest<HTMLElement>('.jp-Cell'),notebook=cell?.closest<HTMLElement>('.jp-Notebook'),roots:ParentNode[]=[];
  if(cell&&notebook){
    const siblings=cell.parentElement?Array.from(cell.parentElement.children).filter(item=>item.classList.contains('jp-Cell')):[];
    const cells=siblings.includes(cell)?siblings:Array.from(notebook.querySelectorAll<HTMLElement>('.jp-Cell')),at=cells.indexOf(cell);
    for(const offset of [-1,0,1]){const item=cells[at+offset];if(item)roots.push(item);}
  }else roots.push(editor.host);
  const boxes:Box[]=[];
  for(const root of roots)for(const line of root.querySelectorAll<HTMLElement>('.cm-line')){
    const rect=line.getBoundingClientRect();if(rect.width<=0||rect.height<=0||rect.bottom<=4||rect.top>=window.innerHeight-4)continue;
    const range=document.createRange();range.selectNodeContents(line);const text=range.getBoundingClientRect();if(text.width<1)continue;
    const left=Math.max(rect.left,text.left),right=Math.min(rect.right,text.right);if(right-left<1)continue;
    boxes.push({left:left-1,top:rect.top,right:right+1,bottom:rect.bottom});
  }
  return boxes;
}

/** Viewport coordinates keep the cue outside notebook source and editor layout. */
export function cuePosition(cursor:{left:number;top:number;bottom:number},size:{width:number;height:number},viewport:{width:number;height:number},near?:{avoid:readonly Box[];right:number;lineHeight:number}):{left:number;top:number} {
  const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(value,max));
  const maxLeft=Math.max(8,viewport.width-size.width-8),maxTop=Math.max(8,viewport.height-size.height-8);
  const inlineLeft=clamp(near?.right??cursor.left+10,8,maxLeft);
  const above=cursor.top-size.height-6;
  const beside={left:inlineLeft,top:clamp(above>=8?above:cursor.bottom+6,8,maxTop)};
  if(!near?.avoid.length)return beside;
  // Prefer the free space beside the cursor line (the design preview), then below, then above.
  const candidates=[
    {left:inlineLeft,top:clamp(cursor.top-(size.height-Math.max(12,near.lineHeight))/2,8,maxTop)},
    {left:clamp(cursor.left+10,8,maxLeft),top:clamp(cursor.bottom+6,8,maxTop)},
    {left:clamp(cursor.left+10,8,maxLeft),top:clamp(above,8,maxTop)},
  ];
  let best=candidates[0],least=Infinity;
  for(const candidate of candidates){
    const box={left:candidate.left,top:candidate.top,right:candidate.left+size.width,bottom:candidate.top+size.height};
    const overlap=near.avoid.reduce((sum,item)=>sum+overlapArea(box,item),0);
    if(overlap===0)return candidate;
    if(overlap<least){least=overlap;best=candidate;}
  }
  return best;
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
    this.node.className='ft ft-cue ft-cursor-cue';this.node.hidden=true;
    this.node.setAttribute('role','status');this.node.setAttribute('aria-live','polite');
    document.body.append(this.node);
    for(const type of ['pointerdown','mousedown'])window.addEventListener(type,this.keepEditorFocus,true);
    document.addEventListener('scroll',this.reposition,true);window.addEventListener('resize',this.reposition);window.addEventListener(VIEWPORT_EVENT,this.reposition);
  }
  // JupyterLab clears its native candidate on document-level pointerdown, and a mouse press would
  // move focus out of the editor. Keep both until the button receives its click.
  private keepEditorFocus=(event:Event)=>{
    if(event.target instanceof Element&&event.target.closest('button')&&this.node.contains(event.target)){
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
    const touch=window.matchMedia(COMPACT+',(pointer:coarse)').matches;
    const dock=touch&&this.node.dataset.phase==='ready';
    if(dock){
      const host=editor.host.getBoundingClientRect();
      if(host.bottom<0||host.top>window.innerHeight){this.node.hidden=true;return;}
      this.node.hidden=false;this.node.classList.add('ft-cue-dock');
      const bottom=keyboardInset();
      this.node.style.left='';this.node.style.right='';this.node.style.top='auto';this.node.style.width='';this.node.style.bottom=`${bottom}px`;
      return;
    }
    this.node.classList.remove('ft-cue-dock');this.node.style.bottom='';this.node.style.right='';
    const cursor=editor.getCoordinateForPosition(editor.getCursorPosition()),host=editor.host.getBoundingClientRect();
    if(editor.host.classList.contains('jp-mod-completer-active') || !cursor || cursor.bottom<Math.max(host.top,0) || cursor.top>Math.min(host.bottom,window.innerHeight)){this.node.hidden=true;return;}
    this.node.hidden=false;
    const size=this.node.getBoundingClientRect(),scope=editor.host.closest('.jp-Cell')??editor.host;
    const ghost=scope.querySelector<HTMLElement>('.jp-GhostText[data-provided-by="flowtype"],.ft-blank-line-ghost'),ghostRect=ghost?.getBoundingClientRect();
    const right=Math.max(cursor.left+10,ghostRect&&ghostRect.width>0?ghostRect.right+8:cursor.left+10);
    const point=cuePosition(cursor,size,{width:window.innerWidth,height:window.innerHeight},{avoid:visibleCode(editor),right,lineHeight:cursor.bottom-cursor.top});
    this.node.style.left=`${point.left}px`;this.node.style.top=`${point.top}px`;
  }
  private spoken(text:string):HTMLElement{const node=document.createElement('span');node.className='ft-sr-only';node.textContent=text;return node;}
  private paint(status:InlineStatus,editor:CodeEditor.IEditor):void{
    if(status.phase==='ready'){
      const touch=window.matchMedia(COMPACT+',(pointer:coarse)').matches;
      const accept=button('Accept',touch?'primary':'','accept'),dismiss=button('Dismiss','quiet');
      accept.classList.add('ft-cue-accept');dismiss.classList.add('ft-cue-dismiss');
      accept.append(keycap('alt-enter'));dismiss.append(keycap('esc'));
      accept.setAttribute('aria-keyshortcuts','Alt+Enter');dismiss.setAttribute('aria-keyshortcuts','Escape');
      accept.onclick=()=>void this.accept(editor);dismiss.onclick=()=>this.dismiss(editor);
      this.node.replaceChildren(this.spoken('Suggestion ready.'),accept,dismiss);
    }else if(status.phase==='empty')this.node.replaceChildren('No suggestion');
    else if(status.phase==='error')this.node.replaceChildren(icon('error'),status.message??'Suggestions stopped. Check Settings.');
    else{
      const dot=document.createElement('span'),label=document.createElement('span');dot.className='ft-dot busy';label.className='ft-cue-label';label.textContent=status.phase==='waiting'?'Waiting':'Suggesting…';
      this.node.replaceChildren(dot,label);
    }
  }
  update=(status:InlineStatus):void=>{
    this.hide();
    if(status.phase==='idle' || !status.editor)return;
    const editor=status.editor;this.editor=editor;
    this.paint(status,editor);
    this.node.dataset.phase=status.phase;this.node.hidden=false;
    const {source,cursor}=status.anchor??{source:editor.model.sharedModel.getSource(),cursor:editor.getOffsetAt(editor.getCursorPosition())};
    this.anchor={editor,source,cursor};
    if(!this.atAnchor(editor)){this.hide();return;}
    const changed=()=>{if(!this.atAnchor(editor)){this.hide();queueMicrotask(()=>{if(!this.anchor)this.dismiss(editor);});}};
    const blur=()=>queueMicrotask(()=>{if(!editor.hasFocus())this.hide();});
    editor.model.sharedModel.changed.connect(changed);editor.model.selections.changed.connect(changed);editor.host.addEventListener('focusout',blur);
    const visibility=new MutationObserver(this.reposition);visibility.observe(editor.host,{attributes:true,attributeFilter:['class']});
    this.cleanup=()=>{visibility.disconnect();editor.model.sharedModel.changed.disconnect(changed);editor.model.selections.changed.disconnect(changed);editor.host.removeEventListener('focusout',blur);};
    if(status.phase==='empty'||status.phase==='error')this.timer=setTimeout(()=>this.hide(),status.phase==='empty'?1800:6000);
    this.node.hidden=true;this.reposition();
  };
  hide():void{this.anchor=undefined;this.cleanup?.();this.cleanup=undefined;clearTimeout(this.timer);this.timer=undefined;this.node.hidden=true;this.editor=undefined;}
  dispose():void{for(const type of ['pointerdown','mousedown'])window.removeEventListener(type,this.keepEditorFocus,true);this.hide();cancelAnimationFrame(this.frame);document.removeEventListener('scroll',this.reposition,true);window.removeEventListener('resize',this.reposition);window.removeEventListener(VIEWPORT_EVENT,this.reposition);window.visualViewport?.removeEventListener('resize',this.reposition);window.visualViewport?.removeEventListener('scroll',this.reposition);this.node.remove();}
}
