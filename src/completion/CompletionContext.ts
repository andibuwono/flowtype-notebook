import type { MarkdownStructure } from './MarkdownContext';
/** Character-based approximation; tokenization varies by language and model. */
export function extractContext(
  text: string,
  cursor: number,
  beforeTokens: number,
  afterTokens: number,
): { prefix: string; suffix: string } {
  const pos = Math.max(0, Math.min(cursor, text.length));
  return {
    prefix: text.slice(Math.max(0, pos - Math.max(0, beforeTokens) * 4), pos),
    suffix: text.slice(pos, pos + Math.max(0, afterTokens) * 4),
  };
}
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface CursorContext {
  /** Zero-based UTF-16 character offset on the current line (tabs count as one). */
  characterColumn: number;
  /** One-based Markdown table cell number when the cursor follows a leading pipe. */
  markdownTableColumn?: number;
  kind?: WritingContext;
  structure?: MarkdownStructure;
}

export function cursorContext(text: string, cursor: number): CursorContext {
  const position = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(text.lastIndexOf('\n', position - 1) + 1, position);
  let pipes = 0;
  if (/^\s*\|/.test(before)) {
    let backslashes = 0;
    for (const character of before) {
      if (character === '\\') { backslashes++; continue; }
      if (character === '|' && backslashes % 2 === 0) pipes++;
      backslashes = 0;
    }
  }
  const kind=writingContext(text,position);
  return { characterColumn: before.length, ...(kind === "table" && pipes ? { markdownTableColumn: pipes } : {}), kind };
}

/** Hold back and remove only a recognizable echo of the complete same-line suffix. */
export function fitCompletionToSuffix(completion: string, suffix: string, final: boolean, inMarkdownTable = false): string {
  const lineEnd = suffix.indexOf('\n');
  const line = lineEnd < 0 ? suffix : suffix.slice(0, lineEnd);
  if (line.length > 512 || !line.trim() || completion.includes('\n')) return completion;
  const tableBoundary = inMarkdownTable && /^[ \t]*\|/.test(line);
  // Live Preview pads table cells. A model may echo the same closing pipe
  // with different padding, so compare the delimiter rather than spaces.
  if (tableBoundary) {
    const echoed=completion.match(/[ \t]*\|[ \t]*$/);
    if(echoed && echoed.index !== undefined) {
      let backslashes=0;
      const pipeIndex=echoed.index+echoed[0].indexOf("|");
      for(let i=pipeIndex-1;i>=0 && completion[i]==="\\";i--)backslashes++;
      if(backslashes%2===0)return completion.slice(0,echoed.index);
    }
  }
  const spacedBoundary = line.length >= 4 && /^[\t ,.;:!?)]/.test(line);
  const structuralBoundary = /^[)\]};]/.test(line);
  const canRemove = (prefix: string): boolean => {
    if (tableBoundary || spacedBoundary) return true;
    if (structuralBoundary && prefix.trim()) return true;
    return line.length >= 4 && !!prefix && /[\s([{,;:]$/.test(prefix);
  };
  if (final) {
    if (!completion.endsWith(line)) return completion;
    const prefix = completion.slice(0, -line.length);
    return canRemove(prefix) ? prefix : completion;
  }
  for (let n = Math.min(completion.length, line.length); n > 0; n--) {
    if (completion.endsWith(line.slice(0, n))) {
      const prefix = completion.slice(0, -n);
      if (canRemove(prefix)) return prefix;
    }
  }
  return completion;
}

export type WritingContext = 'prose' | 'list' | 'table' | 'code' | 'heading';

/** Infer a blank slot only when it is directly bracketed by list items. */
export function blankListSlot(text:string,cursor:number):{indent:string;marker:string}|undefined {
  const pos=Math.max(0,Math.min(cursor,text.length));
  const start=text.lastIndexOf('\n',pos-1)+1;
  let end=text.indexOf('\n',pos);if(end<0)end=text.length;
  if(!/^[ \t]*$/.test(text.slice(start,end)) || start===0 || end===text.length)return;
  const previousStart=text.lastIndexOf('\n',start-2)+1;
  const previous=text.slice(previousStart,start-1).match(/^([ \t]*)([-*+]|\d+[.)])[ \t]+\S/);
  let nextEnd=text.indexOf('\n',end+1);if(nextEnd<0)nextEnd=text.length;
  const next=text.slice(end+1,nextEnd).match(/^([ \t]*)([-*+]|\d+[.)])[ \t]+\S/);
  if(!previous || !next)return;
  const typed=text.slice(start,pos);
  if(typed && !previous[1].startsWith(typed))return;
  const marker=/^\d/.test(previous[2]) ? `${parseInt(previous[2],10)+1}${previous[2].slice(-1)}` : previous[2];
  return {indent:previous[1],marker};
}
/** Classify the cursor using its current Markdown line and enclosing fenced code block. */
export function writingContext(text:string,cursor:number):WritingContext {
  const pos=Math.max(0,Math.min(cursor,text.length));
  const start=text.lastIndexOf('\n',pos-1)+1;
  let fence:string|undefined, length=0;
  const fences=/^ {0,3}(`{3,}|~{3,})([^\n]*)$/gm;
  for(let match=fences.exec(text); match && match.index<start; match=fences.exec(text)) {
    const token=match[1];
    if(!fence){fence=token[0];length=token.length;}
    else if(token[0]===fence && token.length>=length && !match[2].trim()){fence=undefined;length=0;}
  }
  if(fence)return 'code';
  const end=text.indexOf('\n',pos);
  const line=text.slice(start,end<0?text.length:end);
  if(/^\s*\|/.test(line))return 'table';
  if(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/.test(line))return 'list';
  if(/^ {0,3}#{1,6}(?:[ \t]+|$)/.test(line))return 'heading';
  if(blankListSlot(text,pos))return 'list';
  return 'prose';
}

export type InlinePlacement = {pending:boolean; pos:number; text:string};
/** Place new Markdown blocks after the current line, preserving existing suffix text. */
export function placeInlineSuggestion(text:string,document:string,cursor:number,final:boolean,context:WritingContext):InlinePlacement {
  const pos=Math.max(0,Math.min(cursor,document.length));
  if(!text)return {pending:false,pos,text};
  const start=document.lastIndexOf('\n',pos-1)+1;
  const before=document.slice(start,pos);
  if(context==='list' && final && /^[ \t]*\n/.test(document.slice(pos)))text=text.replace(/\r?\n[ \t]*$/,'');
  if(context==='list') {
    const slot=blankListSlot(document,pos);
    if(slot) {
      const candidate=text.trimStart();
      const proposed=candidate.match(/^([-*+]|\d+[.)])[ \t]+/);
      if(!final && /^(?:[-*+]|\d+[.)]?)$/.test(candidate))return {pending:true,pos,text:''};
      const missingIndent=slot.indent.slice(before.length);
      const rawIndent=text.match(/^[ \t]*/)?.[0] ?? '';
      let body=proposed ? candidate.slice(proposed[0].length) : candidate;
      if(proposed)body=body.split('\n').map((line,index)=>{
        if(index===0 || !line.startsWith(rawIndent) || !/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/.test(line))return line;
        let relative=line.slice(rawIndent.length);
        if(/^[-*+]$/.test(slot.marker))relative=relative.replace(/^[-*+](?=[ \t])/,slot.marker);
        else if(/^\d/.test(proposed[1]))relative=relative.replace(/^(\d+)([.)])(?=[ \t])/,(match,number:string,punctuation:string)=>`${parseInt(number,10)+parseInt(slot.marker,10)-parseInt(proposed[1],10)}${punctuation}`);
        return slot.indent+relative;
      }).join('\n');
      return {pending:false,pos,text:`${missingIndent}${slot.marker} ${body}`};
    }
    const current=before.match(/^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/);
    const candidate=text.trimStart();
    const proposed=candidate.match(/^([-*+]|\d+[.)])\s+/);
    if(current && !proposed && /^\[[ xX]\][ \t]+$/.test(current[4]) && /^\[[ xX]\][ \t]+/.test(candidate))
      return {pending:false,pos,text:candidate.replace(/^\[[ xX]\][ \t]+/,'')};
    if(current && !proposed && !final && /^(?:[-*+]|\d+[.)]?)$/.test(candidate))return {pending:true,pos,text:''};
    if(current && proposed) {
      const task = current[4].match(/^\[[ xX]\][ \t]+(.*)$/);
      const content = task ? task[1] : current[4];
      const sameMarker = current[2]===proposed[1] || (/^\d+[.)]$/.test(current[2]) && /^\d+[.)]$/.test(proposed[1]) && current[2].slice(-1)===proposed[1].slice(-1));
      if(!content.trim() && sameMarker) {
        let remainder=candidate.slice(proposed[0].length);
        if(task)remainder=remainder.replace(/^\[[ xX]\][ \t]+/,'');
        if(/^\d/.test(current[2])) {
          const delta=parseInt(current[2],10)-parseInt(proposed[1],10);
          remainder=remainder.split('\n').map((line,index)=>index===0 ? line : line.replace(/^(\s*)(\d+)([.)])(?=\s)/, (match,indent:string,number:string,punctuation:string)=>indent===current[1] && punctuation===current[2].slice(-1) ? `${indent}${Number(number)+delta}${punctuation}` : match)).join('\n');
        }
        return {pending:false,pos,text:remainder};
      }
      if(content.trim()) {
        let end=document.indexOf('\n',pos);if(end<0)end=document.length;
        return {pending:false,pos:end,text:`\n${current[1]}${candidate}`};
      }
    }
    if(current && !proposed && (!current[4].trim() || /^\[[ xX]\][ \t]+$/.test(current[4])))
      return {pending:false,pos,text:candidate};
    return {pending:false,pos,text};
  }
  if(context==='heading') {
    const current=before.match(/^( {0,3})(#{1,6})[ \t]+(.*)$/);
    const candidate=text.trimStart();
    const proposed=candidate.match(/^(#{1,6})[ \t]+/);
    if(current && !current[3].trim() && proposed?.[1]===current[2])return {pending:false,pos,text:candidate.slice(proposed[0].length)};
    if(current && !current[3].trim() && !proposed && !/^#/.test(candidate))return {pending:false,pos,text:candidate};
  }
  if((context!=='prose' && context!=='heading') || !before.trim())return {pending:false,pos,text};
  const candidate=text.trimStart();
  if(!candidate && !final)return {pending:true,pos,text:''};
  const mayBeBlock=/^(?:\||`|~|#|[-*+]|\d)/.test(candidate);
  if(!mayBeBlock)return {pending:false,pos,text};
  const newline=candidate.indexOf('\n');
  if(newline<0 && !final)return {pending:true,pos,text:''};
  const first=(newline<0?candidate:candidate.slice(0,newline)).trimEnd();
  const table=/^\|.*\|/.test(first);
  const code=/^(?:`{3,}|~{3,})/.test(first);
  const list=/^(?:[-*+]\s+|\d+[.)]\s+)/.test(first);
  const heading=/^#{1,6}[ \t]+/.test(first);
  if(!table && !code && !list && !heading)return {pending:false,pos,text};
  let end=document.indexOf('\n',pos);if(end<0)end=document.length;
  return {pending:false,pos:end,text:`\n\n${candidate}`};
}

/** Place an explicitly transformed pasted block without replacing surrounding note text. */
export function placeGeneratedBlock(text:string,document:string,cursor:number): {pending:boolean;pos:number;text:string} {
  const start=document.lastIndexOf('\n',cursor-1)+1;
  let end=document.indexOf('\n',cursor);if(end<0)end=document.length;
  const pos=document.slice(start,end).trim() ? end : start;
  const before=document.slice(0,pos),after=document.slice(pos);
  const trailing=before.match(/\n[ \t]*(?:\n[ \t]*)*$/)?.[0].match(/\n/g)?.length ?? 0;
  const leading=after.match(/^(?:[ \t]*\n)*/)?.[0].match(/\n/g)?.length ?? 0;
  const prefix=before.trim() ? '\n'.repeat(Math.max(0,2-trailing)) : '';
  const suffix=after.trim() ? '\n'.repeat(Math.max(0,2-leading)) : '';
  return {pending:false,pos,text:prefix+text+suffix};
}
