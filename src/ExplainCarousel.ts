import {applyFisheyeDots} from './VerticalDots';

export interface ExplainSummaryItem {cell:number;text:string}

/** Keep selected cells in selection order, then include any extra cited cell summaries. */
export function explanationEntries(summaries:ReadonlyMap<number,string>,selected:readonly number[]):ExplainSummaryItem[] {
  const seen=new Set<number>(),items:ExplainSummaryItem[]=[];
  for(const cell of selected){const text=summaries.get(cell);if(!text||seen.has(cell))continue;seen.add(cell);items.push({cell,text});}
  for(const cell of [...summaries.keys()].sort((a,b)=>a-b)){const text=summaries.get(cell);if(!text||seen.has(cell))continue;seen.add(cell);items.push({cell,text});}
  return items;
}

function cleanInline(text:string):string {
  return text
    .replace(/`([^`]+)`/g,'$1')
    .replace(/\*\*([^*]+)\*\*/g,'$1')
    .replace(/\*([^*]+)\*/g,'$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
    .replace(/@cell\s+(\d+)/gi,'Cell $1')
    .replace(/\s+/g,' ')
    .trim();
}

/** Pull the optional per-cell summary section out of an explanation answer. */
export function parseExplainSummaries(markdown:string):{body:string;summaries:Map<number,string>} {
  const summaries=new Map<number,string>();
  const lines=markdown.split(/\r?\n/);
  let headingLine=-1,inline='';
  for(let index=0;index<lines.length;index++){
    const line=lines[index];
    const match=/^\s*(?:#{1,6}\s*)?(?:\*\*|__)?Cell summaries(?:\*\*|__)?\s*(?::\s*(.*)|#*\s*)$/i.exec(line);
    if(match){headingLine=index;inline=(match[1]??'').trim();break;}
  }
  if(headingLine<0)return {body:markdown,summaries};
  let endLine=lines.length;
  for(let index=headingLine+1;index<lines.length;index++){
    if(/^\s*#{1,6}\s+\S/.test(lines[index])){endLine=index;break;}
  }
  const parseLine=(raw:string)=>{
    let line=raw.trim().replace(/^[-*+]\s+/,'').trim();
    if(!line)return;
    const match=/^(?:\*\*|__)?(?:@cell\s+|cell\s+)(\d+)\s*:?\s*(?:\*\*|__)?\s*(?:[:–—-]\s*)?(.+)$/i.exec(line);
    if(!match)return;
    const cell=Number(match[1]),text=cleanInline(match[2]);
    if(cell>0&&text&&!summaries.has(cell))summaries.set(cell,text);
  };
  if(inline)parseLine(inline);
  for(let index=headingLine+1;index<endLine;index++){
    const line=lines[index];
    // Accept bullets with or without a Markdown heading, and multiple inline bullets.
    if(/^\s*[-*+]\s+/.test(line)){
      const parts=line.trim().split(/\s+(?=[-*+]\s+(?:\*\*|__)?(?:@cell\s+|cell\s+)\d+)/i);
      for(const part of parts)parseLine(part);
    }else parseLine(line);
  }
  const body=[...lines.slice(0,headingLine),...lines.slice(endLine)].join('\n').replace(/\n{3,}/g,'\n\n').trimEnd();
  return {body,summaries};
}

/** Pull an optional per-chunk summary section out of a file explanation. */
export function parseChunkSummaries(markdown:string):{body:string;summaries:Map<number,string>} {
  const summaries=new Map<number,string>();
  const lines=markdown.split(/\r?\n/);
  let headingLine=-1,inline='';
  for(let index=0;index<lines.length;index++){
    const line=lines[index];
    const match=/^\s*(?:#{1,6}\s*)?(?:\*\*|__)?Chunk summaries(?:\*\*|__)?\s*(?::\s*(.*)|#*\s*)$/i.exec(line);
    if(match){headingLine=index;inline=(match[1]??'').trim();break;}
  }
  if(headingLine<0)return {body:markdown,summaries};
  let endLine=lines.length;
  for(let index=headingLine+1;index<lines.length;index++){
    if(/^\s*#{1,6}\s+\S/.test(lines[index])){endLine=index;break;}
  }
  const parseLine=(raw:string)=>{
    let line=raw.trim().replace(/^[-*+]\s+/,'').trim();
    if(!line)return;
    const match=/^(?:\*\*|__)?(?:@chunk\s+|chunk\s+)(\d+)\s*:?\s*(?:\*\*|__)?\s*(?:[:–—-]\s*)?(.+)$/i.exec(line);
    if(!match)return;
    const chunk=Number(match[1]),text=cleanInline(match[2]);
    if(chunk>0&&text&&!summaries.has(chunk))summaries.set(chunk,text);
  };
  if(inline)parseLine(inline);
  for(let index=headingLine+1;index<endLine;index++){
    const line=lines[index];
    if(/^\s*[-*+]\s+/.test(line)){
      const parts=line.trim().split(/\s+(?=[-*+]\s+(?:\*\*|__)?(?:@chunk\s+|chunk\s+)\d+)/i);
      for(const part of parts)parseLine(part);
    }else parseLine(line);
  }
  const body=[...lines.slice(0,headingLine),...lines.slice(endLine)].join('\n').replace(/\n{3,}/g,'\n\n').trimEnd();
  return {body,summaries};
}

/** A fallback summary drawn from the answer sentence that discusses a chunk. */
export function summarySentenceForChunk(markdown:string,chunk:number):string|undefined {
  const lines=plainLines(markdown);if(!lines.length)return;
  const sentences=lines.flatMap(line=>line.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g)??[line]).map(item=>item.trim()).filter(Boolean);
  const token=new RegExp(`(?:@chunk\\s+${chunk}\\b|\\bchunk\\s+${chunk}\\b)`,'i');
  const found=sentences.filter(item=>token.test(item)).slice(0,2).join(' ');
  return cleanInline((found||sentences[0]||lines[0]).slice(0,320));
}

function plainLines(markdown:string):string[] {
  return markdown
    .replace(/```[\s\S]*?```/g,' ')
    .split(/\r?\n/)
    .filter(line=>!/^\s*#{1,6}[ \t]+/.test(line))
    .map(line=>line.replace(/^\s*[-*+]\s+/,'').trim())
    .filter(Boolean);
}

/** A fallback summary drawn from the answer sentence that discusses a cell. */
export function summarySentenceForCell(markdown:string,cell:number):string|undefined {
  const lines=plainLines(markdown);if(!lines.length)return;
  const sentences=lines.flatMap(line=>line.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g)??[line]).map(item=>item.trim()).filter(Boolean);
  const token=new RegExp(`(?:@cell\\s+${cell}\\b|\\bcell\\s+${cell}\\b)`,'i');
  const found=sentences.filter(item=>token.test(item)).slice(0,2).join(' ');
  return cleanInline((found||sentences[0]||lines[0]).slice(0,320));
}

export function fallbackExplainSummaries(body:string,cells:readonly number[]):Map<number,string> {
  const summaries=new Map<number,string>();
  for(const cell of cells){
    const sentence=summarySentenceForCell(body,cell);
    if(sentence)summaries.set(cell,sentence);
  }
  return summaries;
}

/** Per-cell summary cards with a vertical dot/arrow rail to move between cells. */
export class ExplainCarousel {
  readonly node=document.createElement('section');
  private rail=document.createElement('div');
  private dots=document.createElement('div');
  private slide=document.createElement('div');
  private head=document.createElement('div');
  private label=document.createElement('span');
  private position=document.createElement('span');
  private view=document.createElement('button');
  private summary=document.createElement('p');
  private items:ExplainSummaryItem[]=[];
  private index=0;
  private touchY?:number;
  private touchSummary=false;
  private wheelAt=0;

  private noun:string;
  private viewLabel:string;
  constructor(private onViewCell:(cell:number)=>void,options:{noun?:string;view?:string}={}){
    this.noun=options.noun??'Cell';this.viewLabel=options.view??`View ${this.noun.toLowerCase()}`;
    this.node.className='ft-explain-carousel';this.node.hidden=true;
    this.node.setAttribute('aria-label',`${this.noun} summaries`);
    this.rail.className='ft-explain-rail';
    this.dots.className='ft-explain-dots';this.dots.setAttribute('role','group');this.dots.setAttribute('aria-label',`Choose a ${this.noun.toLowerCase()}`);
    this.rail.append(this.dots);
    this.slide.className='ft-explain-slide';
    this.head.className='ft-explain-slide-head';
    this.label.className='ft-explain-cell';
    this.position.className='ft-meta';
    this.view.type='button';this.view.className='ft-btn quiet ft-explain-view';
    this.summary.className='ft-explain-summary';
    this.view.addEventListener('click',()=>{const item=this.items[this.index];if(item)this.onViewCell(item.cell);});
    const grow=document.createElement('span');grow.className='ft-grow';
    this.head.append(this.label,this.position,grow,this.view);
    this.slide.append(this.head,this.summary);
    // Swipe up/down on the card to switch summaries; a long summary scrolls before changing cells.
    this.node.addEventListener('touchstart',event=>{
      if(event.touches.length!==1)return;
      const target=event.target as HTMLElement|null;
      if(target?.closest('button,a,textarea,input,select,.ft-select-options'))return;
      this.touchY=event.touches[0].clientY;this.touchSummary=!!target?.closest('.ft-explain-summary');
    },{passive:true});
    this.node.addEventListener('touchend',event=>{
      if(this.touchY===undefined||event.changedTouches.length!==1)return;
      const dy=event.changedTouches[0].clientY-this.touchY,onSummary=this.touchSummary;
      this.touchY=undefined;this.touchSummary=false;
      if(Math.abs(dy)<32)return;
      if(onSummary&&this.summary.scrollHeight>this.summary.clientHeight+1){
        const max=this.summary.scrollHeight-this.summary.clientHeight,up=dy<0;
        if(up?this.summary.scrollTop<max-1:this.summary.scrollTop>1)return;
      }
      this.step(dy<0?1:-1);
    },{passive:true});
    this.node.addEventListener('wheel',event=>{
      if(!this.items.length||event.deltaY===0||event.ctrlKey)return;
      const target=event.target as HTMLElement|null;
      if(target?.closest('.ft-explain-summary')&&this.summary.scrollHeight>this.summary.clientHeight+1){
        const max=this.summary.scrollHeight-this.summary.clientHeight,down=event.deltaY>0;
        if(down?this.summary.scrollTop<max-1:this.summary.scrollTop>1)return;
      }
      if(target?.closest('textarea,input,select,.ft-select-options'))return;
      event.preventDefault();
      const now=performance.now();if(now-this.wheelAt<160)return;this.wheelAt=now;
      this.step(event.deltaY>0?1:-1);
    },{passive:false});
    this.node.addEventListener('keydown',event=>{
      if((event.key!=='ArrowUp'&&event.key!=='ArrowDown')||event.altKey||event.ctrlKey||event.metaKey)return;
      if((event.target as HTMLElement|null)?.closest('textarea,input,select'))return;
      event.preventDefault();event.stopPropagation();this.step(event.key==='ArrowDown'?1:-1);
    });
    this.node.append(this.rail,this.slide);
  }

  update(items:readonly ExplainSummaryItem[],preferredCell?:number):void {
    const currentCell=this.items[this.index]?.cell;
    this.items=[...items];
    if(!this.items.length){this.node.hidden=true;return;}
    const kept=currentCell===undefined?-1:this.items.findIndex(item=>item.cell===currentCell);
    const preferred=preferredCell===undefined?-1:this.items.findIndex(item=>item.cell===preferredCell);
    this.index=kept>=0?kept:preferred>=0?preferred:Math.max(0,Math.min(this.index,this.items.length-1));
    this.node.hidden=false;
    this.node.classList.toggle('single',this.items.length<2);
    this.rail.hidden=this.items.length<2;
    this.render();
  }

  /** Move the active dot to a cell that is currently selected in the notebook. */
  selectCell(cell:number):void {
    const at=this.items.findIndex(item=>item.cell===cell);
    if(at<0||at===this.index)return;
    this.index=at;
    this.render();
  }

  private step(direction:number):void {
    if(this.items.length<2)return;
    this.index=(this.index+direction+this.items.length)%this.items.length;
    this.render();
  }
  private render():void {
    const item=this.items[this.index];if(!item)return;
    this.label.textContent=`${this.noun} ${item.cell}`;
    this.position.textContent=`${this.index+1} of ${this.items.length}`;
    const text=document.createElement('span');text.textContent=this.viewLabel;this.view.replaceChildren(text);
    this.view.setAttribute('aria-label',`${this.viewLabel} ${item.cell}`);
    this.summary.textContent=item.text;
    this.dots.hidden=this.items.length<2;
    const controls=this.items.map((entry,index)=>{
      const button=document.createElement('button');button.type='button';button.className='ft-explain-dot';
      button.setAttribute('aria-label',`Show summary for ${this.noun} ${entry.cell}`);
      button.setAttribute('aria-current',String(index===this.index));
      const dot=document.createElement('i');button.append(dot);
      button.addEventListener('click',()=>{this.index=index;this.render();});
      return button;
    });
    applyFisheyeDots(controls,this.index);
    this.dots.replaceChildren(...controls);
  }
}
