/** Shortcut labels, the same on every surface. Buttons name their shortcut in the tooltip, so these stay visual. */
const KEYS={esc:'Esc','alt-enter':'Alt ↵','ctrl-enter':'Ctrl ↵','cmd-enter':'⌘ ↵','ctrl-shift-enter':'Ctrl ⇧ ↵','cmd-shift-enter':'⌘ ⇧ ↵'} as const;
export type KeycapKind=keyof typeof KEYS;
export function keycap(kind:KeycapKind,className=''):HTMLElement{
  const node=document.createElement('kbd');node.className=`ft-keycap${className?` ${className}`:''}`;node.setAttribute('aria-hidden','true');
  node.textContent=kind==='alt-enter'&&/Mac|iPhone|iPad/.test(navigator.platform)?'⌥ ↵':KEYS[kind];return node;
}
