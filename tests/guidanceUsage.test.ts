import {expect,it} from 'vitest';
import {guidedInstruction,normalizeGuidance} from '../src/Guidance';
import {UsageLedger} from '../src/UsageLedger';

it('only includes bounded preferences and the selected skill',()=>{
  const values=normalizeGuidance({preferences:'p'.repeat(900),skills:[{name:'plots',instructions:'axis units'},{name:'sql',instructions:'inspect partitions'}]});
  expect(values.preferences).toHaveLength(800);
  const prompt=guidedInstruction('describe',values,'plots');
  expect(prompt).toContain('axis units');expect(prompt).not.toContain('partitions');
  expect(guidedInstruction('describe',{preferences:'',skills:values.skills})).toBe('describe');
});
it('includes each checked skill and omits unchecked skills',()=>{
  const guidance=normalizeGuidance({preferences:'Use clear names',skills:[
    {name:'Plots',instructions:'Label axes'},{name:'Tables',instructions:'Align columns'},
    {name:'SQL',instructions:'Inspect partitions'}
  ]});
  const manual=guidedInstruction('Review this cell',guidance,['Tables','Plots']);
  expect(manual).toContain('Align columns');expect(manual).toContain('Label axes');
  expect(manual).not.toContain('Inspect partitions');
  expect(guidedInstruction('Review this cell',guidance,[])).not.toContain('Label axes');
});
it('merges independent clients, retries snapshots, and keeps unattributed token counts unknown',async()=>{
  const saved:Record<string,unknown>={};let fail=true;
  const exchange=async(patch?:Record<string,unknown>)=>{
    if(patch){Object.assign(saved,patch);if(fail){fail=false;throw new Error('lost acknowledgement');}}
    return saved;
  };
  const a=new UsageLedger('a',exchange),b=new UsageLedger('b',exchange);
  a.note('conn');b.note('conn');b.note('conn',{inputTokens:12,outputTokens:3});a.note('another');
  await Promise.all([a.totals(),b.totals()]);
  const fresh=await new UsageLedger('new',exchange).totals();
  expect(fresh.get('conn')).toEqual({requests:2,input:12,output:3,reported:1,reasoning:0});
  expect(fresh.get('another')?.reported).toBe(0);
});

it('selects a clear match for a single-request task and skips ambiguous or unrelated skills',async()=>{
  const {matchingSkill}=await import('../src/Guidance');
  const quality={name:'Data quality',instructions:'Find missing values and duplicates.'};
  const plots={name:'Plot styling',instructions:'Use accessible axis labels.'};
  expect(matchingSkill('Which columns have missing values?',[quality,plots])).toBe(quality);
  expect(matchingSkill('Apply plot styling',[quality,plots])).toBe(plots);
  expect(matchingSkill('Explain this code',[quality,plots])).toBeUndefined();
  expect(matchingSkill('Find missing values',[quality,{...plots,instructions:quality.instructions}])).toBeUndefined();
});
