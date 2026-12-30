import {describe,expect,it} from 'vitest';
import {lineDiff,streamDiff} from '../src/diff';
const show=(before:string,draft:string)=>streamDiff(before,draft).rows.map(row=>({same:' ',add:'+',remove:'-'})[row.kind]+row.text);
const before='def average(orders):\n    return total(orders)\n# end';
describe('a change that is still being written',()=>{
 it('keeps every existing line neutral before the first finished line',()=>{
  expect(show(before,'')).toEqual([' def average(orders):','     return total(orders)',' # end']);
  expect(show(before,'def ave')).toEqual(show(before,''));
 });
 it('adds lines in place and leaves unreached lines neutral',()=>{
  const {rows,writing}=streamDiff(before,'def average(orders):\n    if not orders:\n        ret');
  expect(rows.map(row=>row.kind)).toEqual(['same','add','add','same','same']);
  expect(rows[writing].text).toBe('        ret');
 });
 it('removes a line only after the model has written past it',()=>{
  expect(show(before,'def average(orders):\n    return 0\n').filter(row=>row.startsWith('-'))).toEqual([]);
  expect(show(before,'def average(orders):\n    return 0\n# end\n')).toContain('-    return total(orders)');
 });
 it('does not take a new blank line as proof that existing lines are gone',()=>{
  expect(show('first\nsecond\n\nlast','first\n\n').some(row=>row.startsWith('-'))).toBe(false);
 });
 it('never shows a removal that the finished diff does not have, while text only grows',()=>{
  const after='def average(orders):\n    if not orders:\n        return 0\n    return total(orders)\n# end',final=lineDiff(before,after).filter(row=>row.kind==='remove');
  for(let at=0;at<=after.length;at++)expect(streamDiff(before,after.slice(0,at)).rows.filter(row=>row.kind==='remove')).toEqual(final);
 });
 it('stays cheap and neutral for a large change',()=>{
  const old=Array.from({length:3000},(_,i)=>'old '+i).join('\n'),start=performance.now();
  const {rows}=streamDiff(old,Array.from({length:3000},(_,i)=>'new '+i).join('\n'));
  expect(rows.some(row=>row.kind==='remove')).toBe(false);expect(performance.now()-start).toBeLessThan(500);
 });
});
