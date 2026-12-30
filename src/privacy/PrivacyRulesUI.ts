import {choice,element,field,toggle} from '../dom';
import {t} from '../i18n';
import {button} from '../icons/icons';
import {LineList} from '../LineEditor';
import {PiiSession,PRIVACY_DEFAULTS} from './PII';
import {DEFAULT_PII_RULES,defaultPiiRules,validatePiiRules,type PiiRule} from './RegexRules';

const NAMES:Readonly<Record<string,[name:string,example:string]>>={
  EMAIL:['Email addresses','sam@example.com'],MSISDN:['Phone numbers','+62 812 0000 0000'],ORDER_NUMBERS:['Order numbers','ORD-204881'],IPV4:['IPv4 addresses','192.0.2.10'],IPV6:['IPv6 addresses','2001:db8::1'],
  API_TOKEN:['API keys','Provider keys and access tokens'],BEARER_TOKEN:['Bearer tokens','Authorization headers'],JWT:['Sign-in tokens (JWT)','Three-part web tokens']
};
/** Rules are stored under a short code. People see and type a plain name. */
export function ruleName(code:string):string {return NAMES[code]?t(NAMES[code][0]):(code.charAt(0)+code.slice(1).toLowerCase()).replaceAll('_',' ');}
export function ruleCode(name:string):string {
  const known=Object.keys(NAMES).find(code=>NAMES[code][0]===name||t(NAMES[code][0])===name);
  return known??name.trim().toUpperCase().replace(/[^A-Z0-9]+/g,'_').replace(/^_+|_+$/g,'');
}

/** Rule list and a test that runs only in this browser. The test text is never saved. */
export function privacyRulesEditor(initial:readonly PiiRule[],words:()=>string[]){
  const list=new LineList(),add=button(t('Add rule'),'','add'),head=element('div','','ft-row'),node=element('div','','ft-rules-editor');
  const guard=element('input');guard.hidden=true;guard.tabIndex=-1;guard.setAttribute('aria-hidden','true');
  const problem=element('p','','ft-error');problem.setAttribute('role','status');problem.hidden=true;
  head.append(element('h3',t('What to hide')),element('span','','ft-grow'),add);node.append(head,list.node,problem,guard);
  const sample=element('textarea');sample.className='ft-input';sample.setAttribute('aria-label',t('Text to test'));sample.maxLength=4000;sample.rows=2;sample.spellcheck=false;sample.autocomplete='off';
  sample.value='Contact sam@example.com or +62 812 0000 0000 from 192.0.2.10.';sample.dataset.unsaved='false';
  const result=element('div','','ft-regex-preview');result.setAttribute('role','status');
  const sent=element('div','','rulecard');sent.append(element('b',t('Sent as')),result);
  const testing=element('div','','ft-privacy-test');
  testing.append(field(t('Try it'),sample),sent);
  type Row={rule:PiiRule;builtin:boolean};
  let rows:Row[]=[],revision=0,timer:ReturnType<typeof setTimeout>|undefined,disposed=false,sequence=0;
  const read=():PiiRule[]=>rows.map(row=>({...row.rule}));
  const compile=async()=>{const rules=validatePiiRules(read());const {compilePiiRules}=await import('./RegexEngine');return {rules,scan:compilePiiRules(rules)};};
  const settle=(message:string)=>{guard.setCustomValidity(message);problem.textContent=message;problem.hidden=!message;guard.dispatchEvent(new Event('input',{bubbles:true}));};
  const show=(text:string)=>{
    result.replaceChildren();let at=0;
    const names:Record<string,string>={EMAIL:'EMAIL',MSISDN:'PHONE',ORDER_NUMBERS:'ORDER',IPV4:'IP',IPV6:'IP',API_TOKEN:'KEY',BEARER_TOKEN:'TOKEN'},seen=new Map<string,number>();
    for(const match of text.matchAll(/FTPII_([A-Z][A-Z0-9_]*)_[0-9a-f]{16}_([0-9]+)_END/g)){
      const label=names[match[1]]??match[1],count=(seen.get(label)??0)+1;seen.set(label,count);
      result.append(text.slice(at,match.index),element('mark',`${label}_${count}`));at=match.index+match[0].length;
    }
    result.append(text.slice(at));
  };
  /** Check the rules, then repeat the test with them. */
  const refresh=()=>{
    const current=++revision;clearTimeout(timer);guard.setCustomValidity(t('Checking the privacy rules'));
    timer=setTimeout(()=>void compile().then(({rules,scan})=>{
      if(disposed||current!==revision)return;settle('');
      const session=new PiiSession({...PRIVACY_DEFAULTS,piiEnabled:true,piiRules:rules},words(),[],scan);
      try{show(session.mask(sample.value));}finally{session.close();}
    }).catch(error=>{if(!disposed&&current===revision)settle(error instanceof Error?error.message:t('A privacy rule is not valid.'));}),200);
  };
  const append=(rule:PiiRule,open=false)=>{
    const original=DEFAULT_PII_RULES.find(item=>item.name===rule.name);
    const row:Row={rule:{...rule},builtin:!!original},card=element('div','','ft-editor-body'),id=`ft-rule-${++sequence}`;
    const enabled=toggle('',rule.enabled,value=>{row.rule.enabled=value;refresh();});
    const enabledLabel=element('label','','ft-choice ft-rule-enabled');enabledLabel.append(enabled,element('span',t('Enabled')));
    const line=list.add(card);
    const name=element('input'),pattern=element('input');name.value=ruleName(rule.name);name.maxLength=24;name.readOnly=row.builtin;
    pattern.value=rule.pattern;pattern.maxLength=300;pattern.spellcheck=false;pattern.autocomplete='off';pattern.className='code';
    const outcome=element('select','','ft-input');
    outcome.append(new Option(t('Put the real value back'),'restore'),new Option(t('Keep it hidden'),'hidden'));
    outcome.value=rule.redact?'hidden':'restore';
    const flags=new Map<string,HTMLInputElement>();
    const flag=(value:string,label:string)=>choice('checkbox',label,rule.flags.includes(value),on=>{row.rule.flags=[...'ims'].filter(item=>item===value?on:row.rule.flags.includes(item)).join('');refresh();});
    const matching=element('details'),flagGrid=element('div','','ft-two');
    matching.append(element('summary',t('Advanced matching')),flagGrid);
    for(const [value,label] of [['i',t('Ignore capital letters')],['m',t('Match the start and end of each line')],['s',t('Let a dot match a new line')]] as const){
      const control=flag(value,label),input=control.querySelector('input')!;flags.set(value,input);flagGrid.append(control);
    }
    const reset=button(t('Reset to default'),'quiet');
    const paint=()=>{
      const label=ruleName(row.rule.name)||t('New rule'),outcomeText=row.rule.redact?t('Removed for good'):t('Hidden, then restored');
      line.update(label,`${line.isOpen?(row.builtin?t('Preset'):t('Custom rule')):row.rule.pattern} · ${outcomeText}`);
      enabled.setAttribute('aria-label',`${t('Hide')} ${label}`);
    };
    name.addEventListener('input',()=>{row.rule.name=ruleCode(name.value);paint();refresh();});
    pattern.addEventListener('input',()=>{row.rule.pattern=pattern.value;paint();refresh();});
    outcome.setAttribute('aria-label',t('In the answer'));
    outcome.addEventListener('change',()=>{row.rule.redact=outcome.value==='hidden';paint();refresh();});
    line.row.addEventListener('click',paint);
    const first=element('div','','ft-two'),second=element('div','','ft-two');
    first.append(field(t('Name'),name),field(t('Pattern'),pattern));
    second.append(field(t('In the answer'),outcome),matching);
    card.append(first,second);
    if(row.builtin){
      reset.onclick=()=>{
        const original=DEFAULT_PII_RULES.find(item=>item.name===row.rule.name);
        if(!original)return;
        row.rule={...original};
        name.value=ruleName(original.name);pattern.value=original.pattern;
        outcome.value=original.redact?'hidden':'restore';enabled.checked=original.enabled;
        for(const [value,input] of flags)input.checked=original.flags.includes(value);
        paint();refresh();
      };
      const resetRow=element('div','','ft-row ft-rule-actions');resetRow.append(enabledLabel,element('span','','ft-grow'),reset);card.append(resetRow);
    }else{
      const remove=button(t('Remove rule'),'quiet danger','remove'),actions=element('div','','ft-row ft-rule-actions');actions.append(enabledLabel,element('span','','ft-grow'),remove);card.append(actions);
      remove.onclick=()=>{rows=rows.filter(item=>item!==row);line.remove();add.disabled=false;refresh();};
    }
    rows.push(row);paint();add.disabled=rows.length>=16;
    if(open){line.open();name.select();}
  };
  initial.forEach(rule=>append(rule));
  // An older version could remove a built-in rule. Offer it again, switched off.
  for(const rule of defaultPiiRules())if(rows.length<16&&!rows.some(row=>row.rule.name===rule.name))append({...rule,enabled:false});
  add.onclick=()=>{
    let count=1;while(rows.some(row=>row.rule.name===`CUSTOM_${count}`))count++;
    append({name:`CUSTOM_${count}`,pattern:String.raw`\bID-[0-9]{6,12}\b`,flags:'',enabled:true,redact:false},true);refresh();
  };
  sample.addEventListener('input',event=>{event.stopPropagation();refresh();});
  refresh();
  return {node,testing,refresh,snapshot:()=>JSON.stringify(read().filter(rule=>rule.enabled||!DEFAULT_PII_RULES.some(item=>item.name===rule.name)||initial.some(item=>item.name===rule.name))),getRules:async()=>(await compile()).rules,dispose:()=>{disposed=true;revision++;clearTimeout(timer);}};
}
