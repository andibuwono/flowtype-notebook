export interface TaskProgressState {elapsed:number;running:boolean;request:string;steps:readonly string[]}
export function elapsedLabel(seconds:number):string{return seconds<60?`${seconds}s`:`${Math.floor(seconds/60)}m ${seconds%60}s`;}
/** Local activity metadata only: never model thoughts, source, tool arguments or credentials. */
export class TaskProgress {
 private timer?:ReturnType<typeof setInterval>;private started=0;private phase='';
 private state:TaskProgressState={elapsed:0,running:false,request:'',steps:[]};
 constructor(private update:(state:TaskProgressState)=>void){}
 snapshot():TaskProgressState{return {...this.state,running:false,steps:[...this.state.steps]};}
 restore(state:TaskProgressState):void{this.clear();this.state={...state,running:false,steps:[...state.steps]};this.tick();}
 start():void {this.clear();this.started=Date.now();this.state.running=true;this.tick();this.timer=setInterval(()=>this.tick(),1000);}
 record(phase:string):void {
  if(!this.state.running||phase===this.phase)return;this.phase=phase;
  const request=phase.match(/^Request (\d+\/\d+)/);if(request)this.state.request=`Request ${request[1]}`;
  this.state.steps=[...this.state.steps,`${elapsedLabel(Math.max(0,Math.floor((Date.now()-this.started)/1000)))} · ${phase.slice(0,160)}`].slice(-40);this.tick();
 }
 private tick():void {if(this.state.running)this.state.elapsed=Math.max(0,Math.floor((Date.now()-this.started)/1000));this.update({...this.state,steps:[...this.state.steps]});}
 stop():void {if(this.timer!==undefined)clearInterval(this.timer);this.timer=undefined;this.tick();this.state.running=false;this.tick();}
 clear():void {if(this.timer!==undefined)clearInterval(this.timer);this.timer=undefined;this.phase='';this.state={elapsed:0,running:false,request:'',steps:[]};this.tick();}
}
