import {extractContext,writingContext} from './CompletionContext';
import {formatInstructions} from './CompletionPrompt';
import {intentInstructions,type EditSignal} from './CompletionIntent';
import {markdownStructure} from './MarkdownContext';
import {notebookCompletionSystem} from './NotebookPrompt';
import {inlineNotebookPrompt,type NotebookContext} from '../NotebookContext';
import type {CompletionRequest} from '../providers/types';

export interface NotebookCompletionOptions {
  source:string;cursor:number;type:string;mime?:string;before:number;after:number;
  surface?:"file";blankLine?:boolean;indent?:string;maxTokens:number;minimumOutputTokens?:number;context?:NotebookContext;recent?:EditSignal[];
}
/** One shared production request builder for the editor and quality evaluations. */
export function notebookCompletionRequest(o:NotebookCompletionOptions):CompletionRequest {
  const context=extractContext(o.source,o.cursor,o.before,o.after);
  const kind=o.type==='code'?'code':writingContext(o.source,o.cursor);
  const structure=markdownStructure(context.prefix,kind==='code');
  const format=formatInstructions(kind,structure).replace(
    'When the cursor follows only indentation on a line, use absolute document indentation on your first line; the editor removes already-present indentation.',
    o.blankLine?'':'The first generated line follows the exact existing cursor prefix: do not repeat indentation already before the cursor. Subsequent lines need their full indentation.');
  const line=context.prefix.slice(context.prefix.lastIndexOf('\n')+1);
  const unit=o.type==='code'
    ? (o.blankLine||/^[ \t]+$/.test(line)?'At this indented blank line, finish the enclosing supported block; when it is a function, include its result/return. Do not create unrelated functions or sample calls.'
      :'Complete the current expression or statement first. Use existing closing syntax after the cursor instead of repeating it. Continue further statements only when the local comment or function requires them.')
    : kind==='table'?'Complete the remaining cells of the current table row according to its headers. Keep pipe delimiters aligned with the existing suffix; do not repeat the header, separator, or filled cells.'
    : kind==='list'?'Complete the current list item before adding another. Preserve its existing marker and indentation; do not repeat them.'
    :'Continue the current section and stop after its useful thought is complete.';
  return {...context,prompt:inlineNotebookPrompt(context.prefix,context.suffix,o.context),
    maxTokens:Math.min(o.maxTokens,Math.max(o.type==='code'?2048:1536,o.minimumOutputTokens??0)),
    systemPrompt:notebookCompletionSystem(o.type,o.mime??o.type,format,intentInstructions(kind,context.prefix,context.suffix,false,o.recent)+'\n'+unit+(o.blankLine?'\nThe current line is blank. Start at column zero and supply the full intended indentation on every generated line, including the first.'+(o.indent?` The caret was indented by ${JSON.stringify(o.indent)}, so a line at the same level begins with exactly that whitespace.`:'')+' Dedent when the surrounding structure calls for it.':''),o.surface)};
}
