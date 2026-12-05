/** The native notebook run shortcut stays available outside a FlowType Notebook suggestion. */
export function acceptsFlowType(event:Pick<KeyboardEvent,'key'|'altKey'|'ctrlKey'|'metaKey'|'shiftKey'|'isComposing'>):boolean {
  return event.key==='Enter'&&event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.isComposing;
}
