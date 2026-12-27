import {availableConnections,type Settings,type Usage} from './config';
import {element} from './dom';
import {t,tn} from './i18n';
import {icon} from './icons/icons';
import type {Counts} from './UsageLedger';

const day=(key:string)=>new Date(key+'T00:00:00Z').toLocaleDateString(undefined,{day:'numeric',month:'short',timeZone:'UTC'});
/** Requests for 14 days and totals for each connection. */
export function usageView(usage:Usage,settings:Settings):{node:HTMLElement;refresh:()=>Promise<void>} {
  const node=element('div','','ft-main'),chart=element('div','','chart ft-usage-chart'),table=element('table','','ft-usage'),note=element('p','','ft-meta'),totalsRow=element('div','','usagetotals');
  const requestValue=element('b'),inputValue=element('b'),outputValue=element('b');
  const stat=(label:string,value:HTMLElement)=>{const box=element('div');box.append(value,label);return box;};
  totalsRow.append(stat(t('Requests, 14 days'),requestValue),stat(t('Input tokens'),inputValue),stat(t('Output tokens'),outputValue));
  table.setAttribute('aria-label',t('Usage by connection'));
  node.append(totalsRow,chart,table,note);
  if(usage.lastError){
    const problem=element('div','','ft-warning-banner');problem.setAttribute('role','status');
    const copy=element('div');copy.append(element('b',t('Last problem')),element('span',`${new Date(usage.lastErrorAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})} · ${usage.lastError}`));
    problem.append(icon('error'),copy);node.append(problem);
  }
  const total=requestValue;
  const rows=(counts:Iterable<[string,Counts]>)=>{
    const header=element('tr');for(const label of [t('Connection'),t('Requests'),t('Tokens in'),t('Tokens out')]){const cell=element('th',label);cell.scope='col';header.append(cell);}
    table.replaceChildren(header,...[...counts].map(([id,count])=>{
      const row=element('tr'),tokens=(value:number)=>count.reported?element('td',value.toLocaleString()):element('td',t('Not reported'),'ft-quiet');
      const name=element('td',availableConnections(settings).find(item=>item.id===id)?.name??t('Removed connection'));
      row.append(name,element('td',count.requests.toLocaleString()),tokens(count.input),tokens(count.output));
      if(count.reported&&count.reported<count.requests)row.title=`${t('The provider reported tokens for')} ${count.reported} ${t('of')} ${count.requests} ${t('requests.')}`;
      return row;
    }));
  };
  const session=():Iterable<[string,Counts]>=>[[settings.activeConnectionId||'legacy',{requests:usage.requests,reported:usage.reported,input:usage.input,output:usage.output,reasoning:usage.reasoning}]];
  const refresh=async()=>{
    const {ledger}=usage;note.textContent=t('Loading');
    try{
      if(!ledger)throw new Error('No saved usage');
      const totals=await ledger.totals(),now=Date.now(),days=Array.from({length:14},(_,i)=>new Date(now-(13-i)*86400000).toISOString().slice(0,10));
      const values=days.map(key=>ledger.dailyRequests.get(key)??0),most=Math.max(1,...values),sum=values.reduce((a,b)=>a+b,0);
      const bars=element('div','','ft-days'),scale=element('div','','ft-scale ft-meta');bars.setAttribute('role','img');
      bars.setAttribute('aria-label',`${sum} ${t('requests in 14 days.')} ${days.map((key,i)=>values[i]?`${day(key)}: ${values[i]}`:'').filter(Boolean).join(', ')}`);
      bars.append(...values.map((value,i)=>{const bar=element('i');bar.style.height=`${value/most*100}%`;bar.dataset.count=String(value);bar.title=`${day(days[i])}: ${value} ${tn('request','requests',value)}`;return bar;}));
      scale.append(element('span',day(days[0])),element('span',t('Today')));chart.replaceChildren(bars,scale);total.textContent=sum.toLocaleString();
      let input=0,output=0;
      for(const count of totals.values()){input+=count.reported?count.input:0;output+=count.reported?count.output:0;}
      inputValue.textContent=input?input.toLocaleString():'—';outputValue.textContent=output?output.toLocaleString():'—';
      if(totals.size)rows(totals);else table.replaceChildren();
      note.textContent=totals.size?t("Totals include every day. Your provider's bill is the final word on cost."):t('Nothing sent yet. Requests appear here after you use Ask or suggestions.');
    }catch{chart.replaceChildren();total.textContent=usage.requests.toLocaleString();inputValue.textContent=usage.input.toLocaleString();outputValue.textContent=usage.output.toLocaleString();rows(session());note.textContent=t('Saved totals are not available. This is what this tab has sent.');}
  };
  return {node,refresh};
}
