import {it,expect} from 'vitest';
import {blankLineRange,needsBlankLineTrigger} from '../src/completion/AutomaticTrigger';
it('limits the native fallback to a blank line after useful source',()=>{
 for(const code of ['def transform(x):\n    ','# Summarize the data\n','## Analysis\n\n'])expect(needsBlankLineTrigger(code,code.length)).toBe(true);
 for(const code of ['','    ','\n    ','answer = ','frame.','return answer'])expect(needsBlankLineTrigger(code,code.length)).toBe(false);
});
it('targets only horizontal whitespace on the complete physical line',()=>{
 const source='first\n \t  \nnext';
 for(let cursor=6;cursor<=10;cursor++)expect(blankLineRange(source,cursor)).toEqual({from:6,to:10});
 expect(blankLineRange('\nnext',0)).toEqual({from:0,to:0});
 expect(blankLineRange('  # note',1)).toBeUndefined();
 expect(blankLineRange('value  ',6)).toBeUndefined();
 expect(needsBlankLineTrigger('  \nnext',1)).toBe(true);
});
