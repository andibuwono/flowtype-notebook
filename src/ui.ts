import {Dialog} from '@jupyterlab/apputils';
import {Widget} from '@lumino/widgets';
import {connectionIssue,makeProvider,normalizeConnections,normalizeSettings,SessionSecrets,type Settings,type Usage} from './config';
import {ConnectionSettings} from './ConnectionsUI';
import {element,field,scrollableTabs,switchLine,tabs} from './dom';
import type {EditHistory} from './EditHistory';
import {guidanceEditor,type GuidanceContext} from './GuidanceEditor';
import {draftGuidance} from './GuidanceDraft';
import {historyView,type HistoryActions} from './HistoryUI';
import {t} from './i18n';
import {flowTypeGlyph} from './icons/FlowTypeIcon';
import {iconButton} from './icons/icons';
import type {PrivateTerms} from './privacy/PII';
import {privacyRulesEditor} from './privacy/PrivacyRulesUI';
import {defaultPiiRules} from './privacy/RegexRules';
import {ProviderError} from './providers/types';
import {usageView} from './UsageUI';

export const SETTINGS_TABS=['connection','privacy','guidance','usage','history'] as const;
export type SettingsTab=typeof SETTINGS_TABS[number]|'suggestions';
export interface SettingsContext {
  settings:Settings;secrets:SessionSecrets;usage:Usage;terms:PrivateTerms;history:EditHistory;actions:HistoryActions;
  testLibraries?:(paths:string[])=>Promise<string>;
  guidanceContext?:GuidanceContext;
}

/** Settings, usage and history in one dialog. Returns the new settings only after Save. */
export async function configure({settings:current,secrets,usage,terms,history,actions,testLibraries,guidanceContext}:SettingsContext,tab:SettingsTab='connection'):Promise<Settings|undefined> {
  const body=new Widget();body.addClass('ft');body.addClass('ft-settings');
  let ready=false,paint=()=>{};
  const changed=()=>{if(ready)paint();};
  const page=()=>element('div','','ft-page'),pages=SETTINGS_TABS.map(page);
  const [connectionPage,privacyPage,guidancePage,usagePage,historyPage]=pages;

  const connections=new ConnectionSettings(current,secrets,changed,testLibraries,tab==='suggestions'?2:0);
  connectionPage.append(connections.node);

  let masking=current.piiEnabled;
  const words=element('input');words.type='text';words.spellcheck=false;words.autocomplete='off';words.value=terms.get().join(', ');words.placeholder=t('Project or person names, separated by commas');
  const wordList=()=>[...new Set(words.value.split(/[\n,]+/).map(word=>word.trim()).filter(Boolean))];
  const rules=privacyRulesEditor(current.piiRules??defaultPiiRules(current),()=>wordList().filter(word=>word.length>=3));
  words.addEventListener('input',()=>{const list=wordList();words.setCustomValidity(list.some(word=>word.length<3||word.length>200)?t('Use 3 to 200 characters for each private word.'):list.length>100?t('Use up to 100 private words.'):'');rules.refresh();});
  const privacy=element('div','','ft-main');
  privacy.append(
    switchLine(t('Hide private data before sending'),t('Applies to every connection. Runs in your browser.'),masking,value=>{masking=value;changed();}),
    rules.testing,
    field(t('Private words'),words,t('Encrypted in the JupyterLab local folder for later sessions.')),
    rules.node);
  privacyPage.append(privacy);

  const guidance=guidanceEditor(current,changed,async(kind,brief,signal)=>{
    const draft=connections.drafts.get(connections.activeId);
    if(!draft)throw new ProviderError('configuration',t('Add a connection first.'));
    const profile=connections.profile(draft),settings={...current,...profile,activeConnectionId:profile.id,connections:[profile]};
    const localKeys=draft.key.trim()===secrets.get(settings)?undefined:new SessionSecrets();
    try{
      if(localKeys)await localKeys.set(settings,draft.key);
      return await draftGuidance(makeProvider(settings,localKeys??secrets,usage,terms),kind,brief,settings.maxTokens,signal);
    }finally{localKeys?.clear();}
  },guidanceContext);
  guidancePage.append(guidance.node);
  const usageTab=usageView(usage,current),historyTab=historyView(history,{revert:actions.revert,goTo:(entry,id)=>{dialog.reject();return actions.goTo(entry,id);}});
  usagePage.append(usageTab.node);historyPage.append(historyTab.node);

  const head=element('div','','ft-head'),brand=element('span','','ft-brand'),close=iconButton(t('Close settings'),'dismiss');brand.setAttribute('role','img');brand.setAttribute('aria-label','FlowType');brand.append(flowTypeGlyph(18));
  let open=0;
  const bar=tabs(t('Settings'),[{label:t('Connection'),icon:'connection',panel:connectionPage},{label:t('Privacy'),icon:'privacy',panel:privacyPage},{label:t('Guidance'),icon:'guidance',panel:guidancePage},{label:t('Usage'),icon:'usage',panel:usagePage},{label:t('History'),icon:'history',panel:historyPage}],index=>{
    open=index;if(index!==2)guidance.cancel();
    else guidance.setConnection(connections.drafts.get(connections.activeId)?.profile.name??'');
    if(index===3)void usageTab.refresh();else if(index===4)historyTab.refresh();
    changed();
  });
  bar.node.classList.add('ft-settings-tabs');
  const title=element('h3',t('Settings'),'ft-settings-title');
  head.append(brand,title,bar.node,close);body.node.append(head,...pages);

  const issue=connectionIssue(current,secrets);
  const dialog=new Dialog({title:t('FlowType Notebook settings'),body,buttons:[Dialog.cancelButton(),Dialog.okButton({label:t('Save')})],
    focusNodeSelector:tab!=='connection'?'.ft-head .ft-tab[aria-selected=true]':issue==='none'?'.ft-empty .ft-btn':issue?`[aria-label="${t('API key')}"]`:'.ft-head .ft-tab[aria-selected=true]'});
  dialog.addClass('ft-dialog');dialog.addClass('ft-dialog-wide');close.onclick=()=>dialog.reject();
  const save=dialog.node.querySelector<HTMLButtonElement>('.jp-Dialog-button.jp-mod-accept'),state=element('span','','ft-dialog-state');state.setAttribute('role','status');
  dialog.node.querySelector('.jp-Dialog-footer')?.prepend(state);
  const snapshot=()=>JSON.stringify([connections.snapshot(),masking,wordList(),guidance.read(),rules.snapshot()]);
  const saved=snapshot();
  // A control with custom validity makes JupyterLab ignore Enter while something needs fixing.
  const guard=element('input');guard.hidden=true;guard.tabIndex=-1;guard.setAttribute('aria-hidden','true');body.node.append(guard);
  paint=()=>{
    const dirty=snapshot()!==saved;guard.setCustomValidity(connections.problem());
    const invalid=[...body.node.querySelectorAll<HTMLInputElement>('input,textarea')].find(input=>!input.validity.valid);
    const problem=dirty&&invalid?.validationMessage||'';
    state.textContent=problem||(dirty?t('Unsaved changes'):'');state.hidden=!state.textContent;state.classList.toggle('error',!!problem);
    if(save)save.disabled=!dirty||!!invalid;
    dialog.node.dataset.readOnly=String(open>2&&!dirty);
  };
  body.node.addEventListener('input',()=>changed());ready=true;
  bar.select(tab==='suggestions'?0:SETTINGS_TABS.indexOf(tab));paint();
  const stopTabs=scrollableTabs(bar.node);
  let accepted=false;
  try{accepted=!!(await dialog.launch()).button.accept;}finally{stopTabs();guidance.cancel();connections.dispose();if(!accepted)rules.dispose();}
  if(!accepted)return;
  try{
    const piiRules=await rules.getRules();
    const next=normalizeSettings({...current,...guidance.read(),piiEnabled:masking,piiRules,connections:normalizeConnections(connections.profiles()),activeConnectionId:connections.activeId,...(connections.drafts.size?{}:{baseURL:'',model:'',headers:{}})});
    await connections.saveKeys();terms.set(wordList().join('\n'));await terms.save();
    return next;
  }finally{rules.dispose();}
}
