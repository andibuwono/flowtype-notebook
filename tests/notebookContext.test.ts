import {it,expect,vi} from 'vitest';
import {notebookContext,inlineNotebookPrompt} from '../src/NotebookContext';
import {captureNotebookContext} from '../src/NotebookContextCapture';
import {DEFAULTS} from '../src/config';
import {askPrompt,captureTargets,parseEdits} from '../src/notebookEdits';
it('keeps earlier parameters and nearest definitions when a large older cell competes for budget',()=>{
 const context=notebookContext([{index:0,type:'code',source:'SEED = 42\nTEST_SIZE = 0.2\n'+('# long unrelated detail\n'.repeat(400))},{index:1,type:'code',source:'features = ["age", "income"]\nmodel = train(features)'},{index:3,type:'code',source:'future_only = True'}],2,3000)!;
 const prompt=inlineNotebookPrompt('result = fit(',')',context);
 expect(prompt).toContain('SEED = 42');expect(prompt).toContain('features');expect(prompt).not.toContain('future_only');
 expect(JSON.stringify(context).length).toBeLessThanOrEqual(3000);expect(context.activeCell).toBe(3);
 expect(context.cells.map(c=>c.cell)).toEqual([...context.cells.map(c=>c.cell)].sort((a,b)=>a-b));
});
it('bounds escaped and multilingual source and never forwards cell outputs',()=>{
 const source='params = "'+('日本語\\"'.repeat(3000))+'"';
 const context=notebookContext([{index:0,type:'code',source,outputs:'never-send-output'} as any],1,800)!;
 expect(JSON.stringify(context).length).toBeLessThanOrEqual(800);expect(JSON.stringify(context)).not.toContain('never-send-output');
 expect(context.cells[0].truncated).toBe(true);
 expect(notebookContext([{index:0,type:'code',source}],1,0)).toBeUndefined();
});
it('sends read-only earlier cells to Ask without allowing them as edit targets',()=>{
 const targets=captureTargets([{id:'earlier',type:'code',source:'SEED = 42'},{id:'current',type:'code',source:'fit(data)'}],[1]);
 const context=notebookContext([{index:0,type:'code',source:'SEED = 42'}],1,1000)!;
 const prompt=JSON.parse(askPrompt('Use the seed',targets,context));
 expect(prompt.notebookMarkdown).toContain('SEED = 42');expect(prompt.readOnlyNotebookContext.cells[0].editable).toBe(false);expect(prompt.targets[0].cell).toBe(2);
 expect(()=>parseEdits('{"edits":[{"id":"earlier","source":"SEED = 0"}]}',targets)).toThrow();
});
class Signal {callbacks=new Set<(sender:unknown,change:any)=>void>();connect(fn:any){this.callbacks.add(fn);}disconnect(fn:any){this.callbacks.delete(fn);}emit(change:any){for(const fn of this.callbacks)fn(this,change);}}
it('invalidates context on source edits and cell movement, while ignoring outputs',()=>{
 const changed=new Signal(),getSource=vi.fn(()=> 'SEED = 42');const cell={model:{type:'code',sharedModel:{getSource,changed}}};
 const panel={isDisposed:false,content:{widgets:[cell]}};
 const stale=vi.fn(),capture=captureNotebookContext(panel as any,1,DEFAULTS,new Set(),stale)!;
 changed.emit({outputsChange:[]});expect(capture.valid()).toBe(true);
 changed.emit({sourceChange:[{insert:'x'}]});expect(capture.valid()).toBe(false);expect(stale).toHaveBeenCalledTimes(1);
 capture.dispose();expect(changed.callbacks.size).toBe(0);
 const moved=captureNotebookContext(panel as any,1,DEFAULTS)!;panel.content.widgets=[];expect(moved.valid()).toBe(false);moved.dispose();
});
it('does not read other cells when context is off and excludes selected targets',()=>{
 const getSource=vi.fn(()=> 'private = 42'),cell={model:{type:'code',sharedModel:{getSource,changed:new Signal()}}};const panel={isDisposed:false,content:{widgets:[cell]}};
 expect(captureNotebookContext(panel as any,1,{...DEFAULTS,neighborCells:false})).toBeUndefined();expect(getSource).not.toHaveBeenCalled();
 expect(captureNotebookContext(panel as any,1,DEFAULTS,new Set([0]))).toBeUndefined();expect(getSource).not.toHaveBeenCalled();
});
it('prioritizes relevant earlier definitions over a nearer unrelated cell under a small budget',()=>{
 const context=notebookContext([
  {index:0,type:'code',source:'import pandas as pd\nSEED = 73\nfeatures = pd.read_csv("synthetic.csv")'},
  {index:1,type:'code',source:'unrelated = "'+('noise '.repeat(200))+'"'}
 ],2,750,'model.fit(features)\n# Reuse SEED')!;
 expect(JSON.stringify(context)).toContain('SEED = 73');expect(JSON.stringify(context)).toContain('features =');
 expect(JSON.stringify(context).length).toBeLessThanOrEqual(750);
 expect(context.cells[0].cell).toBe(1);
});
it('keeps the nearest rebinding of a relevant name and returns document order',()=>{
 const context=notebookContext([
  {index:0,type:'code',source:'SEED = 1'},
  {index:1,type:'code',source:'SEED = 73\nTEST_SIZE = 0.27'},
  {index:3,type:'code',source:'SEED = 999'}
 ],2,500,'split(data, random_state=SEED)')!;
 expect(JSON.stringify(context)).toContain('SEED = 73');expect(JSON.stringify(context)).not.toContain('999');
 expect(context.cells.map(c=>c.cell)).toEqual([...context.cells.map(c=>c.cell)].sort());
});
it('retains a relevant definition from the middle of a long cell',()=>{
 const source='# unrelated\n'.repeat(100)+'def transform(frame):\n    return frame.dropna()\n'+'# more unrelated\n'.repeat(100);
 const context=notebookContext([{index:0,type:'code',source}],1,900,'result = transform(frame)')!;
 expect(context.cells[0].source).toContain('def transform(frame):');
 expect(context.cells[0].source).toContain('return frame.dropna()');
 expect(JSON.stringify(context).length).toBeLessThanOrEqual(900);
});
it('recognizes short data-science identifiers and bounds multilingual context at every budget',()=>{
 const cells=[{index:0,type:'code',source:'x = [1, 2]\ny = [3, 4]'},
  {index:1,type:'markdown',source:'日本語 "\\" '.repeat(300)}];
 for(let limit=128;limit<=1400;limit+=37){
  const context=notebookContext(cells,2,limit,'axes.plot(x, y)');
  if(context)expect(JSON.stringify(context).length).toBeLessThanOrEqual(limit);
 }
 expect(JSON.stringify(notebookContext(cells,2,500,'axes.plot(x, y)'))).toContain('x = [1, 2]');
});
