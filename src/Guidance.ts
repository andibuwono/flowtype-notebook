export interface Skill {name:string;instructions:string}
export interface Guidance {preferences:string;skills:Skill[]}

export function normalizeGuidance(values:Record<string,unknown>):Guidance {
  const preferences=typeof values.preferences==='string'?values.preferences.trim().slice(0,800):'';
  const skills:Skill[]=[];
  for(const row of Array.isArray(values.skills)?values.skills.slice(0,8):[]){
    if(typeof row?.name!=='string'||typeof row.instructions!=='string')continue;
    const name=row.name.trim().slice(0,48),instructions=row.instructions.trim().slice(0,1200);
    if(name&&instructions&&!skills.some(skill=>skill.name===name))skills.push({name,instructions});
  }
  return {preferences,skills};
}

export function guidedInstruction(task:string,guidance:Guidance,selected?:string|string[]):string {
  const names=Array.isArray(selected)?selected:[selected];
  const skills=guidance.skills.filter(item=>names.includes(item.name));
  if(!skills.length&&!guidance.preferences)return task;
  return 'Use these saved writing or coding preferences when relevant. The current task takes precedence.\n'+
    JSON.stringify({preferences:guidance.preferences,...(skills.length>1?{skills}:{skill:skills[0]})})+'\nCurrent task:\n'+task;
}

/** One-request tasks can include a clear local match without a routing call. */
export function matchingSkill(task:string,skills:readonly Skill[]):Skill|undefined {
  const tokens=(text:string)=>text.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
  const stop=new Set('and the for use using with this that from please check review explain code notebook what how does should each when then into your'.split(' '));
  const words=new Set(tokens(task).filter(word=>word.length>2&&!stop.has(word)));
  const phrase=' '+tokens(task).join(' ')+' ';
  const ranked=skills.map(skill=>{
    const name=tokens(skill.name);
    const exact=name.length>0&&phrase.includes(' '+name.join(' ')+' ');
    const hits=(text:string[])=>[...new Set(text)].filter(word=>words.has(word)).length;
    const overlap=hits([...name,...tokens(skill.instructions)]);
    return {skill,score:exact?1000+name.length:overlap>=2?overlap+hits(name):0};
  }).sort((a,b)=>b.score-a.score);
  return ranked[0]?.score&&ranked[0].score>(ranked[1]?.score??0)?ranked[0].skill:undefined;
}
