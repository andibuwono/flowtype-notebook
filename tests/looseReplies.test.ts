import {expect,it} from 'vitest';
import {captureTargets,parseEdits} from '../src/notebookEdits';

const cells=(...ids:string[])=>captureTargets(ids.map(id=>({id,type:'code',source:'old '+id})),ids.map((_,i)=>i));
const parse=(edits:unknown[],targets=cells('a'),tail='')=>parseEdits(JSON.stringify({edits})+tail,targets);
const use={type:'markdown',source:'Use'},check={type:'code',source:'assert y'};

it('places new cells that a reply lists as their own entries',()=>{
 const one=[{id:'a',source:'y',insertAfter:[use,check]}];
 expect(parse([{id:'a',source:'y'},use,{...check,note:'Checks'}])).toEqual(one);
 expect(parse([{id:'a',source:'y'},{...use,insertAfter:true},{...check,insertAfter:true}])).toEqual(one);
 const two=[{id:'a',source:'x'},{id:'b',source:'y',insertAfter:[use,check]}],base=[{id:'a',source:'x'},{id:'b',source:'y'}];
 expect(parse([...base,{...use,insertAfter:'b'},{...check,insertAfter:'b'}],cells('a','b'))).toEqual(two);
 expect(parse([...base,{id:'c',insertAfter:'b',cells:[use,check],note:'New'}],cells('a','b'))).toEqual(two);
});
it('still rejects entries whose place or content is unclear',()=>{
 const base=[{id:'a',source:'x'},{id:'b',source:'y'}];
 expect(()=>parse([...base,use],cells('a','b'))).toThrow();
 expect(()=>parse([use])).toThrow();
 expect(()=>parse([{id:'a',source:'y'},{...use,insertAfter:'unknown'}])).toThrow();
 expect(()=>parse([{id:'a',delete:true},use])).toThrow();
 expect(()=>parse([{id:'a',source:'y'},{...use,extra:1}])).toThrow();
 expect(()=>parse([{id:'a',source:'y'},use,use,use,use,use])).toThrow();
 expect(()=>parse([{id:'a',source:'y'},{source:'z',insertAfter:[use]}])).toThrow();
});
it('drops a stray closing quote but not a reply that was cut off',()=>{
 for(const tail of ['"','`','\n```'])expect(parse([{id:'a',source:'y'}],cells('a'),tail)).toEqual([{id:'a',source:'y'}]);
 const raw=JSON.stringify({edits:[{id:'a',source:'y = {}'}]});
 for(let end=1;end<raw.length;end++)expect(()=>parseEdits(raw.slice(0,end),cells('a'))).toThrow();
 expect(()=>parse([{id:'a',source:'y'}],cells('a'),' and more')).toThrow();
});
