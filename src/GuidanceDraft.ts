import {PrivacyError} from './privacy/PII';
import {ProviderError,type CompletionProvider} from './providers/types';

export type GuidanceKind='preference'|'skill';
export interface GuidanceBrief {name?:string;current:string;request:string}
export type GuidanceDraft={kind:'preference';text:string}|{kind:'skill';name:string;instructions:string};

class DraftFormatError extends Error {}

export function guidanceFailure(error:unknown):string {
  if(error instanceof ProviderError || error instanceof DraftFormatError)return error.message;
  if(error instanceof PrivacyError)return error.message;
  return 'Draft failed unexpectedly. Check the saved connection and retry.';
}

export async function draftGuidance(provider:CompletionProvider,kind:GuidanceKind,description:GuidanceBrief|string,maxTokens:number,signal:AbortSignal):Promise<GuidanceDraft>{
  const format=kind==='skill'
    ? 'Return JSON with "name" (at most 48 characters) and "instructions" (at most 1200 characters).'
    : 'Return JSON with "text" (at most 800 characters).';
  const request={
    prefix:'',prompt:JSON.stringify({purpose:'draft-guidance',kind,description}),
    systemPrompt:'Write concise, reusable guidance for a data scientist’s notebook assistant based on the user description. Match its language. Preserve the user’s intent. '+format+' Use string values only. Return no other text.',
    maxTokens,signal
  };
  let raw='';
  for await(const chunk of provider.complete(request)){
    signal.throwIfAborted();
    raw+=chunk;
    if(raw.length>8192)throw new DraftFormatError('Draft is too long. Try a narrower description.');
  }
  signal.throwIfAborted();
  if(!raw.trim())throw new DraftFormatError('The model returned no visible draft. Try a higher output limit or a different model.');
  let data:unknown;
  try{data=JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1'));}catch{throw new DraftFormatError('The model returned invalid or incomplete JSON. Retry with shorter instructions or increase the output limit.');}
  function field(key:string,limit:number){
    const value=data&&typeof data==='object'?(data as Record<string,unknown>)[key]:undefined;
    const text=typeof value==='string'?value.trim():'';
    if(!text||text.length>limit)throw new DraftFormatError('The draft needs a '+key+' field of 1–'+limit+' characters. Ask for a shorter, complete draft.');
    return text;
  }
  return kind==='skill'?{kind,name:field('name',48),instructions:field('instructions',1200)}:{kind,text:field('text',800)};
}
