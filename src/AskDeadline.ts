/** Ask may be slow, but must remain cancelable and bounded even with endless heartbeats. */
export const ASK_MAX_DURATION_MS=15*60_000;
export const ASK_IDLE_MS=120_000;
export class AskDeadline {
 private idle?:ReturnType<typeof setTimeout>;private silence?:ReturnType<typeof setTimeout>;private maximum?:ReturnType<typeof setTimeout>;private closed=false;
 reason?:'idle'|'maximum';
 constructor(private expire:()=>void,private idleMs=ASK_IDLE_MS,maximumMs=ASK_MAX_DURATION_MS,private onSilence?:()=>void){
  this.maximum=setTimeout(()=>this.finish('maximum'),maximumMs);this.activity();
 }
 activity=():void=>{
  if(this.closed)return;if(this.idle!==undefined)clearTimeout(this.idle);
  clearTimeout(this.silence);
  if(this.onSilence)this.silence=setTimeout(this.onSilence,30_000);
  this.idle=setTimeout(()=>this.finish('idle'),this.idleMs);
 };
 private finish(reason:'idle'|'maximum'):void{if(this.closed)return;this.reason=reason;this.close();this.expire();}
 close():void{this.closed=true;clearTimeout(this.silence);if(this.idle!==undefined)clearTimeout(this.idle);if(this.maximum!==undefined)clearTimeout(this.maximum);}
 get message():string{return this.reason==='maximum'?'Ask reached its 15-minute limit. Select fewer cells or split the task; nothing was applied.':'The provider sent no response data for 2 minutes. Try again or check the connection; nothing was applied.';}
}
