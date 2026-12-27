import {icon,type IconName} from './icons/icons';

export function element<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className=''):HTMLElementTagNameMap[K] {
  const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node;
}
/** A labeled control with an optional explanation. */
export function field(label:string,control:HTMLElement,hint=''):HTMLLabelElement {
  const input=control.matches('input,select,textarea')?control:control.querySelector('input,select,textarea')??control;
  input.setAttribute('aria-label',label);if(input.matches('input,textarea'))input.classList.add('ft-input');
  const node=element('label','','ft-field');node.append(element('span',label),control);
  if(hint)node.append(element('span',hint,'ft-meta'));
  return node;
}
export function select(options:readonly (readonly [value:string,label:string])[],value:string,change:(value:string)=>void):HTMLSelectElement {
  const node=element('select');for(const [id,label] of options)node.add(new Option(label,id));
  node.value=value;node.addEventListener('change',()=>change(node.value));return node;
}
/** A number is kept inside its limits when the person leaves the field. */
export function number(value:number,min:number,max:number,step:number,change:(value:number)=>void):HTMLInputElement {
  const node=element('input');node.type='number';node.min=String(min);node.max=String(max);node.step=step<1?'any':String(step);node.value=String(value);
  let last=value;
  node.addEventListener('input',()=>{const next=node.valueAsNumber;if(Number.isFinite(next)&&next>=min&&next<=max)change(last=next);});
  node.addEventListener('change',()=>{
    const next=node.valueAsNumber;last=Number.isFinite(next)?Math.max(min,Math.min(max,step<1?next:Math.round(next))):last;
    node.value=String(last);change(last);node.dispatchEvent(new Event('input',{bubbles:true}));
  });
  return node;
}
export function toggle(label:string,checked:boolean,change:(checked:boolean)=>void):HTMLInputElement {
  const node=element('input','','ft-switch');node.type='checkbox';node.setAttribute('role','switch');node.setAttribute('aria-label',label);
  node.checked=checked;node.addEventListener('change',()=>change(node.checked));return node;
}
export function switchLine(label:string,hint:string,checked:boolean,change:(checked:boolean)=>void):HTMLLabelElement {
  const node=element('label','','ft-line'),text=element('div');text.append(element('b',label));if(hint)text.append(element('span',hint,'ft-meta'));
  node.append(text,toggle(label,checked,change));return node;
}
export function choice(type:'checkbox'|'radio',label:string,checked:boolean,change:(checked:boolean)=>void,name=''):HTMLLabelElement {
  const node=element('label','','ft-choice'),input=element('input');input.type=type;input.name=name;input.checked=checked;input.setAttribute('aria-label',label);
  input.addEventListener('change',()=>change(input.checked));node.append(input,label);return node;
}
export function disclosure(label:string,...content:Node[]):HTMLDetailsElement {
  const node=element('details'),body=element('div','','ft-main');node.append(element('summary',label),body);body.append(...content);return node;
}
/** Scrollable tab strip: center the selected tab when possible and fade overflowing edges. */
export function scrollableTabs(node:HTMLElement):()=>void {
  const fade=()=>{
    const max=node.scrollWidth-node.clientWidth,left=node.scrollLeft>1,right=node.scrollLeft<max-1;
    const mask=left&&right?'linear-gradient(to right,transparent 0,#000 24px,#000 calc(100% - 24px),transparent 100%)':left?'linear-gradient(to right,transparent 0,#000 24px,#000 100%)':right?'linear-gradient(to right,#000 0,#000 calc(100% - 24px),transparent 100%)':'none';
    node.style.maskImage=mask;node.style.webkitMaskImage=mask;
  };
  const center=()=>{
    const active=node.querySelector<HTMLElement>('.ft-tab[aria-selected=true]');
    if(active&&node.clientWidth){const rect=node.getBoundingClientRect(),item=active.getBoundingClientRect(),max=node.scrollWidth-node.clientWidth;node.scrollLeft=Math.max(0,Math.min(max,node.scrollLeft+(item.left+item.width/2)-(rect.left+rect.width/2)));}
    fade();
  };
  let frame=0;const schedule=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;center();});};
  node.addEventListener('scroll',fade,{passive:true});node.addEventListener('click',schedule);
  const resize=new ResizeObserver(schedule);resize.observe(node);
  const mutation=new MutationObserver(schedule);mutation.observe(node,{subtree:true,attributes:true,attributeFilter:['aria-selected']});
  schedule();
  return ()=>{if(frame)cancelAnimationFrame(frame);node.removeEventListener('scroll',fade);node.removeEventListener('click',schedule);resize.disconnect();mutation.disconnect();node.style.maskImage='';node.style.webkitMaskImage='';};
}
export interface Tab {label:string;icon?:IconName;panel:HTMLElement}
/** Tabs with arrow keys, Home and End. */
export function tabs(name:string,items:readonly Tab[],change:(index:number)=>void=()=>{}):{node:HTMLElement;select:(index:number,focus?:boolean)=>void} {
  const node=element('div','','ft-tabs');node.setAttribute('role','tablist');node.setAttribute('aria-label',name);
  const buttons=items.map(({label,icon:image,panel},index)=>{
    const item=element('button','','ft-tab');item.type='button';item.setAttribute('role','tab');item.setAttribute('aria-label',label);
    if(image){item.append(icon(image));item.title=label;}
    item.append(element('span',label));panel.setAttribute('role','tabpanel');panel.setAttribute('aria-label',label);
    item.addEventListener('click',()=>choose(index));node.append(item);return item;
  });
  const choose=(index:number,focus=false)=>{
    items.forEach(({panel},i)=>{panel.hidden=i!==index;buttons[i].setAttribute('aria-selected',String(i===index));buttons[i].tabIndex=i===index?0:-1;});
    if(focus)buttons[index].focus();
    change(index);
  };
  node.addEventListener('keydown',event=>{
    const at=buttons.indexOf(document.activeElement as HTMLButtonElement),count=buttons.length;
    const next=event.key==='ArrowRight'?(at+1)%count:event.key==='ArrowLeft'?(at+count-1)%count:event.key==='Home'?0:event.key==='End'?count-1:-1;
    if(at<0||next<0)return;event.preventDefault();choose(next,true);
  });
  return {node,select:choose};
}
