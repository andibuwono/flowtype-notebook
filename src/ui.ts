import {draftGuidance} from './GuidanceDraft';
import {guidanceEditor} from './GuidanceEditor';
import {PI_MAX_REQUESTS,PI_MAX_TOOLS} from './PiLimits';
import {SelectMenu} from './SelectMenu';
import {DEFAULT_MODEL_WINDOW,MAX_MODEL_WINDOW,MAX_ASK_CONTEXT} from './ContextBudget';
import {validateConfig} from './providers/OpenAICompatibleProvider';
import {ProviderError} from './providers/types';
import {ModelPicker} from './ModelPicker';
import {ASK_INTENTS,askIntentInstruction,type AskIntent} from './AskIntent';
import {privacyRulesEditor} from './privacy/PrivacyRulesUI';
import {defaultPiiRules} from './privacy/RegexRules';
import type {PrivateTerms} from './privacy/PII';
import {fetchModelCatalog,type CatalogModel} from './providers/ModelCatalog';
import { flowTypeGlyph } from './icons/FlowTypeIcon';
import type { AskContextScope } from './AskNotebookContext';
import type { CodeReport } from './CodeCheck';
import { settingsIcon,addIcon,deleteIcon,closeIcon,shareIcon,lockIcon,historyIcon,refreshIcon } from '@jupyterlab/ui-components';
import { Dialog } from '@jupyterlab/apputils';
import { Widget } from '@lumino/widgets';
import { makeProvider,DEFAULTS,PRESETS,SessionSecrets,Usage,normalizeSettings,normalizeConnections,availableConnections,connectionIssue,connectionOptions,type ConnectionProfile,type ConnectionOptions,type Settings } from './config';
import type { ProviderId } from './providers/presets';
export function element<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''):HTMLElementTagNameMap[K] {
  const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node;
}
function eyeIcon(open:boolean):SVGSVGElement {
  const node=document.createElementNS('http://www.w3.org/2000/svg','svg');
  node.setAttribute('viewBox','0 0 16 16');node.setAttribute('aria-hidden','true');node.setAttribute('focusable','false');
  node.innerHTML='<path d="M1.6 8s2.4-4.1 6.4-4.1S14.4 8 14.4 8 12 12.1 8 12.1 1.6 8 1.6 8Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.3"/>'+(open?'<path d="M2.2 2.2 13.8 13.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>':'');
  return node;
}
function field(parent:HTMLElement,label:string,input:HTMLElement):void {
  input.setAttribute('aria-label',label);
  const wrapper=element('label','','ft-field');wrapper.append(element('span',label),input);parent.append(wrapper);
}
function toggleField(parent:HTMLElement,label:string,input:HTMLInputElement):void {
  input.setAttribute('aria-label',label);input.classList.add('ft-switch');
  const wrapper=element('label','','ft-field ft-switch-field');
  wrapper.append(input,element('span',label,'ft-switch-label'));parent.append(wrapper);
}
let fieldSequence=0;
function slider(parent:HTMLElement,label:string,value:number,min:number,max:number,step=1,unit=''):HTMLInputElement {
  const wrapper=element('div','','ft-field ft-slider-field'),heading=element('label',label),row=element('div','','ft-slider-row');
  const range=element('input'),exact=element('input','','ft-slider-exact');range.type='range';range.min=String(min);range.max=String(max);range.step=Math.abs((value-min)/step-Math.round((value-min)/step))<1e-7?String(step):'any';range.value=String(value);range.id=`ft-range-${++fieldSequence}`;heading.htmlFor=range.id;
  exact.type='number';exact.min=String(min);exact.max=String(max);exact.step=range.step;exact.value=String(value);exact.setAttribute('aria-label',`Exact ${label}`);exact.title='Type an exact value';
  const paint=()=>{range.style.setProperty('--ft-progress',`${100*(Number(range.value)-min)/(max-min)}%`);range.setAttribute('aria-valuetext',`${range.value}${unit?' '+unit:''}`);};
  range.addEventListener('input',()=>{exact.step=range.step;exact.value=range.value;paint();});exact.addEventListener('input',()=>{if(step<1)exact.step='any';});exact.addEventListener('change',()=>{const number=Number(exact.value);let next=Number.isFinite(number)?Math.max(min,Math.min(max,number)):value;if(step>=1)next=Math.round(next);range.step=Math.abs((next-min)/step-Math.round((next-min)/step))<1e-7?String(step):'any';range.value=String(next);exact.step=range.step;exact.value=range.value;paint();exact.dispatchEvent(new Event('input',{bubbles:true}));});paint();
  row.append(range,exact);wrapper.append(heading,row);parent.append(wrapper);return range;
}
/** Native buttons with roving keyboard focus; panels retain unsaved form values. */
function tabBar(labels:string[],change:(index:number)=>void):HTMLElement {
  const bar=element('div','','ft-tabs');bar.setAttribute('role','tablist');
  const buttons=labels.map((label,index)=>{
    const button=element('button',label);button.type='button';button.setAttribute('role','tab');
    const select=()=>{buttons.forEach((item,i)=>{item.setAttribute('aria-selected',String(i===index));item.tabIndex=i===index?0:-1;});change(index);};
    button.addEventListener('click',select);
    button.addEventListener('keydown',event=>{const target=event.key==='ArrowRight'?(index+1)%labels.length:event.key==='ArrowLeft'?(index+labels.length-1)%labels.length:event.key==='Home'?0:event.key==='End'?labels.length-1:-1;if(target>=0){event.preventDefault();buttons[target].click();buttons[target].focus();}});
    button.setAttribute('aria-selected',String(index===0));button.tabIndex=index===0?0:-1;bar.append(button);return button;
  });return bar;
}
export async function configure(current:Settings,secrets:SessionSecrets,usage:Usage,testLibraries?:(paths:string[])=>Promise<string>,privateTerms?:PrivateTerms,initialTab=0):Promise<Settings|undefined> {
  const body=new Widget();body.addClass('ft-settings');
  const selectMenus:SelectMenu[]=[];const syncMenus=()=>{for(const menu of selectMenus)menu.sync();};
  const sections=['Connection','Completion','Privacy','Usage','Guidance'];
  const sectionPicker=element('select');sectionPicker.setAttribute('aria-label','Settings section');
  const navigation=[0,2,4,3];
  navigation.forEach(i=>sectionPicker.add(new Option(sections[i],String(i))));
  const sectionNav=element('div','','ft-phone-settings-section');sectionNav.append(sectionPicker);
  const panels=sections.map(label=>{const panel=element('section','','ft-settings-panel');panel.setAttribute('role','tabpanel');panel.setAttribute('aria-label',label);return panel;});
  let refreshScope:(index:number)=>void=()=>{},updateSaveState:()=>void=()=>{};
  let connectionPage=0;
  const connectionTabs=tabBar(['Provider','Completion'],index=>{connectionPage=index;refreshScope(index);});
  connectionTabs.setAttribute('aria-label','Connection settings');connectionTabs.classList.add('ft-profile-tabs');
  const profileNavigation=element('div');profileNavigation.append(connectionTabs);
  const tabs=tabBar(navigation.map(i=>sections[i]),i=>refreshScope(navigation[i]===0?connectionPage:navigation[i]));
  sectionPicker.onchange=()=>tabs.querySelectorAll<HTMLButtonElement>('button')[sectionPicker.selectedIndex].click();
  const tabIcons=[shareIcon,lockIcon,settingsIcon,historyIcon];tabs.querySelectorAll('button').forEach((button,index)=>{const icon=tabIcons[index].element({height:'16px',width:'16px'});icon.setAttribute('aria-hidden','true');button.prepend(icon);});
  const intro=element('div','','ft-settings-intro'),mark=element('span','','ft-brand-mark'),identityText=element('div');mark.setAttribute('aria-hidden','true');mark.append(flowTypeGlyph(24));identityText.append(element('strong','FlowType Notebook Settings'),element('span','Providers, completion and local privacy','ft-caption'));const closeSettings=element('button','','ft-close');closeSettings.type='button';closeSettings.setAttribute('aria-label','Close settings');closeSettings.append(closeIcon.element({height:'18px',width:'18px'}));closeSettings.addEventListener('click',()=>dialog.reject());intro.append(mark,identityText,closeSettings);
  const workspace=element('div','','ft-settings-workspace'),editor=element('div','','ft-settings-editor'),editorHeading=element('div','','ft-editor-heading'),settingsError=element('p','','ft-settings-error');settingsError.setAttribute('role','alert');settingsError.hidden=true;
  const publicGuard=element('input');publicGuard.hidden=true;publicGuard.tabIndex=-1;publicGuard.setAttribute('aria-hidden','true');const saveHint=element('p','','ft-save-hint');saveHint.setAttribute('aria-live','polite');saveHint.hidden=true;body.node.append(intro,tabs,sectionNav,workspace);const profileHeader=element('div','','ft-profile-header');profileHeader.append(editorHeading,profileNavigation,saveHint,settingsError);editor.append(profileHeader,publicGuard,...panels);panels.forEach((panel,i)=>panel.hidden=i!==0);
  const [connection,completion,privacy,audit,guidance]=panels;
  completion.append(element('p','Tab: normal completion · Alt/Option + Enter: accept FlowType Notebook · Esc: dismiss.','ft-caption'));
  const profiles=availableConnections(current);
  let profileId=current.activeConnectionId||profiles[0]?.id||'',profilesPresent=profiles.length>0,currentTab=0;
  const profileBar=element('aside','','ft-connections'),profileSelect=element('select','','jp-mod-styled'),profileName=element('input','','jp-mod-styled');
  profileBar.setAttribute('aria-label','Connections');
  const listHeader=element('div','','ft-connections-heading'),connectionList=element('div','','ft-connection-list');connectionList.setAttribute('role','group');connectionList.setAttribute('aria-label','Saved connections');
  listHeader.append(element('strong','Your connections'));
  const addProfile=element('button','New connection','ft-new-connection'),removeProfile=element('button','Delete','ft-delete-connection');
  for(const [button,label,icon] of [[addProfile,'New connection',addIcon],[removeProfile,'Remove connection',deleteIcon]] as const){button.type='button';button.setAttribute('aria-label',label);const svg=icon.element({height:'15px',width:'15px'});svg.setAttribute('aria-hidden','true');button.title=label;button.replaceChildren(svg,element('span',button.textContent??label));}
  profileSelect.setAttribute('aria-label','Connection');profileSelect.classList.add('ft-mobile-connections');
  profileBar.append(listHeader,connectionList,profileSelect,addProfile,element('p','Select a connection to edit. Save makes it active.','ft-caption'));
  const nameField=element('div','','ft-connection-name');field(nameField,'Connection name',profileName);editorHeading.append(nameField,removeProfile);
  workspace.append(profileBar,editor);
  const empty=element('section','','ft-empty-connections'),emptyIcon=shareIcon.element({width:'28px',height:'28px'}),emptyAdd=element('button','Add connection','jp-mod-styled jp-mod-accept');emptyIcon.setAttribute('aria-hidden','true');emptyAdd.type='button';emptyAdd.addEventListener('click',()=>addProfile.click());empty.append(emptyIcon,element('h2','Add your first connection'),element('p','Choose a provider, model and API key to use FlowType Notebook.','ft-caption'),emptyAdd);editor.append(empty);
  const globalHeading=element('div','','ft-global-heading');globalHeading.hidden=true;profileHeader.before(globalHeading);
  refreshScope=index=>{sectionPicker.value=String(index<2?0:index);profileHeader.hidden=index>=2||!profilesPresent;profileNavigation.hidden=index>=2||!profilesPresent;syncMenus();currentTab=index;if(index!==4)guidanceForm.cancel();else guidanceForm.setConnection(profilesPresent?(profileName.value.trim()||'Connection')+' · '+(model.value.trim()||'Choose a model'):'');updateSaveState();const global=index>=2;profileBar.hidden=global||!profilesPresent;workspace.classList.toggle('ft-empty-workspace',!global&&!profilesPresent);editorHeading.hidden=global||!profilesPresent;empty.hidden=global||profilesPresent;panels.forEach((panel,i)=>panel.hidden=i!==index||(!global&&!profilesPresent));globalHeading.hidden=!global||index===4;workspace.classList.toggle('ft-global-settings',global);globalHeading.replaceChildren(element('strong',index===2?'Privacy for every connection':index===4?'Guidance':'Usage'),element('p',index===2?'Protection stays the same when you switch providers.':index===4?'Choose a skill in the task composer.':'Reported tokens and requests.','ft-caption'));};
  const identity=element('div','','ft-form-grid ft-identity');connection.append(identity);
  const provider=element('select','','jp-mod-styled');
  for(const [id,preset] of Object.entries(PRESETS)){const option=element('option',preset.name);option.value=id;provider.append(option);}
  provider.value=current.provider;field(identity,'Provider',provider);
  const providerHint=element('p','Your key and notebook context go only to the selected endpoint.','ft-caption ft-provider-hint');connection.append(providerHint);
  const model=element('input','','jp-mod-styled');model.value=current.model||PRESETS[current.provider].model;model.placeholder='Enter or choose a model ID';model.autocomplete='off';model.required=true;field(identity,'Model',model);const modelPicker=new ModelPicker(model);
  const endpointDetails=element('details','','ft-endpoint-details'),endpointSummary=element('summary');endpointDetails.append(endpointSummary);connection.append(endpointDetails);
  const base=element('input','','jp-mod-styled');base.value=current.baseURL||PRESETS[current.provider].baseURL;base.required=true;field(endpointDetails,'API base URL',base);
  const refreshEndpoint=()=>{const custom=provider.value==='openai-compatible';endpointDetails.open=custom;endpointSummary.textContent=custom?'API endpoint':'Advanced connection';if(custom)identity.after(endpointDetails);else connection.append(endpointDetails);providerHint.textContent=custom?'Connect a local server or any OpenAI-compatible API.':`${PRESETS[provider.value as ProviderId].name} endpoint is configured automatically.`;};
  const key=element('input','','jp-mod-styled');key.type='password';key.autocomplete='off';key.value=secrets.get({...current,baseURL:base.value});field(connection,'API key',key);
  const keyActions=element('div','','ft-key-actions'),rememberRow=element('div','','ft-remember-row');
  const remember=element('input');remember.type='checkbox';remember.checked=false;remember.disabled=!secrets.rememberAvailable;toggleField(rememberRow,'Remember key for 7 days',remember);
  keyActions.append(rememberRow);
  keyActions.append(element('p',secrets.rememberAvailable?'Encrypted in this browser for 7 days. Reloading keeps the key until it expires. Scripts running in this page can still use it while it is open.':'Remembering needs HTTPS or localhost. This page cannot encrypt a stored key; use a session-only key instead.','ft-caption ft-remember-hint'));
  const forget=element('button','Clear key','jp-mod-styled ft-quiet');forget.type='button';forget.addEventListener('click',async()=>{try{await secrets.set({activeConnectionId:profileId,provider:provider.value as ProviderId,baseURL:base.value},'');key.value='';remember.checked=false;}catch{forget.textContent='Unable to clear stored key';}});rememberRow.append(forget);
  connection.append(keyActions);
  const privacyNotice=element('div','','ft-privacy-notice'),noticeIcon=lockIcon.element({height:'18px',width:'18px'});noticeIcon.setAttribute('aria-hidden','true');const noticeText=element('div');noticeText.append(element('strong','Local privacy controls'),element('p','Keys stay in this tab’s memory by default. Remembering is optional, encrypted in this browser and expires after 7 days. Keys are isolated per connection. No telemetry; context goes only to your selected endpoint.','ft-caption'));privacyNotice.append(noticeIcon,noticeText);connection.append(privacyNotice);
  const connectionState=element('div','','ft-connection-state'),stateText=element('span','Not checked','ft-connection-state-text'),checkConnection=element('button','Check connection','jp-mod-styled ft-check-connection');checkConnection.type='button';checkConnection.prepend(refreshIcon.element({width:'14px',height:'14px'}));connectionState.append(stateText,checkConnection);connection.append(connectionState);
  let checkMode=false;let checked=false;let rejectedStatus:number|undefined;
  const paintConnectionState=(state:string,message:string)=>{connectionState.dataset.state=state;stateText.textContent=message;};
  checkConnection.addEventListener('click',()=>{checkMode=true;loadModels.click();});
  const modelActions=element('div','','ft-model-actions'),loadModels=element('button','Load models','jp-mod-styled'),modelStatus=element('span','Or enter any compatible model ID.','ft-caption');loadModels.type='button';const registryIcon=refreshIcon.element({height:'14px',width:'14px'});registryIcon.setAttribute('aria-hidden','true');loadModels.prepend(registryIcon);modelStatus.setAttribute('role','status');modelActions.append(loadModels,modelStatus);identity.after(modelActions);
  const paintLoadModels=(text:string)=>{const icon=refreshIcon.element({height:'14px',width:'14px'});icon.setAttribute('aria-hidden','true');loadModels.replaceChildren(icon,document.createTextNode(text));};
  let catalogAbort:AbortController|undefined;let catalogModels:CatalogModel[]=[];let updateCapacity:(force?:boolean)=>void=()=>{};
  const cancelCatalog=(reset=true)=>{catalogAbort?.abort();catalogAbort=undefined;loadModels.disabled=false;checkConnection.disabled=false;if(reset){checked=false;rejectedStatus=undefined;paintConnectionState('unchecked','Not checked');}paintLoadModels('Load models');modelStatus.textContent='Or enter any compatible model ID.';};
  const presetModels=()=>{catalogModels=[];updateCapacity();const value=PRESETS[provider.value as ProviderId].model;modelPicker.setModels(value?[value]:[]);};presetModels();
  loadModels.addEventListener('click',async()=>{
    const checking=checkMode;checkMode=false;cancelCatalog();paintConnectionState('checking','Checking connection…');checkConnection.disabled=true;const abort=new AbortController();catalogAbort=abort;loadModels.disabled=true;paintLoadModels('Loading…');modelStatus.textContent='Fetching available models…';const timer=setTimeout(()=>abort.abort(),15000);
    try{const entries=await fetchModelCatalog(base.value.trim(),key.value,JSON.parse(headers.value),abort.signal);if(abort.signal.aborted||body.isDisposed)return;catalogModels=entries;const ids=entries.map(entry=>entry.id);modelPicker.setModels(ids);updateCapacity(true);modelStatus.textContent=ids.length?`${ids.length} models available. Type to filter.`:'No models returned. Enter an ID manually.';checked=true;settingsError.hidden=true;key.removeAttribute('aria-invalid');paintConnectionState('verified','Connected · model registry reached');if(!checking){model.focus();modelPicker.openAll();}}
    catch(error){if(catalogAbort===abort&&!body.isDisposed){if(error instanceof ProviderError&&error.kind==='authentication'){rejectedStatus=error.status===403?undefined:401;paintConnectionState(error.status===403?'error':'rejected',error.status===403?'Registry access denied · check permissions':'Key rejected · update API key');if(error.status!==403)key.setAttribute('aria-invalid','true');}else paintConnectionState('error','Connection could not be checked');modelStatus.textContent=abort.signal.aborted?'Model lookup cancelled or timed out.':error instanceof SyntaxError?'Custom headers must be valid JSON.':error instanceof Error?error.message:'Model lookup failed.';}}
    finally{clearTimeout(timer);if(catalogAbort===abort){loadModels.disabled=false;checkConnection.disabled=false;paintLoadModels('Load models');catalogAbort=undefined;}}
  });
  let scopeProvider=current.provider,scopeBase=base.value;
  const drafts=new Map<string,{baseURL:string;model:string;key:string;remember:boolean;contextWindow:number}>();
  const refreshKey=()=>{if(scopeProvider!==provider.value || scopeBase!==base.value){scopeProvider=provider.value as ProviderId;scopeBase=base.value;key.type='password';paintReveal(false);key.value=secrets.get({activeConnectionId:profileId,provider:scopeProvider,baseURL:scopeBase});remember.checked=secrets.remembered({activeConnectionId:profileId,provider:scopeProvider,baseURL:scopeBase});}};
  provider.addEventListener('change',()=>{cancelCatalog();drafts.set(profileId+scopeProvider,{baseURL:base.value,model:model.value,key:key.value,remember:remember.checked,contextWindow:Number(windowRange.value)});const preset=PRESETS[provider.value as ProviderId],draft=drafts.get(profileId+provider.value);base.value=draft?.baseURL??preset.baseURL;model.value=draft?.model??preset.model;refreshKey();if(draft){key.value=draft.key;remember.checked=draft.remember;}presetModels();if(draft){windowRange.value=String(draft.contextWindow);windowRange.dispatchEvent(new Event('input',{bubbles:true}));}refreshEndpoint();});
  base.addEventListener('input',()=>{cancelCatalog();refreshKey();presetModels();});key.addEventListener('input',()=>{key.removeAttribute('aria-invalid');settingsError.hidden=true;cancelCatalog();presetModels();});
  const toggles=new Map<string,HTMLInputElement>();
  for(const [name,label] of [['enabled','Inline suggestions'],['streaming','Streaming'],['neighborCells','Inline previous cell context'],['kernelHints','Share current kernel member names with Ask and Explain']] as const){const input=element('input');input.type='checkbox';input.checked=current[name];toggles.set(name,input);toggleField(completion,label,input);}
  const grid=element('div','','ft-form-grid');completion.append(grid);
  const inference=element('section','','ft-inference-card'),inferenceGrid=element('div','','ft-inference-grid');inference.append(element('h3','Inference parameters','ft-section-label'),inferenceGrid);connection.append(inference);
  const max=slider(inferenceGrid,'Maximum output tokens',current.maxTokens,1,16000,1,'tokens');
  const delay=slider(grid,'Completion delay (ms)',current.delay,100,5000,1,'ms');
  const engine=element('select','','jp-mod-styled');for(const [value,label] of [['direct','Direct · one request'],['pi','Pi · deeper Ask']]){const option=element('option',label);option.value=value;engine.append(option);}engine.value=current.askEngine;field(completion,'Ask engine',engine);completion.append(element('p',`Pi uses up to ${PI_MAX_REQUESTS} requests and ${PI_MAX_TOOLS} scoped tool calls per Ask, sharing the output cap. The model must support streaming tool calls. Streaming controls preview updates.`,'ft-caption'));
  const details=element('details');details.append(element('summary','Advanced'));completion.append(details);
  const numbers=new Map<keyof Settings,HTMLInputElement>();
  for(const [name,label,min,max,step] of [['before','Context before (tokens)',0,16000,1],['after','Context after (tokens)',0,4000,1],['minimumCharacters','Minimum characters',0,100,1],['temperature','Temperature',0,2,0.01],['askContextTokens','Ask notebook context (tokens)',0,MAX_ASK_CONTEXT,1],['contextTokens','Inline previous cell context (tokens)',0,8000,1],['contextCells','Maximum previous cells',0,64,1]] as const){numbers.set(name,slider(name==='temperature'?inferenceGrid:name==='askContextTokens'?grid:details,label,current[name],min,max,step));}
  inferenceGrid.prepend(numbers.get('temperature')!.closest('.ft-slider-field')!);
  const paths=element('textarea','','jp-mod-styled');paths.rows=2;paths.value=current.libraryPaths.join('\n');paths.placeholder='my_library\nshared/utils';field(details,'Library folders · Ask only (experimental)',paths);
  const indexNote=element('p','Server-root-relative paths. Matching source excerpts go to your provider. Session cache; no embeddings.','ft-caption');details.append(indexNote);
  if(testLibraries){const test=element('button','Test library index','jp-mod-styled');test.type='button';test.addEventListener('click',async()=>{test.disabled=true;indexNote.textContent='Indexing…';try{indexNote.textContent=await testLibraries(paths.value.split('\n'));}catch{indexNote.textContent='Could not index folders. Check paths and permissions.';}finally{test.disabled=false;}});details.append(test);}
  const askScope=element('select','','jp-mod-styled');for(const [value,label] of [['off','Selected cells only'],['previous','Previous cells'],['surrounding','Previous + after cells'],['whole','Whole notebook']]){const option=element('option',label);option.value=value;askScope.append(option);}askScope.value=current.askContextScope;field(details,'Default Ask context',askScope);
  const reasoning=element('select','','jp-mod-styled');for(const value of ['auto','provider-default','low','disabled']){const option=element('option',value);option.value=value;reasoning.append(option);}reasoning.value=current.reasoningMode ?? 'auto';field(details,'Reasoning',reasoning);
  const inlineReasoning=reasoning.cloneNode(true) as HTMLSelectElement;
  inlineReasoning.prepend(new Option('Use connection reasoning','inherit'));
  inlineReasoning.value=current.inlineReasoningMode;
  field(grid,'Inline reasoning',inlineReasoning);
  const headerDetails=element('details');headerDetails.append(element('summary','Custom headers'));endpointDetails.append(headerDetails);
  const headers=element('textarea','','jp-mod-styled');headers.value=JSON.stringify(current.headers,null,2);field(headerDetails,'Public headers (JSON; no credentials)',headers);headers.addEventListener('input',()=>{cancelCatalog();presetModels();});
  // Keep the common setup in order: provider/key, then model. Endpoint overrides stay advanced.
  const keyField=key.closest('label')!,secretControl=element('span','','ft-secret-control'),reveal=element('button','','ft-secret-reveal');reveal.type='button';
  const paintReveal=(visible:boolean)=>{reveal.replaceChildren(eyeIcon(visible));reveal.setAttribute('aria-label',visible?'Hide API key':'Show API key');reveal.setAttribute('aria-pressed',String(visible));reveal.title=visible?'Hide API key':'Show API key';};
  reveal.addEventListener('click',()=>{const show=key.type==='password';key.type=show?'text':'password';paintReveal(show);});
  paintReveal(false);key.replaceWith(secretControl);secretControl.append(key,reveal);
  identity.append(keyField);const modelCard=element('section','','ft-model-fields');modelCard.append(element('h3','Selected model','ft-section-label'),model.closest('label')!,modelActions,providerHint);identity.after(keyActions,connectionState,modelCard,inference,privacyNotice);
  const windowRange=slider(modelCard,'Model context window (tokens)',current.contextWindow,1024,MAX_MODEL_WINDOW,1,'tokens'),capacityHint=element('p','Manual ceiling unless the gateway reports model capacity. Prompt and output share this window. Estimates are approximate.','ft-caption');modelCard.append(capacityHint);
  let capacityIdentity=JSON.stringify([provider.value,base.value,model.value]);
  const describeCapacity=()=>{const reported=catalogModels.find(entry=>entry.id===model.value)?.contextWindow;capacityHint.textContent=reported?`Gateway reports ${reported.toLocaleString()} tokens${Number(windowRange.value)!==Math.min(reported,MAX_MODEL_WINDOW)?' · manual override':''}. Prompt and output share this window.`:'Manual ceiling · gateway capacity unknown. Prompt and output share this window; estimates are approximate.';};
  updateCapacity=(force=false)=>{const identity=JSON.stringify([provider.value,base.value,model.value]),changed=identity!==capacityIdentity,reported=catalogModels.find(entry=>entry.id===model.value)?.contextWindow;if(changed||(force&&reported)){windowRange.value=String(Math.min(MAX_MODEL_WINDOW,reported??DEFAULT_MODEL_WINDOW));windowRange.dispatchEvent(new Event('input',{bubbles:true}));}capacityIdentity=identity;describeCapacity();};
  model.addEventListener('input',()=>{checked=false;rejectedStatus=undefined;paintConnectionState('unchecked','Not checked');updateCapacity();});windowRange.addEventListener('input',describeCapacity);describeCapacity();refreshEndpoint();
  // Dialog-only drafts. Cancel leaves all existing connections and credentials intact.
  type ProfileDraft={profile:ConnectionProfile;key:string;remember:boolean;checked?:boolean;rejected?:number};
  const profileDrafts=new Map<string,ProfileDraft>(profiles.map(profile=>[profile.id,{profile,key:secrets.get({...profile,activeConnectionId:profile.id}),remember:secrets.remembered({...profile,activeConnectionId:profile.id})}]));
  const removed:ConnectionProfile[]=[];
  const captureProfile=()=>{
    if(!profileId)return;
    let parsed:unknown;try{parsed=JSON.parse(headers.value);}catch{throw new Error('Custom headers must be valid JSON.');}
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).some(name=>/key|token|secret|authorization|cookie/i.test(name))||Object.values(parsed).some(value=>typeof value!=='string'))throw new Error('Headers must contain public string values only. Use the API key field for credentials.');
    profileDrafts.set(profileId,{profile:{...connectionOptions({...current,contextWindow:Number(windowRange.value),maxTokens:Number(max.value),delay:Number(delay.value),askEngine:engine.value as Settings['askEngine'],askContextScope:askScope.value as AskContextScope,libraryPaths:paths.value.split('\n'),reasoningMode:reasoning.value as Settings['reasoningMode'],inlineReasoningMode:inlineReasoning.value as Settings['inlineReasoningMode'],...Object.fromEntries([...numbers].map(([name,input])=>[name,Number(input.value)])),...Object.fromEntries([...toggles].map(([name,input])=>[name,input.checked]))}),id:profileId,requiresKey:provider.value!=='openai-compatible'||!!key.value.trim()||!!(profileDrafts.get(profileId)?.profile.requiresKey&&profileDrafts.get(profileId)?.profile.baseURL===base.value.trim()&&profileDrafts.get(profileId)?.profile.provider===provider.value),name:profileName.value.trim()||PRESETS[provider.value as ProviderId].name,provider:provider.value as ProviderId,baseURL:base.value.trim(),model:model.value.trim(),headers:parsed as Record<string,string>,contextWindow:Number(windowRange.value)},key:key.value,remember:remember.checked,checked,rejected:rejectedStatus});
  };
  const guidanceForm=guidanceEditor(guidance,current,()=>updateSaveState(),async(kind,description,signal)=>{
    try{captureProfile();}catch{throw new ProviderError('configuration','Check the public headers in the selected connection.');}
    const draft=profileDrafts.get(profileId);
    if(!draft)throw new ProviderError('configuration','Select a connection first.');
    const settings={...current,...draft.profile,activeConnectionId:profileId,connections:[draft.profile]};
    const localKeys=draft.key.trim()===secrets.get(settings)?undefined:new SessionSecrets();
    try{
      if(localKeys)await localKeys.set(settings,draft.key);
      const provider=makeProvider(settings,localKeys??secrets,usage,privateTerms);
      return await draftGuidance(provider,kind,description,settings.maxTokens,signal);
    }finally{localKeys?.clear();}
  });
  const paintProfiles=()=>{profileSelect.replaceChildren();connectionList.replaceChildren();for(const {profile} of profileDrafts.values()){const option=element('option',profile.name);option.value=profile.id;profileSelect.append(option);
    const item=element('button','','ft-connection-item');item.type='button';item.dataset.connectionId=profile.id;item.setAttribute('aria-pressed',String(profile.id===profileId));item.setAttribute('aria-label',`Edit connection ${profile.name}`);
    item.append(element('strong',profile.name),element('span',PRESETS[profile.provider].name),element('code',profile.model||'Choose a model'));
    if(profile.id===current.activeConnectionId)item.append(element('small','Active','ft-connection-active'));
    item.addEventListener('click',()=>{try{captureProfile();showProfile(profile.id);}catch(error){profileError(error);}});connectionList.append(item);}profileSelect.value=profileId;removeProfile.disabled=profileDrafts.size===0;profileSelect.disabled=profileDrafts.size===0;addProfile.disabled=profileDrafts.size>=20;syncMenus();};
  const setConnectionControls=(enabled:boolean)=>{for(const panel of [connection,completion])for(const control of panel.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement|HTMLButtonElement>('input,select,textarea,button'))control.disabled=!enabled;remember.disabled=!enabled||!secrets.rememberAvailable;};
  const showProfile=(id:string)=>{setConnectionControls(true);profilesPresent=true;settingsError.hidden=true;settingsError.textContent='';cancelCatalog();profileId=id;const draft=profileDrafts.get(id)!;profileName.value=draft.profile.name;provider.value=draft.profile.provider;base.value=draft.profile.baseURL;model.value=draft.profile.model;headers.value=JSON.stringify(draft.profile.headers,null,2);scopeProvider=draft.profile.provider;scopeBase=base.value;key.value=draft.key;key.type='password';paintReveal(false);remember.checked=draft.remember;
    for(const [name,input] of numbers){input.value=String(draft.profile[name as keyof ConnectionOptions]);input.dispatchEvent(new Event('input',{bubbles:true}));}
    for(const [name,input] of toggles)input.checked=Boolean(draft.profile[name as 'enabled'|'streaming'|'neighborCells'|'kernelHints']);
    for(const [input,value] of [[max,draft.profile.maxTokens],[delay,draft.profile.delay]] as const){input.value=String(value);input.dispatchEvent(new Event('input',{bubbles:true}));}
    engine.value=draft.profile.askEngine;askScope.value=draft.profile.askContextScope;paths.value=draft.profile.libraryPaths.join('\n');reasoning.value=draft.profile.reasoningMode??'auto';inlineReasoning.value=draft.profile.inlineReasoningMode;
    presetModels();windowRange.value=String(draft.profile.contextWindow);windowRange.dispatchEvent(new Event('input',{bubbles:true}));refreshEndpoint();paintProfiles();refreshScope(currentTab);
    const target={...draft.profile,activeConnectionId:id};checked=draft.checked??secrets.verified(target);rejectedStatus=draft.rejected??secrets.rejection(target);key.removeAttribute('aria-invalid');
    if(rejectedStatus){settingsError.hidden=false;settingsError.textContent='This connection is paused. Update the API key or check account/model permissions, then check the connection.';paintConnectionState('rejected','Key rejected or access denied · update the key');key.setAttribute('aria-invalid','true');}
    else if(checked)paintConnectionState('verified','Connected · model registry reached');
    else paintConnectionState('unchecked',!key.value&&(provider.value!=='openai-compatible'||draft.profile.requiresKey)?'API key needed':'Not checked');};
  const showEmpty=()=>{cancelCatalog();setConnectionControls(false);profilesPresent=false;profileId='';profileName.value='';key.value='';settingsError.hidden=true;paintProfiles();refreshScope(currentTab);};
  const profileError=(error:unknown)=>{settingsError.textContent=error instanceof Error?error.message:'Could not change connection.';settingsError.hidden=false;profileSelect.value=profileId;};
  profileSelect.addEventListener('change',()=>{try{const id=profileSelect.value;captureProfile();showProfile(id);}catch(error){profileError(error);}});
  profileName.addEventListener('change',()=>{try{captureProfile();paintProfiles();}catch(error){profileError(error);}});
  addProfile.addEventListener('click',()=>{try{captureProfile();const id='connection-'+Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');profileDrafts.set(id,{profile:{...connectionOptions(DEFAULTS),id,name:'New connection',provider:'openai-compatible',baseURL:'',model:'',headers:{},contextWindow:DEFAULT_MODEL_WINDOW},key:'',remember:false});showProfile(id);connectionTabs.querySelector<HTMLButtonElement>('button')!.click();profileName.focus();profileName.select();}catch(error){profileError(error);}});
  removeProfile.addEventListener('click',()=>{if(!profileId)return;const old=profileDrafts.get(profileId)!;removed.push(old.profile);profileDrafts.delete(profileId);if(profileDrafts.size)showProfile(profileDrafts.keys().next().value!);else showEmpty();});
  const generation=element('section','','ft-options-section'),inlineSection=element('section','','ft-options-section'),contextSection=element('section','','ft-options-section');
  generation.append(element('h3','Generation'),element('p','How this connection responds in Ask and suggestions.','ft-caption'),engine.closest('label')!,toggles.get('streaming')!.closest('label')!,reasoning.closest('label')!,inference);
  inference.querySelector('h3')!.textContent='Output and style';
  inlineSection.append(element('h3','Inline suggestions'),element('p','Tab keeps normal notebook completion. Alt/Option + Enter accepts FlowType Notebook; Esc dismisses.','ft-caption'),toggles.get('enabled')!.closest('label')!,delay.closest('.ft-slider-field')!,inlineReasoning.closest('label')!,numbers.get('minimumCharacters')!.closest('.ft-slider-field')!);
  contextSection.append(element('h3','Notebook context'),askScope.closest('label')!,numbers.get('askContextTokens')!.closest('.ft-slider-field')!,toggles.get('neighborCells')!.closest('label')!,toggles.get('kernelHints')!.closest('label')!);
  const inlineContext=element('details','','ft-advanced-options');inlineContext.append(element('summary','Inline context limits'));
  for(const name of ['before','after','contextTokens','contextCells'] as const)inlineContext.append(numbers.get(name)!.closest('.ft-slider-field')!);
  contextSection.append(inlineContext);
  details.querySelector('summary')!.textContent='Library context · advanced';
  completion.replaceChildren(generation,inlineSection,contextSection,details);
  const capacityDetails=element('details','','ft-model-capacity'),capacitySummary=element('summary');const paintCapacity=()=>{capacitySummary.textContent=`Context window · ${Number(windowRange.value).toLocaleString()} tokens`;};windowRange.addEventListener('input',paintCapacity);paintCapacity();capacityDetails.append(capacitySummary,windowRange.closest('.ft-slider-field')!,capacityHint);modelCard.append(capacityDetails);
  privacyNotice.classList.add('ft-connection-security');
  if(profileId)showProfile(profileId);else showEmpty();

  const privacyToggles=new Map<string,HTMLInputElement>();
  for(const [name,label] of [['piiEnabled','Mask PII before sending']] as const){const input=element('input');input.type='checkbox';input.checked=current[name];privacyToggles.set(name,input);toggleField(privacy,label,input);}
  const regexEditor=privacyRulesEditor(current.piiRules??defaultPiiRules(current));privacy.append(regexEditor.node);
  const words=element('textarea','','jp-mod-styled');words.rows=4;words.spellcheck=false;words.setAttribute('autocomplete','off');words.value=privateTerms?.get().join('\n')??'';words.placeholder='Private names or identifiers, one per line';field(privacy,'Private words · this tab only',words);
  privacy.append(element('p','Add literal names or identifiers that patterns may miss, one per line. FlowType masks matches before sending and restores their placeholders in replies. These words stay in this tab until it closes (3–200 characters each, up to 100).','ft-caption'),element('p','Random placeholders replace matching source, prompts, library excerpts and selected outputs before API calls. Exact placeholders are restored locally in suggestions and previews; maps are discarded after each request. Credentials found in context stay redacted. This is pseudonymization, not guaranteed anonymization. API authentication headers are unchanged.','ft-caption'));
  const metrics=element('div','','ft-metrics');audit.append(metrics);
  for(const [label,value] of [['Requests',usage.requests],['Input tokens',usage.input],['Output tokens',usage.output],['Reasoning tokens',usage.reasoning]] as const){const metric=element('div','','ft-metric');metric.append(element('strong',value.toLocaleString()),element('span',label));metrics.append(metric);}
  audit.append(element('p',`This session · ${usage.reported} responses reported token usage. Provider billing is authoritative.`,'ft-caption'));
  const chart=element('figure','','ft-usage-chart');audit.append(chart);
  function drawActivity(ledger:NonNullable<Usage['ledger']>){
    const now=Date.now(),days=Array.from({length:14},(_,i)=>new Date(now-(13-i)*86400000).toISOString().slice(0,10));
    const table=element('table','','ft-usage-map'),header=table.createTHead().insertRow(),body=table.createTBody();
    const caption=table.createCaption();caption.textContent='Requests · '+days[0]+' – '+days[13]+' (UTC)';
    const hourLabel=element('th','UTC');hourLabel.scope='col';header.append(hourLabel);
    for(const day of days){const th=element('th',day.slice(-2));th.scope='col';th.title=day;header.append(th);}
    const detail=element('div','Select a band to see its request count.','ft-caption');detail.setAttribute('aria-live','polite');
    let active:HTMLTableCellElement|undefined,dated=0;
    const hours=Array.from({length:24},(_,i)=>String(i).padStart(2,'0'));
    for(let band=0;band<4;band++){
      const group=hours.slice(band*6,band*6+6),range=group[0]+'–'+group[5];
      const row=body.insertRow(),label=element('th',range);label.scope='row';row.append(label);
      days.forEach((day,d)=>{
        const count=group.reduce((sum,hour)=>sum+(ledger.hourlyRequests.get(day+'T'+hour)??0),0),cell=row.insertCell();dated+=count;
        cell.dataset.level=String(count===0?0:count<3?1:count<6?2:count<10?3:4);
        cell.title=day+' '+group[0]+':00–'+group[5]+':59 UTC · '+count+' request'+(count===1?'':'s');
        cell.setAttribute('aria-label',cell.title);cell.tabIndex=active?-1:0;active??=cell;
        cell.onmouseenter=()=>{detail.textContent=cell.title;};
        cell.onfocus=()=>{if(active)active.tabIndex=-1;active=cell;cell.tabIndex=0;detail.textContent=cell.title;};
        cell.onclick=()=>cell.focus();
        cell.onkeydown=event=>{
          const offsets:Record<string,[number,number]>={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0]};
          const offset=offsets[event.key];if(!offset)return;event.preventDefault();
          body.rows[band+offset[0]]?.cells[Math.max(1,Math.min(days.length,d+1+offset[1]))]?.focus();
        };
      });
    }
    const legend=element('div','','ft-usage-legend');
    for(const [level,text] of ['0','1–2','3–5','6–9','10+'].entries()){
      const key=element('span',text),swatch=element('i');swatch.dataset.level=String(level);key.prepend(swatch);legend.append(key);
    }
    const total=days.reduce((n,day)=>n+(ledger.dailyRequests.get(day)??0),0);
    chart.replaceChildren(table,legend,detail);
    if(total>dated)chart.append(element('p',(total-dated).toLocaleString()+' earlier requests in this period have no recorded hour.','ft-caption'));
  }
  const lifetime=element('div');audit.append(element('h3','Lifetime by connection'),lifetime);
  const loadTotals=async()=>{
    if(!usage.ledger)return;
    lifetime.textContent='Loading usage…';
    try{
      const totals=await usage.ledger.totals();drawActivity(usage.ledger);lifetime.replaceChildren();
      if(!totals.size)lifetime.textContent='No recorded requests yet.';
      for(const [id,count] of totals){
        const profile=availableConnections(current).find(item=>item.id===id);
        const item=element('p');item.append(element('strong',profile?.name??id),document.createElement('br'),
          document.createTextNode(count.requests.toLocaleString()+' requests · '+(count.reported?count.input.toLocaleString()+' input and '+count.output.toLocaleString()+' output tokens':'Tokens unreported')+' · '+count.reported+'/'+count.requests+' reported'));
        lifetime.append(item);
      }
    }catch{lifetime.textContent='Lifetime usage unavailable. This tab’s counters are shown above.';}
  };
  const usageTab=tabs.querySelectorAll('button')[3];usageTab.addEventListener('click',()=>void loadTotals());
  if(usage.lastError)audit.append(element('p',usage.lastError,'ft-error'));
  for(const select of body.node.querySelectorAll<HTMLSelectElement>('select'))selectMenus.push(new SelectMenu(select));
  if(initialTab===1)connectionTabs.querySelector<HTMLButtonElement>('button:nth-child(2)')?.click();else if(initialTab)tabs.querySelectorAll<HTMLButtonElement>('button')[navigation.indexOf(initialTab)]?.click();
  const dialog=new Dialog({title:'FlowType Notebook settings',body,focusNodeSelector:initialTab?(matchMedia('(max-width:700px)').matches?'[aria-label="Settings section"]':'.ft-tabs button[aria-selected=true]'):!profilesPresent?'.ft-empty-connections button':['key-needed','rejected'].includes(connectionIssue(current,secrets)??'')?'[aria-label="API key"]':'[aria-label="Provider"]',buttons:[Dialog.cancelButton(),Dialog.okButton({label:'Save'})]});updateSaveState=()=>{let reason='';if(profilesPresent)try{if(!base.value.trim())reason='Enter an API endpoint to continue.';else if(!model.value.trim())reason='Choose or enter a model to continue.';else{const parsed=JSON.parse(headers.value);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).some(name=>/key|token|secret|authorization|cookie/i.test(name)))reason='Use the API key field for credentials; headers must contain public values only.';else validateConfig({id:provider.value,baseURL:base.value.trim(),apiKey:'',model:model.value.trim(),headers:parsed,streaming:false,temperature:0.2});}}catch(error){reason=error instanceof ProviderError?error.message:'Enter valid public headers as JSON.';}const save=dialog.node.querySelector<HTMLButtonElement>('.jp-Dialog-button.jp-mod-accept');publicGuard.setCustomValidity(reason||(!profilesPresent&&currentTab<2&&!removed.length?'Add a connection before saving.':''));if(save){save.disabled=!!body.node.querySelector(':invalid,.jp-mod-error');save.title=publicGuard.validationMessage||'Save settings and use the selected connection';}saveHint.textContent=reason;saveHint.hidden=!reason||currentTab>=2;};for(const input of [provider,base,model,headers]){input.addEventListener('input',updateSaveState);input.addEventListener('change',updateSaveState);}updateSaveState();const result=await dialog.launch().finally(guidanceForm.cancel);for(const menu of selectMenus)menu.dispose();
  cancelCatalog(false);drafts.clear();regexEditor.dispose();modelPicker.dispose();
  if(!result.button.accept)return;
  const approvedGuidance=guidanceForm.read();
  if(!profileDrafts.size){
    const piiRules=await regexEditor.getRules();for(const profile of removed)await secrets.removeConnection({...profile,activeConnectionId:profile.id});privateTerms?.set(words.value);
    return normalizeSettings({...current,...approvedGuidance,connections:[],activeConnectionId:'',baseURL:'',model:'',headers:{},piiRules,...Object.fromEntries([...privacyToggles].map(([name,input])=>[name,input.checked]))});
  }

  let parsed:unknown;try {parsed=JSON.parse(headers.value);}catch{throw new Error('Custom headers must be valid JSON.');}
  if(!parsed || typeof parsed!=='object' || Array.isArray(parsed) || Object.keys(parsed).some(name=>/key|token|secret|authorization|cookie/i.test(name)))throw new Error('Use the API key field for credentials. Headers must contain only public values.');
  const config=normalizeSettings({...DEFAULTS,...current,...approvedGuidance,connections:[],activeConnectionId:'',contextWindow:Number(windowRange.value),piiRules:await regexEditor.getRules(),provider:provider.value,baseURL:base.value.trim(),model:model.value.trim(),maxTokens:Number(max.value),delay:Number(delay.value),headers:parsed,askEngine:engine.value,...Object.fromEntries([...privacyToggles].map(([name,input])=>[name,input.checked])),askContextScope:askScope.value as AskContextScope,libraryPaths:paths.value.split('\n'),reasoningMode:reasoning.value,inlineReasoningMode:inlineReasoning.value,...Object.fromEntries([...numbers].map(([name,input])=>[name,Number(input.value)])),...Object.fromEntries([...toggles].map(([name,input])=>[name,input.checked]))});
  captureProfile();
  if([...profileDrafts.values()].some(({profile})=>!profile.baseURL||!profile.model))throw new Error('Complete the API endpoint and model for every connection before saving.');
  config.activeConnectionId=profileId;config.connections=normalizeConnections([...profileDrafts.values()].map(draft=>draft.profile));
  for(const {profile,key:secret,remember:keep,checked:verified,rejected} of profileDrafts.values()){const target={...profile,activeConnectionId:profile.id};await secrets.set(target,secret,keep);if(rejected)secrets.reject(target,rejected);else if(verified)secrets.verify(target);}
  for(const profile of removed)await secrets.removeConnection({...profile,activeConnectionId:profile.id});
  privateTerms?.set(words.value);return normalizeSettings({...config});
}
