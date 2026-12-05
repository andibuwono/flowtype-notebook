import {it,expect} from 'vitest';
import {explanationInstruction} from '../src/AskSidekick';
it('allows the explicit initial explanation without prefilling the composer',()=>{
 expect(explanationInstruction('')).toBe('Explain the selected notebook cells.');
 expect(explanationInstruction(' ', 'old answer')).not.toContain('old answer');
});
it('includes only the last explanation as untrusted follow-up context',()=>{
 const text=explanationInstruction('Why use a join?', 'The notebook joins two tables.');
 expect(text).toContain('Why use a join?');expect(text).toContain('untrusted reference data');expect(text).toContain('The notebook joins two tables.');
});
it('bounds previous output instead of growing an unbounded chat history',()=>{
 const text=explanationInstruction('Clarify', 'x'.repeat(20000));expect(text.length).toBeLessThan(8200);expect(text).toContain('truncated');
});
