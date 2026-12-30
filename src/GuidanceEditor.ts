import {element,field} from './dom';
import {PREDEFINED_SKILLS,type Guidance,type Skill} from './Guidance';
import {guidanceFailure,type GuidanceBrief,type GuidanceDraft,type GuidanceKind} from './GuidanceDraft';
import {t} from './i18n';
import {button,icon,setButton} from './icons/icons';
import {LineList} from './LineEditor';

const noConnection=()=>t('Add a connection first');
const MAX_SKILLS=8;
const NOTEBOOK_TEMPLATE:Skill={name:'Empty-order safety',instructions:'Check totals when a group has no orders. Return 0 instead of dividing by zero. Show the empty case as a check.'};
const FILE_TEMPLATE:Skill={name:'Reusable helpers',instructions:'Keep shared functions in helpers.py. Update requirements.txt when imports change. Show how the notebook imports the helper.'};
/** Optional current editor context supplied by the host when Settings is opened. */
export interface GuidanceSource {label?:string;detail?:string;content?:string}
export interface GuidanceContext {notebook?:GuidanceSource;file?:GuidanceSource}

/** Standing instructions, then skills that apply when they fit the task. */
export function guidanceEditor(current:Guidance,onChange:()=>void,generate:(kind:GuidanceKind,text:GuidanceBrief,signal:AbortSignal)=>Promise<GuidanceDraft>,context?:GuidanceContext) {
  let cancel=()=>{},connectionName='';
  const node=element('div','','ft-main ft-guidance-editor'),list=new LineList();
  const aiActions:[HTMLButtonElement,string][]=[];
  function setConnection(label:string){
    connectionName=label;
    for(const [action,name] of aiActions){action.disabled=!label;action.title=label?'':`${noConnection()}.`;}
  }
  const preferences=element('textarea');preferences.maxLength=800;preferences.rows=3;preferences.value=current.preferences;
  preferences.placeholder=t('For example, use pandas and explain assumptions briefly.');preferences.addEventListener('input',onChange);
  const add=button(t('Add skill'),'','add'),head=element('div','','ft-row'),catalog=element('div','','ft-box ft-skill-menu');
  head.append(element('h3',t('Skills')),element('span','','ft-grow'),add);
  catalog.hidden=true;add.setAttribute('aria-expanded','false');catalog.setAttribute('role','menu');catalog.setAttribute('aria-label',t('Add skill'));
  const showCatalog=(open:boolean)=>{catalog.hidden=!open;add.setAttribute('aria-expanded',String(open));};
  type Row={name:HTMLInputElement;instructions:HTMLTextAreaElement;source:HTMLInputElement;sourceText:string;fresh:boolean};
  const rows:Row[]=[];
  const menuItem=(title:string,detail:string,image:'ask'|'add'|'guidance',action:()=>void)=>{
    const item=element('button','','ft-skill-item');item.type='button';item.setAttribute('role','menuitem');
    const text=element('span');text.append(element('b',title),element('small',detail));item.append(icon(image),text);item.onclick=action;return item;
  };
  const sourceDetail=(source:GuidanceSource|undefined,fallback:string)=>{
    const parts=[source?.label,source?.detail].filter(Boolean);return parts.length?parts.join(' · '):fallback;
  };
  add.onclick=()=>{
    if(!catalog.hidden){showCatalog(false);return;}
    const notebook=context?.notebook,file=context?.file;
    const notebookItem=menuItem(t('Current notebook'),notebook?sourceDetail(notebook,t('Active notebook')):t('Open Settings from a notebook'),'ask',()=>{
      if(!notebook)return;showCatalog(false);
      insert({...NOTEBOOK_TEMPLATE},true,{source:sourceDetail(notebook,t('Active notebook')),fresh:true});
    });
    notebookItem.disabled=!notebook;if(!notebook)notebookItem.title=t('Open Settings from a notebook to use the active notebook.');
    const fileItem=menuItem(t('Current file'),file?sourceDetail(file,t('Active file')):t('Open Settings from a file editor'),'ask',()=>{
      if(!file)return;showCatalog(false);
      insert({...FILE_TEMPLATE},true,{source:sourceDetail(file,t('Active file')),fresh:true});
    });
    fileItem.disabled=!file;if(!file)fileItem.title=t('Open Settings from a file editor to use the active file.');
    const own=menuItem(t('Write your own'),t('Blank skill'),'add',()=>{showCatalog(false);insert({name:'',instructions:''},true,{source:t('Blank skill'),fresh:true});});
    const saved=new Set(rows.map(row=>row.name.value.trim().toLowerCase()));
    const availablePresets=PREDEFINED_SKILLS.filter(skill=>!saved.has(skill.name.toLowerCase()));
    const presets=element('div','','ft-skill-presets');presets.hidden=true;presets.setAttribute('role','group');presets.setAttribute('aria-label',t('Presets'));
    const presetItem=menuItem(t('Presets'),availablePresets.length?t('Starter skill templates'):t('All presets added'),'guidance',()=>{
      presets.hidden=!presets.hidden;presetItem.setAttribute('aria-expanded',String(!presets.hidden));
    });
    presetItem.setAttribute('aria-expanded','false');presetItem.disabled=!availablePresets.length;
    for(const skill of availablePresets){
      const line=element('div','','ft-line ft-preset-row'),text=element('div','','ft-preset-copy'),use=button(t('Add'),'quiet');
      text.append(element('b',skill.name),element('span',skill.instructions.slice(0,110),'ft-meta'));
      use.setAttribute('aria-label',t('Add')+' '+skill.name);use.onclick=()=>{showCatalog(false);insert({...skill},true,{source:t('Preset template'),fresh:true});};
      line.append(text,use);presets.append(line);
    }
    catalog.replaceChildren(element('div',t('Create skill from'),'ft-menu-label'),notebookItem,fileItem,
      element('div','','ft-menusep'),element('div',t('Or start another way'),'ft-menu-label'),own,presetItem,presets);
    showCatalog(true);([notebookItem,fileItem,own].find(item=>!item.disabled)??own).focus();
  };
  function validate(silent=false){
    const names=rows.map(row=>row.name.value.trim());add.disabled=rows.length>=MAX_SKILLS;add.title=add.disabled?`${t('You can keep')} ${MAX_SKILLS} ${t('skills. Remove one to add another.')}`:'';
    for(const row of rows){
      const name=row.name.value.trim();
      row.name.setCustomValidity(silent?'':(!name?t('Enter a name for the skill.'):names.filter(value=>value===name).length>1?t('Another skill has this name.'):''));
      row.instructions.setCustomValidity(silent?'':(row.instructions.value.trim()?'':t('Enter instructions for the skill.')));
    }
    onChange();
    // JupyterLab validates during input capture, before custom validity changes.
    if(!silent&&node.isConnected)node.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function insert(skill:Skill,open=false,meta?:{source?:string;fresh?:boolean}){
    const card=element('div','','ft-editor-body'),name=element('input'),instructions=element('textarea'),source=element('input','','ft-input');
    const line=list.add(card),sourceText=meta?.source??t('Saved skill');
    name.maxLength=48;name.value=skill.name;instructions.maxLength=1200;instructions.rows=5;instructions.value=skill.instructions;
    source.readOnly=true;source.value=sourceText;
    const row:Row={name,instructions,source,sourceText,fresh:!!meta?.fresh};rows.push(row);
    const paint=()=>line.update(
      name.value.trim()||t('New skill'),
      line.isOpen?(row.fresh?`${t('New skill from')} ${row.sourceText}`:row.sourceText):instructions.value.trim().slice(0,110)
    );
    const remove=button(t('Remove skill'),'quiet danger','remove');
    const ai=assist(instructions,name);
    const actions=element('div','','ft-row ft-skill-actions');actions.append(remove,element('span','','ft-grow'),ai.action);
    const grid=element('div','','ft-two');grid.append(field(t('Name'),name),field(t('Source'),source));
    card.append(grid,field(t('Instructions'),instructions),actions,ai.box);
    remove.onclick=()=>{rows.splice(rows.indexOf(row),1);line.remove();validate();};
    name.oninput=instructions.oninput=()=>{paint();validate();};
    line.row.addEventListener('click',paint);
    paint();if(skill.name||skill.instructions)validate();else validate(true);if(open){line.open();paint();}
  }
  function assist(target:HTMLTextAreaElement,name?:HTMLInputElement){
    const box=element('div','','ft-guidance-assist');
    const action=button(t('Improve with AI'),'quiet','ask','ft-guidance-ai-action');
    const panel=element('div','','ft-guidance-ai-panel'),row=element('div','','ft-row'),top=element('div','','ft-row');
    const apply=button(t('Use draft'),'primary'),stop=button(t('Cancel'),'quiet');
    const preview=element('pre','','ft-guidance-preview'),status=element('span','','ft-quiet');status.setAttribute('role','status');
    const description=element('input','','ft-input');description.dataset.unsaved='false';description.placeholder=t('Describe what you want');description.setAttribute('aria-label',t('Draft instructions'));
    const generateButton=button(t('Write draft'),'primary');
    description.addEventListener('input',event=>event.stopPropagation());
    let result:GuidanceDraft|undefined,controller:AbortController|undefined;
    panel.hidden=true;row.append(description,generateButton,stop);top.append(status,preview,apply);box.append(row,top);
    aiActions.push([action,connectionName]);
    function reset(){
      controller?.abort();controller=undefined;result=undefined;preview.textContent='';status.textContent='';
      box.hidden=true;panel.hidden=true;row.hidden=true;top.hidden=true;
      action.hidden=false;action.disabled=!connectionName;action.title=connectionName?'':`${noConnection()}.`;
    }
    const start=async(requestText:string,currentText=target.value)=>{
      if(!requestText.trim()&&!currentText.trim()&&!name?.value.trim()){status.textContent=t('Describe what you want first.');return;}
      generateButton.hidden=true;description.hidden=true;row.hidden=false;top.hidden=false;status.hidden=false;preview.hidden=true;apply.hidden=true;
      const active=new AbortController();controller=active;const timeout=setTimeout(()=>active.abort(),60000);status.textContent=t('Writing');
      try{
        const draft=await generate(name?'skill':'preference',{name:name?.value,current:currentText,request:requestText},active.signal);
        if(controller!==active||active.signal.aborted)return;
        result=draft;preview.textContent=draft.kind==='skill'?draft.name+'\n'+draft.instructions:draft.text;
        preview.hidden=apply.hidden=false;status.textContent=t('Check the draft before you use it.');
      }catch(error){if(controller===active){status.textContent=active.signal.aborted?t('The draft took too long. Try again.'):guidanceFailure(error);generateButton.hidden=description.hidden=false;}}
      finally{clearTimeout(timeout);}
    };
    reset();
    action.onclick=()=>{cancel();cancel=reset;action.hidden=true;box.hidden=false;panel.hidden=false;row.hidden=false;top.hidden=false;
      description.hidden=generateButton.hidden=stop.hidden=false;description.value='';description.placeholder=target.value.trim()?t('What should change? (optional)'):t('Describe what you want');
      preview.textContent='';status.textContent='';result=undefined;description.focus();};
    generateButton.onclick=()=>void start(description.value);
    stop.onclick=reset;
    apply.onclick=()=>{if(!result)return;
      if(result.kind==='skill'&&name){if(!name.value.trim()){name.value=result.name;name.dispatchEvent(new Event('input',{bubbles:true}));}target.value=result.instructions;}
      else if(result.kind==='preference')target.value=result.text;
      description.value='';target.dispatchEvent(new Event('input',{bubbles:true}));reset();target.focus();
    };
    target.addEventListener('input',reset);
    return {box,action};
  }
  node.append(field(t('Always follow'),preferences),head,catalog,list.node);
  for(const skill of current.skills)insert(skill);
  const read=():Guidance=>({preferences:preferences.value.trim(),skills:rows.map(row=>({name:row.name.value.trim(),instructions:row.instructions.value.trim()}))});
  return {node,read,setConnection,cancel:()=>cancel()};
}
