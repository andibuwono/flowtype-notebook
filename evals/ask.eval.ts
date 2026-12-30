/** Live quality run. See evals/README.md. Requests cost provider tokens. */
import {it} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {cases} from './cases';
import {runCase,type Engine,type Row} from './run';
const env=process.env,list=(name:string,fallback:string)=>(env[name]||fallback).split(',');
it('scores live Ask and Explain replies',async()=>{
  for(const name of ['EVAL_GATEWAY','EVAL_TOKEN','EVAL_SANDBOX','EVAL_PYLIB','EVAL_WORK','EVAL_OUT'])if(!env[name])throw new Error('Set '+name);
  const only=env.EVAL_ONLY?.split(','),repeat=Number(env.EVAL_REPEAT??1),rows:Row[]=[];
  const jobs=list('EVAL_MODELS','glm-5.3-flash').flatMap(model=>list('EVAL_ENGINES','direct,pi').flatMap(engine=>Array.from({length:repeat},()=>cases).flat().filter(test=>(!only||only.includes(test.id)||only.includes(test.group))&&!(engine==='pi'&&test.file)).map(test=>({test,engine:engine as Engine,model}))));
  await Promise.all(Array.from({length:Number(env.EVAL_PARALLEL??4)},async()=>{for(let job=jobs.shift();job;job=jobs.shift())rows.push(await runCase(job.test,job.engine,job.model));}));
  rows.sort((a,b)=>a.engine.localeCompare(b.engine)||a.id.localeCompare(b.id));
  mkdirSync(env.EVAL_OUT!.replace(/[^/]*$/,''),{recursive:true});writeFileSync(env.EVAL_OUT!,JSON.stringify(rows,null,1));
  for(const engine of new Set(rows.map(row=>row.engine))){
    const own=rows.filter(row=>row.engine===engine),sum=(key:'requests'|'input'|'output'|'ms')=>own.reduce((n,row)=>n+row[key],0)/own.length;
    console.log(`${engine}: ${own.filter(row=>row.pass).length}/${own.length} pass · requests ${sum('requests').toFixed(2)} · input ${sum('input').toFixed(0)} · output ${sum('output').toFixed(0)} · ${(sum('ms')/1000).toFixed(1)}s`);
    for(const row of own.filter(row=>!row.pass))console.log(`  FAIL ${row.id} [${row.requests}r ${row.tools.join('>')}] ${row.why}`);
  }
});
