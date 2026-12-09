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

import {PrivacyProvider} from '../src/privacy/PrivacyProvider';
import {PrivateTerms,PRIVACY_DEFAULTS,PII_RULE} from '../src/privacy/PII';

describe.each(['skill','preference'] as const)('privacy-enabled %s drafts',kind=>{
  const brief={current:'',request:'Create best practices for PySpark on YARN'};
  const signal=new AbortController().signal;
  function masked(reply:(request:CompletionRequest)=>string,terms?:PrivateTerms){
    return new PrivacyProvider({id:'test',name:'Test',async *complete(request){
      for(const char of reply(request))yield char;
    }},PRIVACY_DEFAULTS,terms,'');
  }
  function format(text:string){return JSON.stringify(kind==='skill'?{name:'YARN',instructions:text}:{text});}
  it('omits placeholder instructions when the brief contains no protected values',async()=>{
    const mock=masked(request=>{
      expect(request.systemPrompt).not.toContain(PII_RULE);
      return format('Check executor memory.');
    });
    await expect(draftGuidance(mock,kind,brief,1024,signal)).resolves.toMatchObject({kind});
  });
  it('masks quoted private terms and restores them in streamed JSON',async()=>{
    const terms=new PrivateTerms(),privateTerm='team "alpha"';
    terms.set(privateTerm);
    const mock=masked(request=>{
      const value=JSON.parse(request.prompt!).description.current;
      expect(value).toMatch(/^FTPII_PRIVATE_/);
      expect(request.systemPrompt).toContain(PII_RULE);
      return format(value);
    },terms);
    const draft=await draftGuidance(mock,kind,{...brief,current:privateTerm},1024,signal);
    expect(draft.kind==='skill'?draft.instructions:draft.text).toBe(privateTerm);
  });
  it('rejects a damaged placeholder and explains the reason',async()=>{
    const mock=masked(request=>format(JSON.parse(request.prompt!).description.current.slice(0,-2)));
    await expect(draftGuidance(mock,kind,{...brief,current:'owner@example.org'},1024,signal)
      .catch(error=>{throw new Error(guidanceFailure(error));})).rejects.toThrow('placeholder was changed or incomplete');
  });
});
