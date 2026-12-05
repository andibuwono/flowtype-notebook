import {defaultPiiRules,validatePiiRules,type PiiRule} from './RegexRules';
import {PiiSession,PRIVACY_DEFAULTS} from './PII';
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className='')=>{const node=document.createElement(tag);node.textContent=text;node.className=className;return node;};
function field(parent:HTMLElement,label:string,input:HTMLElement){
  const wrapper=el('label','','ft-field');
  if(input instanceof HTMLInputElement&&input.type==='checkbox'){
    input.classList.add('ft-switch');wrapper.classList.add('ft-switch-field');wrapper.append(input,el('span',label,'ft-switch-label'));
  }else wrapper.append(el('span',label),input);
  parent.append(wrapper);input.setAttribute('aria-label',label);
}
/** Pattern editor and local-only test. Samples and original values are never saved. */
export function privacyRulesEditor(initial:readonly PiiRule[]){
 const node=el('details','','ft-privacy-rules'),summary=el('summary','Regex rules'),list=el('div'),actions=el('div','','ft-regex-actions');
 const guard=el('input');guard.hidden=true;guard.tabIndex=-1;guard.setAttribute('aria-hidden','true');
 const status=el('p','','ft-caption');status.setAttribute('role','status');
 const add=el('button','Add rule','jp-mod-styled'),reset=el('button','Restore defaults','jp-mod-styled');add.type=reset.type='button';actions.append(add,reset);
 node.append(summary,el('p','Patterns use RE2 syntax, without / delimiters. Flags: i, m, s. Global matching is automatic. Lookarounds and backreferences are unsupported. Patterns are saved in settings; use Private words for actual private values.','ft-caption'),list,actions,guard,status);
 type Row={name:HTMLInputElement;pattern:HTMLTextAreaElement;flags:HTMLInputElement;enabled:HTMLInputElement;redact:HTMLSelectElement};
 let rows:Row[]=[],revision=0,timer:ReturnType<typeof setTimeout>|undefined,disposed=false;
 const read=()=>validatePiiRules(rows.map(row=>({name:row.name.value.trim(),pattern:row.pattern.value,flags:row.flags.value.trim(),enabled:row.enabled.checked,redact:row.redact.value==='redact'})));
 const validate=async()=>{const rules=read();const {compilePiiRules}=await import('./RegexEngine');return {rules,scan:compilePiiRules(rules)};};
 const changed=()=>{
  const current=++revision;clearTimeout(timer);guard.setCustomValidity('Checking privacy patterns.');guard.dispatchEvent(new Event('input',{bubbles:true}));
  timer=setTimeout(()=>{void validate().then(()=>{if(disposed||current!==revision)return;guard.setCustomValidity('');status.textContent='Patterns valid · runs locally.';guard.dispatchEvent(new Event('input',{bubbles:true}));}).catch(error=>{if(disposed||current!==revision)return;guard.setCustomValidity('Fix privacy regex rules before saving.');status.textContent=error instanceof Error?error.message:'Invalid privacy rules.';guard.dispatchEvent(new Event('input',{bubbles:true}));});},200);
 };
 const append=(rule:PiiRule,open=false)=>{
  const card=el('details','','ft-regex-rule');card.open=open;const title=el('summary');card.append(title);
  const name=el('input'),pattern=el('textarea'),flags=el('input'),enabled=el('input'),redact=el('select');
  name.value=rule.name;name.maxLength=24;pattern.value=rule.pattern;pattern.rows=3;pattern.maxLength=300;pattern.spellcheck=false;pattern.autocomplete='off';flags.value=rule.flags;flags.maxLength=3;enabled.type='checkbox';enabled.checked=rule.enabled;
  for(const [value,label] of [['restore','Mask & restore'],['redact','Redact permanently']]){const option=el('option',label);option.value=value;redact.append(option);}redact.value=rule.redact?'redact':'restore';
  const row={name,pattern,flags,enabled,redact};rows.push(row);
  field(card,`Enabled · ${rule.name}`,enabled);field(card,`Name · ${rule.name}`,name);field(card,`Pattern · ${rule.name}`,pattern);
  const grid=el('div','','ft-form-grid');field(grid,`Flags · ${rule.name}`,flags);field(grid,`Output · ${rule.name}`,redact);card.append(grid);
  const remove=el('button','Remove rule','jp-mod-styled ft-quiet');remove.type='button';remove.addEventListener('click',()=>{rows=rows.filter(value=>value!==row);card.remove();summary.textContent=`Regex rules · ${rows.length}`;add.disabled=rows.length>=16;changed();});card.append(remove);
  const updateTitle=()=>title.textContent=`${name.value||'New rule'} · ${enabled.checked?(redact.value==='redact'?'redact':'mask & restore'):'off'}`;updateTitle();
  for(const input of [name,pattern,flags,enabled,redact])input.addEventListener('input',()=>{updateTitle();changed();});
  list.append(card);summary.textContent=`Regex rules · ${rows.length}`;add.disabled=rows.length>=16;if(open)pattern.focus();
 };
 initial.forEach(rule=>append(rule));
 add.addEventListener('click',()=>{if(rows.length>=16)return;let number=1;while(rows.some(row=>row.name.value===`CUSTOM_${number}`))number++;append({name:`CUSTOM_${number}`,pattern:String.raw`\bID-[0-9]{6,12}\b`,flags:'',enabled:false,redact:false},true);changed();});
 reset.addEventListener('click',()=>{rows=[];list.replaceChildren();defaultPiiRules().forEach(rule=>append(rule));changed();});
 const sample=el('textarea');sample.rows=2;sample.maxLength=4000;sample.spellcheck=false;sample.autocomplete='off';sample.value='contact@example.com · +6281234567890 · 192.168.1.2';field(node,'Test text · stays local',sample);
 const test=el('button','Test rules','jp-mod-styled'),preview=el('pre','','ft-regex-preview');test.type='button';preview.setAttribute('aria-label','Masked test result');preview.setAttribute('aria-live','polite');node.append(test,preview);
 test.addEventListener('click',()=>{test.disabled=true;void validate().then(({rules,scan})=>{if(disposed)return;const session=new PiiSession({...PRIVACY_DEFAULTS,piiRules:rules},[],[],scan);try{preview.textContent=session.mask(sample.value);}finally{session.close();}}).catch(error=>{if(!disposed)preview.textContent=error instanceof Error?error.message:'Unable to test privacy rules.';}).finally(()=>test.disabled=false);});
 return {node,getRules:async()=>(await validate()).rules,dispose:()=>{disposed=true;revision++;clearTimeout(timer);}};
}
