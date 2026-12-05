export type AskAction='close'|'generate'|'apply';
/** Enter stays a newline; IME input and repeated keys never submit or apply. */
export function askKeyAction(event:Pick<KeyboardEvent,'key'|'ctrlKey'|'metaKey'|'shiftKey'|'altKey'|'isComposing'|'repeat'>):AskAction|undefined {
  if(event.isComposing || event.repeat || event.altKey)return;
  if(event.key==='Escape' && !event.ctrlKey && !event.metaKey && !event.shiftKey)return 'close';
  if(event.key==='Enter' && (event.ctrlKey || event.metaKey))return event.shiftKey?'apply':'generate';
}
