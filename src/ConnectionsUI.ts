import {connectionOptions,DEFAULTS,PRESETS,SessionSecrets,availableConnections,type ConnectionProfile,type Settings} from './config';
import {DEFAULT_MODEL_WINDOW,MAX_ASK_CONTEXT,MAX_MODEL_WINDOW} from './ContextBudget';
import {choice,disclosure,element,field,number,scrollableTabs,select,switchLine,tabs} from './dom';
import {t,tn} from './i18n';
import {button,icon,iconButton} from './icons/icons';
import {ModelPicker} from './ModelPicker';
import {fetchModelCatalog,type CatalogModel} from './providers/ModelCatalog';
import {validateConfig} from './providers/OpenAICompatibleProvider';
import type {ProviderId} from './providers/presets';
import {ProviderError} from './providers/types';
import {SelectMenu} from './SelectMenu';

/** A connection while Settings is open. Nothing is stored until the person saves. */
export interface ConnectionDraft {
  profile:ConnectionProfile;headers:string;key:string;remember:boolean;
  checked:boolean;rejected?:number;models:CatalogModel[];
  /** The key requirement belongs to the saved address, so a new address starts without it. */
  keyFor?:string;
  providers:Map<ProviderId,{baseURL:string;model:string;key:string;remember:boolean;contextWindow:number}>;
}

function publicHeaders(text:string):Record<string,string> {
  let value:unknown;try{value=JSON.parse(text.trim()||'{}');}catch{throw new Error(t('Write the extra headers as JSON, such as { "X-Team": "data" }.'));}
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.values(value).some(item=>typeof item!=='string'))throw new Error(t('Write the extra headers as JSON, such as { "X-Team": "data" }.'));
  if(Object.keys(value).some(name=>/key|token|secret|authorization|cookie/i.test(name)))throw new Error(t('Use the API key field for keys. Extra headers are saved as plain text.'));
  return value as Record<string,string>;
}

export class ConnectionSettings {
  readonly node=element('div');
  readonly drafts=new Map<string,ConnectionDraft>();
  readonly removed:ConnectionProfile[]=[];
  /** The connection Ask and suggestions use. Looking at another one does not change it. */
  activeId:string;
  viewId='';
  private form?:{node:HTMLElement;dispose:()=>void};
  private rowActions?:{id:string;rename:()=>void;remove:()=>void};
  private list=element('div','','ft-list');
  private split=element('div','','ft-split');
  private aside=element('aside');
  private page=0;
  constructor(current:Settings,private secrets:SessionSecrets,private changed:()=>void,private testLibraries?:(paths:string[])=>Promise<string>,page=0){
    this.page=page;
    for(const profile of availableConnections(current)){
      const target={...profile,activeConnectionId:profile.id};
      this.drafts.set(profile.id,{profile:structuredClone(profile),headers:Object.keys(profile.headers).length?JSON.stringify(profile.headers,null,2):'',key:secrets.get(target),remember:secrets.remembered(target),checked:secrets.verified(target),rejected:secrets.rejection(target),models:[],keyFor:profile.requiresKey?profile.provider+profile.baseURL:undefined,providers:new Map()});
    }
    this.activeId=this.drafts.has(current.activeConnectionId)?current.activeConnectionId:this.drafts.keys().next().value??'';
    this.list.setAttribute('role','group');this.list.setAttribute('aria-label',t('Connections'));this.aside.append(this.list);this.split.append(this.aside);
    this.node.append(this.split);this.show(this.activeId);
  }
  get view():ConnectionDraft|undefined{return this.drafts.get(this.viewId);}
  /** The first thing that stops saving, or an empty string. */
  problem():string {
    for(const {profile,headers} of this.drafts.values()){
      try{
        if(!profile.baseURL.trim())throw new Error(t('enter the API address.'));
        if(!profile.model.trim())throw new Error(t('choose a model.'));
        validateConfig({id:profile.provider,baseURL:profile.baseURL.trim(),apiKey:'',model:profile.model.trim(),headers:publicHeaders(headers),streaming:false,temperature:0.2});
      }catch(error){return `${profile.name}: ${error instanceof Error?error.message:t('check this connection.')}`;}
    }
    return '';
  }
  snapshot():string {return JSON.stringify([this.activeId,[...this.drafts.values()].map(({profile,headers,key,remember})=>[profile,headers.trim(),key,remember])]);}
  /** Public fields only. Keys are saved separately. */
  profiles():ConnectionProfile[] {return [...this.drafts.values()].map(draft=>this.profile(draft));}
  profile({profile,headers,key,keyFor}:ConnectionDraft):ConnectionProfile {
    const baseURL=profile.baseURL.trim();
    return {...profile,name:profile.name.trim()||PRESETS[profile.provider].name,baseURL,model:profile.model.trim(),headers:publicHeaders(headers),requiresKey:profile.provider!=='openai-compatible'||!!key.trim()||keyFor===profile.provider+baseURL};
  }
  async saveKeys():Promise<void> {
    for(const draft of this.drafts.values()){
      const target={...this.profile(draft),activeConnectionId:draft.profile.id};
      await this.secrets.set(target,draft.key,draft.remember);
      if(draft.rejected)this.secrets.reject(target,draft.rejected);else if(draft.checked)this.secrets.verify(target);
    }
    for(const profile of this.removed)await this.secrets.removeConnection({...profile,activeConnectionId:profile.id});
  }
  dispose():void{this.form?.dispose();}

  private paintList():void {
    const items=[...this.drafts.values()].map(({profile})=>{
      const item=element('div','','ft-item ft-connection-row'),text=element('span');item.tabIndex=0;item.setAttribute('role','button');item.dataset.connectionId=profile.id;
      const active=profile.id===this.activeId;if(active)item.classList.add('ft-connection-active');
      const meta=element('span',[PRESETS[profile.provider].name,profile.model].filter(Boolean).join(', '),'ft-meta');
      if(active)meta.append(element('span',` · ${t('In use')}`,'ft-mobile-inuse'));
      text.append(element('b',profile.name||t('New connection')),meta);
      item.setAttribute('aria-current',String(profile.id===this.viewId));item.append(text,element('span','','ft-grow'));
      if(active){const used=element('span','','ft-in-use');used.append(element('span','','ft-dot ok'),t('In use'));item.append(used);}
      else{
        const use=button(t('Use'),'quiet');use.addEventListener('click',event=>{event.stopPropagation();this.use(profile.id);});
        item.append(use);
      }
      if(this.rowActions?.id===profile.id){
        const rename=button(t('Rename'),'quiet'),remove=iconButton(`${t('Remove')} ${profile.name}`,'remove');
        rename.classList.add('ft-row-rename');remove.classList.add('danger','ft-row-remove');
        rename.addEventListener('click',event=>{event.stopPropagation();this.rowActions?.rename();});
        remove.addEventListener('click',event=>{event.stopPropagation();this.rowActions?.remove();});
        const actions=element('span','','ft-connection-row-actions');actions.append(rename,remove);item.append(actions);
      }
      const open=()=>{this.show(profile.id);this.list.querySelector<HTMLElement>('[aria-current=true]')?.focus();};
      item.onclick=open;item.onkeydown=event=>{if(event.target!==item)return;if(event.key==='Enter'||event.key===' '){event.preventDefault();open();}};
      return item;
    });
    const add=element('button','','ft-item ft-quiet ft-add-connection');add.type='button';add.append(icon('add'),element('span',t('Add connection')));
    add.disabled=this.drafts.size>=20;add.onclick=()=>this.add();
    this.list.replaceChildren(...items,add);
  }
  private add():void {
    const id='connection-'+Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');
    this.drafts.set(id,{profile:{...connectionOptions(DEFAULTS),id,requiresKey:false,name:t('New connection'),provider:'openai-compatible',baseURL:'',model:'',headers:{},contextWindow:DEFAULT_MODEL_WINDOW},headers:'',key:'',remember:false,checked:false,models:[],providers:new Map()});
    if(!this.activeId)this.activeId=id;
    this.page=0;this.show(id);this.changed();this.form?.node.querySelector<HTMLElement>(`[aria-label="${t('Provider')}"]`)?.focus();
  }
  private remove(id:string):void {
    const draft=this.drafts.get(id);if(!draft)return;
    this.removed.push(draft.profile);this.drafts.delete(id);
    if(this.activeId===id)this.activeId=this.drafts.keys().next().value??'';
    this.show(this.activeId);this.changed();this.list.querySelector<HTMLElement>('[aria-current=true]')?.focus();
  }
  private use(id:string):void{this.activeId=id;this.show(id);this.changed();}

  private show(id:string):void {
    this.form?.dispose();this.form=undefined;this.viewId=id;
    const draft=this.view;this.aside.hidden=!draft;
    if(draft)this.form=this.build(draft);
    else{
      const node=element('div','','ft-empty'),add=button(t('Add connection'),'primary','add');add.onclick=()=>this.add();
      node.append(icon('connection'),element('h3',t('Add your first connection')),element('p',t('Choose a provider, a model and an API key. FlowType sends requests only to the connection you use.')),add);
      this.form={node,dispose:()=>{}};
    }
    this.split.classList.toggle('ft-split',!!draft);this.split.replaceChildren(this.aside,this.form.node);this.paintList();
  }

  private build(draft:ConnectionDraft):{node:HTMLElement;dispose:()=>void} {
    const {profile}=draft,{secrets}=this,node=element('div','','ft-main'),menus:SelectMenu[]=[],modelSelects:(()=>void)[]=[];
    const REASONING=[['auto',t('Automatic')],['provider-default',t('Set by the provider')],['low',t('Low')],['disabled',t('Off')]] as const;
    const SCOPES=[['off',t('Selected cells only')],['previous',t('Selected cell and earlier cells')],['surrounding',t('Nearby cells')],['whole',t('Whole notebook')]] as const;
    const changed=()=>{this.paintList();this.changed();};
    const set=<K extends keyof ConnectionProfile>(key:K)=>(value:ConnectionProfile[K])=>{profile[key]=value;this.changed();};
    const modelOverride=(key:'askModel'|'inlineModel',label:string)=>{
      const node=element('select');
      const sync=()=>{
        const selected=profile[key]??'';
        const ids=[...new Set([profile.model,...draft.models.map(item=>item.id),selected].map(value=>value.trim()).filter(Boolean))];
        node.replaceChildren(new Option(`${t('Same as connection')}${profile.model?` · ${profile.model}`:''}`,''),...ids.map(id=>new Option(id,id)));
        node.value=ids.includes(selected)?selected:'';
      };
      node.addEventListener('change',()=>set(key)(node.value));
      sync();modelSelects.push(sync);
      return field(label,node);
    };

    const title=element('h3',profile.name),name=element('input','','ft-input'),rename=button(t('Rename'),'quiet'),head=element('div','','ft-row ft-connection-head');
    name.value=profile.name;name.maxLength=80;name.hidden=true;name.setAttribute('aria-label',t('Connection name'));name.style.width='220px';
    const remove=iconButton(`${t('Remove')} ${profile.name}`,'remove');remove.classList.add('danger');remove.onclick=()=>this.remove(profile.id);
    this.rowActions={id:profile.id,rename:()=>rename.click(),remove:()=>remove.click()};
    const finish=()=>{head.classList.remove('ft-renaming');name.hidden=true;title.hidden=rename.hidden=false;title.textContent=profile.name;remove.title=`${t('Remove')} ${profile.name}`;remove.setAttribute('aria-label',remove.title);};
    rename.onclick=()=>{head.classList.add('ft-renaming');title.hidden=rename.hidden=true;name.hidden=false;name.focus();name.select();};
    name.oninput=()=>{profile.name=name.value.trim()||PRESETS[profile.provider].name;changed();};name.onblur=finish;
    name.onkeydown=event=>{if(event.key==='Enter'||event.key==='Escape'){event.preventDefault();event.stopPropagation();finish();rename.focus();}};
    head.append(title,name,rename,element('span','','ft-grow'),remove);

    // Provider
    const provider=element('div','','ft-main'),model=element('input'),base=element('input'),key=element('input'),headers=element('textarea');
    const choose=select(Object.entries(PRESETS).map(([id,preset])=>[id,id==='openai-compatible'?t('OpenAI Compatible'):preset.name] as const),profile.provider,value=>{
      draft.providers.set(profile.provider,{baseURL:profile.baseURL,model:profile.model,key:draft.key,remember:draft.remember,contextWindow:profile.contextWindow});
      const next=value as ProviderId,saved=draft.providers.get(next),old=PRESETS[profile.provider].name;
      profile.provider=next;profile.baseURL=saved?.baseURL??PRESETS[next].baseURL;profile.model=saved?.model??PRESETS[next].model;profile.contextWindow=saved?.contextWindow??DEFAULT_MODEL_WINDOW;
      const target={...profile,activeConnectionId:profile.id};draft.key=saved?.key??secrets.get(target);draft.remember=saved?.remember??secrets.remembered(target);
      if(profile.name==='New connection'||profile.name===t('New connection')||profile.name===old)profile.name=next==='openai-compatible'?t('New connection'):PRESETS[next].name;
      draft.models=[];draft.checked=false;draft.rejected=undefined;this.show(profile.id);this.changed();
      this.form?.node.querySelector<HTMLElement>(`[aria-label="${t('Provider')}"]`)?.focus();
    });
    model.value=profile.model;model.autocomplete='off';model.placeholder=t('Choose or type a model');
    const modelLabel=field(t('Model'),model),picker=new ModelPicker(model);
    picker.setModels(draft.models.length?draft.models.map(item=>item.id):PRESETS[profile.provider].model?[PRESETS[profile.provider].model]:[]);
    const main=element('div','','ft-two');main.append(field(t('Provider'),choose),modelLabel);
    base.value=profile.baseURL;base.autocomplete='off';base.spellcheck=false;base.placeholder='https://example.com/v1';
    const secret=element('span','','ft-secret-control'),reveal=iconButton(t('Show API key'),'show');
    key.type='password';key.autocomplete='off';key.value=draft.key;secret.append(key,reveal);
    reveal.onclick=()=>{const show=key.type==='password';key.type=show?'text':'password';reveal.replaceChildren(icon(show?'hide':'show'));reveal.title=show?t('Hide API key'):t('Show API key');reveal.setAttribute('aria-label',reveal.title);};
    const remember=choice('checkbox',t('Remember the key for 7 days in this browser'),draft.remember,value=>{draft.remember=value;this.changed();}),rememberInput=remember.querySelector('input')!;
    rememberInput.disabled=!secrets.rememberAvailable;
    const state=element('div','','ft-connection-state'),stateText=element('span','','ft-connection-state-text'),check=button(t('Check connection'),'','connection','ft-check-connection');stateText.setAttribute('role','status');state.append(check,stateText);
    const paint=(kind:string,text:string)=>{state.dataset.state=kind;stateText.replaceChildren(...(kind==='verified'||kind==='checking'?[element('span','',`ft-dot ${kind==='verified'?'ok':'busy'}`)]:kind==='error'||kind==='rejected'?[icon('error')]:[]),text);};
    const idle=()=>{
      key.toggleAttribute('aria-invalid',!!draft.rejected);
      if(draft.rejected)paint('rejected',draft.rejected===403?t('This key cannot use this model. Check your access.'):t('The provider did not accept this key. Enter a new one.'));
      else if(draft.checked)paint('verified',t('Connected'));
      else paint('unchecked',!draft.key&&(profile.provider!=='openai-compatible'||profile.requiresKey)?t('Enter an API key'):t('Not checked yet'));
    };
    let lookup:AbortController|undefined;
    const forget=()=>{lookup?.abort();lookup=undefined;check.disabled=false;draft.checked=false;draft.rejected=undefined;idle();};
    const reported=()=>draft.models.find(item=>item.id===profile.model)?.contextWindow;
    const capacity=element('span','','ft-meta'),room=number(profile.contextWindow,1024,MAX_MODEL_WINDOW,1,value=>{profile.contextWindow=value;describe();this.changed();});
    const describe=()=>{const limit=reported();capacity.textContent=limit?`${t('The provider reports')} ${limit.toLocaleString()}. ${t('Your cells and the answer share this space.')}`:t('Your cells and the answer share this space. The provider does not report its limit.');};
    const fit=()=>{const next=String(Math.min(MAX_MODEL_WINDOW,reported()??DEFAULT_MODEL_WINDOW));if(room.value!==next){room.value=next;profile.contextWindow=Number(next);}describe();};
    model.addEventListener('input',()=>{profile.model=model.value;forget();fit();for(const sync of modelSelects)sync();changed();});
    base.addEventListener('input',()=>{
      profile.baseURL=base.value;draft.models=[];picker.setModels([]);
      // A key belongs to one address. Never carry it to another.
      const target={...profile,baseURL:base.value.trim(),activeConnectionId:profile.id};draft.key=key.value=secrets.get(target);draft.remember=rememberInput.checked=secrets.remembered(target);
      forget();this.changed();
    });
    key.addEventListener('input',()=>{draft.key=key.value;forget();this.changed();});
    headers.value=draft.headers;headers.placeholder='{ "X-Team": "data" }';headers.className='code';headers.addEventListener('input',()=>{draft.headers=headers.value;forget();this.changed();});
    check.onclick=async()=>{
      forget();const abort=new AbortController(),started=performance.now();lookup=abort;check.disabled=true;paint('checking',t('Checking'));
      const timer=setTimeout(()=>abort.abort(),15000);
      try{
        const models=await fetchModelCatalog(profile.baseURL.trim(),draft.key,publicHeaders(draft.headers),abort.signal);
        if(lookup!==abort)return;
        draft.models=models;draft.checked=true;const had=profile.contextWindow;picker.setModels(models.map(item=>item.id));for(const sync of modelSelects)sync();if(reported())fit();else describe();
        const seconds=((performance.now()-started)/1000).toFixed(1);
        paint('verified',`${t('Connected,')} ${seconds} ${t('s.')} ${models.length?`${models.length} ${tn('model','models',models.length)} ${t('to choose from.')}`:t('No model list. Type the model name.')}`);
        if(had!==profile.contextWindow)this.changed();
        if(!profile.model&&models.length){model.focus();picker.openAll();}
      }catch(error){
        if(lookup!==abort)return;
        if(error instanceof ProviderError&&error.kind==='authentication'){
          if(error.status===403)paint('error',t('This key cannot list models. You can still type the model name.'));
          else{draft.rejected=401;idle();}
        }else paint('error',abort.signal.aborted?t('No answer after 15 seconds. Check the address.'):error instanceof Error?error.message:t('Could not connect. Check the address.'));
      }finally{clearTimeout(timer);if(lookup===abort){lookup=undefined;check.disabled=false;}}
    };
    const address=field(t('API address'),base),custom=profile.provider==='openai-compatible';
    provider.append(main);if(custom)provider.append(address);
    provider.append(field(t('API key'),secret),remember,state,element('hr'),
      disclosure(custom?t('Advanced: headers and model limit'):t('Advanced: address, headers and model limit'),...(custom?[]:[address]),field(t('Extra headers (no keys)'),headers),field(t('Model limit (tokens)'),room),capacity));
    describe();idle();

    // Ask and Explain
    const ask=element('div','','ft-main'),two=element('div','','ft-two'),askSetup=element('div','','ft-two');
    askSetup.append(field(t('How Ask works'),select([['direct',t('Single direct request')],['pi',t('Reads your notebook as needed (Pi)')]],profile.askEngine,value=>set('askEngine')(value as Settings['askEngine']))),
      modelOverride('askModel',t('Ask and Explain model')));
    two.append(field(t('Cells it can read'),select([['whole',t('Whole notebook')],['off',t('Selected cells only')],['previous',t('Selected cell and earlier cells')],['surrounding',t('Nearby cells')]],profile.askContextScope,value=>set('askContextScope')(value as Settings['askContextScope']))),
      field(t('Thinking'),select(REASONING,profile.reasoningMode??'auto',value=>set('reasoningMode')(value as Settings['reasoningMode']))));
    const askChecks=element('div','','rulecard');
    askChecks.append(
      choice('checkbox',t('Show text as it arrives'),profile.streaming,value=>set('streaming')(value)),
      choice('checkbox',t('Use current kernel member names'),profile.kernelHints,value=>set('kernelHints')(value)),
      choice('checkbox',t('Include outputs and errors by default'),profile.includeOutputs??false,value=>set('includeOutputs')(value)));
    const paths=element('textarea');paths.rows=2;paths.value=profile.libraryPaths.join('\n');paths.placeholder='my_library\nshared/utils';paths.className='code';paths.addEventListener('input',()=>set('libraryPaths')(paths.value.split('\n').map(path=>path.trim()).filter(Boolean)));
    const library=element('div','','ft-row'),report=element('span','','ft-quiet');report.setAttribute('role','status');
    if(this.testLibraries){
      const test=button(t('Read folders'));library.append(test,report);
      test.onclick=async()=>{test.disabled=true;report.textContent=t('Reading');try{report.textContent=await this.testLibraries!(profile.libraryPaths);}catch{report.textContent=t('Could not read these folders. Check the names.');}finally{test.disabled=false;}};
    }
    const limits=element('div','','ft-two');
    limits.append(field(t('Longest answer (tokens)'),number(profile.maxTokens,1,16000,1,set('maxTokens'))),field(t('Temperature'),number(profile.temperature,0,2,0.01,set('temperature'))));
    ask.append(askSetup,two,askChecks,
      disclosure(t('Advanced: length, creativity and library folders'),limits,field(t('Notebook context (tokens)'),number(profile.askContextTokens,0,MAX_ASK_CONTEXT,1,set('askContextTokens'))),
        field(t('Library folders'),paths),library));

    // Suggestions
    const inline=element('div','','ft-main'),timing=element('div','','ft-two'),reading=element('div','','ft-two');
    timing.append(field(t('Wait before suggesting (ms)'),number(profile.delay,100,5000,1,set('delay'))),
      modelOverride('inlineModel',t('Inline model')),
      field(t('Inline thinking'),select([['inherit',t('Same as Ask')],...REASONING],profile.inlineReasoningMode,value=>set('inlineReasoningMode')(value as Settings['inlineReasoningMode']))),
      field(t('Use earlier cells'),select([['on',`${t('Up to')} ${profile.contextCells} ${t('earlier cells')}`],['off',t('None')]],profile.neighborCells?'on':'off',value=>set('neighborCells')(value==='on'))));
    const inlineKeyboard=element('div','','rulecard');
    inlineKeyboard.append(element('b',t('Keyboard')),element('span',t('Alt+Enter accepts a visible suggestion. Esc dismisses it. Tab remains JupyterLab completion.')));
    reading.append(field(t('Before caret (tokens)'),number(profile.before,0,16000,1,set('before'))),field(t('After caret (tokens)'),number(profile.after,0,4000,1,set('after'))),
      field(t('Text from earlier cells (tokens)'),number(profile.contextTokens,0,8000,1,set('contextTokens'))),field(t('Earlier cells to use'),number(profile.contextCells,0,64,1,set('contextCells'))),
      field(t('Characters needed first'),number(profile.minimumCharacters,0,100,1,set('minimumCharacters'))));
    inline.append(switchLine(t('Suggest while I type'),'',profile.enabled,set('enabled')),timing,inlineKeyboard,disclosure(t('Advanced: characters before and after the caret'),reading));

    const bar=tabs(t('Connection settings'),[{label:t('Provider'),panel:provider},{label:t('Ask and Explain'),panel:ask},{label:t('Suggestions'),panel:inline}],index=>{this.page=index;});
    bar.node.classList.add('ft-sub','ft-profile-tabs');node.append(head,bar.node,provider,ask,inline);bar.select(this.page);
    const stopTabs=scrollableTabs(bar.node);
    for(const item of node.querySelectorAll('select'))menus.push(new SelectMenu(item));
    return {node,dispose:()=>{stopTabs();lookup?.abort();picker.dispose();for(const menu of menus)menu.dispose();}};
  }
}
