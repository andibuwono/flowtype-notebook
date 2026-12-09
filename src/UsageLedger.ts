import type {CompletionUsage} from './providers/types';

type Buckets=Record<string,number>;
export interface Counts {requests:number;reported:number;input:number;output:number;reasoning:number}
const zero=():Counts=>({requests:0,reported:0,input:0,output:0,reasoning:0});
const fields=['requests','reported','input','output','reasoning'] as const;
type Exchange=(patch?:Record<string,unknown>)=>Promise<unknown>;

/** Each tab patches its own cumulative counters. Replaying a snapshot is idempotent. */
export class UsageLedger {
  private rows=new Map<string,Counts & {daily?:Buckets;hourly?:Buckets}>();
  readonly hourlyRequests=new Map<string,number>();
  readonly dailyRequests=new Map<string,number>();
  private pending:Promise<void>=Promise.resolve();
  private revision=0;
  private saved=0;
  constructor(private session:string,private exchange:Exchange){}
  note(id:string,usage?:CompletionUsage):void {
    const row:Counts & {daily?:Buckets;hourly?:Buckets}=this.rows.get(id)??zero();
    if(usage){
      row.input+=usage.inputTokens;row.output+=usage.outputTokens;
      row.reasoning+=usage.reasoningTokens??0;row.reported++;
    }else {
      row.requests++;
      const hour=new Date().toISOString().slice(0,13),day=hour.slice(0,10);
      row.hourly??={};row.hourly[hour]=(row.hourly[hour]??0)+1;
      row.daily??={};row.daily[day]=(row.daily[day]??0)+1;
    }
    this.rows.set(id,row);this.revision++;
    this.pending=this.pending.then(()=>this.flush()).catch(()=>{ /* Retry on the next observation or Usage view. */ });
  }
  private async flush():Promise<void>{
    const version=this.revision;
    if(this.saved===version)return;
    await this.exchange({[this.session]:Object.fromEntries([...this.rows].map(([key,row])=>[key,{...row,...(row.daily?{daily:{...row.daily}}:{}),...(row.hourly?{hourly:{...row.hourly}}:{})}]))});
    this.saved=version;
  }
  async totals():Promise<Map<string,Counts>>{
    this.pending=this.pending.then(()=>this.flush());
    const write=this.pending;this.pending=write.catch(()=>{});
    await write;
    const data=await this.exchange();
    const totals=new Map<string,Counts>();
    if(!data||typeof data!=='object')throw new Error('Invalid usage data');
    const days=new Map<string,number>(),hours=new Map<string,number>();
    for(const session of Object.values(data)){
      if(!session||typeof session!=='object')continue;
      for(const [id,row] of Object.entries(session)){
        if(!row||typeof row!=='object')continue;
        const count=row as Counts;
        if(!fields.every(key=>Number.isSafeInteger(count[key])&&count[key]>=0))continue;
        const sum=totals.get(id)??zero();
        for(const key of fields)sum[key]+=count[key];
        totals.set(id,sum);
        for(const [hour,n] of Object.entries((row as {hourly?:Buckets}).hourly??{})){
          if(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3])$/.test(hour)&&Number.isSafeInteger(n)&&n>0)hours.set(hour,(hours.get(hour)??0)+n);
        }
        for(const [day,n] of Object.entries((row as {daily?:Record<string,number>}).daily??{})){
          if(/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isSafeInteger(n)&&n>0)days.set(day,(days.get(day)??0)+n);
        }
      }
    }
    this.hourlyRequests.clear();for(const [hour,n] of hours)this.hourlyRequests.set(hour,n);
    this.dailyRequests.clear();for(const [day,n] of days)this.dailyRequests.set(day,n);
    return totals;
  }
}
