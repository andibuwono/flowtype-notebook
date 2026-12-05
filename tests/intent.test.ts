import {it,expect} from 'vitest';
import {RecentEdits,intentInstructions} from '../src/completion/CompletionIntent';
it('expires edit signals and never retains inserted or deleted prose',()=>{
 const history=new RecentEdits();history.record(10,20,'confidential phrase',100);
 expect(JSON.stringify(history.nearby(10,101))).not.toContain('confidential');
 expect(history.nearby(1500,101)).toEqual([]);expect(history.nearby(10,20101)).toEqual([]);
 history.clear();expect(history.nearby(10,101)).toEqual([]);
});
it('bounds history and distinguishes formatting from deletion',()=>{
 const history=new RecentEdits();for(let i=0;i<20;i++)history.record(i,0,'x',100);
 expect(history.nearby(20,101)).toHaveLength(8);
 history.record(20,0,'\n  ',102);history.record(22,1,'',103);
 expect(history.nearby(22,104).slice(-2).map(e=>e.kind)).toEqual(['formatting','deleting']);
});
it('uses structure and recent formatting without permitting unrelated rewrites',()=>{
 const recent=[{kind:'formatting' as const,at:0,time:100}];
 expect(intentInstructions('table','| Cost |','|',true,recent)).toContain('all supported missing values');
 expect(intentInstructions('list','- ','',true,recent)).toContain('carry that pattern');
 expect(intentInstructions('prose','hello',' world',false,recent)).toContain('existing text on either side is read-only');
 expect(intentInstructions('prose','hello','',false,recent)).not.toContain('carry that pattern');
});

it('does not treat ordinary word spacing as formatting or invalidate typed-through cache guidance',()=>{
 const history=new RecentEdits();history.record(5,0,' ',100);
 expect(history.nearby(6,101)[0].kind).toBe('typing');
 expect(intentInstructions('prose','Some text','',false,history.nearby(6,101))).toBe(intentInstructions('prose','Some text','',false));
});
