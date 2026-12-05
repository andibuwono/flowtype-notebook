import type {GuidanceDraft,GuidanceKind} from './GuidanceDraft';
import {addIcon} from '@jupyterlab/ui-components';
import type {Guidance,Skill} from './Guidance';
import {element} from './ui';

export function guidanceEditor(panel:HTMLElement,current:Guidance,onChange:()=>void,generate:(kind:GuidanceKind,text:string,signal:AbortSignal)=>Promise<GuidanceDraft>,connectionName:string) {
  const form=element('div','','ft-guidance-form');
  const preferences=element('textarea');preferences.rows=2;preferences.maxLength=800;
  preferences.value=current.preferences;
  preferences.placeholder='For example, use pandas and explain assumptions briefly.';
  const preferenceLabel=element('label','','ft-field');
  preferenceLabel.append(element('strong','Preferences'),preferences);
  const preferenceHint=element('p','Included with every Ask and Explain request.','ft-caption');
  const preferenceSection=element('div','','ft-guidance-section');
  preferenceSection.append(preferenceLabel,preferenceHint);

  const skills=element('div','','ft-guidance-section');
  const header=element('div','','ft-guidance-heading'),add=element('button','','ft-guidance-add');
  add.type='button';add.append(addIcon.element({width:'14px',height:'14px'}),document.createTextNode('Add skill'));
  header.append(element('strong','Skills'),add);
  const list=element('div','','ft-guidance-list');
  skills.append(header,element('p','Matched to notebook tasks automatically. You can also choose one.','ft-caption'),list);
  form.append(preferenceSection,skills);panel.append(form);
  const rows:{name:HTMLInputElement;instructions:HTMLTextAreaElement}[]=[];
  function validate(){
    const names=rows.map(row=>row.name.value.trim());
    for(const row of rows){
      const name=row.name.value.trim();
      row.name.setCustomValidity(!name?'Enter a skill name.':names.filter(value=>value===name).length>1?'Choose a unique skill name.':'');
      row.instructions.setCustomValidity(row.instructions.value.trim()?'':'Enter skill instructions.');
    }
    onChange();
    // JupyterLab validates during input capture, before custom validity changes.
    if(panel.isConnected)panel.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function insert(skill:Skill){
    const row=element('div','','ft-guidance-skill'),name=element('input'),instructions=element('textarea');
    const remove=element('button','Remove skill','ft-guidance-remove');remove.type='button';
    name.maxLength=48;name.value=skill.name;instructions.maxLength=1200;instructions.rows=2;instructions.value=skill.instructions;
    for(const [label,input] of [['Skill name',name],['Instructions',instructions]] as const){
      const wrap=element('label','','ft-field');wrap.append(element('span',label),input);row.append(wrap);
    }
    row.append(remove);list.append(row);const entry={name,instructions};rows.push(entry);
    remove.onclick=()=>{rows.splice(rows.indexOf(entry),1);row.remove();add.disabled=false;validate();add.focus();};
    name.oninput=instructions.oninput=validate;
    add.disabled=rows.length>=8;validate();return name;
  }
  for(const skill of current.skills)insert(skill);
  add.onclick=()=>insert({name:'',instructions:''}).focus();
  const assistant=element('details','','ft-guidance-assistant'),summary=element('summary','Draft with AI');
  const prompt=element('textarea');prompt.rows=2;prompt.maxLength=1000;
  prompt.setAttribute('aria-label','Describe the guidance');prompt.placeholder='What should FlowType help you do?';
  const choices=element('div','','ft-guidance-actions');
  const preference=element('button','Draft preference'),skill=element('button','Draft skill');
  const stop=element('button','Stop'),use=element('button','Use draft');
  for(const button of [preference,skill,stop,use])button.type='button';
  choices.append(preference,skill,stop);
  const status=element('p','','ft-caption');status.setAttribute('role','status');
  const preview=element('div','','ft-guidance-preview');
  assistant.append(summary,element('p',connectionName?'Sends your description to '+connectionName+' (saved connection).':'Save a connection to generate a draft.','ft-caption'),prompt,choices,status,preview,use);
  form.append(assistant);
  let pending:AbortController|undefined,draft:GuidanceDraft|undefined;
  function paint(){
    const ready=!!connectionName&&!!prompt.value.trim()&&!pending;
    preference.disabled=!ready;skill.disabled=!ready||rows.length>=8;
    stop.hidden=!pending;use.hidden=!draft;use.disabled=draft?.kind==='skill'&&rows.length>=8;
    use.textContent=draft?.kind==='skill'?'Use skill':preferences.value.trim()?'Replace preferences':'Use preference';
    preview.hidden=!draft;preview.textContent=draft?.kind==='skill'?draft.name+'\n'+draft.instructions:draft?.text??'';
  }
  function reset(){
    pending?.abort();pending=undefined;draft=undefined;status.textContent='';paint();
  }
  async function run(kind:GuidanceKind){
    reset();
    const abort=new AbortController();pending=abort;paint();status.textContent='Drafting…';
    const timer=setTimeout(()=>abort.abort(),60000);
    try{
      const result=await generate(kind,prompt.value.trim(),abort.signal);
      if(pending===abort&&!abort.signal.aborted){draft=result;status.textContent='Review before using.';}
    }catch(error){
      if(pending===abort)status.textContent=abort.signal.aborted?'Draft timed out. Try again.':error instanceof Error?error.message:'Could not draft guidance.';
    }finally{clearTimeout(timer);if(pending===abort){pending=undefined;paint();}}
  }
  preference.onclick=()=>void run('preference');skill.onclick=()=>void run('skill');
  prompt.oninput=reset;stop.onclick=reset;
  assistant.ontoggle=()=>{if(!assistant.open)reset();};
  preferences.addEventListener('input',paint);
  use.onclick=()=>{
    if(!draft)return;
    if(draft.kind==='skill'){
      if(rows.length>=8)return;
      insert({name:draft.name,instructions:draft.instructions}).focus();
    }else{preferences.value=draft.text;preferences.dispatchEvent(new Event('input',{bubbles:true}));preferences.focus();}
    prompt.value='';assistant.open=false;reset();
  };
  add.addEventListener('click',paint);list.addEventListener('click',paint);
  paint();
  const read=():Guidance=>{
    const skills=rows.map(row=>({name:row.name.value.trim(),instructions:row.instructions.value.trim()}));
    if(skills.some(s=>!s.name||!s.instructions)||new Set(skills.map(s=>s.name)).size!==skills.length)
      throw new Error('Give each skill a unique name and instructions before saving.');
    return {preferences:preferences.value.trim(),skills};
  };
  return {read,cancel:reset};
}
