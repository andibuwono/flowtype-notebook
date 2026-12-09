import {defaultPiiRules} from './RegexRules';
import {DEFAULT_SYSTEM_PROMPT,GENERATION_SYSTEM_PROMPT} from '../completion/CompletionPrompt';
import type {CompletionProvider,CompletionRequest,AgentConnection} from '../providers/types';
import {PiiSession,PII_RULE,type PrivacySettings,type PrivateTerms} from './PII';
export class PrivacyProvider implements CompletionProvider {
 constructor(private base:CompletionProvider,private settings:PrivacySettings,private terms:PrivateTerms|undefined,private credential:string){}
 get id(){return this.base.id;}get name(){return this.base.name;}
 get minimumOutputTokens(){return this.base.minimumOutputTokens;}
 get cacheKey(){return this.base.cacheKey?this.base.cacheKey+':privacy:'+JSON.stringify(this.settings)+':'+(this.terms?.revision??0):undefined;}
 private async session(){
  if(!this.settings.piiEnabled)return new PiiSession({...this.settings,piiRules:undefined},this.terms?.get()??[],[this.credential]);
  const rules=this.settings.piiRules??defaultPiiRules(this.settings),scan=(await import('./RegexEngine')).compilePiiRules(rules);
  return new PiiSession({...this.settings,piiRules:rules},this.terms?.get()??[],[this.credential],scan);
 }
 async *complete(request:CompletionRequest):AsyncGenerator<string>{
  const session=await this.session();let json=false;try{const purpose=JSON.parse(request.prompt??'').purpose;json=purpose==='edit'||purpose==='draft-guidance';}catch{/* Inline is plain text. */}
  try{
   const masked:CompletionRequest={...request,prefix:session.mask(request.prefix),suffix:request.suffix===undefined?undefined:session.mask(request.suffix),prompt:request.prompt===undefined?undefined:session.maskStructured(request.prompt),systemPrompt:session.mask(request.systemPrompt??(request.prompt===undefined?DEFAULT_SYSTEM_PROMPT:GENERATION_SYSTEM_PROMPT)),openNotesContext:request.openNotesContext===undefined?undefined:session.mask(request.openNotesContext),editableRegion:request.editableRegion?{...request.editableRegion,text:session.mask(request.editableRegion.text)}:undefined,cursorContext:request.cursorContext?session.maskValue(request.cursorContext) as CompletionRequest['cursorContext']:undefined};
   if(session.hasProtectedValues)masked.systemPrompt+='\n'+PII_RULE;
   const restore=session.restorer(json);for await(const chunk of this.base.complete(masked)){const text=restore.push(chunk);if(text)yield text;}const tail=restore.push('',true);if(tail)yield tail;
  }finally{session.close();}
 }
 async agentBridge(_privacy?:PiiSession,onActivity?:()=>void):Promise<AgentConnection>{
  if(!this.base.agentBridge)throw new Error('This provider does not support Pi Ask.');
  const session=await this.session();try{return await this.base.agentBridge(session,onActivity);}catch(error){session.close();throw error;}
 }
}
