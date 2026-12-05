import {it,expect} from 'vitest';
import {askKeyAction} from '../src/completion/AskKeys';
function key(value:string,flags:Partial<KeyboardEvent>={}){return {key:value,ctrlKey:false,metaKey:false,shiftKey:false,altKey:false,isComposing:false,repeat:false,...flags};}
it('distinguishes generate from apply on Control and Command keyboards',()=>{
 for(const modifier of [{ctrlKey:true},{metaKey:true}]){
  expect(askKeyAction(key('Enter',modifier))).toBe('generate');
  expect(askKeyAction(key('Enter',{...modifier,shiftKey:true}))).toBe('apply');
 }
});
it('preserves newlines and leaves unrelated modifiers alone',()=>{
 expect(askKeyAction(key('Enter'))).toBeUndefined();
 expect(askKeyAction(key('Enter',{shiftKey:true}))).toBeUndefined();
 expect(askKeyAction(key('Enter',{ctrlKey:true,altKey:true}))).toBeUndefined();
 expect(askKeyAction(key('Escape'))).toBe('close');
 expect(askKeyAction(key('Escape',{shiftKey:true}))).toBeUndefined();
});
it('never submits or applies during IME composition or key autorepeat',()=>{
 for(const flags of [{isComposing:true},{repeat:true}])for(const value of ['Enter','Escape'])
  expect(askKeyAction(key(value,{ctrlKey:value==='Enter',shiftKey:value==='Enter',...flags}))).toBeUndefined();
});
