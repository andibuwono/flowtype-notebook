import {settingsItemManager} from './SettingsItemManager';
import {guidanceFailure,type GuidanceBrief,type GuidanceDraft,type GuidanceKind} from './GuidanceDraft';
import {addIcon} from '@jupyterlab/ui-components';
import {PREDEFINED_SKILLS,type Guidance,type Skill} from './Guidance';
import {element} from './ui';

export function guidanceEditor(panel:HTMLElement,current:Guidance,onChange:()=>void,generate:(kind:GuidanceKind,text:GuidanceBrief,signal:AbortSignal)=>Promise<GuidanceDraft>) {
  let cancel=()=>{},connectionName='';
  function setConnection(label:string){
    connectionName=label;
    for(const hint of form.querySelectorAll('.ft-guidance-connection'))hint.textContent=label||'Select a connection';
    for(const button of form.querySelectorAll<HTMLButtonElement>('.ft-guidance-ai-action'))button.disabled=!label;
  }
  const form=element('div','','ft-guidance-form');
  const preferences=element('textarea');preferences.rows=2;preferences.maxLength=800;
  preferences.value=current.preferences;
  preferences.placeholder='For example, use pandas and explain assumptions briefly.';
  const preferenceLabel=element('label','','ft-field');
  preferences.setAttribute('aria-label','Preferences');preferenceLabel.append(preferences);
  const preferenceHint=element('p','Your standing instructions for every Ask and Explain, such as preferred libraries or how to present results.','ft-caption');
  const preferenceSection=element('details','','ft-guidance-preferences');
  preferenceSection.append(element('summary','Preferences'),preferenceLabel,preferenceHint,assist(preferences));

  const skills=element('div','','ft-guidance-section');
  const manager=settingsItemManager('skill','Saved skills',()=>{insert({name:'',instructions:''}).open();});
  const add=manager.blank,library=manager.picker;
  const catalog=PREDEFINED_SKILLS.map(skill=>{
    const details=element('details','','ft-skill-preset');
    details.setAttribute('name','flowtype-predefined-skills');
    details.append(element('summary',skill.name),element('p',skill.instructions,'ft-caption'));
    const button=element('button','','ft-guidance-add');
    const icon=addIcon.element({width:'14px',height:'14px'}),caption=element('span','Add');
    button.append(icon,caption);
    button.type='button';button.setAttribute('aria-label','Add '+skill.name);
    button.onclick=()=>{if(rows.length<8){insert(skill).open();}};
    details.append(button);library.append(details);
    return {skill,button,icon,caption};
  });
  skills.append(manager.root);
  form.append(skills,preferenceSection);panel.append(form);
  const rows:{name:HTMLInputElement;instructions:HTMLTextAreaElement}[]=[];
  function validate(){
    const names=rows.map(row=>row.name.value.trim());
    for(const {skill,button,icon,caption} of catalog){
      const saved=names.some(name=>name.toLowerCase()===skill.name.toLowerCase());
      button.disabled=saved||rows.length>=8;
      caption.textContent=saved?'Added':'Add';icon.style.display=saved?'none':'';
      button.setAttribute('aria-label',(saved?'Added ':'Add ')+skill.name);
      button.title=saved?'Already in your skills':rows.length>=8?'Remove a skill to make room':'Add to your skills';
    }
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
    const row=element('div','','ft-guidance-skill ft-saved-skill'),name=element('input'),instructions=element('textarea');
    const remove=element('button','Remove skill','ft-guidance-remove');remove.type='button';
    name.maxLength=48;name.value=skill.name;instructions.maxLength=1200;instructions.rows=5;instructions.value=skill.instructions;
    for(const [label,input] of [['Skill name',name],['Instructions',instructions]] as const){
      const wrap=element('label','','ft-field');wrap.append(element('span',label),input);row.append(wrap);
    }
    row.append(assist(instructions,name),remove);const item=manager.attach(row);item.update(skill.name||'New skill');const entry={name,instructions};rows.push(entry);
    remove.onclick=()=>{rows.splice(rows.indexOf(entry),1);item.remove();add.disabled=false;validate();};
    name.oninput=()=>{item.update(name.value.trim()||'New skill');validate();};
    instructions.oninput=validate;
    add.disabled=rows.length>=8;validate();return {open(){item.select();name.focus();}};
  }
  for(const skill of current.skills)insert(skill);
  function assist(target:HTMLTextAreaElement,name?:HTMLInputElement){
    const box=element('div','','ft-guidance-helper'),action=element('button','','ft-guidance-ai-action'),apply=element('button','Use draft'),stop=element('button','Cancel');
    const preview=element('pre','','ft-guidance-preview'),status=element('span','','ft-caption');status.setAttribute('role','status');
    const description=element('input');description.placeholder='Describe what you want';description.setAttribute('aria-label','Draft instructions');
    const generateButton=element('button','Generate');
    for(const button of [action,apply,stop,generateButton])button.type='button';
    let result:GuidanceDraft|undefined,controller:AbortController|undefined;
    function reset(){
      controller?.abort();controller=undefined;result=undefined;preview.textContent='';status.textContent='';
      description.hidden=generateButton.hidden=apply.hidden=stop.hidden=preview.hidden=true;
      action.hidden=false;action.textContent=target.value.trim()?'Refine with AI':'Create with AI';
      action.disabled=!connectionName;
    }
    reset();box.append(action,element('span',connectionName||'Select a connection','ft-caption ft-guidance-connection'),description,generateButton,stop,status,preview,apply);
    action.onclick=()=>{cancel();cancel=reset;reset();action.hidden=true;description.hidden=generateButton.hidden=stop.hidden=false;
      description.placeholder=target.value.trim()?'What should change? (optional)':'Describe the guidance';
      description.focus();};
    generateButton.onclick=async()=>{
      if(!description.value.trim()&&!target.value.trim()&&!name?.value.trim()){status.textContent='Describe the guidance first.';return;}
      generateButton.hidden=description.hidden=true;const active=new AbortController();controller=active;
      const timeout=setTimeout(()=>active.abort(),60000);status.textContent='Drafting…';
      try{
        const draft=await generate(name?'skill':'preference',{name:name?.value,current:target.value,request:description.value},active.signal);
        if(controller!==active||active.signal.aborted)return;
        result=draft;preview.textContent=draft.kind==='skill'?draft.name+'\n'+draft.instructions:draft.text;
        preview.hidden=apply.hidden=false;status.textContent='Review draft';
      }catch(error){if(controller===active){status.textContent=active.signal.aborted?'Draft timed out after 60 seconds.':guidanceFailure(error);generateButton.hidden=description.hidden=false;}}
      finally{clearTimeout(timeout);}
    };
    apply.onclick=()=>{if(!result)return;
      if(result.kind==='skill'&&name){if(!name.value.trim()){name.value=result.name;name.dispatchEvent(new Event('input',{bubbles:true}));}target.value=result.instructions;}
      else if(result.kind==='preference')target.value=result.text;
      description.value='';target.dispatchEvent(new Event('input',{bubbles:true}));target.focus();
    };
    target.addEventListener('input',reset);stop.onclick=reset;
    return box;
  }
  const read=():Guidance=>{
    const skills=rows.map(row=>({name:row.name.value.trim(),instructions:row.instructions.value.trim()}));
    if(skills.some(s=>!s.name||!s.instructions)||new Set(skills.map(s=>s.name)).size!==skills.length)
      throw new Error('Give each skill a unique name and instructions before saving.');
    return {preferences:preferences.value.trim(),skills};
  };
  return {read,setConnection,cancel:()=>cancel()};
}
