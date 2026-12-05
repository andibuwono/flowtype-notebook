import type {CompletionUsage} from './providers/types';

export interface Counts {requests:number;reported:number;input:number;output:number;reasoning:number}
const zero=():Counts=>({requests:0,reported:0,input:0,output:0,reasoning:0});
const fields=['requests','reported','input','output','reasoning'] as const;
type Exchange=(patch?:Record<string,unknown>)=>Promise<unknown>;

/** Each tab patches its own cumulative counters. Replaying a snapshot is idempotent. */
export class UsageLedger {
  private rows=new Map<string,Counts>();
  private pending:Promise<void>=Promise.resolve();
  private revision=0;
  private saved=0;
  constructor(private session:string,private exchange:Exchange){}
  note(id:string,usage?:CompletionUsage):void {
    const row=this.rows.get(id)??zero();
    if(usage){
      row.input+=usage.inputTokens;row.output+=usage.outputTokens;
      row.reasoning+=usage.reasoningTokens??0;row.reported++;
    }else row.requests++;
    this.rows.set(id,row);this.revision++;
    this.pending=this.pending.then(()=>this.flush()).catch(()=>{ /* Retry on the next observation or Usage view. */ });
  }
  private async flush():Promise<void>{
    const version=this.revision;
    if(this.saved===version)return;
    await this.exchange({[this.session]:Object.fromEntries([...this.rows].map(([key,row])=>[key,{...row}]))});
    this.saved=version;
  }
  async totals():Promise<Map<string,Counts>>{
    this.pending=this.pending.then(()=>this.flush());
    const write=this.pending;this.pending=write.catch(()=>{});
    await write;
    const data=await this.exchange();
    const totals=new Map<string,Counts>();
    if(!data||typeof data!=='object')throw new Error('Invalid usage data');
    for(const session of Object.values(data)){
      if(!session||typeof session!=='object')continue;
      for(const [id,row] of Object.entries(session)){
        if(!row||typeof row!=='object')continue;
        const count=row as Counts;
        if(!fields.every(key=>Number.isSafeInteger(count[key])&&count[key]>=0))continue;
        const sum=totals.get(id)??zero();
        for(const key of fields)sum[key]+=count[key];
        totals.set(id,sum);
      }
    }
    return totals;
  }
}
