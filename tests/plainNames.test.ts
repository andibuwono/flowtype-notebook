import {expect,it} from 'vitest';
import {EditHistory} from '../src/EditHistory';
import {ruleCode,ruleName} from '../src/privacy/PrivacyRulesUI';
import {DEFAULT_PII_RULES} from '../src/privacy/RegexRules';
it('shows a plain name for every built-in rule and stores the same code again',()=>{
 for(const {name} of DEFAULT_PII_RULES){expect(ruleName(name)).not.toBe(name);expect(ruleCode(ruleName(name))).toBe(name);}
});
it('turns a typed rule name into a valid code',()=>{
 expect(ruleCode('Order numbers')).toBe('ORDER_NUMBERS');expect(ruleName('ORDER_NUMBERS')).toBe('Order numbers');expect(ruleCode('  ')).toBe('');
});
it('names a change after the request',()=>{
 const history=new EditHistory(),cell={index:0,id:'a',type:'code',before:'a',source:'b'};
 expect(history.record('a.ipynb','model',[cell],undefined,undefined,'Handle empty stores')?.title).toBe('Handle empty stores');
 expect(history.record('a.ipynb','model',[cell])?.title).toBeUndefined();
});
