import {describe,expect,it} from 'vitest';
import {draftGuidance} from '../src/GuidanceDraft';
import type {CompletionProvider,CompletionRequest} from '../src/providers/types';

function provider(raw:string,inspect?:(request:CompletionRequest)=>void):CompletionProvider{
  return {id:'test',name:'Test',async *complete(request){inspect?.(request);yield raw.slice(0,4);yield raw.slice(4);}};
}

describe('guidance drafting',()=>{
  it('sends a bounded request containing only the guidance brief',async()=>{
    const mock=provider('{"text":"Use pandas."}',request=>{
      expect(JSON.parse(request.prompt!)).toEqual({purpose:'draft-guidance',kind:'preference',description:'Prefer pandas'});
      expect(request.maxTokens).toBe(100);
    });
    expect(await draftGuidance(mock,'preference','Prefer pandas',100,new AbortController().signal)).toEqual({kind:'preference',text:'Use pandas.'});
  });
  it('validates a complete named skill',async()=>{
    const mock=provider('{"name":"Review","instructions":"Check units."}');
    await expect(draftGuidance(mock,'skill','Review',1024,new AbortController().signal)).resolves.toEqual({kind:'skill',name:'Review',instructions:'Check units.'});
  });
  it.each(['{"name":"Review"}','{}','invalid',JSON.stringify({name:'a'.repeat(49),instructions:'Check units.'})])('rejects malformed skill output',async(raw)=>{
    await expect(draftGuidance(provider(raw),'skill','Review',128,new AbortController().signal)).rejects.toThrow();
  });
});
