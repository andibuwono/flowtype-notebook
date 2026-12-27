import {cellSetLabel} from './UIFormat';

export type AskActivity =
  | {kind:'request';attempt:number;limit:number}
  | {kind:'read';cells:number[]}
  | {kind:'check';available:boolean;warnings:number}
  | {kind:'draft';index:number}
  | {kind:'answer'};

export function activityLabel(event:AskActivity):string {
  switch(event.kind){
    case 'request':return `Request ${event.attempt}/${event.limit} · Waiting for the provider`;
    case 'read':return 'Reading '+cellSetLabel(event.cells).toLowerCase();
    case 'draft':return `Writing cell ${event.index+1}`;
    case 'check':return event.available?`Checked the code, ${event.warnings} ${event.warnings===1?'warning':'warnings'}`:'No code check for this language';
    case 'answer':return 'Writing the explanation';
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
