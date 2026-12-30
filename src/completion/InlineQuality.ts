import {parser} from '@lezer/python';
import {fitCompletionToSuffix,placeInlineSuggestion,writingContext} from './CompletionContext';

/** An empty URL field can reuse a literal from the context sent with this request. */
export function urlFieldValues(type:string,prefix:string,suffix:string,evidence:()=>string[]):Set<string>|undefined {
  if(type!=='markdown'||suffix.split('\n',1)[0].trim())return;
  const field=/^\s*(?:[-*]\s+)?([\w -]*?)\b(?:url|endpoint):\s*$/i.exec(prefix.split('\n').at(-1)??'');
  if(!field)return;
  const qualifiers=field[1].trim().toLowerCase().split(/\W+/).filter(Boolean);
  const values=new Set<string>();
  for(const source of [prefix,suffix,...evidence()]){
    for(const line of source.split('\n')){
      const words=line.toLowerCase().split(/[^a-z0-9]+/);
      if(!qualifiers.every(word=>words.includes(word)))continue;
      for(const [url] of line.matchAll(/https?:\/\/[^\s<>"'`\])}]+/gi))values.add(url.replace(/[.,;]+$/,''));
    }
  }
  return values;
}

/** Only exact, structural overlaps are removable. Never fuzzy-match user source. */
export function fitInline(raw:string,type:string,suffix:string,final:boolean,prefix=''):string {
  if(type==='code' && /^\s*```/.test(raw)) {
    if(!final)return '';
    const wrapped=raw.trim().match(/^```[^\n]*\n([\s\S]*?)\n```$/);
    if(!wrapped)return '';
    raw=wrapped[1];
  }
  if(type==='markdown'){
    const line=prefix.slice(prefix.lastIndexOf('\n')+1);
    if(/:\s*$/.test(line)&&!suffix.split('\n',1)[0].trim()){
      // Some models describe their abstention. Hold a partial marker so it
      // cannot flicker into the ghost while "Empty text:" is still streaming.
      const candidate=raw.trimStart().toLowerCase();
      const abstentions=['empty text:', '(no insertion returned.)'];
      if(/\b(?:unknown|not (?:yet )?(?:provided|available)|unconfirmed)\b/i.test(prefix)){
        const value=candidate.startsWith('`')?candidate.slice(1):candidate;
        if(/^tbd(?:\b|$)/.test(value)||(!final&&'tbd'.startsWith(value)))return '';
      }
      if(abstentions.some(marker=>candidate.startsWith(marker)||(!final&&marker.startsWith(candidate))))return '';
    }
    if((!suffix||suffix.startsWith('\n'))&&/^[ \t]*(?:[-+*]|\d+[.)])[ \t]/.test(line)
      &&writingContext(prefix,prefix.length)==='list'){
      const placement=placeInlineSuggestion(raw,prefix+suffix,prefix.length,final,'list');
      if(placement.pending||placement.pos!==prefix.length)return '';
      raw=placement.text;
    }
  }
  if(type==='code') {
    // Inside a name, a streamed fragment may echo the letters already to the
    // right of the caret. Wait for the complete identifier before offering it.
    const rightName = /^([A-Za-z0-9_]+)/.exec(suffix)?.[1];
    if (rightName && /[A-Za-z0-9_]$/.test(prefix)) {
      if (!final) return '';
      const fragment = /^([A-Za-z0-9_]+)([)\]}]*)$/.exec(raw);
      if (fragment && fragment[1].endsWith(rightName) &&
          suffix.startsWith(rightName + fragment[2])) {
        return fragment[1].slice(0, -rightName.length);
      }
    }
    const indentation=prefix.slice(prefix.lastIndexOf('\n')+1);
    if(indentation && /^[ \t]+$/.test(indentation)) {
      if(!final && /^[ \t]*$/.test(raw) && indentation.startsWith(raw))return '';
      if(raw.startsWith(indentation))raw=raw.slice(indentation.length);
    }
  }
  const sameLine=fitCompletionToSuffix(raw,suffix,final,type==='markdown' && /^\s*\|/.test(prefix.slice(prefix.lastIndexOf('\n')+1)));
  if(sameLine!==raw)return sameLine;
  // Include the last complete line/closing block, even when the insertion is
  // multiline. Limit comparisons to the nearest 2,048 suffix characters.
  const maximum=Math.min(raw.length,suffix.length,2048);
  for(let size=maximum;size>0;size--) {
    const overlap=suffix.slice(0,size);
    if(!raw.endsWith(overlap))continue;
    const structural=/^\s*[)\]}][)\]}\s,;]*$/.test(overlap);
    const wholeLines=overlap.includes('\n') && overlap.trim().length>=8 &&
      (size===suffix.length || suffix[size]==='\n');
    if(structural || wholeLines)return raw.slice(0,-size);
  }
  // Providers sometimes include the separator that is already after the
  // cursor. Keep the existing document whitespace and insert only the excess.
  const trailing=/\s+$/.exec(raw)?.[0];
  if(trailing && raw.trim() && /^\s/.test(suffix)){
    for(let size=Math.min(trailing.length,suffix.length,2048);size>0;size--){
      if(suffix.startsWith(trailing.slice(-size)))return raw.slice(0,-size);
    }
  }
  return raw;
}

interface PythonSuite {headerIndent:string;unit:string;needsNewline:boolean}

/** Only a colon parsed as the start of a Python suite can require a deeper line. */
export function pythonSuiteAt(source:string,cursor:number,type:string,mime:string):PythonSuite|undefined {
  if(type!=='code'||(mime&&!/python/i.test(mime))||source.length>128000||/^\s*%%/m.test(source))return;
  if(!/^[ \t]*(?:\n|$)/.test(source.slice(cursor)))return;
  const prefix=source.slice(0,cursor);
  const tail=/:[ \t]*(\n)?$/.exec(prefix);
  if(!tail)return;
  const colon=parser.parse(prefix).resolveInner(tail.index+1,-1);
  if(colon.name!==':'||colon.parent?.name!=='Body')return;
  const indentAt=(offset:number)=>/^[ \t]*/.exec(source.slice(source.lastIndexOf('\n',offset-1)+1))![0];
  const headerIndent=indentAt(colon.parent.parent?.from??colon.from);
  let unit=headerIndent.includes('\t')?'\t':'    ';
  for(let parent=colon.parent.parent?.parent;parent;parent=parent.parent){
    if(parent.name!=='Body'||!parent.parent)continue;
    const outer=indentAt(parent.parent.from);
    if(headerIndent.startsWith(outer)&&headerIndent.length>outer.length){unit=headerIndent.slice(outer.length);break;}
  }
  return {headerIndent,unit,needsNewline:!tail[1]};
}

const DEDENTS=/^(?:elif|else|except|finally|case|def|class|async|import|from)\b|^@|^if __name__\b/;
const DEDENT_WORDS=['elif','else','except','finally','case','def','class','async','import','from','@','if __name__'];
/** On an indented blank line the whole line is replaced, so the reply must carry its own
 * indentation. Restore it when the model started at the caret instead, and leave replies
 * that intentionally leave the block alone.
 */
export function restoreBlankIndent(text:string,source:string,cursor:number,indent:string|undefined,type:string,mime:string,final:boolean):string {
  if(!indent||type!=='code'||(mime&&!/python/i.test(mime))||/^\s*%%/m.test(source))return text;
  const match=/^((?:[ \t]*\n)*)([^\s][\s\S]*)$/.exec(text);
  if(!match)return text;
  const [,breaks,body]=match,lines=body.split('\n'),first=lines[0];
  if(DEDENTS.test(first))return text;
  // "el" may still become "else:". Hold it so the ghost cannot jump sideways.
  if(!final&&lines.length===1&&DEDENT_WORDS.some(word=>word.startsWith(first)))return '';
  const previous=source.slice(0,cursor).trimEnd().split('\n').at(-1)??'',width=/^[ \t]*/.exec(previous)![0].length;
  if(width<=indent.length&&/^\s*(?:return|raise|break|continue|pass)\b/.test(previous))return text;
  // A caret part-way through the whitespace is at no open level, so its column says nothing.
  if(indent.length<width){
    let level=width,open=false;
    for(const line of source.slice(0,cursor).trimEnd().split('\n').reverse()){
      const at=line.trim()?/^[ \t]*/.exec(line)![0].length:level;
      if(at<level)level=at;
      if(level<=indent.length){open=level===indent.length;break;}
    }
    if(!open)return text;
  }
  const rest=lines.slice(1).filter(line=>line.trim()),depth=(line:string)=>/^[ \t]*/.exec(line)![0].length;
  const opens=/:\s*(?:#.*)?$/.test(first);
  // Usually only the first line starts at the caret and the others are already absolute.
  const absolute=!rest.length||rest.every(line=>depth(line)>=indent.length)&&!(opens&&depth(rest[0])<=indent.length);
  return breaks+(absolute?indent+body:lines.map(line=>line.trim()?indent+line:line).join('\n'));
}

export function fitPythonSuite(text:string,suite:PythonSuite|undefined):string {
  if(!suite||!text.trim())return text;
  const match=/^((?:[ \t]*\n)*)([ \t]*)([^\n][\s\S]*)$/.exec(text);
  if(!match)return text;
  const [,breaks,indent,body]=match;
  const nested=indent.startsWith(suite.headerIndent)&&indent.length>suite.headerIndent.length;
  return (breaks||(suite.needsNewline?'\n':''))+(nested?indent:suite.headerIndent+suite.unit)+body;
}

/** Repair only a missing closer for the specific Python subscript at the caret. */
export function fitPythonSubscript(source:string,cursor:number,text:string,type:string,mime:string,final:boolean):string {
  if(!text || type!=='code' || !/python/i.test(mime) || source[cursor-1]!=='[' ||
      source.length+text.length>128000 || text.includes('\n') || source.slice(cursor).trim() ||
      /^\s*%%/m.test(source))return text;
  const expression=source.slice(0,cursor)+text;
  let tail=parser.parse(expression).topNode;
  while(tail.lastChild)tail=tail.lastChild;
  if(!tail.type.isError || tail.from!==expression.length ||
      tail.parent?.name!=='MemberExpression' || tail.parent.getChild('[')?.from!==cursor-1)return text;
  return final?text+']':'';
}

interface Recovery {from:number;to:number}
function recoveries(source:string):Recovery[] {
  const rows:Recovery[]=[];
  parser.parse(source).iterate({enter(node){if(node.type.isError)rows.push({from:node.from,to:node.to});}});
  return rows;
}
export interface InlineSyntaxResult {allowed:boolean;checked:boolean}
/** Compare the full cell with/without insertion. Unknown names are not syntax errors.
 * No kernel execution, package inspection, model request or document mutation.
 */
export function inlineSyntax(source:string,cursor:number,insertion:string,type:string,mime=''):InlineSyntaxResult {
  if(type!=='code' || (mime && !/python/i.test(mime)) || source.length+insertion.length>128000 || /^\s*%%/m.test(source))return {allowed:true,checked:false};
  const mask=(text:string)=>text.replace(/^[ \t]*[!%].*$/gm,line=>' '.repeat(line.length));
  const before=mask(source),after=mask(source.slice(0,cursor)+insertion+source.slice(cursor));
  const errors=recoveries(after);
  if(!errors.length)return {allowed:true,checked:true};
  const existing=recoveries(before),end=cursor+insertion.length;
  const unchanged=(error:Recovery)=>{
    // An error touching generated text is not inherited from an unrelated line.
    if(error.to>=cursor && error.from<=end)return false;
    const shift=error.from>end?insertion.length:0;
    return existing.some(old=>old.from===error.from-shift && old.to===error.to-shift);
  };
  return {allowed:errors.every(unchanged),checked:true};
}
