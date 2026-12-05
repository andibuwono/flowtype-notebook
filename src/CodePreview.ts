import type { IEditorLanguageRegistry } from '@jupyterlab/codemirror';
import type { Target } from './notebookEdits';
export interface PreviewHighlighter {
 language:(target:Target)=>string;
 lines:(source:string,target:Target)=>Promise<HTMLElement[]>;
}
/** Reuse JupyterLab's language loaders and theme; never interpret model text as HTML. */
export function codePreview(registry:IEditorLanguageRegistry,language:(target:Target)=>string):PreviewHighlighter {
 const pending=new Map<string,ReturnType<IEditorLanguageRegistry['getLanguage']>>();
 return {language,lines:async(source,target)=>{
  const plain=()=>source.split('\n').map(text=>{const line=document.createElement('span');line.textContent=text;return line;});
  if(source.length>128000)return plain();
  const name=language(target),container=document.createElement('span');
  try{
   let load=pending.get(name);if(!load){load=registry.getLanguage(name);pending.set(name,load);}
   await registry.highlight(source,await load,container);
  }catch{return plain();}
  const lines=[document.createElement('span')];
  // JupyterLab emits flat text/token spans, including tokens crossing line boundaries.
  for(const token of container.childNodes){
   const pieces=(token.textContent??'').split('\n');
   pieces.forEach((piece,index)=>{
    if(index)lines.push(document.createElement('span'));
    if(!piece)return;
    const part=token.nodeType===1?document.createElement('span'):document.createTextNode('');if(part instanceof HTMLElement)part.className=(token as HTMLElement).className;part.textContent=piece;lines.at(-1)!.append(part);
   });
  }
  // Fall back if an unfamiliar third-party language highlighter changed source text.
  return lines.map(line=>line.textContent).join('\n')===source?lines:plain();
 }};
}
export function appendCodeLines(parent:HTMLElement,lines:readonly HTMLElement[]):void {
 parent.replaceChildren();lines.forEach((line,index)=>{if(index)parent.append(document.createTextNode('\n'));parent.append(line.cloneNode(true));});
}
