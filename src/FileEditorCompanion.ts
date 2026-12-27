import type {IEditorTracker} from '@jupyterlab/fileeditor';
import type {IRenderMimeRegistry} from '@jupyterlab/rendermime';
import type {CodeMirrorEditor} from '@jupyterlab/codemirror';
import type {CodeEditor} from '@jupyterlab/codeeditor';
import {EditorView} from '@codemirror/view';
import type {Settings} from './config';
import type {CompletionProvider} from './providers/types';
import {ProviderError} from './providers/types';
import {BlankLineGhost} from './BlankLineGhost';
import {CursorCue} from './CursorCue';
import {acceptsFlowType} from './CompletionKeyboard';
import {blankLineRange} from './completion/AutomaticTrigger';
import {notebookCompletionRequest} from './completion/NotebookCompletionRequest';
import {inlineCandidate} from './inline';
import {pythonSuiteAt,urlFieldValues} from './completion/InlineQuality';

export type FileWidget=NonNullable<IEditorTracker['currentWidget']>;
export function fileType(path:string){
  if(/\.(py|sh)$/i.test(path))return 'code';
  if(/\.(md|markdown|txt)$/i.test(path))return 'markdown';
}

/** File widgets have no cells, kernel context or notebook transaction model. */
export class FileEditorCompanion {
  readonly settingsChanges=new EventTarget();
  private ghost=new BlankLineGhost();
  private cue=new CursorCue(editor=>this.accept(editor),()=>this.reset());
  private timer?:ReturnType<typeof setTimeout>;
  private request?:AbortController;
  private ask?:AbortController;
  private tracked=new WeakSet<FileWidget>();
  constructor(tracker:IEditorTracker,private active:()=>FileWidget|undefined,private settings:()=>Settings,
    private enabled:()=>boolean,private provider:(inline:boolean)=>CompletionProvider,private openSettings:(tab?:'connection'|'privacy')=>Promise<unknown>,private openHistory:()=>Promise<unknown>,private mime?:IRenderMimeRegistry){
    tracker.widgetAdded.connect((_sender,widget)=>void this.attach(widget));
    tracker.forEach(widget=>void this.attach(widget));
  }
  get current(){
    const w=this.active();
    return w&&!w.isDisposed&&w.context.isReady&&fileType(w.context.path)&&!w.context.model.readOnly?w:undefined;
  }
  reset():void{
    clearTimeout(this.timer);this.timer=undefined;
    this.request?.abort();this.request=undefined;this.cue.hide();this.ghost.clear();
  }
  invalidate():void{this.reset();this.ask?.abort();}
  dispose():void{this.invalidate();this.cue.dispose();}
  private accept(editor:CodeEditor.IEditor){
    if(this.current?.content.editor!==editor||editor.host.classList.contains('jp-mod-completer-active'))return false;
    if(!this.ghost.active(editor))return false;
    const shared=editor.model.sharedModel as typeof editor.model.sharedModel & {undoManager?:{stopCapturing():void}};
    shared.undoManager?.stopCapturing();
    const ok=this.ghost.accept(editor);
    shared.undoManager?.stopCapturing();
    if(ok)this.reset();
    return ok;
  }
  private async attach(widget:FileWidget){
    if(this.tracked.has(widget))return;
    this.tracked.add(widget);
    await widget.content.ready;
    if(widget.isDisposed)return;
    const editor=widget.content.editor as CodeMirrorEditor;
    editor.injectExtension(EditorView.updateListener.of(update=>{
      if(!(update.docChanged||update.selectionSet)||this.active()!==widget)return;
      this.reset();
      const typing=update.transactions.some(tr=>(tr.isUserEvent('input')||tr.isUserEvent('delete'))&&!tr.isUserEvent('input.complete'));
      if(!typing||!this.current||!update.view.hasFocus||!this.enabled()||!this.settings().enabled||this.ask)return;
      this.timer=setTimeout(()=>void this.complete(widget,editor),this.settings().delay);
    }));
    const key=(event:KeyboardEvent)=>{
      if(this.current!==widget||editor.host.classList.contains('jp-mod-completer-active'))return;
      const handled=acceptsFlowType(event)?this.accept(editor):event.key==='Escape'&&this.ghost.active(editor);
      if(handled){event.preventDefault();event.stopImmediatePropagation();this.reset();}
      else if(event.key==='Escape')this.reset();
    };
    const blur=()=>{if(this.active()===widget)this.reset();};
    editor.host.addEventListener('keydown',key,true);editor.host.addEventListener('focusout',blur);
    widget.context.pathChanged.connect(()=>{if(this.active()===widget)this.invalidate();});
    widget.disposed.connect(()=>{editor.host.removeEventListener('keydown',key,true);editor.host.removeEventListener('focusout',blur);});
  }
  private async complete(widget:FileWidget,editor:CodeMirrorEditor){
    const view=editor.editor,doc=view.state.doc,pos=view.state.selection.main.head,path=widget.context.path,type=fileType(path);
    if(this.current!==widget||!type||!editor.hasFocus()||view.composing||view.state.readOnly||view.state.selection.ranges.length!==1||!view.state.selection.main.empty||editor.host.classList.contains('jp-mod-completer-active')||this.ask)return;
    const settings=this.settings(),source=doc.toString();
    if(!source.trim()||source.trim().length<settings.minimumCharacters)return;
    const range=blankLineRange(source,pos),from=range?.from??pos,to=range?.to??pos;
    const indent=range?source.slice(from,pos):undefined;
    const input=range?source.slice(0,from)+source.slice(to):source;
    const abort=new AbortController();this.request=abort;
    const valid=()=>this.current===widget&&path===widget.context.path&&editor.hasFocus()&&view.state.doc===doc&&view.state.selection.ranges.length===1&&view.state.selection.main.empty&&view.state.selection.main.head===pos&&!abort.signal.aborted;
    const timeout=setTimeout(()=>abort.abort(),60000);
    try{
      const provider=this.provider(true),mime=/\.sh$/i.test(path)?'text/x-sh':editor.model.mimeType;
      const request=notebookCompletionRequest({source:input,cursor:from,type,mime,surface:'file',blankLine:!!range,indent,before:settings.before,after:settings.after,maxTokens:settings.maxTokens,minimumOutputTokens:provider.minimumOutputTokens});
      const candidate={source:input,cursor:from,type,mime,prefix:request.prefix,suffix:request.suffix??'',raw:'',indent,suite:pythonSuiteAt(input,from,type,mime),urls:urlFieldValues(type,request.prefix,request.suffix??'',()=>[])};
      if(candidate.urls?.size===0)return;
      this.cue.update({phase:'requesting',editor});
      let last=0;
      const paint=(final:boolean)=>{
        const text=inlineCandidate(candidate,final);
        if(!valid())return;
        this.ghost.paint(editor,text,from,valid,to);
        if(final)this.cue.update({phase:text?'ready':'empty',editor});
      };
      for await(const chunk of provider.complete({...request,signal:abort.signal})){
        if(!valid())return;
        candidate.raw+=chunk;
        if(candidate.raw.length>128000){this.reset();return;}
        if(performance.now()-last>=45){last=performance.now();paint(false);}
      }
      if(valid())paint(true);
    }catch(error){
      if(valid())this.cue.update({phase:'error',editor,message:error instanceof ProviderError?error.message:'Could not get a suggestion. Check the connection in Settings.'});
    }finally{
      clearTimeout(timeout);
      if(this.request===abort&&abort.signal.aborted)this.reset();
    }
  }
  async openAsk(){
    const widget=this.current;if(!widget||this.ask)return;
    this.reset();
    const abort=new AbortController();this.ask=abort;
    try{
      const {askFile}=await import('./FileEditorAsk');
      if(!abort.signal.aborted)await askFile(widget,()=>this.current===widget,this.settings,()=>this.provider(false),abort.signal,this.settingsChanges,this.openSettings,this.openHistory,this.mime);
    }finally{if(this.ask===abort)this.ask=undefined;}
  }
}
