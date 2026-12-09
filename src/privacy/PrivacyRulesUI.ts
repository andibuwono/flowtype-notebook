import {settingsItemManager} from '../SettingsItemManager';
import {defaultPiiRules,validatePiiRules,type PiiRule} from './RegexRules';
import {PiiSession,PRIVACY_DEFAULTS} from './PII';
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className='')=>{const node=document.createElement(tag);node.textContent=text;node.className=className;return node;};
let ruleSequence=0;
function field(parent:HTMLElement,label:string,input:HTMLElement){
  const wrapper=el('label','','ft-field');
  if(input instanceof HTMLInputElement&&input.type==='checkbox'){
    input.classList.add('ft-switch');wrapper.classList.add('ft-switch-field');wrapper.append(input,el('span',label,'ft-switch-label'));
  }else wrapper.append(el('span',label),input);
  parent.append(wrapper);input.setAttribute('aria-label',label);
}
/** Pattern editor and local-only test. Samples and original values are never saved. */
export function privacyRulesEditor(initial:readonly PiiRule[]){
 const node=el('section','','ft-privacy-rules');
 const guard=el('input');guard.hidden=true;guard.tabIndex=-1;guard.setAttribute('aria-hidden','true');
 const status=el('p','','ft-caption');status.setAttribute('role','status');
 const manager=settingsItemManager('rule','Masking rules',()=>addCustom());
 const presets=defaultPiiRules().map(rule=>{
  const item=el('div','','ft-catalog-row'),button=el('button','Add','ft-guidance-add');button.type='button';
  item.append(el('span',rule.name),button);manager.picker.append(item);
  button.onclick=()=>{append(rule,true);changed();};return {rule,button};
 });
 node.append(manager.root,guard,status);
 type Row={name:HTMLInputElement;pattern:HTMLTextAreaElement;flags:HTMLInputElement[];enabled:HTMLInputElement;redact:HTMLInputElement};
 let rows:Row[]=[],revision=0,timer:ReturnType<typeof setTimeout>|undefined,disposed=false;
 const refresh=()=>{
  manager.blank.disabled=rows.length>=16;
  for(const {rule,button} of presets){
   const exists=rows.some(row=>row.name.value.trim()===rule.name);
   button.disabled=exists||rows.length>=16;button.textContent=exists?'Added':'Add';
   button.setAttribute('aria-label',button.textContent+' '+rule.name);
  }
 };
 const read=()=>validatePiiRules(rows.map(row=>({name:row.name.value.trim(),pattern:row.pattern.value,flags:row.flags.filter(flag=>flag.checked).map(flag=>flag.value).join(''),enabled:row.enabled.checked,redact:row.redact.checked})));
 const validate=async()=>{const rules=read();const {compilePiiRules}=await import('./RegexEngine');return {rules,scan:compilePiiRules(rules)};};
 const changed=()=>{
  refresh();preview.textContent='';
  const current=++revision;clearTimeout(timer);guard.setCustomValidity('Checking privacy patterns.');guard.dispatchEvent(new Event('input',{bubbles:true}));
  timer=setTimeout(()=>{void validate().then(()=>{if(disposed||current!==revision)return;guard.setCustomValidity('');status.textContent='Patterns valid · runs locally.';guard.dispatchEvent(new Event('input',{bubbles:true}));}).catch(error=>{if(disposed||current!==revision)return;guard.setCustomValidity('Fix privacy regex rules before saving.');status.textContent=error instanceof Error?error.message:'Invalid privacy rules.';guard.dispatchEvent(new Event('input',{bubbles:true}));});},200);
 };
 const append=(rule:PiiRule,open=false)=>{
  const card=el('div','','ft-regex-rule'),item=manager.attach(card);
  const name=el('input'),pattern=el('textarea'),enabled=el('input'),mask=el('input'),redact=el('input');
  name.value=rule.name;name.maxLength=24;pattern.value=rule.pattern;pattern.rows=3;pattern.maxLength=300;pattern.spellcheck=false;pattern.autocomplete='off';
  enabled.type='checkbox';enabled.checked=rule.enabled;
  mask.type=redact.type='radio';mask.name=redact.name='ft-rule-output-'+String(++ruleSequence);mask.checked=!rule.redact;redact.checked=rule.redact;
  const builtin=presets.some(({rule:preset})=>preset.name===rule.name);name.readOnly=builtin;
  const toggle=el('label','','ft-rule-toggle'),track=el('span');
  enabled.setAttribute('role','switch');track.setAttribute('aria-hidden','true');
  toggle.append(enabled,track);item.card.append(toggle);
  field(card,'Rule name',name);field(card,'Pattern',pattern);
  card.append(el('p','Use an RE2 expression without slash delimiters. Every match is masked. Use Private words for literal private values.','ft-caption'));
  const options=el('fieldset','','ft-rule-options');options.append(el('legend','Matching options'));
  const flags=[['i','Ignore letter case'],['m','Match ^ and $ at each line boundary'],['s','Let . match a newline']].map(([value,label])=>{
   const input=el('input');input.type='checkbox';input.value=value;input.checked=rule.flags.includes(value);
   field(options,`${label} (${value})`,input);return input;
  });
  const output=el('fieldset','','ft-rule-options');output.append(el('legend','Masking behavior'));
  for(const [radio,text] of [[mask,'Mask and restore'],[redact,'Redact permanently']] as const){
   const choice=el('label');choice.append(radio,el('span',text));output.append(choice);
  }
  card.append(options,output);
  card.append(el('p','Mask and restore puts the original value back in the response. Permanent redaction keeps it hidden.','ft-caption'));
  const row={name,pattern,flags,enabled,redact};rows.push(row);
  const remove=el('button','Remove rule','ft-quiet');remove.type='button';
  remove.onclick=()=>{rows=rows.filter(value=>value!==row);item.remove();changed();};if(!builtin)card.append(remove);
  const updateTitle=()=>{item.update(name.value||'New rule',redact.checked?'Redact':'Mask');enabled.setAttribute('aria-label','Enable '+(name.value||'new rule'));toggle.title=enabled.checked?'Enabled':'Disabled';};
  updateTitle();
  for(const input of [name,pattern,...flags,enabled,mask,redact])input.addEventListener('input',()=>{updateTitle();changed();});
  refresh();if(open){item.select();name.focus();name.select();}
 };
 initial.forEach(rule=>append(rule));refresh();
 function addCustom(){if(rows.length>=16)return;let number=1;while(rows.some(row=>row.name.value.trim()===`CUSTOM_${number}`))number++;append({name:`CUSTOM_${number}`,pattern:String.raw`\bID-[0-9]{6,12}\b`,flags:'',enabled:true,redact:false},true);changed();};
 const sample=el('textarea');sample.rows=2;sample.maxLength=4000;sample.spellcheck=false;sample.autocomplete='off';sample.value='contact@example.com · +6281234567890 · 192.168.1.2';
 const test=el('button','Test rules','jp-mod-styled'),preview=el('pre','','ft-regex-preview');test.type='button';preview.setAttribute('aria-label','Masked test result');preview.setAttribute('aria-live','polite');const testing=el('section','','ft-rule-test');testing.append(test);field(testing,'Test text · stays local',sample);testing.append(preview);node.append(testing);
 test.addEventListener('click',()=>{test.disabled=true;void validate().then(({rules,scan})=>{if(disposed)return;const session=new PiiSession({...PRIVACY_DEFAULTS,piiRules:rules},[],[],scan);try{preview.textContent=session.mask(sample.value);}finally{session.close();}}).catch(error=>{if(!disposed)preview.textContent=error instanceof Error?error.message:'Unable to test privacy rules.';}).finally(()=>test.disabled=false);});
 return {node,getRules:async()=>(await validate()).rules,dispose:()=>{disposed=true;revision++;clearTimeout(timer);}};
}
