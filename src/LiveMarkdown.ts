import type {IRenderMimeRegistry} from '@jupyterlab/rendermime';
import {safeMarkdown} from './SafeMarkdown';

/** Formatted text that can grow. Each render happens off screen; blocks that did not change stay
 * in place, so reading position and selected text survive, and the last update changes nothing. */
export class LiveMarkdown {
  readonly node=document.createElement('div');
  private view:ReturnType<typeof safeMarkdown>;
  constructor(mime:IRenderMimeRegistry,private decorate:(node:HTMLElement)=>void=()=>{}){
    this.view=safeMarkdown(mime);this.node.className=this.view.renderer.node.className;
  }
  async render(markdown:string,valid:()=>boolean=()=>true):Promise<void>{
    await this.view.render(markdown);if(!valid())return;
    const next=this.view.renderer.node;
    // Wide tables scroll sideways inside their own container instead of squeezing columns.
    for(const table of [...next.querySelectorAll('table')]){
      if(table.closest('.ft-table-scroll'))continue;
      const wrap=document.createElement('div');wrap.className='ft-table-scroll';
      table.before(wrap);wrap.append(table);
    }
    this.decorate(next);
    const blocks=Array.from(next.childNodes);let same=0;
    while(same<blocks.length&&same<this.node.childNodes.length&&this.node.childNodes[same].isEqualNode(blocks[same]))same++;
    while(this.node.childNodes.length>same)this.node.lastChild!.remove();
    this.node.append(...blocks.slice(same));
  }
  dispose():void{this.view.renderer.dispose();}
}
