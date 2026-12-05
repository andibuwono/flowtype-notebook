/** Shared FlowType Notebook shortcut keycaps. Rendering is inline SVG; all surfaces use the same shape. */
export type KeycapKind='esc'|'alt-enter'|'ctrl-enter'|'cmd-enter'|'ctrl-shift-enter'|'cmd-shift-enter';

const svg=(viewBox:string,body:string):SVGSVGElement=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg','svg');
  node.setAttribute('viewBox',viewBox);node.setAttribute('aria-hidden','true');node.setAttribute('focusable','false');
  node.innerHTML=body;
  for(const child of node.children){
    if(child.tagName.toLowerCase()==='text'){child.setAttribute('fill','currentColor');child.setAttribute('stroke','none');continue;}
    child.setAttribute('fill','none');child.setAttribute('stroke','currentColor');child.setAttribute('stroke-width','1.2');child.setAttribute('stroke-linecap','round');child.setAttribute('stroke-linejoin','round');
  }
  return node;
};

const esc='<text x="8" y="11.2" text-anchor="middle" font-family="sans-serif" font-size="7" fill="currentColor" stroke="none">Esc</text>';
const enter='<path d="M43 3v5a2 2 0 0 1-2 2H30m3-3-3 3 3 3"/>';
const enterShift='<path d="m26 8 6-6 6 6h-3v6h-6V8Z"/><path d="M61 3v5a2 2 0 0 1-2 2H48m3-3-3 3 3 3"/>';
const ctrl='<path d="M7 4H4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h3M10 4v7a1 1 0 0 0 1 1h1M9 7h3M15 12V7h3M21 3v9"/>';
const cmd='<path d="M5 5H3a2 2 0 1 1 2-2v10a2 2 0 1 1-2-2h10a2 2 0 1 1-2 2V3a2 2 0 1 1 2 2H5"/>';
const altEnter='<text x="10" y="10.8" text-anchor="middle" font-family="sans-serif" font-size="7" fill="currentColor" stroke="none">Alt</text><path d="M38 3v5a2 2 0 0 1-2 2H26m3-3-3 3 3 3"/>';

const parts:Record<KeycapKind,{viewBox:string;body:string}>={
  esc:{viewBox:'0 0 16 16',body:esc},
  'alt-enter':{viewBox:'0 0 42 16',body:altEnter},
  'ctrl-enter':{viewBox:'0 0 48 16',body:ctrl+enter},
  'cmd-enter':{viewBox:'0 0 48 16',body:cmd+enter},
  'ctrl-shift-enter':{viewBox:'0 0 66 16',body:ctrl+enterShift},
  'cmd-shift-enter':{viewBox:'0 0 66 16',body:cmd+enterShift}
};

/** One shared keycap. `className` is for the surface-specific wrapper only. */
export function keycap(kind:KeycapKind,className=''):HTMLElement{
  const node=document.createElement('kbd');
  node.className=`ft-keycap${className?` ${className}`:''}`;node.setAttribute('aria-hidden','true');
  const part=parts[kind];node.append(svg(part.viewBox,part.body));return node;
}
