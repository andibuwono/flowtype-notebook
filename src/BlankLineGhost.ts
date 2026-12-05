import {StateEffect,StateField} from '@codemirror/state';
import {Decoration,EditorView,WidgetType} from '@codemirror/view';
import type {CodeMirrorEditor} from '@jupyterlab/codemirror';
import type {CodeEditor} from '@jupyterlab/codeeditor';

const show=StateEffect.define<{from:number;to:number;text:string}|null>();
class Ghost extends WidgetType {
  constructor(readonly text:string){super();}
  toDOM():HTMLElement{
    const span=document.createElement('span');
    span.className='ft-blank-line-ghost';
    span.textContent=this.text;
    span.setAttribute('aria-hidden','true');
    return span;
  }
}
const field=StateField.define({
  create:()=>Decoration.none,
  update(value,tr){
    if(tr.docChanged||tr.selection)return Decoration.none;
    for(const effect of tr.effects)if(effect.is(show)){
      const item=effect.value;
      if(!item)return Decoration.none;
      const widget=new Ghost(item.text);
      const decoration=item.from===item.to?Decoration.widget({widget,side:1}):Decoration.replace({widget});
      return Decoration.set([decoration.range(item.from,item.to)]);
    }
    return value;
  },
  provide:f=>EditorView.decorations.from(f)
});

/** The shared invoke command fans out to other providers. This decoration serves only
 * the indented-line gap in JupyterLab's automatic provider dispatch. */
export class BlankLineGhost {
  private blur=()=>this.clear();
  private candidate?:{editor:CodeEditor.IEditor;view:EditorView;text:string;from:number;to:number;valid:()=>boolean};
  paint(editor:CodeEditor.IEditor,text:string,from:number,valid:()=>boolean,to=from):void{
    const view=(editor as CodeMirrorEditor).editor;
    if(!valid()||!text){this.clear();return;}
    const effects=view.state.field(field,false)?[]:[StateEffect.appendConfig.of(field)];
    view.dispatch({effects:[...effects,show.of({from,to,text})]});
    this.candidate?.editor.host.removeEventListener('focusout',this.blur);
    this.candidate={editor,view,text,from,to,valid};editor.host.addEventListener('focusout',this.blur);
  }
  active(editor:CodeEditor.IEditor):boolean{
    return this.candidate?.editor===editor && this.candidate.valid() && !!this.candidate.view.state.field(field,false)?.size;
  }
  accept(editor:CodeEditor.IEditor):boolean{
    const candidate=this.candidate;
    if(!candidate||!this.active(editor))return false;
    candidate.editor.host.removeEventListener('focusout',this.blur);this.candidate=undefined;
    candidate.view.dispatch({changes:{from:candidate.from,to:candidate.to,insert:candidate.text},selection:{anchor:candidate.from+candidate.text.length},userEvent:'input.complete'});
    return true;
  }
  clear():void{
    const old=this.candidate;old?.editor.host.removeEventListener('focusout',this.blur);this.candidate=undefined;
    if(old?.view.state.field(field,false)?.size)queueMicrotask(()=>{
      if(!this.candidate&&old.view.dom.isConnected)old.view.dispatch({effects:show.of(null)});
    });
  }
}
