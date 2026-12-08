import {cellSetLabel} from './UIFormat';

export type AskActivity =
  | {kind:'request';attempt:number;limit:number}
  | {kind:'read';cells:number[]}
  | {kind:'check';available:boolean;warnings:number}
  | {kind:'draft';index:number}
  | {kind:'answer'};

export function activityLabel(event:AskActivity):string {
  switch(event.kind){
    case 'request':return `Request ${event.attempt}/${event.limit} · Waiting for provider…`;
    case 'read':return 'Read context from '+cellSetLabel(event.cells).toLowerCase();
    case 'draft':return `Drafting cell ${event.index+1}…`;
    case 'check':return event.available?`Static check · ${event.warnings} warning${event.warnings===1?'':'s'}`:'Static check unavailable for this language';
    case 'answer':return 'Writing explanation…';
  }
}
/** Bounded host state exposed to the request builder for staged Ask. */
export interface AskTaskContext { clarificationRounds:number; maxRequests:number; maxTools:number }
/** Minimal request state used by both the full Ask widget and the managed-cell bar. */
export interface AskSurface {
  readonly selectedSkills?:string[];
  prompt:HTMLTextAreaElement;
  purpose:HTMLSelectElement;
  contextScope:HTMLSelectElement;
  includeOutputs:HTMLInputElement;
  status:HTMLElement;
  setContextHint(text:string):void;
  setProgress?(phase:string):void;
  setExplanationSources?(sources:readonly import('./ExplanationSources').ExplanationSource[],append?:boolean):void;
  taskContext?():AskTaskContext|undefined;
  recordTaskUsage?(delta:{requests?:number;tools?:number}):void;
}
