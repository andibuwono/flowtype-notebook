import {it,expect} from 'vitest';
import {explanationSources} from '../src/ExplanationSources';
it('allows selected source and sent excerpts, without reading unseen cells',()=>{
 const target={id:'a',index:0,type:'code',source:'abcdef',selected:'bcd',from:1,to:4};
 const context={activeCell:1,definitions:[{cell:3,lines:['x = 2']},{cell:2,lines:['only outline']}],cells:[{cell:2,type:'markdown',source:'Included excerpt',truncated:true},{cell:99,type:'code',source:'bad',truncated:false}]};
 const rows=explanationSources([target],context,[{id:'a',type:'code'},{id:'b',type:'markdown'},{id:'c',type:'code'},{id:'d',type:'code'}]);
 expect(rows).toEqual([{id:'a',index:0,type:'code',source:'bcd',kind:'selected',truncated:true},{id:'b',index:1,type:'markdown',source:'Included excerpt',kind:'context',truncated:true},{id:'c',index:2,type:'code',source:'x = 2',kind:'context',truncated:true}]);
 expect(rows.some(row=>row.id==='d')).toBe(false);
});
it('keeps selected cells authoritative when references overlap them',()=>{
 const target={id:'a',index:0,type:'code',source:'original',selected:'original',from:0,to:8};
 expect(explanationSources([target],{activeCell:1,definitions:[],cells:[{cell:1,type:'code',source:'other',truncated:false}]},[{id:'a',type:'code'}])[0]).toMatchObject({source:'original',kind:'selected',truncated:false});
});
