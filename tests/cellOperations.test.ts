import {it,expect} from 'vitest';
import {previewCellOperations,structuralSnapshot,assertStructuralRevert,type CellJSON} from '../src/CellOperations';
import {captureTargets,parseEdits,replacedCell,partialEdits,askPrompt} from '../src/notebookEdits';
import {EditHistory} from '../src/EditHistory';
const cells=():CellJSON[]=>[
 {id:'a',cell_type:'code',source:'value = 1',metadata:{audit:'preserve'},execution_count:7,outputs:[{output_type:'stream',name:'stdout',text:'old result'}]},
 {id:'b',cell_type:'markdown',source:'# Notes',metadata:{tags:['keep']}},
 {id:'c',cell_type:'code',source:'print(value)',metadata:{},outputs:[],execution_count:null}
];
const targets=()=>captureTargets(cells().map(cell=>({id:cell.id!,type:cell.cell_type,source:cell.source as string})),[0,1]);
it('parses scoped insertions, deletions and sparse untouched anchors without accepting model IDs or metadata',()=>{
 const result=parseEdits(JSON.stringify({edits:[{id:'a',insertAfter:[{type:'markdown',source:'## Summary'}]},{id:'b',delete:true}]}),targets());
 expect(result[0].source).toBe('value = 1');expect(result[1]).toEqual({id:'b',source:'',delete:true});
 for(const value of [{id:'a',delete:true,source:''},{id:'a',delete:false},{id:'foreign',delete:true},{id:'a',insertBefore:[{type:'raw',source:'x'}]},{id:'a',insertAfter:[{type:'code',source:'x',id:'model-id'}]},{id:'a',insertAfter:[{type:'code',source:'x',metadata:{}}]},{id:'a',insertBefore:[]}])expect(()=>parseEdits(JSON.stringify({edits:[value]}),targets())).toThrow();
});
it('rejects structural changes to partial text selections and duplicate selected anchors',()=>{
 const range=captureTargets([{id:'a',type:'code',source:'value = 1'}],[0],{from:0,to:5});
 expect(()=>parseEdits('{"edits":[{"id":"a","delete":true}]}',range)).toThrow('whole-cell');
 expect(()=>parseEdits('{"edits":[{"id":"a","insertAfter":[{"type":"code","source":"pass"}]}]}',range)).toThrow('whole-cell');
 expect(()=>parseEdits('{"edits":[{"id":"a","delete":true},{"id":"a","delete":true}]}',targets())).toThrow();
});
it('dry-runs in original order with fresh IDs, preserving unmodified models data and not mutating input',()=>{
 const before=cells(),original=JSON.stringify(before),selected=targets(),edits=parseEdits('{"edits":[{"id":"a","insertBefore":[{"type":"markdown","source":"# Intro"}],"insertAfter":[{"type":"code","source":"value += 1"}]},{"id":"b","delete":true}]}',selected);let id=0;
 const after=previewCellOperations(before,edits.map(edit=>{const target=selected.find(target=>target.id===edit.id)!;return {target,source:replacedCell(target,edit),edit};}),()=>`new-${++id}`);
 expect(after.map(cell=>cell.id)).toEqual(['new-1','a','new-2','c']);expect(after[1]).toEqual(before[0]);expect(after[3]).toEqual(before[2]);expect(after[2]).toMatchObject({outputs:[],execution_count:null,metadata:{}});expect(after[0]).not.toHaveProperty('outputs');expect(JSON.stringify(before)).toBe(original);
 const snapshot=structuralSnapshot(before,after);expect(()=>assertStructuralRevert(snapshot,after)).not.toThrow();after[1].metadata={changed:true};expect(()=>assertStructuralRevert(snapshot,after)).toThrow('changed');expect(snapshot.before[0].metadata).toEqual({audit:'preserve'});
});
it('rejects stale anchors, an empty notebook and ID collisions before any writes',()=>{
 const target=targets()[0];expect(()=>previewCellOperations([{...cells()[0],source:'changed'}],[{target,source:'',edit:{id:'a',source:'',delete:true}}])).toThrow('changed');
 expect(()=>previewCellOperations([cells()[0]],[{target,source:'',edit:{id:'a',source:'',delete:true}}])).toThrow('at least one');
 expect(()=>previewCellOperations(cells(),[{target,source:target.source,edit:{id:'a',source:target.source,insertAfter:[{type:'code',source:''}]}}],()=> 'a')).toThrow('unique');
});
it('streams structural snippets as read-only source without making incomplete JSON applicable',()=>{
 const raw='{"edits":[{"id":"a","insertAfter":[{"type":"markdown","source":"## Summ';
 expect(partialEdits(raw,targets())[0].source).toContain('Insert markdown cell after:\n## Summ');expect(()=>parseEdits(raw,targets())).toThrow('Incomplete');
});
it('retains structural history including blank inserted cells, rejects changed output and bounds snapshot memory',()=>{
 const before=cells(),after=[...before,{id:'new',cell_type:'markdown',source:'',metadata:{}}],snapshot=structuralSnapshot(before,after),history=new EditHistory();
 const entry=history.record('test.ipynb','Mock',[{index:3,id:'new',type:'markdown',before:'',source:'',label:'Inserted blank cell'}],snapshot)!;
 expect(entry.cells).toHaveLength(1);expect(()=>history.assertRevertible(entry,[],after)).not.toThrow();
 const changed=JSON.parse(JSON.stringify(after));changed[0].outputs[0].text='new output';expect(()=>history.assertRevertible(entry,[],changed)).toThrow('changed');
 expect(()=>structuralSnapshot([{id:'huge',cell_type:'code',source:'x'.repeat(8000001)}],[])).toThrow('memory');
});
it('accepts the advertised exact-patch schema for short cells without echoing unchanged targets',()=>{
 expect(parseEdits('{"edits":[{"id":"a","changes":[{"find":"value = 1","replace":"value = 2"}]}]}',targets())).toEqual([{id:'a',source:'value = 2'}]);
});

it('labels structural permissions in the model context rather than implying a text range is a whole cell',()=>{
 const selected=captureTargets([{id:'a',type:'code',source:'value = 1'}],[0],{from:0,to:5});
 expect(JSON.parse(askPrompt('Improve',selected)).targets[0]).toMatchObject({selection:'text',allowCellOperations:false});
 expect(JSON.parse(askPrompt('Improve',targets())).targets[0]).toMatchObject({selection:'whole-cell',allowCellOperations:true});
});
