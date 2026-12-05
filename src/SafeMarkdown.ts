import {Sanitizer} from '@jupyterlab/apputils';
import {MimeModel,RenderedMarkdown,type IRenderMimeRegistry} from '@jupyterlab/rendermime';
import {needsPlainModelPreview,sanitizeModelHtml} from './MarkdownPolicy';
let sanitizer:Sanitizer|undefined;

/** Sanitize before the renderer ever assigns HTML to a live or detached node.
 * Do not clone arbitrary third-party renderer factories or enable URL resolvers,
 * command trust boundaries, or post-sanitization math/resource processing.
 */
export function safeMarkdown(mime:IRenderMimeRegistry) {
  const base=sanitizer??=new Sanitizer();let plain=false;
  const renderer=new RenderedMarkdown({mimeType:'text/markdown',markdownParser:mime.markdownParser,
    sanitizer:{sanitize:html=>{plain ||= needsPlainModelPreview(html);return sanitizeModelHtml(html,base);},getAutolink:()=>false},
    resolver:null,linkHandler:null,trustHandler:null,latexTypesetter:null});
  return {renderer,render:async(markdown:string):Promise<void>=>{
    plain=false;
    try{await renderer.renderModel(new MimeModel({data:{'text/markdown':markdown},trusted:false}));}
    catch{plain=true;}
    if(plain){
      // Show URLs and removed controls as reviewable source, never hide edits.
      const pre=document.createElement('pre');pre.textContent=markdown;
      pre.style.whiteSpace='pre-wrap';pre.style.overflowWrap='anywhere';renderer.node.replaceChildren(pre);
    }
  }};
}
