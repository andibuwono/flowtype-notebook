import {it,expect} from 'vitest';
import {EditHistory,selectionGroups} from '../src/EditHistory';
const cell={id:'a',index:0,type:'code',before:'x=1',source:'x=2'};
it('keeps only the last 100 applied edits without unchanged snapshots',()=>{
 const history=new EditHistory();expect(history.record('n','model',[{...cell,before:cell.source}])).toBeUndefined();
 for(let i=0;i<105;i++)history.record('n','model',[cell]);
 expect(history.all).toHaveLength(100);expect(history.all[0].id).toBe(105);expect(history.all.at(-1)?.id).toBe(6);
 history.clear();expect(history.all).toHaveLength(0);
});
it('bounds memory and copies snapshots rather than retaining editable input',()=>{
 const history=new EditHistory(100,12);history.record('n','m',[cell]);history.record('n','m',[cell]);history.record('n','m',[cell]);expect(history.all).toHaveLength(2);
 const input={...cell};history.record('n','m',[input]);input.source='bad';expect(history.all[0].cells[0].source).toBe('x=2');
});
it('checks all cell identities and source before allowing a revert',()=>{
 const history=new EditHistory(),entry=history.record('n','m',[cell,{...cell,id:'b',index:1}])!;
 const current=[{...cell},{...cell,id:'b'}];expect(()=>history.assertRevertible(entry,current)).not.toThrow();
 for(const patch of [{id:'other'},{source:'new edit'},{type:'markdown'}])expect(()=>history.assertRevertible(entry,[current[0],{...current[1],...patch}])).toThrow('changed');
 entry.reverted=true;expect(()=>history.assertRevertible(entry,current)).toThrow('no longer');
});
it('merges only truly adjacent cells, including unordered selections',()=>{
 expect(selectionGroups([5,1,2,2,6,8])).toEqual([[1,2],[5,6],[8]]);expect(selectionGroups([])).toEqual([]);
});
