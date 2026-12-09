export interface Skill {name:string;instructions:string}
export interface Guidance {preferences:string;skills:Skill[]}

export const STARTER_SKILLS:Skill[]=[
  {
    "name": "Data quality",
    "instructions": "Profile the dataset at its intended grain. Produce a compact check table with rule, failing rows, rows checked and failure rate. Separate missing keys from duplicate non-null keys. If a join or cast creates failures, show the first transformation where counts diverge. Propose a check that will fail on recurrence. Ask before dropping or imputing records. For a composite key, check uniqueness of the tuple. Treat blank strings separately from nulls. Report aggregate failures without exposing sensitive sample values. If the grain is undocumented, ask which columns identify one record before declaring duplicates."
  },
  {
    "name": "Exploratory analysis",
    "instructions": "Start with the decision the analysis should inform. Identify one observation, its units and period. For skewed numeric data report median and quantiles. For grouped rates show group sizes beside the rates. Choose one plot that answers the question, label axes with units and summarize one finding plus one limitation. If outputs are absent, supply the calculation and leave the finding open. Check whether the time range or sampling filter changes who appears in each group. For time trends distinguish missing periods from observed zeroes. If a pooled trend reverses within a segment, show both views before drawing a conclusion."
  },
  {
    "name": "Incremental pipelines",
    "instructions": "Trace one batch from source through watermark to destination. Identify the business key, event time and write contract. Walk through an on-time row, a late row and a replay. Reuse the existing storage API and propose an idempotent write. Advance the checkpoint only after a successful write. Verify that replay leaves row counts and key totals unchanged. Ask for the tie-breaker if two updates share a timestamp. Use a deterministic fixture with two updates for one key and an event at the watermark boundary. Compare replayed output with a clean load of the same events. Identify how a retry recovers when writing succeeds but saving the watermark fails."
  }
];

export const PREDEFINED_SKILLS:readonly Skill[]=[
  ...STARTER_SKILLS,
  {
    "name": "Metrics and joins",
    "instructions": "Write down the grain of each input and the expected join cardinality. Check duplicate join keys on the side expected to be unique. Compare rows, distinct entities and unmatched keys before and after the join. Reconcile one reporting period by numerator and denominator separately. For ratios aggregate components before division and show the zero-denominator policy. Use a small example with an unmatched key and a one-to-many match to verify the intended population. If historical dimensions are present, check effective dates for overlaps. Ask which record is authoritative before suggesting deduplication."
  },
  {
    "name": "Predictive modelling",
    "instructions": "Define the prediction unit, target and prediction timestamp before selecting features. Exclude fields observed after that timestamp. Choose a time split for forecasting or hold out entities for repeat observations. Fit imputation, encoding and the model together on training rows. Compare against a naive baseline on the same validation rows. Include a prediction example that accepts raw feature columns using the existing notebook libraries. Choose a baseline available at scoring time, such as the last known observation for a forecast. Compare validation error and input availability before adding complexity. Test one scoring row with a missing value or unseen category and document its expected handling."
  },
  {
    "name": "Model evaluation",
    "instructions": "Evaluate the baseline and candidate on identical held-out rows. Choose the metric from the decision cost. For classification select thresholds on validation data and freeze them before testing. For regression report error in target units and inspect residuals across the target range. Show segment sample sizes beside errors. Flag leakage or insufficient support before recommending deployment. Show a paired comparison on the same examples and the number evaluated. If positives are rare, include precision and recall at the operating threshold. When uncertainty matters, resample by the independent unit. Distinguish an inconclusive comparison from a measured improvement."
  },
  {
    "name": "Experiment analysis",
    "instructions": "State the assignment unit, primary outcome and exposure window. Aggregate repeated events to the assignment unit before inference. Check allocation counts against the planned split and inspect missing outcomes by arm. Report group sizes, effect in original units and an uncertainty interval. Label post-hoc slices as exploratory. If assignment or exposure is unclear, ask before interpreting lift. Use assignment as the denominator for an intent-to-treat estimate. If units are clustered, compute uncertainty at the assignment level. Check whether repeated looks or multiple outcomes affect the inference. When baseline risk is zero report the absolute difference and leave relative lift undefined."
  }
];

export function normalizeGuidance(values:Record<string,unknown>):Guidance {
  const preferences=typeof values.preferences==='string'?values.preferences.trim().slice(0,800):'';
  const skills:Skill[]=[];
  const saved=values.skills===undefined?STARTER_SKILLS:values.skills;
  for(const row of Array.isArray(saved)?saved.slice(0,8):[]){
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
