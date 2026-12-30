import {afterEach,expect,it} from 'vitest';
import type {ITranslator} from '@jupyterlab/translation';
import {TRANSLATION_DOMAIN,setTranslator,t,tn} from '../src/i18n';
import {ruleCode,ruleName} from '../src/privacy/PrivacyRulesUI';

afterEach(()=>setTranslator(undefined));

it('keeps English msgids and plural forms unchanged without a catalog',()=>{
 setTranslator(undefined);
 expect(t('Save')).toBe('Save');
 expect(t('Connected,')).toBe('Connected,');
 expect(t('Use current kernel member names')).toBe('Use current kernel member names');
 expect(tn('model','models',1)).toBe('model');
 expect(tn('model','models',2)).toBe('models');
 expect(ruleName('ORDER_NUMBERS')).toBe('Order numbers');
});

it('uses the flowtype-notebook translator bundle for Settings strings',()=>{
 const domains:string[]=[];
 const translator={
  load:(domain:string)=>{
   domains.push(domain);
   return {
    __:(msgid:string)=>({'Save':'Simpan','Connected,':'Terhubung,','Order numbers':'Nomor pesanan'} as Record<string,string>)[msgid]??msgid,
    _n:(msgid:string,msgidPlural:string,count:number)=>(count===1?({'model':'model'} as Record<string,string>)[msgid]??msgid:({'models':'unit'} as Record<string,string>)[msgidPlural]??msgidPlural)
   };
  }
 } as unknown as ITranslator;
 setTranslator(translator);
 expect(domains).toEqual([TRANSLATION_DOMAIN]);
 expect(t('Save')).toBe('Simpan');
 expect(t('Connected,')).toBe('Terhubung,');
 expect(tn('model','models',2)).toBe('unit');
 expect(ruleName('ORDER_NUMBERS')).toBe('Nomor pesanan');
 expect(ruleCode('Nomor pesanan')).toBe('ORDER_NUMBERS');
});
