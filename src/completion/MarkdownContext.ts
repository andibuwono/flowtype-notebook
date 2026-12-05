/** Derived only from the already-bounded prefix, never from other vault files. */
import type { EditableRegion } from './AutomaticEdit';
export interface MarkdownStructure {
  sectionPath?: string[];
  headingLevel?: number;
  fenceLanguage?: string;
  fenceMarker?: string;
  listMarker?: string;
  listIndent?: string;
  taskList?: boolean;
  attachedList?: boolean;
  listIntent?: 'tasks';
}

export function markdownStructure(prefix: string, inCode: boolean): MarkdownStructure {
  const sections: {level:number; title:string}[] = [];
  let fence: {marker:string; language:string} | undefined;
  const lines = prefix.split('\n');
  for (const line of lines.slice(0, -1)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/);
    if (marker) {
      if (!fence) fence = {marker:marker[1],language:marker[2].trim().split(/\s+/)[0].toLowerCase()};
      else if (marker[1][0] === fence.marker[0] && marker[1].length >= fence.marker.length && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (fence) continue;
    const heading = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/);
    if (heading) {
      while (sections.length && sections[sections.length-1].level >= heading[1].length) sections.pop();
      sections.push({level:heading[1].length,title:heading[2].slice(0,160)});
    }
  }
  const current = lines[lines.length-1];
  const heading = !inCode && current.match(/^ {0,3}(#{1,6})(?:[ \t]+|$)/);
  const list = !inCode && current.match(/^([ \t]*)([-*+]|\d+[.)])[ \t]+(.*)$/);
  const result:MarkdownStructure = {};
  // Without an opening fence in the prefix, headings inside a truncated code
  // window cannot safely be distinguished from code comments.
  if (sections.length && (!inCode || fence)) result.sectionPath = sections.map(section=>section.title);
  if (heading) result.headingLevel = heading[1].length;
  if (inCode && fence) {
    if (fence.language) result.fenceLanguage = fence.language;
    result.fenceMarker = fence.marker;
  }
  if (list) {
    result.listMarker = list[2]; result.listIndent = list[1];
    if (/^\[[ xX]\][ \t]/.test(list[3])) result.taskList = true;
  }
  return result;
}

/** A small active fenced body, excluding both Markdown fence lines. */
export function fencedBodyRegion(document: string, cursor: number, maxCharacters = 4000): EditableRegion | undefined {
  const pos = Math.max(0, Math.min(cursor, document.length));
  const lineStart = document.lastIndexOf('\n', pos - 1) + 1;
  const pattern = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/gm;
  let active: {marker:string; from:number} | undefined;
  for (let match=pattern.exec(document); match; match=pattern.exec(document)) {
    if (match.index >= lineStart) break;
    if (!active) active={marker:match[1],from:match.index+match[0].length+1};
    else if (match[1][0]===active.marker[0] && match[1].length>=active.marker.length && !match[2].trim()) active=undefined;
  }
  if (!active || active.from>pos) return;
  pattern.lastIndex=lineStart;
  let to=document.length;
  let closingFence:string|undefined;
  for (let match=pattern.exec(document); match; match=pattern.exec(document)) {
    if (match[1][0]===active.marker[0] && match[1].length>=active.marker.length && !match[2].trim()) {
      // Leave the existing separator newline with the closing fence.
      to=match.index>active.from && document[match.index-1]==='\n' ? match.index-1 : match.index;
      closingFence=match[1];
      break;
    }
  }
  if (pos>to || to-active.from>maxCharacters || (to===active.from && to<document.length)) return;
  return {from:active.from,to,text:document.slice(active.from,to),cursor:pos-active.from,scope:'fenced-body',closingFence};
}
