import type {CompletionProvider} from './providers/types';

export type GuidanceKind='preference'|'skill';
export type GuidanceDraft={kind:'preference';text:string}|{kind:'skill';name:string;instructions:string};

export async function draftGuidance(provider:CompletionProvider,kind:GuidanceKind,description:string,maxTokens:number,signal:AbortSignal):Promise<GuidanceDraft>{
  const format=kind==='skill'
    ? 'Return JSON with "name" (at most 48 characters) and "instructions" (at most 1200 characters).'
    : 'Return JSON with "text" (at most 800 characters).';
  const request={
    prefix:'',prompt:JSON.stringify({purpose:'draft-guidance',kind,description}),
    systemPrompt:'Write concise, reusable guidance for a data scientist’s notebook assistant based on the user description. Match its language. Preserve the user’s intent. '+format+' Use string values only. Return no other text.',
    maxTokens:Math.min(maxTokens,512),signal
  };
  let raw='';
  for await(const chunk of provider.complete(request)){
    signal.throwIfAborted();
    raw+=chunk;
    if(raw.length>8192)throw new Error('Draft is too long. Try a narrower description.');
  }
  signal.throwIfAborted();
  let data:unknown;
  try{data=JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1'));}catch{/* Validate as an incomplete draft below. */}
  function field(key:string,limit:number){
    const value=data&&typeof data==='object'?(data as Record<string,unknown>)[key]:undefined;
    const text=typeof value==='string'?value.trim():'';
    if(!text||text.length>limit)throw new Error('The provider returned an incomplete or oversized draft. Try again.');
    return text;
  }
  return kind==='skill'?{kind,name:field('name',48),instructions:field('instructions',1200)}:{kind,text:field('text',800)};
}
