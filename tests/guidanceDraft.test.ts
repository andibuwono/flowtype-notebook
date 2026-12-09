import {describe,expect,it} from 'vitest';
import {ProviderError} from '../src/providers/types';
import {draftGuidance,guidanceFailure} from '../src/GuidanceDraft';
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

it('uses the selected completion output limit for skill and preference drafts',async()=>{
  for(const limit of [2048,128]){
    const mock=provider('{"text":"Use units.","name":"Units","instructions":"Check units."}',r=>expect(r.maxTokens).toBe(limit));
    mock.minimumOutputTokens=1024;
    for(const kind of ['preference','skill'] as const)await draftGuidance(mock,kind,'units',limit,new AbortController().signal);
  }
});
it('explains an empty response and exposes only recognized errors',async()=>{
  await expect(draftGuidance(provider(''),'skill','YARN',1024,new AbortController().signal)).rejects.toThrow('no visible draft');
  expect(guidanceFailure(new ProviderError('authentication','API key rejected.'))).toBe('API key rejected.');
  expect(guidanceFailure(new Error('private raw response'))).not.toContain('private raw response');
});
