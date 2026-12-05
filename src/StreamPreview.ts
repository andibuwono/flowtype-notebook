/** Coalesce snapshots and serialize asynchronous preview renders. No provider data is retained after close. */
export class StreamPreview {
 private latest?:string;private timer?:ReturnType<typeof setTimeout>;private running=false;private closed=false;
 constructor(private render:(text:string)=>Promise<void>,private delay=60){}
 get isClosed():boolean{return this.closed;}
 push(text:string):void {
  if(this.closed||text.length>128000)return;
  this.latest=text;this.schedule();
 }
 private schedule():void {
  if(this.closed||this.running||this.timer!==undefined||this.latest===undefined)return;
  this.timer=setTimeout(()=>{this.timer=undefined;void this.flush();},this.delay);
 }
 private async flush():Promise<void> {
  if(this.closed||this.latest===undefined)return;
  const text=this.latest;this.latest=undefined;this.running=true;
  try{await this.render(text);}catch{/* A preview cannot authorize or fail the final result. */}
  finally{this.running=false;this.schedule();}
 }
 close():void {this.closed=true;if(this.timer!==undefined)clearTimeout(this.timer);this.timer=undefined;this.latest=undefined;}
}
