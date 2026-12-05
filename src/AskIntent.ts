export type AskIntent='edit'|'optimize'|'explain'|'test'|'fix';
export const ASK_INTENTS:readonly {id:AskIntent;label:string;draft:string;instruction?:string}[]=[
 {id:'edit',label:'Edit selection',draft:''},
 {id:'optimize',label:'Optimize',draft:'Improve the selected code while preserving its behavior.',instruction:'Optimize the selected source for clarity and efficiency. Preserve behavior, existing parameters and dependencies. Do not invent performance measurements.'},
 {id:'explain',label:'Explain',draft:'Explain the selected source and its dependencies.'},
 {id:'test',label:'Unit test',draft:'Add focused test assertions for the selected code.',instruction:'Add focused test assertions appropriate to the selected source, retaining the original working code. Use existing dependencies. Propose source changes only; never run tests or fabricate results.'},
 {id:'fix',label:'Fix warnings',draft:'Fix issues in the selected source using the available context.',instruction:'Fix source issues using the supplied definitions and explicitly included diagnostics. Preserve unrelated behavior. Do not invent runtime state or errors.'}
];
/** Intent changes the explicit Generate request, never sends a request by itself. */
export function askIntentInstruction(intent:AskIntent,instruction:string):string {
 const text=instruction.trim();if(!text)return '';
 const prefix=ASK_INTENTS.find(item=>item.id===intent)?.instruction;
 return prefix?`${prefix}\n\nUser instruction:\n${text}`:text;
}
