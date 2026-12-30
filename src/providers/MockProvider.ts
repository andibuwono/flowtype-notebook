import {mockMarkdownSource} from '../NotebookMarkdown';
import type {CompletionProvider,CompletionRequest} from './types';

const delay=(ms:number,signal?:AbortSignal)=>new Promise<void>((resolve,reject)=>{
  const timer=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},ms);
  const stop=()=>{clearTimeout(timer);reject(new DOMException('Cancelled','AbortError'));};
  if(signal?.aborted){stop();return;}
  signal?.addEventListener('abort',stop,{once:true});
});

/** UI-only provider used with ?flowtypeMock=1. Makes no network request. */
export class MockProvider implements CompletionProvider {
  private static editRequest=0;
  readonly id='mock';
  readonly name='Mock provider';
  readonly cacheKey='flowtype-ui-mock-v1';
  readonly minimumOutputTokens=0;
  async *complete(request:CompletionRequest):AsyncIterable<string> {
    let text='mock';
    if(/notebook typing companion/i.test(request.systemPrompt??'')){
      text=/total\s*=\s*$/.test(request.prefix)?'sum(values)':'mock suggestion';
    } else if(/complete replacement source/i.test(request.systemPrompt??'')){
      let payload:{source?:string;cursor?:number}|undefined;
      try{payload=JSON.parse(request.prompt??'');}catch{/* Fall back to a generic replacement. */}
      const source=payload?.source??'value = 1',cursor=typeof payload?.cursor==='number'?payload.cursor:source.length,turn=MockProvider.editRequest++;
      if(turn%2===0){
        const insertion='sum(values)';
        text=source.slice(0,cursor)+insertion+source.slice(cursor);
      } else {
        const lines=source.split('\n');
        lines[0]=lines[0]?.trim()?`${lines[0]}  # reviewed by mock`:'# Reviewed by mock';
        text=['# Mock multiline edit — generated from the current cell result.','',...lines].join('\n');
      }
    } else {
      let payload:{purpose?:string;notebookMarkdown?:string;notebookViewId?:string;targets?:{id:string;type:string;source?:string}[]}|undefined;
      try{payload=JSON.parse(request.prompt??'');}catch{/* The fallback below is intentionally generic. */}
      const targets=(payload?.targets??[]).map(target=>({...target,source:target.source??mockMarkdownSource(payload?.notebookMarkdown??'',payload?.notebookViewId??'',target.id,target.type)}));
      if(payload?.purpose==='explain'){
        text=[
          '### What it does',
          `The selected ${targets.length>1?`${targets.length} cells define`:'cell defines'} the working values and ${targets.length>1?'compute':'computes'} the result shown in the source. See the source in @cell ${(targets[0] as {cell?:number}|undefined)?.cell??1}. **Mock explanation — no provider call was made.**`,
          '### Step by step',
          '1. The source prepares the values used by the later lines.',
          '2. The middle expression combines those values.',
          '3. The final line exposes the result for the next cell.',
          '### Watch out',
          'Empty or missing inputs can still raise an error; check the actual code before relying on this explanation.',
          '### Cell summaries',
          ...targets.map(target=>`- @cell ${(target as {cell?:number}).cell??1}: Cell ${(target as {cell?:number}).cell??1} defines the working values used by the later lines.`)
        ].join('\n\n');
      } else {
        text=JSON.stringify({edits:targets.map(target=>{
          if(target.type==='markdown')return {id:target.id,source:`${target.source}\n\n> Mock edit — generated from the current cell result.`};
          const extra=target.source.includes('total = sum(values)')?'\nmean = total / len(values)\nprint(f"mock total={total:.2f} · mean={mean:.2f}")':'';
          return {id:target.id,source:`${target.source}${extra}\n# Mock edit — generated from the current cell result.`};
        })});
      }
    }
    const size=Math.max(1,Math.ceil(text.length/3));
    for(let index=0;index<text.length;index+=size){
      await delay(90,request.signal);
      yield text.slice(index,index+size);
    }
  }
}
