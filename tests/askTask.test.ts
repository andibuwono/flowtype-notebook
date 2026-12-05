import {describe,expect,it} from 'vitest';
import {
  DEFAULT_TASK_BUDGET,
  TASK_LIMITS,
  applyStage,
  canAskClarification,
  cancelTask,
  createAskTask,
  discardStage,
  failStage,
  nextStage,
  parseClarification,
  parseStagePlan,
  planTask,
  recordUsage,
  remainingBudget,
  resolveClarification,
  skipStage,
  stageLabel,
  stageReady,
  startStage,
  waitForClarification,
} from '../src/AskTask';

const plan = [
  {title:'Setup',outcome:'Reuse imports and configuration',cells:[1,2]},
  {title:'Preprocessing',outcome:'Build the cleaned frame',cells:[3],dependencies:['Setup']},
  {title:'Modeling',outcome:'Train the named estimator',cells:[4]},
];

function planned() {
  return planTask(createAskTask('Revamp the notebook',100,'task-test'),plan);
}

describe('staged Ask task state',()=>{
  it('creates a bounded host-owned task and rejects an empty goal',()=>{
    const task=createAskTask('  Revamp the analysis  ',100,'task-a');
    expect(task).toMatchObject({id:'task-a',goal:'Revamp the analysis',phase:'planning',activeStage:-1,rounds:0});
    expect(task.budget).toEqual(DEFAULT_TASK_BUDGET);
    expect(()=>createAskTask('   ')).toThrow(/goal/i);
    expect(()=>createAskTask('x'.repeat(2001))).toThrow(/long/i);
  });

  it('validates a plan and assigns host stage IDs and statuses',()=>{
    const task=planned();
    expect(task.phase).toBe('review');
    expect(task.stages.map(stage=>stage.id)).toEqual(['stage-1','stage-2','stage-3']);
    expect(task.stages.map(stage=>stage.status)).toEqual(['queued','queued','queued']);
    expect(task.stages[1].dependencies).toEqual(['Setup']);
    expect(stageLabel(task)).toBe('Plan · 3 stages');
  });

  it('rejects malformed, duplicate, or oversized plans',()=>{
    const task=createAskTask('goal',100,'task-b');
    expect(()=>planTask(task,[])).toThrow(/1–8/);
    expect(()=>planTask(task,Array.from({length:9},(_,i)=>({title:`S${i}`,outcome:'x'})))).toThrow(/1–8/);
    expect(()=>planTask(task,[{title:' ',outcome:'x'}])).toThrow(/title/i);
    expect(()=>planTask(task,[{title:'A',outcome:'x'},{title:'a',outcome:'y'}])).toThrow(/unique/i);
    expect(()=>planTask(task,[{title:'A',outcome:'x',cells:[0]}])).toThrow(/cell numbers/i);
    expect(()=>planTask(task,[{title:'A',outcome:'x',cells:[1,1]}])).toThrow(/same cell/i);
    expect(()=>planTask(task,[{title:'A',outcome:'x',cells:Array.from({length:TASK_LIMITS.cellsPerStage+1},(_,i)=>i+1)}])).toThrow(/cell numbers/i);
    expect(()=>planTask(task,[{title:'A',outcome:'x',dependencies:Array.from({length:TASK_LIMITS.dependencies+1},()=> 'd')}])).toThrow(/dependencies/i);
  });

  it('starts, reviews, applies and continues to the next stage',()=>{
    let task=startStage(planned(),0,200);
    expect(task.phase).toBe('running');
    expect(task.stages[0].status).toBe('running');
    expect(stageLabel(task)).toBe('Stage 1/3 · Setup');
    task=stageReady(task);
    expect(task.phase).toBe('review');
    expect(task.stages[0].status).toBe('ready');
    expect(()=>applyStage(planned())).toThrow(/ready/i);
    task=applyStage(task,300);
    expect(task.phase).toBe('applied');
    expect(task.stages[0].status).toBe('applied');
    expect(task.activeStage).toBe(1);
    task=nextStage(task,400);
    expect(task.phase).toBe('running');
    expect(task.stages[1].status).toBe('running');
    expect(stageLabel(task)).toBe('Stage 2/3 · Preprocessing');
  });

  it('discards a reviewed stage without applying it',()=>{
    let task=stageReady(startStage(planned(),0));
    task=discardStage(task);
    expect(task.phase).toBe('review');
    expect(task.stages[0].status).toBe('queued');
    expect(task.activeStage).toBe(0);
  });

  it('normalizes plan and clarification inputs before the host creates state',()=>{
    expect(parseStagePlan([{title:' Setup ',outcome:' x ',cells:[2]}])).toEqual([{title:'Setup',outcome:'x',cells:[2],dependencies:[]}]);
    expect(parseClarification({question:' Keep? ',options:[{label:'Keep'}]})).toEqual({question:'Keep?',options:[{id:'option-1',label:'Keep'}],allowFreeText:true});
    expect(()=>planTask(waitForClarification(startStage(planned(),0),{question:'Keep?'}),plan)).toThrow(/pending/i);
  });

  it('keeps only one running stage and supports skip/fail/cancel',()=>{
    let task=startStage(planned(),0,200);
    task=startStage(task,1,300);
    expect(task.stages.map(stage=>stage.status)).toEqual(['queued','running','queued']);
    task=skipStage(task,400);
    expect(task.stages[1].status).toBe('skipped');
    expect(task.stages[2].status).toBe('running');
    task=failStage(task,'check failed');
    expect(task).toMatchObject({phase:'failed',failure:'check failed'});
    expect(task.stages[2].status).toBe('failed');
    expect(cancelTask(planned()).phase).toBe('cancelled');
  });

  it('opens one bounded clarification at a time and resumes without losing the stage',()=>{
    let task=startStage(planned(),0,200);
    expect(canAskClarification(task)).toBe(true);
    task=waitForClarification(task,{question:'Keep the current results?',options:[{label:'Keep'},{label:'Rework'}],allowFreeText:true},300);
    expect(task).toMatchObject({phase:'waiting',rounds:1,activeStage:0});
    expect(task.checkpoint).toMatchObject({question:'Keep the current results?',round:1,allowFreeText:true});
    expect(task.checkpoint?.options.map(option=>option.id)).toEqual(['option-1','option-2']);
    expect(task.stages[0].status).toBe('needs-answer');
    expect(canAskClarification(task)).toBe(false);
    expect(()=>waitForClarification(task,{question:'Again?'})).toThrow(/more clarification/i);
    const resumed=resolveClarification(task,'continue','Keep the current results',400);
    expect(resumed).toMatchObject({phase:'running',rounds:1});
    expect(resumed.checkpoint).toBeUndefined();
    expect(resumed.stages[0].status).toBe('running');
    const skipped=resolveClarification(task,'skip','',500);
    expect(skipped.stages[0].status).toBe('running');
    const cancelled=resolveClarification(task,'cancel','',600);
    expect(cancelled.phase).toBe('cancelled');
    expect(cancelled.checkpoint).toBeUndefined();
    expect(cancelled.stages[0].status).toBe('queued');
  });

  it('rejects unsafe clarification payloads and stops after two rounds',()=>{
    const task=startStage(planned(),0);
    expect(()=>waitForClarification(task,{question:' ',allowFreeText:true})).toThrow(/question/i);
    expect(()=>waitForClarification(task,{question:'x'.repeat(TASK_LIMITS.question+1)})).toThrow(/question/i);
    expect(()=>waitForClarification(task,{question:'Q',options:Array.from({length:TASK_LIMITS.options+1},(_,i)=>({label:`o${i}`}))})).toThrow(/options/i);
    expect(()=>waitForClarification(task,{question:'Q',allowFreeText:false})).toThrow(/option or free text/i);
    expect(()=>waitForClarification(task,{question:'Q',options:[{id:'bad id!',label:'x'}]})).toThrow(/ids/i);
    let second=resolveClarification(waitForClarification(task,{question:'First?'},1),'continue','a',2);
    second=waitForClarification(second,{question:'Second?'},3);
    expect(second.rounds).toBe(2);
    expect(resolveClarification(second,'continue','b',4).rounds).toBe(2);
    const done=resolveClarification(second,'continue','b',4);
    expect(()=>waitForClarification(done,{question:'Third?'})).toThrow(/more clarification/i);
  });

  it('accumulates usage across checkpoints and fails on an exhausted budget',()=>{
    let task=startStage(planned(),0);
    task=recordUsage(task,{requests:1,tools:2});
    task=waitForClarification(task,{question:'Continue?'},10);
    task=resolveClarification(task,'continue','yes',20);
    task=recordUsage(task,{requests:2,tools:3});
    expect(task.usage).toEqual({requests:3,tools:5});
    expect(remainingBudget(task)).toEqual({requests:task.budget.requests-3,tools:task.budget.tools-5});
    task=recordUsage(task,{requests:task.budget.requests,tools:0});
    expect(task.phase).toBe('failed');
    expect(task.failure).toMatch(/request budget/i);
  });

  it('does not let a plan or stage mutation reopen a cancelled task',()=>{
    const task=cancelTask(planned());
    expect(()=>startStage(task,0)).toThrow(/cancelled/i);
    expect(()=>planTask(task,plan)).toThrow(/cancelled/i);
    expect(()=>waitForClarification(task,{question:'Q'})).toThrow(/cancelled/i);
  });
});
