import {it,expect,vi,afterEach} from 'vitest';
import {NotebookInlineProvider,editorOffset,normalizeInline} from '../src/inline';
import {DEFAULTS,Usage} from '../src/config';
class Signal {callbacks=new Set<()=>void>();connect(fn:()=>void){this.callbacks.add(fn);}disconnect(fn:()=>void){this.callbacks.delete(fn);}emit(){for(const fn of this.callbacks)fn();}}
function fixture(complete:any,status:any=()=>{}){
 let source='value = useful ',cursor=source.length;
 const changed=new Signal(),selections=new Signal(),active=new Signal();
 const editor={hasFocus:()=>true,host:{addEventListener:()=>{},removeEventListener:()=>{}},getSelection:()=>({start:{line:0,column:cursor},end:{line:0,column:cursor}}),getOffsetAt:(pos:any)=>pos.column,getCursorPosition:()=>({line:0,column:cursor}),model:{selections:{changed:selections}}};
 const cell={model:{type:'code',sharedModel:{getSource:()=>source,changed}},editor};
 const panel={context:{path:'synthetic.ipynb'},isDisposed:false,content:{activeCell:cell,activeCellIndex:0,activeCellChanged:active,widgets:[cell]}};
 const settings={...DEFAULTS,delay:100};
 const provider=new NotebookInlineProvider({currentWidget:panel} as any,()=>settings,()=>({id:'test',name:'test',complete}),new Usage(),status);
 return {provider,panel,settings,move:(to:number)=>{cursor=to;selections.emit();},setSource:(value:string)=>{source=value;cursor=value.length;},request:()=>({text:source,offset:cursor} as any),context:{widget:panel,triggerKind:1} as any,change:()=>{source+='x';cursor++;changed.emit();}};
}
afterEach(()=>vi.useRealTimers());
it('fits absolute first-line indentation to the existing code prefix without dedenting later lines',()=>{
 const prefix='def f(values):\n    ';
 expect(normalizeInline('    if values:\n        return values[0]','code','\n',true,prefix)).toBe('if values:\n        return values[0]');
 expect(normalizeInline('return values[0]','code','\n',true,prefix)).toBe('return values[0]');
 expect(normalizeInline('  ','code','',false,prefix)).toBe('');
 expect(normalizeInline('    result','code','',true,'x = ')).toBe('    result');
 expect(normalizeInline('    indented','markdown','',true,'    ')).toBe('    indented');
});
it('debounces and streams cumulative native inline items',async()=>{
 vi.useFakeTimers();const complete=vi.fn(async function*(){yield ' + ex';yield 'tra';});const f=fixture(complete);
 const pending=f.provider.fetch(f.request(),f.context);expect(complete).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(99);expect(complete).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(1);const result=await pending;
 expect(result.items[0].insertText).toBe(' + ex');
 const updates=[];for await(const update of f.provider.stream(result.items[0].token!))updates.push(update.response);
 expect(updates.at(-1)).toMatchObject({insertText:' + extra',isIncomplete:false});f.provider.dispose();
});
it('cancels a pending debounce on typing without calling the API',async()=>{
 vi.useFakeTimers();const complete=vi.fn(async function*(){yield ' + extra';});const f=fixture(complete);
 const pending=f.provider.fetch(f.request(),f.context);f.change();await vi.advanceTimersByTimeAsync(100);
 expect((await pending).items).toEqual([]);expect(complete).not.toHaveBeenCalled();f.provider.dispose();
});
it('rejects an obsolete provider result after the cell changes',async()=>{
 vi.useFakeTimers();let release!:()=>void;const wait=new Promise<void>(resolve=>release=resolve);
 const f=fixture(async function*(){await wait;yield ' stale';});
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);f.change();release();
 expect((await pending).items).toEqual([]);f.provider.dispose();
});

it('maps native Unicode completion offsets to exact editor positions',()=>{
 expect(editorOffset('a🙂b',2)).toBe(3);expect(editorOffset('a🙂b',3)).toBe(4);expect(editorOffset('日本語',2)).toBe(2);
});

it('sends cell-specific read-only context without adding a classification call',async()=>{
 vi.useFakeTimers();const complete=vi.fn(async function*(){yield ' + extra';});const f=fixture(complete);
 const request={...f.request(),mimeType:'text/x-python'};
 const pending=f.provider.fetch(request,f.context);await vi.advanceTimersByTimeAsync(100);await pending;
 expect(complete).toHaveBeenCalledTimes(1);
 expect(complete.mock.calls[0][0].systemPrompt).toContain('text/x-python');
 expect(complete.mock.calls[0][0].systemPrompt).toContain('existing text on either side is read-only');
 expect(complete.mock.calls[0][0].prefix).toBe(request.text);
 f.provider.dispose();
});

it('announces waiting, request and ready states, then clears the cue on accept/cancel',async()=>{
 vi.useFakeTimers();const states:string[]=[];
 const f=fixture(async function*(){yield ' + extra';},(state:any)=>states.push(state.phase));
 const pending=f.provider.fetch(f.request(),f.context);expect(states.at(-1)).toBe('idle');
 await vi.advanceTimersByTimeAsync(100);const result=await pending;
 expect(states).not.toContain('requesting');expect(states.at(-1)).toBe('streaming');
 for await(const _ of f.provider.stream(result.items[0].token!)){}
 expect(states.at(-1)).toBe('ready');f.provider.cancel();expect(states.at(-1)).toBe('idle');f.provider.dispose();
});
it('reports an empty response and rejects a stale cue after typing',async()=>{
 vi.useFakeTimers();const states:string[]=[];const f=fixture(async function*(){},(state:any)=>states.push(state.phase));
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);
 expect((await pending).items).toEqual([]);expect(states.at(-1)).toBe('empty');
 const next=f.provider.fetch(f.request(),f.context);f.change();await vi.advanceTimersByTimeAsync(100);
 expect((await next).items).toEqual([]);expect(states.at(-1)).toBe('idle');f.provider.dispose();
});
it('preserves the timeout cue after an aborted request cleans up',async()=>{
 vi.useFakeTimers();const states:any[]=[];
 const f=fixture(async function*(request:any){await new Promise((_resolve,reject)=>request.signal.addEventListener('abort',()=>reject(new Error('abort'))));yield '';},(state:any)=>states.push(state));
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(60000);await pending;
 expect(states.at(-1)).toMatchObject({phase:'error',message:'The suggestion took too long.'});f.provider.dispose();
});

it('keeps completion working if a host status renderer throws',async()=>{
 vi.useFakeTimers();const complete=vi.fn(async function*(){yield ' + extra';});
 const f=fixture(complete,()=>{throw new Error('host layout unavailable');});
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);
 expect((await pending).items[0].insertText).toBe(' + extra');expect(complete).toHaveBeenCalledTimes(1);f.provider.dispose();
});

it('never resurrects an old timeout cue after cursor/source cancellation',async()=>{
 vi.useFakeTimers();const states:any[]=[];let release!:()=>void;const wait=new Promise<void>(resolve=>release=resolve);
 const f=fixture(async function*(){await wait;yield ' stale';},(state:any)=>states.push(state));
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);f.change();
 await vi.advanceTimersByTimeAsync(60000);expect(states.at(-1)).toMatchObject({phase:'idle'});
 release();expect((await pending).items).toEqual([]);f.provider.dispose();
});

it.each(['result = column_na','result = frame.col','result = var2'])('requests once after a pause in %s',async source=>{
 vi.useFakeTimers();const complete=vi.fn(async function*(){yield 'me';});const f=fixture(complete);f.setSource(source);
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(99);expect(complete).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(1);expect((await pending).items[0].insertText).toBe('me');expect(complete).toHaveBeenCalledOnce();f.provider.dispose();
});
it('does not request or show AI while the normal dropdown is active',async()=>{
 vi.useFakeTimers();const complete=vi.fn(async function*(){yield ' + extra';});const f=fixture(complete);
 f.panel.content.activeCell.editor.host.classList={contains:(name:string)=>name==='jp-mod-completer-active'} as any;
 expect((await f.provider.fetch(f.request(),f.context)).items).toEqual([]);expect(complete).not.toHaveBeenCalled();f.provider.dispose();
});

it('actually forwards earlier parameters in a notebook-labeled request and honors context off',async()=>{
 vi.useFakeTimers();const complete=vi.fn(async function*(){yield ' + extra';});const f=fixture(complete);
 const shared={getSource:()=> 'SEED = 42\nTEST_SIZE = 0.2',changed:new Signal()};
 f.panel.content.widgets.unshift({model:{type:'code',sharedModel:shared}} as any);f.panel.content.activeCellIndex=1;
 let pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);await pending;f.provider.cancel();
 expect(complete.mock.calls[0][0].prompt).toContain('READ_ONLY_NOTEBOOK_CONTEXT');expect(complete.mock.calls[0][0].prompt).toContain('SEED = 42');
 expect(complete.mock.calls[0][0].systemPrompt).toContain('Reuse their exact imports');
 f.settings.neighborCells=false;pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);await pending;
 expect(complete.mock.calls[1][0].prompt).not.toContain('SEED');f.provider.dispose();
});
it('buffers an unfinished Python expression until it becomes valid without another request',async()=>{
 vi.useFakeTimers();let release!:()=>void;const wait=new Promise<void>(resolve=>release=resolve);
 const complete=vi.fn(async function*(){yield 'sum(';await wait;yield 'values)';});const f=fixture(complete);
 f.setSource('answer = ');f.settings.minimumCharacters=0;
 let finished=false;const pending=f.provider.fetch(f.request(),f.context).then(result=>{finished=true;return result;});
 await vi.advanceTimersByTimeAsync(100);expect(finished).toBe(false);
 await vi.advanceTimersByTimeAsync(50);release();const result=await pending;
 expect(result.items[0].insertText).toBe('sum(values)');expect(complete).toHaveBeenCalledOnce();f.provider.dispose();
});
it('clears an initially valid stream if its final insertion introduces a syntax error',async()=>{
 vi.useFakeTimers();const f=fixture(async function*(){yield ' + value';yield ')';});
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);const first=await pending;
 expect(first.items[0].insertText).toBe(' + value');const updates=[];
 for await(const update of f.provider.stream(first.items[0].token!))updates.push(update.response);
 expect(updates.at(-1)).toMatchObject({insertText:'',isIncomplete:false});f.provider.dispose();
});
it('keeps a completed multiline insertion in the original ghost without writing source',async()=>{
 vi.useFakeTimers();const preview=vi.fn(),f=fixture(async function*(){yield 'sum(values)\nprint(answer)';});
 f.setSource('answer = ');f.settings.minimumCharacters=0;f.provider.setEditPreview(preview);
 const before=f.request().text,pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);const first=await pending;
 const updates=[];for await(const update of f.provider.stream(first.items[0].token!))updates.push(update.response);
 expect(updates.at(-1)).toMatchObject({insertText:'sum(values)\nprint(answer)',isIncomplete:false});
 expect(preview).not.toHaveBeenCalled();expect(f.request().text).toBe(before);f.provider.dispose();
});
it('uses the editor language when the completion request omits its MIME type',async()=>{
 vi.useFakeTimers();const f=fixture(async function*(){yield '42;';});
 f.setSource('const answer = ');Object.assign(f.panel.content.activeCell.editor.model,{mimeType:'text/javascript'});
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);
 expect((await pending).items[0].insertText).toBe('42;');f.provider.dispose();
});

it('retains a streamed leading newline and indentation after a block header',async()=>{
 vi.useFakeTimers();
 const f=fixture(async function*(){yield '\n';yield '    return value';});
 f.setSource('def identity(value):');
 const next=f.provider.fetch(f.request(),f.context);
 await vi.advanceTimersByTimeAsync(100);
 const result=await next;
 expect(result.items[0].insertText).toBe('\n    return value');
 for await(const update of f.provider.stream(result.items[0].token!))
   if(!update.response.isIncomplete)expect(update.response.insertText).toBe('\n    return value');
 f.provider.dispose();
});

it('drops a Markdown request while the new view still shows the previous cell',async()=>{
 const complete=vi.fn(async function*(){yield ' stale';}),f=fixture(complete);
 const cell=f.panel.content.activeCell;cell.model.type='markdown';
 Object.assign(cell.editor,{editor:{state:{doc:{toString:()=>'old'},selection:{main:{head:f.request().offset}}}}});
 expect(await f.provider.fetch(f.request(),f.context)).toEqual({items:[]});
 expect(complete).not.toHaveBeenCalled();f.provider.dispose();
});

it('discards remaining Markdown stream chunks when the caret leaves the original boundary',async()=>{
 vi.useFakeTimers();let resume!:()=>void;
 const phase=vi.fn(),f=fixture(async function*(){yield '- Check';await new Promise<void>(r=>{resume=r;});yield ' nulls.';},phase);
 f.panel.content.activeCell.model.type='markdown';
 const pending=f.provider.fetch(f.request(),f.context);await vi.advanceTimersByTimeAsync(100);
 const first=await pending;const next=f.provider.stream(first.items[0].token!).next();
 f.move(3);resume();expect((await next).done).toBe(true);
 expect(phase.mock.calls.at(-1)?.[0].phase).toBe('idle');f.provider.dispose();
});

it.each([['m'], ['mo', 'unt'], ['mount)']])('fits a mid-word response to the native insertion at the caret (%s)', async (...chunks) => {
  vi.useFakeTimers();
  const f = fixture(async function* () { yield* chunks; });
  const left = 'print(mean_a';
  const right = 'ount)';
  f.setSource(left + right);
  f.move(left.length);
  const pending = f.provider.fetch(f.request(), f.context);
  await vi.advanceTimersByTimeAsync(100);
  const {items} = await pending;
  expect(items).toEqual([{insertText: 'm'}]);
  expect(left + items[0].insertText + right).toBe('print(mean_amount)');
  f.provider.dispose();
});

it.each([false,true])('accepts only a grounded URL from a prior cell (provided=%s)', async provided=>{
  vi.useFakeTimers();
  const url='https://prod.example.org/service';
  const complete=vi.fn(async function*(){yield 'https://';yield 'prod.example.org/service';});
  const f=fixture(complete);
  const active=f.panel.content.activeCell;
  active.model.type='markdown';
  const reference={...active,model:{...active.model,sharedModel:{...active.model.sharedModel,
    getSource:()=>provided?'Production endpoint: '+url:'Staging endpoint: https://stage.example.org'}}};
  f.panel.content.widgets.unshift(reference);
  f.panel.content.activeCellIndex=1;
  f.settings.neighborCells=true;
  f.setSource('The vendor has not provided the production endpoint.\n\nProduction URL: ');
  const pending=f.provider.fetch(f.request(),f.context);
  await vi.advanceTimersByTimeAsync(100);
  expect((await pending).items).toEqual(provided?[{insertText:url}]:[]);
  expect(complete).toHaveBeenCalledTimes(provided?1:0);
  f.provider.dispose();
});

it('uses notebook Python metadata for a plain-text editor and completes the open subscript',async()=>{
  vi.useFakeTimers();
  const f=fixture(async function*(){yield 'sales["status"]';yield ' == "paid"';});
  Object.assign(f.panel.content,{model:{getMetadata:()=>({name:'python',mimetype:'text/x-python'})}});
  const prefix='# Keep only paid sales.\npaid = sales.loc[';
  f.setSource(prefix+'\n');f.move(prefix.length);
  const pending=f.provider.fetch({...f.request(),mimeType:'text/plain'},f.context);
  await vi.advanceTimersByTimeAsync(100);
  expect((await pending).items).toEqual([{insertText:'sales["status"] == "paid"]'}]);
  f.provider.dispose();
});

it('keeps fragmented provider commentary out of the ghost even when a URL is available',async()=>{
  vi.useFakeTimers();
  const f=fixture(async function*(){yield 'Empty, so no';yield 'Empty text: the pr';yield 'No insertionpoint is ex';});
  f.panel.content.activeCell.model.type='markdown';
  f.setSource('Production endpoint: https://example.org\nProduction URL: ');
  const pending=f.provider.fetch(f.request(),f.context);
  await vi.advanceTimersByTimeAsync(100);
  expect((await pending).items).toEqual([]);
  f.provider.dispose();
});

it('finishes an offered item behind the native dropdown at the same cursor',async()=>{
 vi.useFakeTimers();
 const states:string[]=[];
 const f=fixture(async function*(){yield ' + ex';yield 'tra';},(state:any)=>states.push(state.phase));
 const pending=f.provider.fetch(f.request(),f.context);
 await vi.advanceTimersByTimeAsync(100);
 const {items}=await pending;
 f.panel.content.activeCell.editor.host.classList={contains:(name:string)=>name==='jp-mod-completer-active'} as any;
 const updates=[];
 for await(const update of f.provider.stream(items[0].token!))updates.push(update.response);
 expect(updates.at(-1)).toMatchObject({isIncomplete:false,insertText:' + extra'});
 expect(states.at(-1)).toBe('ready');
 f.provider.dispose();
});
