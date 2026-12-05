import {it,expect} from 'vitest';
import {ASK_INTENTS,askIntentInstruction} from '../src/AskIntent';
it('keeps explicit editing and read-only explanation instructions intact',()=>{
 expect(askIntentInstruction('edit','  Preserve the existing API  ')).toBe('Preserve the existing API');
 expect(askIntentInstruction('explain','Explain this error')).toBe('Explain this error');
});
it('adds intent constraints without losing the user instruction or claiming execution',()=>{
 for(const intent of ['optimize','test','fix'] as const){const text=askIntentInstruction(intent,'Use the threshold defined above');expect(text).toContain('User instruction:\nUse the threshold defined above');}
 expect(askIntentInstruction('test','Add assertions')).toContain('never run tests or fabricate results');
 expect(askIntentInstruction('optimize','Improve this')).toContain('Preserve behavior');
});
it('does not turn an empty instruction into an implicit request',()=>{
 for(const item of ASK_INTENTS)expect(askIntentInstruction(item.id,'  ')).toBe('');
 expect(new Set(ASK_INTENTS.map(item=>item.id)).size).toBe(ASK_INTENTS.length);
});
