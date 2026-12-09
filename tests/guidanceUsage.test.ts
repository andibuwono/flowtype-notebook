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

it('seeds editable skills only when skills have never been saved',async()=>{
  const {readFileSync}=await import('node:fs');
  const schema=JSON.parse(readFileSync(new URL('../schema/plugin.json',import.meta.url),'utf8'));
  const initial=normalizeGuidance({}).skills;
  expect(initial).toEqual(schema.properties.skills.default);
  expect(initial.length).toBeGreaterThan(0);
  expect(normalizeGuidance({skills:[]}).skills).toEqual([]);
  expect(normalizeGuidance({skills:initial.slice(1)}).skills).toEqual(initial.slice(1));
});

it('counts each request once on its UTC day across sessions and retains undated totals',async()=>{
  const data:Record<string,unknown>={older:{first:{requests:5,reported:0,input:0,output:0,reasoning:0}}};
  const exchange=async(patch?:Record<string,unknown>)=>Object.assign(data,patch);
  const first=new UsageLedger('a',exchange),second=new UsageLedger('b',exchange);
  const hour=new Date().toISOString().slice(0,13),day=hour.slice(0,10);
  first.note('first');first.note('first',{inputTokens:3,outputTokens:1});second.note('second');
  await Promise.all([first.totals(),second.totals()]);
  const reader=new UsageLedger('c',exchange);
  expect((await reader.totals()).get('first')?.requests).toBe(6);
  expect([...reader.dailyRequests]).toEqual([[day,2]]);
  expect([...reader.hourlyRequests]).toEqual([[hour,2]]);
});
