import {it,expect,vi} from 'vitest';
import {askNotebookContext} from '../src/AskNotebookContext';
import {captureAskContext} from '../src/NotebookContextCapture';
import {normalizeSettings} from '../src/config';
class Signal {callbacks=new Set<any>();connect(fn:any){this.callbacks.add(fn);}disconnect(fn:any){this.callbacks.delete(fn);}emit(change:any){for(const fn of this.callbacks)fn(this,change);}}
function fixture(){return {isDisposed:false,content:{widgets:Array.from({length:8},(_,index)=>({model:{type:index===6?'markdown':'code',sharedModel:{getSource:vi.fn(()=>`value_${index} = ${index}`),changed:new Signal()}}}))}};}
it('captures whole notebook source on both sides without selected targets or outputs',()=>{
 const panel=fixture(),capture=captureAskContext(panel as any,[3,4],'whole',4000,2)!;
 expect(capture.context.cells.map(cell=>cell.cell)).toEqual([1,2,3,6,7,8]);expect(capture.context.coverage).toEqual({available:6,included:6,truncated:0,limited:false});
 expect(JSON.stringify(capture.context)).not.toContain('outputs');capture.dispose();
});
it('selects previous and surrounding windows independently of inline context settings',()=>{
 const panel=fixture();
 const previous=captureAskContext(panel as any,[3],'previous',1000,2)!;expect(previous.context.cells.map(c=>c.cell)).toEqual([2,3]);previous.dispose();
 const surrounding=captureAskContext(panel as any,[3],'surrounding',1000,2)!;expect(surrounding.context.cells.map(c=>c.cell)).toEqual([2,3,5,6]);surrounding.dispose();
 expect(captureAskContext(panel as any,[3],'off',1000,2)).toBeUndefined();
});
it('invalidates a preview when following source changes, ignores outputs, and removes watchers',()=>{
 const panel=fixture(),stale=vi.fn(),capture=captureAskContext(panel as any,[3],'whole',4000,2,stale)!;
 panel.content.widgets[7].model.sharedModel.changed.emit({outputsChange:[]});expect(capture.valid()).toBe(true);
 panel.content.widgets[7].model.sharedModel.changed.emit({sourceChange:[]});expect(capture.valid()).toBe(false);expect(stale).toHaveBeenCalledOnce();
 capture.dispose();for(const cell of panel.content.widgets)expect(cell.model.sharedModel.changed.callbacks.size).toBe(0);
});
it('keeps JSON within budget, marks coverage, and preserves relevant future prose',()=>{
 const sources=Array.from({length:20},(_,index)=>({index,type:index===19?'markdown':'code',source:index===19?'Reporting contract: name customer_churn_model':`CONFIG_${index} = 1\n`+'# background detail\n'.repeat(200)}));
 const context=askNotebookContext(sources,10,3000,'whole','customer_churn_model Reporting contract')!;
 expect(JSON.stringify(context).length).toBeLessThanOrEqual(3000);expect(context.coverage.limited).toBe(true);expect(JSON.stringify(context)).toContain('customer_churn_model');expect(context.definitions.every(row=>row.cell<11)).toBe(true);
});
it('turns context off without reading cells and validates defaults',()=>{
 const panel=fixture();expect(captureAskContext(panel as any,[3],'whole',0,2)).toBeUndefined();for(const cell of panel.content.widgets)expect(cell.model.sharedModel.getSource).not.toHaveBeenCalled();
 expect(normalizeSettings({}).askContextScope).toBe('whole');expect(normalizeSettings({askContextScope:'bad',askContextTokens:99999}).askContextTokens).toBe(99999);
});
it('bounds escaped multilingual snippets in very small budgets',()=>{
 const context=askNotebookContext([{index:0,type:'code',source:'PARAM = 42\n'+('日本語\\"'.repeat(30000))},{index:2,type:'markdown',source:'Later guidance'}],1,600,'whole')!;
 expect(JSON.stringify(context).length).toBeLessThanOrEqual(600);expect(context.coverage.limited).toBe(true);
});
