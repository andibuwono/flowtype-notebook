import {notebookCompletionRequest} from './completion/NotebookCompletionRequest';
import {fitInline,inlineSyntax,pythonSuiteAt,fitPythonSuite,fitPythonSubscript,restoreBlankIndent,urlFieldValues} from './completion/InlineQuality';
import { captureNotebookContext } from './NotebookContextCapture';
import { blankLineRange } from './completion/AutomaticTrigger';
import {AUTO_EDIT_INSTRUCTIONS,EDIT_OPEN,editableRegion,parseAutomaticSuggestion} from './completion/AutomaticEdit';
import {fencedBodyRegion} from './completion/MarkdownContext';
import type {CodeMirrorEditor} from '@jupyterlab/codemirror';
import type { CodeEditor } from '@jupyterlab/codeeditor';
import type { Cell } from '@jupyterlab/cells';
import type { InlineStatus } from './CursorCue';
import { RecentEdits } from './completion/CompletionIntent';
import type { CompletionHandler,IInlineCompletionContext,IInlineCompletionProvider,IInlineCompletionList,IInlineCompletionItem } from '@jupyterlab/completer';
import type { INotebookTracker } from '@jupyterlab/notebook';
import {ProviderError,type CompletionProvider } from './providers/types';
import type { Settings,Usage } from './config';
import { debugProviderEnabled } from './config';
import type { IDisposable } from '@lumino/disposable';

interface InlineCandidateContext {
  raw:string; type:string; suffix:string; prefix:string; source:string; cursor:number; mime:string;
  /** Whitespace the insertion replaces when the caret sits on an indented blank line. */
  indent?:string; urls?:Set<string>; suite?:ReturnType<typeof pythonSuiteAt>;
}
/** One short sentence for the cue beside the cursor and for Usage. */
const inlineProblem=(error:unknown):string=>error instanceof ProviderError?error.message:'Could not get a suggestion. Check the connection in Settings.';

export function inlineCandidate(session:InlineCandidateContext,final:boolean):string {
  const {raw,type,suffix,prefix,source,cursor,mime,urls,suite,indent}=session;
  if(urls && (!final || !urls.has(raw.trim())))return '';
  const inserted=fitInline(raw,type,suffix,final,prefix);
  const text=suite?fitPythonSuite(inserted,suite):restoreBlankIndent(inserted,source,cursor,indent,type,mime,final);
  const fitted=fitPythonSubscript(source,cursor,text,type,mime,final);
  if(!fitted)return '';
  return inlineSyntax(source,cursor,fitted,type,mime).allowed?fitted:'';
}

/** Jupyter completion offsets count Unicode code points; editors use UTF-16. */
export function editorOffset(text:string,offset:number):number {
  let index=0,count=0;
  while(index<text.length && count<offset){index+=(text.codePointAt(index) ?? 0)>0xffff?2:1;count++;}
  return index;
}
/** Return only the inserted text when `after` is a pure insertion into `before` at cursor. */
export function insertionAtCursor(before:string,after:string,cursor:number):string|undefined {
  if(after.length<before.length)return undefined;
  const prefix=before.slice(0,cursor),suffix=before.slice(cursor);
  if(!after.startsWith(prefix)||!after.endsWith(suffix))return undefined;
  return after.slice(prefix.length,after.length-suffix.length);
}
/** Kept as a public pure helper for existing callers. */
export const normalizeInline=fitInline;

export class NotebookInlineProvider implements IInlineCompletionProvider,IDisposable {
  readonly identifier='flowtype';readonly name='FlowType Notebook';
  readonly schema={type:'object' as const,default:{enabled:true,debouncerDelay:0,timeout:60000,autoFillInMiddle:true},properties:{enabled:{type:'boolean' as const,default:true},debouncerDelay:{type:'number' as const,default:0},timeout:{type:'number' as const,default:60000}}};
  isDisposed=false;private nativeEnabled=true;private suspended=false;
  private session?:{urls?:Set<string>;anchor:{source:string;cursor:number};suite?:ReturnType<typeof pythonSuiteAt>;token:string;abort:AbortController;iterator:AsyncIterator<string>;raw:string;valid:()=>boolean;type:string;suffix:string;prefix:string;cleanup:()=>void;editor:CodeEditor.IEditor;cell:Cell;source:string;cursor:number;mime:string;timedOut:boolean};
  private debugAbort?:AbortController;
  private editPreview?:(cell:Cell,editor:CodeEditor.IEditor,before:string,after:string)=>void;
  private sequence=0;
  private recent=new RecentEdits();
  private lastInput?:{cell:object;path:string;source:string;cursor:number};
  constructor(private tracker:INotebookTracker,private settings:()=>Settings,private provider:()=>CompletionProvider,private usage:Usage,private status:(value:InlineStatus)=>void=()=>{},private unavailable?:(error:unknown)=>void){}
  private announce(value:InlineStatus):void{try{this.status(value);}catch{/* A cosmetic cue must never interrupt a completion request. */}}
  get enabled():boolean{return this.nativeEnabled&&!this.isDisposed;}
  configure(value:Record<string,unknown>):void{this.nativeEnabled=value.enabled!==false;this.cancel();}
  setSuspended(value:boolean):void{this.suspended=value;if(value)this.cancel();}
  setEditPreview(handler:(cell:Cell,editor:CodeEditor.IEditor,before:string,after:string)=>void):void{this.editPreview=handler;}
  cancel():void{this.announce({phase:'idle'});this.debugAbort?.abort();this.debugAbort=undefined;const session=this.session;this.session=undefined;if(session){session.abort.abort();session.cleanup();void session.iterator.return?.().catch(()=>{});}}
  resetContext():void{this.cancel();this.recent.clear();this.lastInput=undefined;}
  dispose():void{this.isDisposed=true;this.resetContext();}
  async fetch(request:CompletionHandler.IRequest,context:IInlineCompletionContext):Promise<IInlineCompletionList> {
    const editor=this.tracker.currentWidget?.content.activeCell?.editor;
    const cursor=editorOffset(request.text,request.offset);
    const range=this.blankPreview&&editor&&!debugProviderEnabled()?blankLineRange(request.text,cursor):undefined;
    if(!range||!editor)return this.fetchAt(request,context);
    const paint=this.blankPreview!;
    const panel=this.tracker.currentWidget,cell=panel?.content.activeCell;
    const valid=()=>!!panel&&!panel.isDisposed&&this.tracker.currentWidget===panel&&panel.content.activeCell===cell&&editor.hasFocus()
      &&!editor.host.classList.contains('jp-mod-completer-active')&&editor.model.sharedModel.getSource()===request.text
      &&editor.getSelections().length===1&&editor.getOffsetAt(editor.getSelection().start)===cursor&&editor.getOffsetAt(editor.getSelection().end)===cursor;
    const result=await this.fetchAt(request,context,range);
    const item=result.items[0];
    if(!item||!valid())return {items:[]};
    paint(editor,item.insertText,range.from,valid,range.to);
    if(item.token)for await(const update of this.stream(item.token)){
      if(!valid())break;
      paint(editor,update.response.insertText,range.from,valid,range.to);
    }
    return {items:[]};
  }
  private blankPreview?: (editor:CodeEditor.IEditor,text:string,from:number,valid:()=>boolean,to:number)=>void;
  setBlankLinePreview(paint:NonNullable<NotebookInlineProvider['blankPreview']>):void{this.blankPreview=paint;}
  private async fetchAt(request:CompletionHandler.IRequest,context:IInlineCompletionContext,range?:{from:number;to:number}):Promise<IInlineCompletionList>{
    this.cancel();
    const panel=this.tracker.currentWidget,cell=panel?.content.activeCell,editor=cell?.editor,settings=this.settings();
    if(this.isDisposed || this.suspended || !this.nativeEnabled || !settings.enabled || !panel || context.widget!==panel || !cell || !editor || !['code','markdown'].includes(cell.model.type))return {items:[]};
    if(editor.host.classList?.contains('jp-mod-completer-active'))return {items:[]};
    const selection=editor.getSelection();if(editor.getOffsetAt(selection.start)!==editor.getOffsetAt(selection.end))return {items:[]};
    const source=cell.model.sharedModel.getSource(),cursor=editorOffset(source,request.offset);
    if(request.text!==source || editor.getOffsetAt(selection.start)!==cursor || source.trim().length<settings.minimumCharacters)return {items:[]};
    // During a cell-type switch the shared source can reach the new cell before
    // its CodeMirror view. Never pair that source with an older view offset.
    const view=(editor as Partial<CodeMirrorEditor>).editor;
    const documentAtRequest=view?.state.doc;
    if(view&&(view.state.doc.toString()!==source||view.state.selection.main.head!==cursor))return {items:[]};
    const previous=this.lastInput;
    if(!previous || previous.cell!==cell || previous.path!==panel.context.path)this.recent.clear();
    else if(previous.source!==source) {
      // The previous cell snapshot is capped at 8,000 characters; keep only change metadata.
      let start=0;while(start<previous.source.length && start<source.length && previous.source[start]===source[start])start++;
      let oldEnd=previous.source.length,newEnd=source.length;
      while(oldEnd>start && newEnd>start && previous.source[oldEnd-1]===source[newEnd-1]){oldEnd--;newEnd--;}
      this.recent.record(start,oldEnd-start,source.slice(start,Math.min(newEnd,start+160)));
    }
    this.lastInput=source.length<=8000 ? {cell,path:panel.context.path,source,cursor} : undefined;
    let provider:CompletionProvider;
    try {provider=this.provider();}catch(error){this.usage.lastError=error instanceof ProviderError?error.message:'Add a connection in Settings.';this.unavailable?.(error);this.announce({phase:'error',editor,message:error instanceof ProviderError&&error.kind==='authentication'?'Enter a new API key in Settings.':'Add a connection in Settings.'});return {items:[]};}
    if(debugProviderEnabled() || provider.id==='mock')return this.debugFetch(provider,cell,editor,panel,source,cursor,context.triggerKind===0);
    const abort=new AbortController(),token=String(++this.sequence),capturedPath=panel.context.path,focusIndex=panel.content.activeCellIndex;
    let previousContext:ReturnType<typeof captureNotebookContext>;
    // A native inline item already on screen can finish behind the completer
    // menu. Source, selection, focus and previous-cell checks still apply.
    let nativeItemOffered=false;
    const valid=()=>view?.state.doc===documentAtRequest && previousContext?.valid()!==false && panel.content.activeCellIndex===focusIndex && (nativeItemOffered || !editor.host.classList?.contains('jp-mod-completer-active')) && editor.hasFocus() && !abort.signal.aborted && !panel.isDisposed && this.tracker.currentWidget===panel && panel.context.path===capturedPath && panel.content.activeCell===cell && cell.model.sharedModel.getSource()===source && editor.getOffsetAt(editor.getCursorPosition())===cursor && editor.getOffsetAt(editor.getSelection().start)===cursor && editor.getOffsetAt(editor.getSelection().end)===cursor;
    const changed=()=>{if(!valid()){abort.abort();if(this.session?.token===token)this.announce({phase:'idle'});}};
    cell.model.sharedModel.changed.connect(changed);editor.model.selections.changed.connect(changed);panel.content.activeCellChanged.connect(changed);
    const blur=()=>queueMicrotask(()=>{if(!editor.hasFocus()){abort.abort();if(this.session?.token===token)this.announce({phase:'idle'});}});
    editor.host.addEventListener('focusout',blur);
    const visibility=typeof MutationObserver==='undefined'?undefined:new MutationObserver(changed);visibility?.observe(editor.host,{attributes:true,attributeFilter:['class']});
    const timer=setTimeout(()=>{if(abort.signal.aborted)return;if(!valid()){abort.abort();return;}session.timedOut=true;abort.abort();if(this.session?.token===token)this.announce({phase:'error',editor,message:'The suggestion took too long.'});},60000);
    const cleanup=()=>{previousContext?.dispose();visibility?.disconnect();clearTimeout(timer);editor.host.removeEventListener('focusout',blur);cell.model.sharedModel.changed.disconnect(changed);editor.model.selections.changed.disconnect(changed);panel.content.activeCellChanged.disconnect(changed);};
    const type=cell.model.type;
    let mime=request.mimeType||editor.model.mimeType||'';
    if(type==='code' && (!mime || mime==='text/plain')){
      const language=panel.content.model?.getMetadata('language_info');
      mime=language?.mimetype || language?.name || mime;
    }
    let ctx!:ReturnType<typeof notebookCompletionRequest>;
    const iterator=(async function*(){yield* provider.complete({...ctx,signal:abort.signal});})()[Symbol.asyncIterator]();
    const completionSource=range?source.slice(0,range.from)+source.slice(range.to):source;
    const insertion=range?.from??cursor;
    const session={urls:undefined as Set<string>|undefined,anchor:{source,cursor},suite:undefined as ReturnType<typeof pythonSuiteAt>,token,abort,iterator,raw:'',valid,type,suffix:'',prefix:'',indent:range?source.slice(range.from,cursor):undefined,cleanup,editor,cell,source:completionSource,cursor:insertion,mime,timedOut:false};this.session=session;
    let cueTimer:ReturnType<typeof setTimeout>|undefined;
    try {
      await new Promise<void>((resolve,reject)=>{
        const stop=()=>{clearTimeout(delay);reject(new DOMException('Cancelled','AbortError'));};
        const delay=setTimeout(()=>{abort.signal.removeEventListener('abort',stop);resolve();},context.triggerKind===0 ? 0 : settings.delay);
        abort.signal.addEventListener('abort',stop,{once:true});if(abort.signal.aborted)stop();
      });
      if(!valid()){if(this.session===session)this.cancel();return {items:[]};}
      const query=source.slice(Math.max(0,cursor-2000),cursor)+'\n'+source.slice(cursor,cursor+300);
      previousContext=captureNotebookContext(panel,focusIndex,settings,new Set(),changed,query);
      session.suite=pythonSuiteAt(completionSource,insertion,type,mime);
      ctx=notebookCompletionRequest({source:completionSource,cursor:insertion,blankLine:!!range,indent:session.indent,type,mime,before:settings.before,after:settings.after,
        maxTokens:settings.maxTokens,minimumOutputTokens:provider.minimumOutputTokens,context:previousContext?.context,recent:this.recent.nearby(cursor)});
      const region=type==='markdown'?(fencedBodyRegion(source,cursor,4000)??editableRegion(source,cursor,true,2000,true)):editableRegion(source,cursor,false,2000,true);
      if(region)ctx={...ctx,systemPrompt:ctx.systemPrompt+'\n'+AUTO_EDIT_INSTRUCTIONS+'\nEDITABLE_REGION: '+JSON.stringify(region.text)+'\nCURSOR_OFFSET_IN_REGION: '+region.cursor};
      session.suffix=ctx.suffix??'';session.prefix=ctx.prefix;
      session.urls=urlFieldValues(type,session.prefix,session.suffix,()=>{
        const context=previousContext?.context;
        return context?[...context.cells.map(cell=>cell.source),...context.definitions.flatMap(row=>row.lines)]:[];
      });
      if(session.urls?.size===0){
        this.cancel();this.announce({phase:'empty',editor,anchor:session.anchor});return {items:[]};
      }
      cueTimer=setTimeout(()=>{if(valid())this.announce({phase:'requesting',editor});},250);
      let checkedAt=-Infinity;
      const applyAutomaticEdit=(raw:string)=>{
        const parsed=parseAutomaticSuggestion(raw,true);if(parsed.kind!=='edit')return false;
        const region=type==='markdown'?(fencedBodyRegion(source,cursor,4000)??editableRegion(source,cursor,true,2000,true)):editableRegion(source,cursor,false,2000,true);
        if(!region)return false;
        const after=source.slice(0,region.from)+parsed.text+source.slice(region.to);
        if(after===source)return false;
        this.cancel();this.editPreview?.(cell,editor,source,after);return true;
      };
      while(valid()) {
        const next=await iterator.next();if(!valid())break;
        if(next.done){
          const trimmed=session.raw.trimStart();
          if(trimmed.startsWith(EDIT_OPEN)||(!trimmed&&session.raw==='')){
            if(applyAutomaticEdit(session.raw))return {items:[]};
            if(trimmed.startsWith(EDIT_OPEN)){this.cancel();this.announce({phase:'empty',editor,anchor:session.anchor});return {items:[]};}
          }
          const text=inlineCandidate(session,true);this.cancel();this.announce({phase:text.trim()?'ready':'empty',editor,anchor:{source,cursor}});
          return {items:text.trim() ? [{insertText:text}] : []};
        }
        session.raw+=next.value;
        const trimmed=session.raw.trimStart();
        if(trimmed&&(trimmed.startsWith(EDIT_OPEN)||EDIT_OPEN.startsWith(trimmed))){this.announce({phase:'streaming',editor,anchor:{source,cursor}});continue;}
        if(performance.now()-checkedAt<45)continue;checkedAt=performance.now();
        const text=inlineCandidate(session,false);
        if(text.trim()){nativeItemOffered=!range;this.announce({phase:'streaming',editor,anchor:{source,cursor}});return {items:[{insertText:text,token,isIncomplete:true}]};}
      }
    } catch(error) {if(!abort.signal.aborted)this.usage.lastError=inlineProblem(error);} finally {clearTimeout(cueTimer);}
    if(this.session===session){const failed=!abort.signal.aborted;this.cancel();if(failed || session.timedOut)this.announce({phase:'error',editor,message:session.timedOut?'The suggestion took too long.':this.usage.lastError});}return {items:[]};
  }
  /** Debug/UI path: one provider result decides insertion (ghost) or a multiline diff. */
  private async debugFetch(provider:CompletionProvider,cell:Cell,editor:CodeEditor.IEditor,panel:NonNullable<INotebookTracker['currentWidget']>,source:string,cursor:number,explicit:boolean):Promise<IInlineCompletionList> {
    const abort=new AbortController();this.debugAbort?.abort();this.debugAbort=abort;
    this.announce({phase:'waiting',editor});
    try {
      await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(()=>{abort.signal.removeEventListener('abort',stop);resolve();},explicit?0:this.settings().delay);
        const stop=()=>{clearTimeout(timer);reject(new DOMException('Cancelled','AbortError'));};
        if(abort.signal.aborted){stop();return;}abort.signal.addEventListener('abort',stop,{once:true});
      });
      if(abort.signal.aborted)return {items:[]};
      this.announce({phase:'requesting',editor});
      let raw='';
      for await(const chunk of provider.complete({prefix:'',prompt:JSON.stringify({source,cursor}),systemPrompt:'Return only the complete replacement source for the current notebook cell. Preserve unrelated lines. Do not use Markdown fences or explanations.',maxTokens:Math.min(this.settings().maxTokens,4096),signal:abort.signal}))raw+=chunk;
      if(abort.signal.aborted)return {items:[]};
      if(panel.content.activeCell!==cell || cell.model.sharedModel.getSource()!==source || editor.getOffsetAt(editor.getCursorPosition())!==cursor)return {items:[]};
      const after=this.cleanDebug(raw);
      if(!after||after===source){this.announce({phase:'empty',editor});return {items:[]};}
      const inserted=insertionAtCursor(source,after,cursor);
      if(inserted!==undefined && inserted.length){
        this.announce({phase:'ready',editor});
        return {items:[{insertText:inserted}]};
      }
      this.announce({phase:'idle'});this.editPreview?.(cell,editor,source,after);return {items:[]};
    } catch(error) {
      if(!abort.signal.aborted){this.usage.lastError=inlineProblem(error);this.announce({phase:'error',editor,message:inlineProblem(error)});}
      return {items:[]};
    } finally {if(this.debugAbort===abort)this.debugAbort=undefined;}
  }
  private cleanDebug(raw:string):string{let text=raw.trim();const fenced=text.match(/^```[^\n]*\n([\s\S]*?)\n```$/);if(fenced)text=fenced[1];return text.replace(/\s+$/,'');}
  async *stream(token:string):AsyncGenerator<{response:IInlineCompletionItem}> {
    const session=this.session;if(!session || session.token!==token)return;
    let finalStatus:InlineStatus|undefined;
    try {
      let last=0;
      while(session.valid()) {
        const next=await session.iterator.next();if(!session.valid())return;
        if(!next.done)session.raw+=next.value;
        if(!next.done && performance.now()-last<45)continue;
        const text=inlineCandidate(session,!!next.done);
        if(!next.done && !text){last=performance.now();continue;}
        if(next.done){
          finalStatus={phase:text.trim()?'ready':'empty',editor:session.editor,anchor:session.anchor};
          yield {response:{insertText:text,token,isIncomplete:false}};
          return;
        }
        if(performance.now()-last>=45){last=performance.now();yield {response:{insertText:text,token,isIncomplete:true}};}
      }
    } catch(error) {if(!session.abort.signal.aborted){this.usage.lastError=inlineProblem(error);finalStatus={phase:'error',editor:session.editor,message:inlineProblem(error)};yield {response:{insertText:'',token,isIncomplete:false,error:{message:'Completion interrupted.'}}};}}
    finally {if(this.session===session){this.cancel();if(session.timedOut)this.announce({phase:'error',editor:session.editor,message:'The suggestion took too long.'});else if(finalStatus)this.announce(finalStatus);}}
  }
}
