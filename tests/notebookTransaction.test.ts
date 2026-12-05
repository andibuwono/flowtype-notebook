import {it,expect} from 'vitest';
import {YNotebook} from '@jupyter/ydoc';
import {applyCellSnapshot} from '../src/NotebookTransaction';
import type {CellJSON} from '../src/CellOperations';
it.each([false,true])('applies mixed insert/delete atomically against actual Yjs cells and restores deleted metadata/outputs (cell Undo mode %s)',disabled=>{
 const model=new YNotebook({disableDocumentWideUndoRedo:disabled});
 try{
  model.insertCells(0,[{id:'a',cell_type:'code',source:'x=1',metadata:{},outputs:[],execution_count:null},{id:'b',cell_type:'code',source:'old=1',metadata:{audit:'keep'},outputs:[{output_type:'stream',name:'stdout',text:'saved'}],execution_count:7},{id:'c',cell_type:'markdown',source:'# Keep',metadata:{tags:['keep']}}]);
  const before=model.cells.map(cell=>cell.toJSON() as CellJSON),first=model.cells[0],last=model.cells[2];let events=0;model.changed.connect(()=>events++);
  const desired=[{...before[0],source:'x=2'},{id:'new',cell_type:'markdown',source:'# Inserted',metadata:{}},before[2]];
  applyCellSnapshot(model,desired);expect(model.cells.map(cell=>cell.id)).toEqual(['a','new','c']);expect(model.cells[0]).toBe(first);expect(model.cells[2]).toBe(last);expect(model.cells[0].getSource()).toBe('x=2');expect(events).toBe(1);
  if(!disabled){model.undo();expect(model.cells.map(cell=>cell.toJSON())).toEqual(before);model.redo();expect(model.cells.map(cell=>cell.toJSON())).toEqual(desired);}
  applyCellSnapshot(model,before);expect(model.cells.map(cell=>cell.toJSON())).toEqual(before);
 }finally{model.dispose();}
});
it('rejects duplicate IDs and reorder before touching the model',()=>{
 const model=new YNotebook();try{model.insertCells(0,[{id:'a',cell_type:'markdown',source:'A',metadata:{}},{id:'b',cell_type:'markdown',source:'B',metadata:{}}]);const before=model.cells.map(cell=>cell.toJSON() as CellJSON);expect(()=>applyCellSnapshot(model,[before[1],before[0]])).toThrow('reordering');expect(()=>applyCellSnapshot(model,[before[0],before[0]])).toThrow('identities');expect(model.cells.map(cell=>cell.toJSON())).toEqual(before);}finally{model.dispose();}
});
