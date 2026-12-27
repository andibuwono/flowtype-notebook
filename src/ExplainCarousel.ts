import {icon,iconButton} from './icons/icons';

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
  private prev=iconButton('Previous cell summary','expand');
  private next=iconButton('Next cell summary','expand');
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

  constructor(private onViewCell:(cell:number)=>void){
    this.node.className='ft-explain-carousel';this.node.hidden=true;
    this.node.setAttribute('aria-label','Cell summaries');
    this.rail.className='ft-explain-rail';
    this.prev.classList.add('ft-explain-prev');this.next.classList.add('ft-explain-next');
    this.dots.className='ft-explain-dots';this.dots.setAttribute('role','group');this.dots.setAttribute('aria-label','Choose a cell');
    this.prev.addEventListener('click',()=>this.step(-1));
    this.next.addEventListener('click',()=>this.step(1));
    this.rail.append(this.prev,this.dots,this.next);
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
    this.slide.addEventListener('touchstart',event=>{if(event.touches.length===1)this.touchY=event.touches[0].clientY;},{passive:true});
    this.slide.addEventListener('touchend',event=>{
      if(this.touchY===undefined||event.changedTouches.length!==1)return;
      const dy=event.changedTouches[0].clientY-this.touchY;this.touchY=undefined;
      if(Math.abs(dy)<32)return;
      event.stopPropagation();this.step(dy<0?1:-1);
    },{passive:true});
    this.node.append(this.rail,this.slide);
  }

  update(items:readonly ExplainSummaryItem[]):void {
    const currentCell=this.items[this.index]?.cell;
    this.items=[...items];
    if(!this.items.length){this.node.hidden=true;return;}
    const kept=currentCell===undefined?-1:this.items.findIndex(item=>item.cell===currentCell);
    this.index=kept>=0?kept:Math.max(0,Math.min(this.index,this.items.length-1));
    this.node.hidden=false;
    this.node.classList.toggle('single',this.items.length<2);
    this.rail.hidden=this.items.length<2;
    this.render();
  }

  private step(direction:number):void {
    if(this.items.length<2)return;
    this.index=(this.index+direction+this.items.length)%this.items.length;
    this.render();
  }
  private render():void {
    const item=this.items[this.index];if(!item)return;
    this.label.textContent=`Cell ${item.cell}`;
    this.position.textContent=`${this.index+1} of ${this.items.length}`;
    const text=document.createElement('span');text.textContent='View cell';this.view.replaceChildren(icon('jump'),text);
    this.view.setAttribute('aria-label',`View Cell ${item.cell} in the notebook`);
    this.summary.textContent=item.text;
    this.prev.disabled=this.next.disabled=this.items.length<2;
    this.dots.hidden=this.items.length<2;
    this.dots.replaceChildren(...this.items.map((entry,index)=>{
      const button=document.createElement('button');button.type='button';button.className='ft-explain-dot';
      button.setAttribute('aria-label',`Show summary for Cell ${entry.cell}`);
      button.setAttribute('aria-current',String(index===this.index));
      const dot=document.createElement('i');button.append(dot);
      button.addEventListener('click',()=>{this.index=index;this.render();});
      return button;
    }));
  }
}
