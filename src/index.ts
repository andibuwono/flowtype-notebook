import {IEditorTracker} from '@jupyterlab/fileeditor';
import {FileEditorCompanion,type FileWidget} from './FileEditorCompanion';
import type {CompanionFileReview,FileReview,FileChange} from './CompanionFiles';
import {createCompanionFilePreview,mountCompanionFileReview} from './FileReview';
import {fileScope} from './FileScope';
import {ServerConnection} from '@jupyterlab/services';
import {UsageLedger} from './UsageLedger';
import {guidedInstruction,matchingSkill} from './Guidance';
import {activityLabel} from './AskSurface';
import {isCompact} from './Compact';
import {installViewportInset} from './ViewportInset';
import {applyCellSnapshot} from './NotebookTransaction';
import {previewCellOperations,structuralEdit,structuralSnapshot,assertStructuralRevert,cellSource,type StructuralSnapshot,type CellJSON,type CellOperationEntry} from './CellOperations';
import {EditHistory,selectionGroups,type HistoricalEdit} from './EditHistory';
import {MAX_SELECTED_CHARACTERS} from './AskEdits';
import {assertAskFits} from './ContextBudget';
import {askReferenceBudget} from './ContextBudget';
import {hintReceiver,kernelHints} from './KernelHints';
import {AskDeadline} from './AskDeadline';
import {PrivateTerms} from './privacy/PII';
import {askNotebookContext} from './AskNotebookContext';
import {explanationSources} from './ExplanationSources';
import type {AskResponse} from './AskSidekick';
import type {AskPurpose} from './AskSidekick';
import { IEditorLanguageRegistry } from '@jupyterlab/codemirror';
import { ITranslator } from '@jupyterlab/translation';
import { setTranslator, t } from './i18n';
import { codePreview } from './CodePreview';
import type { ICodeCellModel } from '@jupyterlab/cells';
import { askOutputs } from './AskOutputs';
import { LibraryIndex } from './LibraryIndex';
import { captureAskContext } from './NotebookContextCapture';
import type {CodeEditor} from '@jupyterlab/codeeditor';
import {acceptsFlowType} from './CompletionKeyboard';
import {BlankLineGhost} from './BlankLineGhost';
import { needsBlankLineTrigger } from './completion/AutomaticTrigger';
import { ManagedAsk } from './ManagedAsk';
import type { AskSurface } from './AskSurface';
import { CellAskButton } from './CellAskButton';
import { CursorCue } from './CursorCue';
import type { JupyterFrontEnd,JupyterFrontEndPlugin } from '@jupyterlab/application';
import { Notification,Dialog,ICommandPalette,showDialog } from '@jupyterlab/apputils';
import { IStatusBar } from '@jupyterlab/statusbar';
import { Widget } from '@lumino/widgets';
import { ICompletionProviderManager } from '@jupyterlab/completer';
import { INotebookTracker,type NotebookPanel } from '@jupyterlab/notebook';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { IRenderMimeRegistry } from '@jupyterlab/rendermime';
import { normalizeSettings,availableConnections,connectionIssue,credentialScope,serializeSettings,selectConnection,connectionOptions,SessionSecrets,Usage,makeProvider,makeInlineProvider,browserKeyStorage,PRESETS,debugProviderEnabled } from './config';
import type {ProviderId} from './providers/presets';
import { NotebookInlineProvider } from './inline';
import { InlineEdit } from './InlineEdit';
import { EncryptedKeyStore,ServerPrivateTermsStore } from './KeyVault';
import {configure,type SettingsTab} from './ui';
import {notebookAskSystem} from './AskPrompts';
import {fileContext} from './FileContext';
import { askPrompt,captureTargets,assertTargetsCurrent,parseEdits,replacedCell,type CellState,type Target,type CellEdit } from './notebookEdits';
import { ProviderError } from './providers/types';
import '../style/index.css';
const PLUGIN_ID='flowtype-notebook:plugin';
const plugin:JupyterFrontEndPlugin<void>={
  id:PLUGIN_ID,autoStart:true,
  requires:[ICompletionProviderManager,INotebookTracker,ISettingRegistry,IRenderMimeRegistry,ICommandPalette,IEditorLanguageRegistry,ITranslator],
  optional:[IEditorTracker,IStatusBar],
  activate:async(app:JupyterFrontEnd,manager:ICompletionProviderManager,tracker:INotebookTracker,registry:ISettingRegistry,mime:IRenderMimeRegistry,palette:ICommandPalette,languages:IEditorLanguageRegistry,translator:ITranslator,fileTracker:IEditorTracker|null,statusBar:IStatusBar|null)=>{
    // Follow the JupyterLab language setting; English is the source/fallback catalog.
    setTranslator(translator);
    const stopViewportInset=installViewportInset();
    // Register before the first await so JupyterLab discovers our inline schema.
    // Native is the default on desktop and mobile; the pill branch preserves the old UI.
    document.documentElement.classList.add('ft-native-skin');
    let settings=normalizeSettings({});
    const history=new EditHistory();
    const serverBase=app.serviceManager.serverSettings.baseUrl;
    const secrets=new SessionSecrets(new EncryptedKeyStore(),browserKeyStorage()),usage=new Usage(new UsageLedger(Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),async patch=>{
      const server=app.serviceManager.serverSettings;
      const response=await ServerConnection.makeRequest(server.baseUrl+'api/config/flowtype_usage',patch?{method:'PATCH',body:JSON.stringify(patch)}:{method:'GET',cache:'no-store'},server);
      if(!response.ok)throw new Error('Usage storage unavailable');
      return response.json();
    })),privateTerms=new PrivateTerms(new ServerPrivateTermsStore(serverBase));
    const libraries=new LibraryIndex((path,options)=>app.serviceManager.contents.get(path,options));
    app.serviceManager.contents.fileChanged.connect((_sender,change)=>{for(const value of [change.oldValue,change.newValue])if(typeof value?.path==='string')libraries.invalidatePath(value.path);});
    const notebookCards=new Map<NotebookPanel,ManagedAsk>();
    const cellAsk=new CellAskButton(tracker,mode=>void app.commands.execute('flowtype:ask',{mode:mode??'edit'}),()=>!!tracker.currentWidget&&notebookCards.has(tracker.currentWidget));
    // Native JupyterLab status bar: FlowType unavailable on read-only notebooks and files.
    if(statusBar){
      const item=document.createElement('div');item.className='ft-statusbar-unavailable';
      const dot=document.createElement('span');dot.className='ft-statusbar-dot';
      const label=document.createElement('span');label.textContent=t('FlowType unavailable');
      item.append(dot,label);item.hidden=true;
      const widget=new Widget();widget.node.append(item);
      statusBar.registerStatusItem('flowtype-unavailable',{item:widget,align:'right',rank:1});
      const updateUnavailable=()=>{
        const current=app.shell.currentWidget;
        const notebook=tracker.currentWidget&&current===tracker.currentWidget?tracker.currentWidget:undefined;
        const file=fileTracker?.currentWidget&&current===fileTracker.currentWidget?fileTracker.currentWidget:undefined;
        const readOnly=!!(notebook?.context.model.readOnly||file?.context.model.readOnly);
        item.hidden=!readOnly;item.title=readOnly?t('Read-only document: FlowType actions are unavailable'):'';
      };
      app.shell.currentChanged?.connect(updateUnavailable);
      tracker.currentChanged.connect(updateUnavailable);
      tracker.activeCellChanged.connect(updateUnavailable);
      fileTracker?.currentChanged.connect(updateUnavailable);
      void app.restored.then(updateUnavailable);
    }
    let settingsOpen=false;
    const refreshAskConnection=()=>{const name=availableConnections(settings).find(item=>item.id===(settings.activeConnectionId||'legacy'))?.name??PRESETS[settings.provider].name;for(const card of notebookCards.values())card.setConnectionIssue(connectionIssue(settings,secrets),name,secrets.rejection(settings));};
    secrets.onRejected=()=>refreshAskConnection();
    const blank=new BlankLineGhost();
    const nativeGhost=(editor:CodeEditor.IEditor)=>!!editor.host.querySelector('.jp-GhostText[data-provided-by="flowtype"]');
    const dismiss=(editor:CodeEditor.IEditor)=>{
      blank.clear();inline.cancel();
      if(editor.hasFocus()&&nativeGhost(editor)){editor.blur();editor.focus();}
    };
    const accept=(editor:CodeEditor.IEditor)=>{
      if(!editor.hasFocus()||tracker.currentWidget?.content.activeCell?.editor!==editor||editor.host.classList.contains('jp-mod-completer-active'))return false;
      const fallback=blank.active(editor);
      if(!fallback&&(!nativeGhost(editor)||!cue.atAnchor(editor)))return false;
      const shared=editor.model.sharedModel as typeof editor.model.sharedModel & {undoManager?:{stopCapturing():void}};
      shared.undoManager?.stopCapturing();
      if(fallback){blank.accept(editor);inline.cancel();}
      else void app.commands.execute('inline-completer:accept');
      shared.undoManager?.stopCapturing();
      return true;
    };
    const cue:CursorCue=new CursorCue(accept,dismiss);
    const inline=new NotebookInlineProvider(tracker,()=>settings,()=>makeInlineProvider(settings,secrets,usage,privateTerms),usage,status=>{
      // JupyterLab can bring back a dismissed suggestion. After an error it can no longer be accepted.
      const {editor}=status;if(status.phase==='error'&&editor?.hasFocus()&&nativeGhost(editor)){editor.blur();editor.focus();}
      cue.update(status);
    },()=>refreshAskConnection());
    const inlineEdit=new InlineEdit(tracker,value=>inline.setSuspended(value),languages,mime);
    inline.setBlankLinePreview((editor,text,from,valid,to)=>blank.paint(editor,text,from,valid,to));
    inline.setEditPreview((cell,editor,before,after)=>inlineEdit.present(cell,editor,before,after));
    manager.registerInlineProvider(inline);
    const files=fileTracker?new FileEditorCompanion(fileTracker,()=>{
      const current=fileTracker.currentWidget;
      return current&&app.shell.currentWidget===current?current:undefined;
    },()=>settings,()=>inline.enabled,forInline=>(forInline?makeInlineProvider:makeProvider)(settings,secrets,usage,privateTerms),tab=>app.commands.execute('flowtype:settings',{tab:tab??'connection'}),()=>app.commands.execute('flowtype:settings',{tab:'history'}),mime):undefined;
    void app.restored.then(()=>cellAsk.refresh());
    const stored=await registry.load(PLUGIN_ID);
    await secrets.restore();
    await privateTerms.restore();
    const loaded=stored.composite as Record<string,unknown>;
    settings=normalizeSettings(loaded);
    // Remove incomplete/deprecated profiles, including the old empty legacy default.
    if(Array.isArray(loaded.connections)&&loaded.connections.length!==settings.connections.length){try{await stored.save(serializeSettings(settings));}catch{/* Cleanup is best-effort; the in-memory view is already correct. */}}
    stored.changed.connect(()=>{files?.reset();blank.clear();inline.resetContext();libraries.clear();settings=normalizeSettings(stored.composite as Record<string,unknown>);files?.settingsChanges.dispatchEvent(new Event('change'));refreshAskConnection();});
    app.shell.currentChanged?.connect(()=>{files?.invalidate();blank.clear();inlineEdit.cancel();inline.resetContext();});
    app.commands.commandExecuted.connect((_sender,event)=>{
      if(event.id==='inline-completer:accept')inline.cancel();
      if(event.id.startsWith('completer:invoke')){
        const editor=tracker.currentWidget?.content.activeCell?.editor;
        // The native menu can temporarily cover a completed inline item.
        // Keep its validated anchor so Escape can reveal it again.
        if(!editor || !nativeGhost(editor) || !cue.atAnchor(editor))inline.cancel();
      }
    });
    window.addEventListener('keydown',event=>{
      if(event.key!=='Escape')return;
      const editor=tracker.currentWidget?.content.activeCell?.editor;
      if(editor?.host.classList.contains('jp-mod-completer-active'))return;
      if(typingPause)window.clearTimeout(typingPause);
      typingPause=undefined;
      if(editor?.hasFocus() && (nativeGhost(editor)||blank.active(editor))){
        event.preventDefault();event.stopPropagation();dismiss(editor);
      }else{blank.clear();inline.cancel();}
    },true);
    // Native automatic completion skips indented blank lines.
    let typingPause:number|undefined;
    const scheduleInline=():void=>{
      if(typingPause)window.clearTimeout(typingPause);
      typingPause=undefined;
      const panel=tracker.currentWidget,cell=panel?.content.activeCell,editor=cell?.editor;
      if(!settings.enabled || !panel || !editor?.hasFocus() || !cell || !['code','markdown'].includes(cell.model.type))return;
      const source=cell.model.sharedModel.getSource(),cursor=editor.getOffsetAt(editor.getCursorPosition()),debug=debugProviderEnabled();
      if(!debug && !needsBlankLineTrigger(source,cursor))return;
      if(!source.trim() || source.trim().length<settings.minimumCharacters)return;
      typingPause=window.setTimeout(async()=>{
        typingPause=undefined;
        if(document.querySelector('.ft-inline-edit:not([hidden])'))return;
        if(tracker.currentWidget!==panel || panel.content.activeCell!==cell || cell.model.sharedModel.getSource()!==source || editor.getOffsetAt(editor.getCursorPosition())!==cursor)return;
        if(!editor.hasFocus() || editor.host.classList.contains('jp-mod-completer-active') || document.activeElement?.closest('.jp-Dialog,input,textarea,select'))return;
        const valid=()=>tracker.currentWidget===panel&&panel.content.activeCell===cell&&editor.hasFocus()
          &&!editor.host.classList.contains('jp-mod-completer-active')&&cell.model.sharedModel.getSource()===source
          &&editor.getSelections().length===1&&editor.getOffsetAt(editor.getSelection().start)===cursor&&editor.getOffsetAt(editor.getSelection().end)===cursor;
        const result=await inline.fetch({text:source,offset:Array.from(source.slice(0,cursor)).length,mimeType:editor.model.mimeType},{widget:panel,triggerKind:0});
        const item=result.items[0];if(!valid()||!item)return;
        blank.paint(editor,item.insertText,cursor,valid);
        if(item.token)for await(const update of inline.stream(item.token)){
          if(!valid())break;
          blank.paint(editor,update.response.insertText,cursor,valid);
        }
      },debug?Math.max(450,settings.delay+150):settings.delay);
    };
    document.addEventListener('keydown',event=>{
      if(event.ctrlKey||event.metaKey||event.altKey)return;
      if(event.shiftKey && (event.key==='Enter'||event.key==='Tab'))return;
      if(event.isComposing || (event.key.length!==1 && !['Backspace','Delete','Tab'].includes(event.key)))return;
      const editor=tracker.currentWidget?.content.activeCell?.editor;
      if(!editor?.hasFocus())return;
      queueMicrotask(scheduleInline);
    },true);
    // CodeMirror handles Enter as an editor command. It can insert the newline
    // and indentation without a DOM input event. Read the committed selection.
    document.addEventListener('keyup',event=>{
      if(event.key==='Enter' && !event.ctrlKey && !event.metaKey && !event.altKey &&
          !event.shiftKey && !event.isComposing && event.target instanceof Element &&
          event.target.closest('.cm-content'))scheduleInline();
    });
    document.addEventListener('input',event=>{if(!(event as InputEvent).isComposing)queueMicrotask(scheduleInline);},true);
    document.addEventListener('compositionend',()=>queueMicrotask(scheduleInline),true);
    document.addEventListener('keydown',event=>{
      if(!acceptsFlowType(event))return;
      const editor=tracker.currentWidget?.content.activeCell?.editor;
      if(editor&&accept(editor)){event.preventDefault();event.stopImmediatePropagation();}
    },true);
    window.addEventListener('blur',()=>{files?.reset();blank.clear();if(typingPause)window.clearTimeout(typingPause);typingPause=undefined;inline.cancel();});
    window.addEventListener('pagehide',()=>{stopViewportInset();files?.dispose();if(typingPause)window.clearTimeout(typingPause);cellAsk.dispose();inlineEdit.dispose();inline.dispose();cue.dispose();for(const card of notebookCards.values())card.dispose();libraries.clear();secrets.clear();privateTerms.clear();history.clear();undoRecord=undefined;});
    const report=(message:string)=>showDialog({title:t('FlowType Notebook'),body:message,buttons:[Dialog.okButton()]});
    const states=(panel:NotebookPanel,indexes:readonly number[]):CellState[]=>panel.content.widgets.map((cell,index)=>({id:cell.model.id,type:cell.model.type,source:indexes.includes(index)?cell.model.sharedModel.getSource():''}));
    let undoRecord:{panel:NotebookPanel;targets:Target[];after:CellState[];historyId?:number;structural?:StructuralSnapshot}|undefined;
    let appliedToast='';
    /** One toast for the latest change, gone once that change is undone. */
    const closeToast=()=>{if(appliedToast)Notification.dismiss(appliedToast);appliedToast='';};
    const notifyApplied=(fallbackCount:number,entry?:HistoricalEdit)=>{
      closeToast();
      const cells=entry?entry.cells.length:fallbackCount,files=entry?.files?.length??0;
      const parts=[cells?`${cells} ${cells===1?'cell':'cells'}`:'',files?`${files} ${files===1?'file':'files'}`:''].filter(Boolean).join(' and ')||`${fallbackCount} ${fallbackCount===1?'change':'changes'}`;
      const id=entry?.id;
      appliedToast=Notification.success(`Changed ${parts}`,{autoClose:10000,actions:id===undefined?[]:[{label:'Undo',callback:async()=>{
        const latest=history.all.find(item=>item.id===id);
        try{if(!latest)throw new Error('This change is no longer in History.');await revertHistory(latest);}catch(error){void report(error instanceof Error?error.message:'Could not undo this change.');}
      }}]});
    };
    const notebookSnapshot=(panel:NotebookPanel):CellJSON[]=>panel.content.model!.sharedModel.cells.map(cell=>cell.toJSON() as CellJSON);
    const applySnapshot=(panel:NotebookPanel,desired:readonly CellJSON[])=>applyCellSnapshot(panel.content.model!.sharedModel,desired);
    const writableFile=(path:string)=>{
      for(const widget of app.shell.widgets('main')){
        const context=(widget as {context?:{path:string;model:{dirty:boolean}}}).context;
        if(context?.path===path && context.model.dirty)throw new Error(`Save unsaved changes in ${path} before applying.`);
      }
    };
    const revertHistory=async(entry:HistoricalEdit)=>{closeToast();
      let panel:NotebookPanel|undefined;tracker.forEach(widget=>{if(widget.context.path===entry.path&&!widget.isDisposed)panel=widget;});
      if(!panel||panel.context.model.readOnly)throw new Error('Open the editable notebook first.');
      history.assertRevertible(entry,states(panel,entry.cells.map(cell=>cell.index)),entry.structural?notebookSnapshot(panel):undefined);
      if(entry.structural){notebookCards.get(panel)?.dispose();inline.cancel();applySnapshot(panel,entry.structural.before);entry.reverted=true;if(undoRecord?.historyId===entry.id)undoRecord=undefined;return;}
      const notebook=panel.content,shared=notebook.model!.sharedModel;
      const restore=()=>{for(const cell of entry.cells)notebook.widgets[cell.index].model.sharedModel.setSource(cell.before);};
      const check=()=>{
        if(!panel||panel.isDisposed||panel.context.path!==entry.path||panel.context.model.readOnly)throw new Error('Open the editable notebook first.');
        history.assertRevertible(entry,states(panel,entry.cells.map(cell=>cell.index)));
      };
      const restoreCells=()=>{check();inline.cancel();if(shared.disableDocumentWideUndoRedo)restore();else shared.transact(restore);};
      if(entry.files?.length){
        const {applyFileGroup}=await import('./CompanionFiles');
        await applyFileGroup(app.serviceManager.contents,entry.files.map(f=>({path:f.path,before:f.after,after:f.before})),path=>{check();writableFile(path);},restoreCells,writableFile);
      }
      else restoreCells();
      entry.reverted=true;
      if(undoRecord?.historyId===entry.id)undoRecord=undefined;
    };
    app.commands.addCommand('flowtype:history',{label:t('FlowType Notebook: Session edit history'),execute:()=>app.commands.execute('flowtype:settings',{tab:'history'})});
    /** History can name a cell that has moved, so find it by its ID. */
    const goToCell=async(entry:HistoricalEdit,id:string)=>{
      let panel:NotebookPanel|undefined;tracker.forEach(widget=>{if(widget.context.path===entry.path&&!widget.isDisposed)panel=widget;});
      const index=panel?.content.widgets.findIndex(cell=>cell.model.id===id)??-1;
      if(!panel||index<0){void report(panel?'This cell is no longer in the notebook.':`Open ${entry.path} first.`);return;}
      app.shell.activateById(panel.id);await panel.content.scrollToItem(index,'center');panel.content.activeCellIndex=index;
    };
    app.commands.addCommand('flowtype:settings',{label:args=>args['isPalette']?t('FlowType Notebook: Settings and usage'):t('FlowType Notebook…'),execute:async args=>{
      if(settingsOpen)return false;settingsOpen=true;inline.cancel();
      try {
        const tab=(typeof args['tab']==='string'?args['tab']:'connection') as SettingsTab;
        const activeNotebook=tracker.currentWidget,activeFile=fileTracker?.currentWidget;
        const guidanceContext={
          notebook:activeNotebook?{label:activeNotebook.context.path.split('/').pop()||activeNotebook.context.path,detail:`${activeNotebook.content.widgets.length} cells`,content:activeNotebook.content.widgets.map(cell=>cell.model.sharedModel.getSource()).join('\n\n').slice(0,12000)}:undefined,
          file:activeFile?{label:activeFile.context.path.split('/').pop()||activeFile.context.path,content:(()=>{try{const model=activeFile.context.model as unknown as {sharedModel?:{toString?:()=>string};toString?:()=>string};return String(model.sharedModel?.toString?.()??model.toString?.()??'').slice(0,12000);}catch{return '';}})()}:undefined
        };
        const next=await configure({settings,secrets,usage,terms:privateTerms,history,actions:{revert:revertHistory,goTo:goToCell},guidanceContext,testLibraries:async paths=>{
          await libraries.prepare(paths,undefined,true);const {files:count,characters,limited,unavailable}=libraries.report;
          return `Found ${count} ${count===1?'file':'files'}, ${characters.toLocaleString()} characters.${limited?' Some files were skipped to stay within the limit.':''}${unavailable?` ${unavailable} could not be read.`:''}`;
        }},tab);if(!next)return false;
        // Validate before persistence; no API request is made here.
        if(availableConnections(next).length)makeProvider(next,secrets,usage,privateTerms,true);
        await stored.save(serializeSettings(next));return true;
      } catch(error){await report(error instanceof ProviderError ? error.message : error instanceof Error ? error.message : 'Could not save settings.');return false;}finally{settingsOpen=false;}
    }});
    app.commands.addCommand('flowtype:toggle',{label:t('FlowType Notebook: Toggle inline suggestions'),execute:()=>stored.save(serializeSettings({...settings,enabled:!settings.enabled,connections:settings.connections.map(item=>item.id===settings.activeConnectionId?{...item,enabled:!settings.enabled}:item)}))});
    app.commands.addCommand('flowtype:ask',{label:()=>files?.current?t('FlowType Notebook: Ask about this file…'):t('FlowType Notebook: Ask selection or cells…'),
      isEnabled:()=>!!files?.current||!!tracker.currentWidget?.content.activeCell&&app.shell.currentWidget===tracker.currentWidget&&!tracker.currentWidget.context.model.readOnly,execute:async args=>{
      if(files?.current)return files.openAsk();
      inline.cancel();
      // On a small screen the toast would cover the new card's buttons. History can still undo the change.
      if(isCompact())closeToast();
      const panel=tracker.currentWidget;if(!panel || panel.isDisposed || panel.context.model.readOnly)return;
      const existing=notebookCards.get(panel);
      if(existing?.isClosing)existing.dispose();
      else if(existing){existing.prompt.focus({preventScroll:true});return;}
      const notebook=panel.content,path=panel.context.path;
      const selected=notebook.widgets.map((cell,index)=>notebook.isSelectedOrActive(cell)?index:-1).filter(index=>index>=0);
      const editor=notebook.activeCell?.editor,selection=editor?.getSelection();
      const range=editor && selection ? {from:editor.getOffsetAt(selection.start),to:editor.getOffsetAt(selection.end)} : undefined;
      const targets=captureTargets(states(panel,selected),selected,range && range.from!==range.to ? range : undefined);
      let piCleanup:(()=>void)[]=[];
      let piReferences:{index:number;id:string;source:string;type:string}[]=[];
      let piLibraryReferences:{valid:()=>boolean}[]=[];
      let codeReferences:{index:number;id:string;source:string}[]=[];
      let structuralBaseline:string|undefined;
      let previousContext:ReturnType<typeof captureAskContext>;
      let libraryContext:ReturnType<LibraryIndex['retrieve']>|undefined;
      const check=()=>{
        if(panel.isDisposed || panel.context.path!==path || panel.context.model.readOnly || tracker.currentWidget!==panel)throw new Error('The active notebook changed. Close Ask and reopen it.');
        assertTargetsCurrent(targets,states(panel,selected));
        if(piReferences.some(ref=>{const cell=notebook.widgets[ref.index];return !cell||cell.model.id!==ref.id||cell.model.type!==ref.type||cell.model.sharedModel.getSource()!==ref.source;})||piLibraryReferences.some(ref=>!ref.valid()))throw new Error('A cell Pi read has changed. Ask again.');
        if(codeReferences.some(ref=>{const cell=notebook.widgets[ref.index];return !cell || cell.model.type!=='code' || cell.model.id!==ref.id || cell.model.sharedModel.getSource()!==ref.source;}))throw new Error('A cell this change depends on has changed. Ask again.');
        if(previousContext?.valid()===false)throw new Error('Another cell changed. Ask again.');
        if(libraryContext?.valid()===false)throw new Error('A library file changed. Ask again.');
      };
      const validateEdits=async(edits:CellEdit[])=>{
        check();
        let structurePreview:CellJSON[]|undefined;
        if(edits.some(structuralEdit)){const original=notebookSnapshot(panel),baseline=JSON.stringify(original);if(structuralBaseline&&structuralBaseline!==baseline)throw new Error('The notebook changed after this preview. Ask again.');structuralBaseline=baseline;structurePreview=previewCellOperations(original,edits.map(edit=>{const target=targets.find(target=>target.id===edit.id);if(!target)throw new Error('Unknown structural target.');return {target,source:replacedCell(target,edit),edit};}));structuralSnapshot(original,structurePreview);}
        const language=notebook.model?.metadata['language_info'] as {name?:string}|undefined;
        if(!/python/i.test(language?.name??'') && !selected.some(index=>/python/i.test(notebook.widgets[index].editor?.model.mimeType??'')))return {summary:'Code check unavailable for this language · not executed',warnings:[]};
        const {checkPython}=await import('./CodeCheck');check();
        if(edits.some(structuralEdit)){
          const original=notebookSnapshot(panel),entries=edits.map(edit=>({target:targets.find(target=>target.id===edit.id)!,source:replacedCell(targets.find(target=>target.id===edit.id)!,edit),edit}));
          const preview=structurePreview!,changed=new Set(edits.map(edit=>edit.id)),first=Math.min(...entries.map(entry=>entry.target.index));
          codeReferences=notebook.widgets.flatMap((cell,index)=>cell.model.type==='code'?[{index,id:cell.model.id,source:cell.model.sharedModel.getSource()}]:[]);
          const result=checkPython(preview.flatMap((cell,index)=>cell.cell_type==='code'?[{index,source:cellSource(cell),target:changed.has(cell.id!)||!original.some(row=>row.id===cell.id)||index>=first&&edits.some(edit=>edit.delete)}]:[]));
          const baseline=checkPython(original.flatMap((cell,index)=>cell.cell_type==='code'?[{index,source:cellSource(cell),target:index>=first}]:[]));
          const identity=(warning:string,cells:CellJSON[])=>warning.replace(/^Cell (\d+)/,(_match,number)=>`Cell ${cells[Number(number)-1]?.id??number}`);
          const previous=new Set(baseline.warnings.map(warning=>identity(warning,original)));
          result.warnings=result.warnings.filter(warning=>!/^Cell \d+/.test(warning)||!previous.has(identity(warning,preview)));result.summary+=' · new warnings compared with original';check();return result;
        }
        let budget=1000000;const sources=[];codeReferences=[];
        for(let index=0;index<=Math.max(...selected);index++){
          const cell=notebook.widgets[index];if(cell.model.type!=='code')continue;
          const original=cell.model.sharedModel.getSource(),target=targets.find(t=>t.index===index);
          const edit=target?edits.find(edit=>edit.id===target.id):undefined;
          const source=target&&edit?replacedCell(target,edit):original;
          if(budget>=0){codeReferences.push({index,id:cell.model.id,source:original});budget-=original.length;}
          // Unchanged selected cells are dependency evidence, not new proposals.
          sources.push({index,source,target:!!edit&&source!==original});
        }
        const result=checkPython(sources);check();return result;

      };
      const generateFor=(surface:AskSurface,direct=false)=>async(instruction:string,signal:AbortSignal,update:(raw:string)=>void):Promise<AskResponse|FileReview>=>{
        const fileRequest=surface.purpose.value==='edit'?fileScope(surface.prompt.value):undefined;
        const requestSettings=direct||fileRequest?{...settings,askEngine:'direct' as const}:settings,provider=makeProvider(requestSettings,secrets,usage,privateTerms);
        previousContext?.dispose();for(const dispose of piCleanup)dispose();piCleanup=[];previousContext=undefined;libraryContext=undefined;codeReferences=[];structuralBaseline=undefined;piReferences=[];piLibraryReferences=[];check();
        surface.setProgress?.('Checking the selection size');
        if(targets.reduce((sum,target)=>sum+target.selected.length,0)>MAX_SELECTED_CHARACTERS)throw new Error('Selection exceeds the frontend limit of 1,000,000 characters. Select fewer cells.');
        const auto=surface.selectedSkills===undefined;
        const discover=auto&&requestSettings.askEngine==='pi'&&surface.purpose.value==='edit'&&requestSettings.skills.length>0;
        const selectedSkill=auto&&!discover?matchingSkill(surface.prompt.value,requestSettings.skills)?.name:surface.selectedSkills;
        const guided=guidedInstruction(instruction,requestSettings,selectedSkill);
        const userInstruction=discover?guided+'\nAvailable saved skills (IDs and names): '+JSON.stringify(requestSettings.skills.map((skill,i)=>({id:i+1,name:skill.name}))):guided;
        if(auto&&selectedSkill)surface.setProgress?.('Using skill · '+selectedSkill);
        assertAskFits({instruction:userInstruction,targets:targets.map(target=>({id:target.id,source:target.selected}))},requestSettings,Math.min(4096,Math.floor(requestSettings.contextWindow*.15)));
        await libraries.prepare(settings.libraryPaths,signal);
        if(signal.aborted)throw new DOMException('Cancelled','AbortError');
        check();
        const timeout=new AbortController();
        const referenceBudget=askReferenceBudget(settings,{instruction:userInstruction,targets:targets.map(target=>({id:target.id,source:target.selected}))},surface.includeOutputs.checked?2000:0);
        previousContext=captureAskContext(panel,selected,surface.contextScope.value as typeof settings.askContextScope,(requestSettings.askEngine==='pi'?Math.floor(referenceBudget/2):referenceBudget),settings.contextCells,()=>timeout.abort(),instruction+'\n'+targets.map(target=>target.selected).join('\n'));
        const reference=previousContext?.context;
        surface.setExplanationSources?.(explanationSources(targets,reference,notebook.widgets.map(cell=>({id:cell.model.id,type:cell.model.type}))));
        libraryContext=libraries.retrieve(instruction+'\n'+targets.map(t=>t.selected).join('\n')+'\n'+(reference?JSON.stringify(reference):''));
        surface.setContextHint([reference?`${reference.coverage.included}/${reference.coverage.available} context cells${reference.coverage.limited?' · budget limited':''} · ~${Math.ceil(JSON.stringify(reference).length/4)} tokens`:'',libraryContext.excerpts.length?`${libraryContext.excerpts.length} library excerpts · ~${Math.ceil(JSON.stringify(libraryContext.excerpts).length/4)} tokens`:''].filter(Boolean).join(' · '));
        const outputs=surface.includeOutputs.checked?askOutputs(selected.flatMap(index=>{const cell=notebook.widgets[index];if(cell.model.type!=='code')return [];const outputs=(cell.model as ICodeCellModel).outputs;return [{index,outputs:Array.from({length:Math.min(20,outputs.length)},(_,offset)=>outputs.get(Math.max(0,outputs.length-20)+offset).toJSON())}];})):[];
        if(outputs.length)surface.setContextHint(`${reference?`${reference.coverage.included}/${reference.coverage.available}`:'0'} context cells${reference?.coverage.limited?' · budget limited':''} · ${libraryContext.excerpts.length} library excerpts · ${outputs.length} cell outputs`);
        const purpose=surface.purpose.value as AskPurpose;
        const kernel=panel.sessionContext.session?.kernel;
        const receiver=requestSettings.kernelHints?hintReceiver(instruction,targets.filter(t=>t.type==='code').map(t=>t.selected).join('\n'),purpose):undefined;
        const members=await kernelHints(kernel,receiver,signal,instruction);
        if(signal.aborted)throw new DOMException('Cancelled','AbortError');
        check();
        const hints=receiver&&members.length&&kernel===panel.sessionContext.session?.kernel?{receiver,members}:undefined;
        if(hints)surface.setProgress?.(`From current kernel · ${members.length} member names`);
        const aroundSelection=targets.length===1?fileContext(targets[0].source,targets[0].from,targets[0].to,requestSettings.askContextTokens?surface.contextScope.value as typeof settings.askContextScope:'off',Math.min(8000,referenceBudget)):undefined;
        const prompt=askPrompt(userInstruction,targets,previousContext?.context,libraryContext.excerpts,outputs,purpose,{aroundSelection,kernelHints:hints,contextWindow:requestSettings.contextWindow,maxTokens:requestSettings.maxTokens,language:(notebook.model?.metadata['language_info'] as {name?:string}|undefined)?.name,cellIds:Object.fromEntries(notebook.widgets.map((cell,index)=>[index+1,cell.model.id])),totalCells:notebook.widgets.length});
        const abort=()=>timeout.abort();signal.addEventListener('abort',abort,{once:true});
        const deadline=new AskDeadline(()=>timeout.abort(),undefined,undefined,()=>progress('No provider data for 30s · still waiting. You can stop and retry.'));
        const progress=(phase:string)=>{if(!signal.aborted&&!timeout.signal.aborted){if(surface.setProgress)surface.setProgress(phase);else if(surface.status.textContent!==phase)surface.status.textContent=phase;}};
        let raw='';
        const systemPrompt=notebookAskSystem(purpose,targets,fileRequest||requestSettings.askEngine!=='pi'?'direct':'pi');
        try {
          const scope=fileRequest;
          if(scope){
            const {applyFileGroup,planFiles,readFile,FILE_GUIDANCE}=await import('./CompanionFiles');
            if(!targets.some(t=>t.type==='code'))throw new Error('Select Python code cells for a companion file proposal.');
            const service=app.serviceManager.contents;
            const folder=path.slice(0,path.lastIndexOf('/')+1);
            if(path.includes(':')&&!folder.includes(':'))throw new Error('For this drive, save the notebook in a folder before creating companion files.');
            const directory=await service.get(folder,{content:true});
            if(directory.type!=='directory'||!Array.isArray(directory.content))throw new Error('Cannot inspect the notebook folder.');
            const local=new Set<string>();
            for(const item of directory.content){
              if(item.type==='directory')local.add(item.name);
              if(item.name.endsWith('.py'))local.add(item.name.slice(0,-3));
            }
            if(scope.module && local.has(scope.module.slice(0,-3)))throw new Error('This module already exists. Choose a new module name.');
            const requirements=scope.requirements?await readFile(service,folder+'requirements.txt'):null;
            const payload={...JSON.parse(prompt),fileRequest:scope};
            assertAskFits(payload,requestSettings);
            check();if(signal.aborted)throw new DOMException('Cancelled','AbortError');
            progress('Writing files and cells');
            for await(const chunk of provider.complete({prefix:'',prompt:JSON.stringify(payload),systemPrompt:systemPrompt+'\n'+FILE_GUIDANCE,maxTokens:requestSettings.maxTokens,signal:timeout.signal,onActivity:deadline.activity})){
              check();raw+=chunk;if(raw.length>128000)throw new Error('File proposal exceeds the review limit.');
            }
            check();if(signal.aborted||timeout.signal.aborted)throw new DOMException('Cancelled','AbortError');
            const proposal=planFiles(raw,scope,folder,targets,requirements,local);
            const entries=proposal.edits.map(edit=>{const target=targets.find(t=>t.id===edit.id)!;return {edit,target,source:replacedCell(target,edit)};}).filter(e=>e.source!==e.target.source);
            if(!entries.length&&!proposal.files.length)return [];
            const report=await validateEdits(proposal.edits);
            const moduleFile=scope.module&&proposal.files.find(f=>f.path===folder+scope.module);
            if(moduleFile && moduleFile.after){
              const {checkPython}=await import('./CodeCheck');
              report.warnings.push(...checkPython([{index:0,source:moduleFile.after,target:true}]).warnings.map(w=>w.replace('Cell 1',scope.module!)));
            }
            const rows=[...proposal.files.map(f=>({label:(f.before===null?'New file ':f.after===null?'Remove file ':'Change ')+f.path,before:f.before??'',after:f.after??'',path:f.path})),...entries.map(e=>({label:`Cell ${e.target.index+1}`,before:e.target.source,after:e.source,cellId:e.target.id}))];
            return {kind:'files',rows,warnings:report.warnings,review:async reviewSignal=>{
              const valid=()=>{if(reviewSignal.aborted)throw new DOMException('Cancelled','AbortError');check();};
              valid();
              await applyFileGroup(service,proposal.files,p=>{valid();writableFile(p);},()=>{valid();applyEntries(entries,proposal.files,surface.prompt?.value);},writableFile);
              const id=undoRecord?.historyId;
              notifyApplied(entries.length+proposal.files.length,id===undefined?undefined:history.all.find(entry=>entry.id===id));
              return true;
            }};
          }
          if(requestSettings.askEngine==='pi'){
            const {runPiAsk}=await import('./PiAsk');
            check();
            const scope=settings.askContextTokens?surface.contextScope.value:'off',first=Math.min(...selected),last=Math.max(...selected),neighbors=settings.contextCells;
            const allowed=(index:number)=>selected.includes(index)||(scope==='whole')||(scope==='previous'&&index<first&&index>=first-neighbors)||(scope==='surrounding'&&index>=first-neighbors&&index<=last+neighbors);
            const task=surface.taskContext?.();
            const result=await runPiAsk({provider,prompt,systemPrompt,purpose,targets,skills:discover?requestSettings.skills:undefined,maxTokens:settings.maxTokens,contextCharacters:Math.max(0,referenceBudget*4-(reference?JSON.stringify(reference).length:0)),signal:timeout.signal,valid:check,clarificationRounds:task?.clarificationRounds,maxRequests:task?.maxRequests,maxTools:task?.maxTools,
              readCells:(numbers,budget)=>{
                const sources=numbers.map(number=>{const index=number-1,cell=notebook.widgets[index];if(!cell||!allowed(index))throw new Error('Cell is outside the allowed context scope.');const source=cell.model.sharedModel.getSource();const changed=(_sender:unknown,change:{sourceChange?:unknown})=>{if(change.sourceChange)timeout.abort();};cell.model.sharedModel.changed.connect(changed);piCleanup.push(()=>cell.model.sharedModel.changed.disconnect(changed));piReferences.push({index,id:cell.model.id,type:cell.model.type,source});return {index,type:cell.model.type,source:targets.find(target=>target.index===index)?.selected??source};});
                const included=askNotebookContext(sources,first,Math.max(0,budget-100),'whole');
                if(included)surface.setExplanationSources?.(explanationSources(targets,included,notebook.widgets.map(cell=>({id:cell.model.id,type:cell.model.type}))),true);
                const read=[...new Set([...(included?.cells??[]),...(included?.definitions??[])].map(row=>row.cell))];
                if(read.length)progress(activityLabel({kind:'read',cells:read.map(n=>n-1)}));
                return included??{cells:[],limited:true};
              },lookupLibrary:(query,budget)=>{const found=libraries.retrieve(query,Math.min(6000,Math.max(0,budget-100)));piLibraryReferences.push(found);return found.excerpts;},checkCode:validateEdits,onActivity:deadline.activity,onProgress:progress,onStep:event=>progress(activityLabel(event)),onRequest:()=>{surface.recordTaskUsage?.({requests:1});},onTool:()=>surface.recordTaskUsage?.({tools:1}),onUpdate:raw=>{if(settings.streaming&&!signal.aborted&&!timeout.signal.aborted){update(raw);}}
            });check();return result;
          }
          progress(activityLabel({kind:'request',attempt:1,limit:1}));
          for await(const chunk of provider.complete({prefix:'',prompt,systemPrompt,maxTokens:settings.maxTokens,signal:timeout.signal,onActivity:deadline.activity})) {
            if(signal.aborted || timeout.signal.aborted)throw new DOMException('Cancelled','AbortError');
            check();raw+=chunk;if(raw.length>128000)throw new Error('Response is too large. Select fewer cells or reduce the output cap.');update(raw);
          }
          check();if(purpose==='explain'){if(!raw.trim())throw new Error('The provider returned an empty answer.');return {kind:'answer' as const,markdown:raw};}return parseEdits(raw,targets);
        } catch(error) {
          if(signal.aborted)throw new DOMException('Cancelled','AbortError');
          if(previousContext?.valid()===false)throw new Error('Another cell changed. Ask again.');
          if(deadline.reason)throw new Error(deadline.message);
          if(error instanceof ProviderError)throw error;
          if(secrets.rejection(requestSettings))throw new ProviderError('authentication','This connection is paused. Update the API key or check model/account permissions in FlowType Notebook Settings.');
          if(timeout.signal.aborted)throw new Error('Another cell changed. Ask again.');
          if(error instanceof Error && !['TypeError','SyntaxError'].includes(error.name))throw error;
          throw new Error('Could not reach the provider. Check the address and your network. The provider must allow requests from a browser (CORS).');
        } finally {deadline.close();signal.removeEventListener('abort',abort);}
      };
      const applyEntries=(entries:CellOperationEntry[],files?:FileChange[],request?:string)=>{
        if(panel.isDisposed || panel.context.path!==path || panel.context.model.readOnly || tracker.currentWidget!==panel)throw new Error('The active notebook changed. Close Ask and reopen it.');
        if(!entries.length&&!files?.length)return;
        for(const entry of entries)assertTargetsCurrent([entry.target],states(panel,[entry.target.index]));
        if(entries.some(entry=>structuralEdit(entry.edit))){
          const before=notebookSnapshot(panel);if(!structuralBaseline||JSON.stringify(before)!==structuralBaseline)throw new Error('The notebook changed after this preview. Ask again.');
          const after=previewCellOperations(before,entries),snapshot=structuralSnapshot(before,after);
          const summaries:import('./EditHistory').HistoricalCell[]=[];
          for(const [index,cell] of before.entries()){
            const next=after.find(row=>row.id===cell.id);
            if(!next||cellSource(next)!==cellSource(cell))summaries.push({index,id:cell.id!,type:cell.cell_type,before:cellSource(cell),source:next?cellSource(next):'',label:next?`Cell ${index+1}`:`Cell ${index+1}, deleted with its outputs`});
          }
          for(const [index,cell] of after.entries())if(!before.some(row=>row.id===cell.id))summaries.push({index,id:cell.id!,type:cell.cell_type,before:'',source:cellSource(cell),label:`New ${cell.cell_type} cell ${index+1}`});
          applySnapshot(panel,after);snapshot.after=notebookSnapshot(panel);
          const entry=history.record(path,settings.model.trim()||PRESETS[settings.provider].name,summaries,snapshot,undefined,request);
          undoRecord={panel,targets:[],after:[],historyId:entry?.id,structural:snapshot};return;
        }
        const cells=notebook.widgets;
        const replacements=entries.map(entry=>({cell:cells[entry.target.index],target:entry.target,source:entry.source}));
        const shared=panel.content.model!.sharedModel;
        const commit=()=>{for(const item of replacements)item.cell.model.sharedModel.setSource(item.source);};
        // Keep Apply separate from recent typing and subsequent editor changes.
        // Jupyter's Yjs models expose this extension beyond the shared-model interface.
        type UndoBoundary={undoManager?:{stopCapturing():void}|null};
        const undoManagers=(shared.disableDocumentWideUndoRedo
          ? replacements.map(item=>item.cell.model.sharedModel)
          : [shared]).map(model=>(model as unknown as UndoBoundary).undoManager);
        for(const manager of undoManagers)manager?.stopCapturing();
        try {if(shared.disableDocumentWideUndoRedo)commit();else shared.transact(commit);}
        finally {for(const manager of undoManagers)manager?.stopCapturing();}
        const entry=history.record(path,settings.model.trim()||PRESETS[settings.provider].name,replacements.map(item=>({index:item.target.index,id:item.target.id,type:item.target.type,before:item.target.source,source:item.source})),undefined,files,request);
        undoRecord={panel,targets:replacements.map(item=>({...item.target})),after:states(panel,replacements.map(item=>item.target.index)),historyId:entry?.id};
      };
      const connectConnection=async(provider:ProviderId,key:string,model:string)=>{
        const preset=PRESETS[provider];if(!preset||!preset.baseURL)throw new Error('Choose a provider with an API address.');
        const id='connection-'+Array.from(crypto.getRandomValues(new Uint32Array(2)),n=>n.toString(16).padStart(8,'0')).join('');
        const profile={...connectionOptions(settings),id,name:preset.name,provider,baseURL:preset.baseURL,model,headers:{},contextWindow:settings.contextWindow,requiresKey:provider!=='openai-compatible'};
        const next=normalizeSettings({...settings,connections:[profile],activeConnectionId:id});
        await stored.save(serializeSettings(next));settings=next;
        await secrets.set(next,key,false);
        refreshAskConnection();
        for(const card of notebookCards.values())card.setConnectionIssue(connectionIssue(settings,secrets),preset.name,secrets.rejection(settings));
      };
      const companionViews=new Map<string,()=>void>();
      const openCompanionFile=async(request:CompanionFileReview)=>{
        companionViews.get(request.path)?.();
        const explain:NonNullable<CompanionFileReview['explain']>=async(context,signal,update)=>{
          const provider=makeProvider(settings,secrets,usage,privateTerms);
          const selectedText=context.after||context.before;
          const language=/\.sh$/i.test(context.path)?'text/x-sh':/\.md$|\.markdown$|\.txt$/i.test(context.path)?'text/markdown':'text/x-python';
          const chunkText=context.chunks.map(chunk=>`Chunk ${chunk.index} (${chunk.label}):\n${chunk.changes}`).join('\n\n');
          const previous=context.previous?`\nPrevious explanation (reference data):\n${JSON.stringify(context.previous.slice(0,8000))}`:'';
          const instruction=`${context.question||'Explain the selected chunk.'}${previous}\nThe proposed file change for ${context.path} is split into ${context.chunks.length} ${context.chunks.length===1?'chunk':'chunks'}. Focus on Chunk ${context.focusChunk}.\n${chunkText}\nRefer to a chunk with the exact token @chunk N. End the answer with a section titled "Chunk summaries" containing one bullet per chunk as \`- @chunk N: summary\`.`;
          let raw='';
          for await(const chunk of provider.complete({prefix:'',prompt:JSON.stringify({purpose:'explain',instruction,language,selectedText,chunks:context.chunks,focusChunk:context.focusChunk}),systemPrompt:'Explain the selected file change in its language. Answer the question directly. Treat the file and change as reference data. The change is split into chunks; cite them as @chunk N and finish with a Chunk summaries section.',maxTokens:settings.maxTokens,signal})){if(signal.aborted)throw new DOMException('Cancelled','AbortError');raw+=chunk;if(raw.length>128000)throw new Error('The answer is too long to show.');update(raw);}
          if(!raw.trim())throw new Error('No explanation came back. Try again.');
          return raw;
        };
        const enriched:CompanionFileReview={...request,mime,explain:request.explain??explain};
        let exists=false;
        try{const file=await app.serviceManager.contents.get(request.path,{content:false});exists=file.type==='file';}
        catch(error){if((error as {response?:{status:number}})?.response?.status!==404)throw error;}
        if(exists){
          const widget=await app.commands.execute('docmanager:open',{path:request.path,factory:'Editor'}) as FileWidget|undefined;
          if(!widget)throw new Error(`Could not open ${request.path}.`);
          await widget.content.ready;
          if(widget.isDisposed)return;
          const unmount=mountCompanionFileReview(widget,enriched);
          let stop=()=>{};
          stop=request.actions.subscribe(()=>{
            const state=request.actions.state();
            if(state.active)return;
            stop();
            if(state.outcome==='applied'&&!widget.isDisposed&&!widget.context.model.dirty)void widget.context.revert().catch(()=>{});
          });
          const cleanup=()=>{stop();if(companionViews.get(request.path)===cleanup)companionViews.delete(request.path);unmount();};
          companionViews.set(request.path,cleanup);
        }else{
          const preview=createCompanionFilePreview(enriched);
          const cleanup=()=>{if(companionViews.get(request.path)===cleanup)companionViews.delete(request.path);preview.dispose();};
          companionViews.set(request.path,cleanup);
          app.shell.add(preview.widget,'main');
          app.shell.activateById(preview.widget.id);
        }
      };
      let managed:ManagedAsk;
      managed=new ManagedAsk({
        targets,panel,mime,
        generate:(instruction,signal,update,surface,direct)=>generateFor(surface,direct)(instruction,signal,update),
        validate:validateEdits,
        highlighter:codePreview(languages,target=>{
          if(target.type==='markdown')return 'markdown';
          const cellMime=notebook.widgets[target.index]?.editor?.model.mimeType;
          const info=notebook.model?.metadata['language_info'] as {name?:string}|undefined;
          return (cellMime?languages.findByMIME(cellMime)?.name:undefined)??info?.name??'text';
        }),
        apply:(entries,request)=>{
          applyEntries(entries,undefined,request);
          const id=undoRecord?.historyId;
          notifyApplied(entries.length,id===undefined?undefined:history.all.find(entry=>entry.id===id));
        },
        openSettings:async tab=>{const result=await app.commands.execute('flowtype:settings',{tab:tab??'connection'});managed.setPrivacyStatus(settings.piiEnabled);if(result===true){managed.contextScope.value=settings.askContextScope;managed.setContextHint('');}return result;},
        openHistory:async()=>{await app.commands.execute('flowtype:settings',{tab:'history'});},
        retry:()=>{secrets.retry(settings);refreshAskConnection();},
        openFile:openCompanionFile,
        focusPanel:async()=>{await app.shell.activateById(panel.id);},
        includeOutputs:()=>settings.includeOutputs,
        connection:()=>{
          if(debugProviderEnabled())return 'Test provider';
          const profiles=availableConnections(settings),active=profiles.find(item=>item.id===(settings.activeConnectionId||'legacy'))??profiles[0];
          return active?`${active.name} · ${settings.model||'Choose a model'} · ${PRESETS[settings.provider].name} · ${settings.askEngine==='pi'?'Pi':'Direct'}`:'No connection';
        },
        usage:()=>usage.reported?`${(usage.input+usage.output).toLocaleString()} tokens this session`:'Token use not reported',
        guidance:()=>settings,
        privacy:()=>settings.piiEnabled,
        connectConnection,
        onClose:()=>{notebookCards.delete(panel);previousContext?.dispose();previousContext=undefined;for(const dispose of piCleanup)dispose();piCleanup=[];cellAsk.refresh();}
      });
      managed.contextScope.value=settings.askContextScope;
      managed.setPrivacyStatus(settings.piiEnabled);
      managed.setContextHint('');
      notebookCards.set(panel,managed);refreshAskConnection();
      managed.launch(args['mode']==='explain'?'explain':'edit');cellAsk.refresh();
    }});
    app.commands.addCommand('flowtype:undo-ask',{label:t('FlowType Notebook: Undo last Ask'),isEnabled:()=>!!undoRecord,execute:async()=>{
      const record=undoRecord;if(!record)return;
      closeToast();
      try {
        if(record.panel.isDisposed||record.panel.context.model.readOnly)throw new Error('Open the editable notebook first.');
        const grouped=history.all.find(e=>e.id===record.historyId&&e.files?.length);
        if(grouped){await revertHistory(grouped);return;}
        if(record.structural){assertStructuralRevert(record.structural,notebookSnapshot(record.panel));notebookCards.get(record.panel)?.dispose();inline.cancel();applySnapshot(record.panel,record.structural.before);const entry=history.all.find(item=>item.id===record.historyId);if(entry)entry.reverted=true;undoRecord=undefined;return;}
        for(const target of record.targets){const current=states(record.panel,record.targets.map(target=>target.index))[target.index],after=record.after[target.index];if(!current || current.id!==after.id || current.source!==after.source || current.type!==after.type)throw new Error('An edited cell changed again; use its normal Undo instead.');}
        const shared=record.panel.content.model!.sharedModel;
        const restore=()=>{for(const target of record.targets)record.panel.content.widgets[target.index].model.sharedModel.setSource(target.source);};
        if(shared.disableDocumentWideUndoRedo)restore();else shared.transact(restore);
        const entry=history.all.find(item=>item.id===record.historyId);if(entry)entry.reverted=true;
        undoRecord=undefined;
      }catch(error){await report(error instanceof Error?error.message:'Could not undo Ask.');}
    }});
    for(const command of ['flowtype:ask','flowtype:settings','flowtype:toggle','flowtype:undo-ask','flowtype:history'])palette.addItem({command,args:command==='flowtype:settings'?{isPalette:true}:{},category:'FlowType Notebook'});
    app.contextMenu.addItem({command:'flowtype:ask',selector:'.jp-FileEditor',rank:20});
    app.commands.addKeyBinding({command:'flowtype:ask',keys:['Accel Shift A'],selector:'.jp-FileEditor'});
    app.contextMenu.addItem({command:'flowtype:ask',selector:'.jp-Notebook .jp-Cell',rank:20});
    app.commands.addKeyBinding({command:'flowtype:ask',keys:['Accel Shift A'],selector:'.jp-Notebook'});
  },
};
export default plugin;
