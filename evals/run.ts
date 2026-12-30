/** Runs one case through the same request building, parsing and Pi code that the extension uses. */
import {spawn} from 'node:child_process';
import {askPrompt,captureTargets,parseEdits,replacedCell,type CellEdit} from '../src/notebookEdits';
import {fileAskPrompt,fileAskSystem,notebookAskSystem} from '../src/AskPrompts';
import {askNotebookContext} from '../src/AskNotebookContext';
import {fileContext} from '../src/FileContext';
import {askReferenceBudget} from '../src/ContextBudget';
import {askOutputs} from '../src/AskOutputs';
import {askIntentInstruction} from '../src/AskIntent';
import {explanationInstruction,refineInstruction,type AskResponse} from '../src/AskSidekick';
import {guidedInstruction,matchingSkill} from '../src/Guidance';
import {previewCellOperations,cellSource,structuralEdit} from '../src/CellOperations';
import {checkPython} from '../src/CodeCheck';
import {runPiAsk} from '../src/PiAsk';
import {DEFAULTS} from '../src/config';
import {OctaProvider} from '../src/providers/OctaProvider';
import type {EvalCase,EvalCell,Result} from './cases';

export type Engine='direct'|'pi';
export interface Row {id:string;group:string;engine:Engine;model:string;pass:boolean;why:string;requests:number;tools:string[];input:number;output:number;ms:number;reply:string;final:string}
const env=process.env;

function python(source:string):Promise<string|undefined>{
  return new Promise(resolve=>{
    const child=spawn('/usr/bin/env',['-i','PATH=/usr/bin','unshare','-rn','/opt/conda/bin/python3','-I',env.EVAL_SANDBOX!,env.EVAL_PYLIB!,env.EVAL_WORK!]);
    let err='';child.stderr.on('data',data=>{err+=data;});child.stdout.resume();
    const timer=setTimeout(()=>child.kill('SIGKILL'),40000);
    child.on('close',status=>{clearTimeout(timer);const at=[...err.matchAll(/"<cells>", line (\d+)/g)].map(match=>source.split('\n')[Number(match[1])-1]?.trim());resolve(status===0?undefined:`python: ${err.trim().split('\n').at(-1)||'stopped'}${at.length?' at '+at.join(' > ').slice(0,200):''}`);});
    child.stdin.on('error',()=>{});child.stdin.end(source);
  });
}

export async function grade(test:EvalCase,result:Result):Promise<string>{
  const failures:string[]=[],explain=test.purpose==='explain';
  if(result.kind==='plan')return test.mayPlan?'':'returned a plan';
  if(result.kind==='clarification')return test.mayAsk?'':'asked a question: '+result.text.slice(0,120);
  const file=test.file,selected=new Set(test.select??[]);
  const scope=explain?result.text:file?result.cells[0].source:result.cells.filter((cell,index)=>result.cells.length!==result.before.length||selected.has(index)).map(cell=>cell.source).join('\n\n');
  // A selection grades the changed cells only; reference cells keep their own text.
  const changed=explain||file?scope:result.cells.filter(cell=>!result.before.some((old,index)=>!selected.has(index)&&old.source===cell.source)).map(cell=>cell.source).join('\n\n');
  for(const pattern of test.has??[])if(!pattern.test(changed))failures.push('missing '+pattern);
  for(const pattern of test.not??[])if(pattern.test(changed))failures.push('has '+pattern);
  for(const index of test.same??[])if(!result.cells.some(cell=>cell.source===result.before[index].source))failures.push(`cell ${index+1} changed`);
  if(!explain&&result.cells.some(cell=>cell.type==='code'&&/^```/m.test(cell.source)))failures.push('Markdown fence in code');
  const custom=test.test?.(result);if(custom)failures.push(custom);
  if(test.py){const source=result.cells.filter(cell=>cell.type==='code').map(cell=>cell.source).join('\n\n');const failed=await python(source+'\n\n'+test.py+'\n');if(failed)failures.push(failed);}
  return failures.join('; ');
}

export async function runCase(test:EvalCase,engine:Engine,model:string):Promise<Row>{
  const row:Row={id:test.id,group:test.group,engine,model,pass:false,why:'',requests:0,tools:[],input:0,output:0,ms:0,reply:'',final:''};
  const settings={...DEFAULTS,contextWindow:131072},purpose=test.purpose??'edit',signal=AbortSignal.timeout(240000);
  const provider=new OctaProvider({id:'octa',baseURL:env.EVAL_GATEWAY!,apiKey:env.EVAL_TOKEN!,model,headers:{},temperature:settings.temperature,streaming:true,reasoningMode:'auto',contextWindow:settings.contextWindow,onUsage:(usage:any)=>{row.input+=usage.inputTokens??0;row.output+=usage.outputTokens??0;}} as any);
  const before:EvalCell[]=test.file?[{type:/\.py$/.test(test.file.path)?'code':'markdown',source:test.file.source}]:test.cells!.map(cell=>({...cell}));
  let raw='';const started=Date.now();
  const direct=async(systemPrompt:string,prompt:string)=>{row.requests++;for await(const chunk of provider.complete({prefix:'',prompt,systemPrompt,maxTokens:settings.maxTokens,signal}))raw+=chunk;return raw;};
  const result:Result={before,cells:before,text:'',kind:'edits'};
  try{
    if(test.file){
      const {path,source}=test.file,selectedText=test.file.select?.replace(/\n$/,'')??source,at=source.indexOf(selectedText);
      const instruction=guidedInstruction(purpose==='explain'?test.prompt||'Explain this passage.':test.prompt,settings,matchingSkill(test.prompt,settings.skills)?.name);
      const language=/\.sh$/.test(path)?'text/x-sh':/\.md$/.test(path)?'text/x-markdown':'text/x-python';
      await direct(fileAskSystem(purpose,false),fileAskPrompt({purpose,instruction,language,selectedText,path,fileContext:fileContext(source,at,at+selectedText.length,test.file.scope??'off',askReferenceBudget(settings,{instruction,selectedText})*4)}));
      if(purpose==='explain')result.text=raw;
      else {
        const value=JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1'));
        if(typeof value.replacement!=='string')throw new Error('no replacement');
        result.cells=[{...before[0],source:source.slice(0,at)+value.replacement+source.slice(at+selectedText.length)}];
      }
    }else{
      const states=before.map((cell,index)=>({id:'cell-'+(index+1),type:cell.type as string,source:cell.source})),selected=test.select!;
      const from=test.selection?states[test.selection.cell].source.indexOf(test.selection.text):0;
      const targets=captureTargets(states,selected,test.selection?{from,to:from+test.selection.text.length}:undefined);
      const instruction=purpose==='explain'?explanationInstruction(test.prompt):askIntentInstruction('edit',test.refine?refineInstruction(test.refine.request,test.prompt,test.refine.edits.map(edit=>({original:before[Number(edit.id.slice(5))-1].source,edit}))):test.prompt);
      const discover=engine==='pi'&&purpose==='edit',skill=discover?undefined:matchingSkill(test.prompt,settings.skills)?.name;
      const guided=guidedInstruction(instruction,settings,skill),user=discover?guided+'\nAvailable saved skills (IDs and names): '+JSON.stringify(settings.skills.map((item,i)=>({id:i+1,name:item.name}))):guided;
      const budget=askReferenceBudget(settings,{instruction:user,targets:targets.map(t=>({id:t.id,source:t.selected}))},test.outputs?2000:0),scope=test.scope??'whole',first=Math.min(...selected);
      const context=askNotebookContext(states.map((cell,index)=>({...cell,index})).filter(cell=>!selected.includes(cell.index)),first,(engine==='pi'?Math.floor(budget/2):budget)*4,scope,instruction+'\n'+targets.map(t=>t.selected).join('\n'));
      const outputs=test.outputs?askOutputs(selected.map(index=>({index,outputs:before[index].outputs??[]}))):[];
      const prompt=askPrompt(user,targets,context,[],outputs,purpose,{aroundSelection:targets.length===1?fileContext(targets[0].source,targets[0].from,targets[0].to,scope,Math.min(8000,budget)):undefined,contextWindow:settings.contextWindow,maxTokens:settings.maxTokens,language:'python',cellIds:Object.fromEntries(states.map((cell,index)=>[index+1,cell.id])),totalCells:states.length});
      const systemPrompt=notebookAskSystem(purpose,targets,engine);
      const notebook=states.map(cell=>({id:cell.id,cell_type:cell.type,source:cell.source}));
      let fresh=0;const preview=(edits:CellEdit[])=>previewCellOperations(notebook,edits.map(edit=>{const target=targets.find(t=>t.id===edit.id)!;return {target,edit,source:replacedCell(target,edit)};}),()=>'new-'+(++fresh));
      let reply:AskResponse;
      if(engine==='pi')reply=await runPiAsk({provider,prompt,systemPrompt,purpose,targets,skills:discover?settings.skills:undefined,maxTokens:settings.maxTokens,contextCharacters:Math.max(0,budget*4-(context?JSON.stringify(context).length:0)),signal,valid:()=>{},clarificationRounds:0,
        readCells:(numbers,limit)=>askNotebookContext(numbers.map(number=>{const cell=states[number-1];if(!cell||scope==='off'&&!selected.includes(number-1))throw new Error('Cell is outside the allowed context scope.');return {...cell,index:number-1};}),first,Math.max(0,limit-100),'whole')??{cells:[],limited:true},
        lookupLibrary:()=>[],onRequest:()=>{row.requests++;},onTool:name=>{row.tools.push(name);},onUpdate:text=>{raw=text;},
        checkCode:async edits=>{
          const changed=new Set(edits.filter(edit=>edit.delete||structuralEdit(edit)||replacedCell(targets.find(t=>t.id===edit.id)!,edit)!==states.find(s=>s.id===edit.id)!.source).map(edit=>edit.id));
          const cells=preview(edits);return checkPython(cells.flatMap((cell,index)=>cell.cell_type==='code'?[{index,source:cellSource(cell),target:changed.has(cell.id!)||!states.some(s=>s.id===cell.id)}]:[]));
        }});
      else {await direct(systemPrompt,prompt);reply=purpose==='explain'?{kind:'answer',markdown:raw}:parseEdits(raw,targets);}
      if(Array.isArray(reply))result.cells=preview(reply).map(cell=>({type:cell.cell_type as 'code',source:cellSource(cell)}));
      else {result.kind=reply.kind;result.text=reply.kind==='answer'?reply.markdown:JSON.stringify(reply);if(reply.kind==='answer')result.kind='edits';}
    }
    row.ms=Date.now()-started;row.why=await grade(test,result);row.pass=!row.why;
  }catch(error){row.ms=Date.now()-started;row.why='error: '+(error instanceof Error?error.message:String(error)).slice(0,300);}
  row.reply=raw.slice(0,20000);row.final=(result.text||(result.cells.map((cell,i)=>`[${i+1} ${cell.type}]\n${cell.source}`).join('\n\n'))).slice(0,12000);
  return row;
}
