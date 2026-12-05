export interface TaskSummaryInput {
 busy:boolean;waiting:boolean;changes:number;answer:boolean;stages:number;appliedStages:number;
 phase:string;failed:boolean;stopped:boolean;
}
/** Describe observable host state; never infer model thoughts or a progress percentage. */
export function taskSummary(input:TaskSummaryInput):{label:string;hint:string;state:string}{
 if(input.waiting)return {label:'Waiting for your answer',hint:'Paused · no provider requests until you continue.',state:'waiting'};
 if(input.busy)return {label:input.phase||'Preparing context…',hint:'Working · notebook changes require your review and Apply.',state:'working'};
 if(input.failed)return {label:'Request failed',hint:'Your request is retained. Check the connection or refine and retry.',state:'failed'};
 if(input.stopped)return {label:'Stopped',hint:'Generation stopped. No partial changes were applied.',state:'stopped'};
 if(input.changes)return {label:`${input.changes} cell${input.changes===1?'':'s'} ready for review`,hint:'Use Previous / Next to inspect the full diffs, then Apply.',state:'review'};
 if(input.answer)return {label:'Explanation ready',hint:'Read-only · follow cell links or ask a follow-up question.',state:'ready'};
 if(input.stages)return {label:input.appliedStages===input.stages?'Task complete':`${input.appliedStages} / ${input.stages} stages applied`,hint:input.appliedStages===input.stages?'All proposed stages have been applied.':'Review the plan and choose the next stage explicitly.',state:'ready'};
 if(input.phase==='No changes proposed.'||input.phase==='Proposal ready for review')return {label:'No changes proposed',hint:'Refine your request to try another approach.',state:'ready'};
 return {label:'Ready',hint:'Describe a change or switch to Explain. You stay in control of every edit.',state:'idle'};
}
