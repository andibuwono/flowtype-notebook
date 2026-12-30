import PATHS from './paths.json';

export type IconName=keyof typeof PATHS;
const NS='http://www.w3.org/2000/svg';

/** FlowType's own 24px icon set. One icon has one meaning; the FlowType mark is never an action.
 * Colors follow the text, so no JupyterLab `jp-icon` class is needed. */
export function icon(name:IconName):SVGSVGElement {
  const node=document.createElementNS(NS,'svg'),paths:{s?:string;f?:string}=PATHS[name];
  for(const [key,value] of Object.entries({viewBox:'0 0 24 24',width:'16',height:'16','aria-hidden':'true',focusable:'false'}))node.setAttribute(key,value);
  const draw=(d:string,attributes:Record<string,string>)=>{
    const path=document.createElementNS(NS,'path');path.setAttribute('d',d);
    for(const [key,value] of Object.entries(attributes))path.setAttribute(key,value);node.append(path);
  };
  if(paths.s)draw(paths.s,{fill:'none',stroke:'currentColor','stroke-width':'2','stroke-linejoin':'round'});
  if(paths.f)draw(paths.f,{fill:'currentColor'});
  return node;
}

type ButtonStyle=''|'primary'|'quiet'|'danger'|'quiet danger';
/** A text button, with an optional leading icon. `hook` keeps a stable class for scripts and tests. */
export function button(label:string,style:ButtonStyle='',name?:IconName,hook=''):HTMLButtonElement {
  const node=document.createElement('button');node.type='button';
  node.className=['ft-btn',style,hook].filter(Boolean).join(' ');
  setButton(node,label,name);return node;
}
export function setButton(node:HTMLButtonElement,label:string,name?:IconName):void {
  const text=document.createElement('span');text.textContent=label;
  node.replaceChildren(...(name?[icon(name)]:[]),text);
}
/** An icon-only button always has an accessible name and a tooltip. */
export function iconButton(label:string,name:IconName,hook=''):HTMLButtonElement {
  const node=document.createElement('button');node.type='button';node.className=['ft-btn quiet icon',hook].filter(Boolean).join(' ');
  node.append(icon(name));node.title=label;node.setAttribute('aria-label',label);return node;
}
