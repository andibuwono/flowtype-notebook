import type {NewCell} from './CellOperations';
import {counts} from './CellStrip';
import {appendCodeLines,type PreviewHighlighter} from './CodePreview';
import {lineCounts,lineDiff,streamDiff,type DiffLine} from './diff';
import {LineReview} from './LineReview';
import type {Target} from './notebookEdits';

/** `source` is the whole cell after the change, or everything written so far while `writing`. */
export interface Change {source?:string;writing?:boolean;delete?:boolean;before?:readonly NewCell[];after?:readonly NewCell[]}
const HIGHLIGHT_LIMIT=20_000;

/** One cell's change, shown where its code is. Streaming and the finished review share this view. */
export class ChangeView {
  readonly node=document.createElement('section');
  readonly head=document.createElement('div');
  added=0;removed=0;
  private title=document.createElement('b');
  private counts=counts();
  private review=new LineReview();
  private sections:{node:HTMLElement;title:HTMLElement;code:HTMLElement}[]=[];
  private oldLines?:HTMLElement[];
  constructor(private target:Target,private highlighter?:PreviewHighlighter){
    this.node.className='ft ft-managed-result ft-cell-proposal';this.head.className='ft-managed-result-head';
    this.head.append(this.title,this.counts);this.node.append(this.head,this.review.node);
  }
  /** Highlighting finishes before anything on screen changes. */
  async update(change:Change,valid:()=>boolean):Promise<void>{
    const {target}=this,name=`Cell ${target.index+1}`,inserted=[...(change.before??[]).map(cell=>({cell,where:'before'})),...(change.after??[]).map(cell=>({cell,where:'after'}))];
    const only=!change.delete&&!!inserted.length&&(change.source===undefined||change.source===target.source);
    let rows:DiffLine[]=[],writing=-1;
    if(change.delete)rows=target.source.split('\n').map(text=>({kind:'remove',text}));
    else if(!only&&change.writing)({rows,writing}=streamDiff(target.source,change.source??''));
    else if(!only)rows=lineDiff(target.source,change.source??target.source);
    const lines=async(source:string,type=target.type)=>this.highlighter&&source.length<=HIGHLIGHT_LIMIT||!change.writing?this.highlighter?.lines(source,{...target,type}):undefined;
    if(rows.length)this.oldLines??=await lines(target.source);
    const newLines=rows.length&&!change.delete?await lines(change.source??''):undefined;
    const code=await Promise.all(inserted.map(({cell})=>lines(cell.source,cell.type)));
    if(!valid())return;
    this.title.textContent=change.delete?`Delete ${name}`:only?name:target.selected!==target.source?`${name}, selected text`:name;
    ({added:this.added,removed:this.removed}=lineCounts(rows));
    if(!change.writing){const next=counts(this.added,this.removed);this.counts.replaceWith(next);this.counts=next;}
    this.review.node.hidden=only;this.review.update(rows,this.oldLines,newLines,writing);
    this.node.toggleAttribute('data-insertion-only',only);
    this.node.toggleAttribute('data-before-anchor',only&&!!change.before?.length&&!change.after?.length);
    this.node.toggleAttribute('data-structural',!!change.delete||!!inserted.length);
    this.node.toggleAttribute('data-delete',!!change.delete);
    this.node.toggleAttribute('data-streaming',!!change.writing);this.node.setAttribute('aria-busy',String(!!change.writing));
    inserted.forEach(({cell,where},index)=>{
      let section=this.sections[index];
      if(!section){
        section={node:document.createElement('section'),title:document.createElement('b'),code:document.createElement('pre')};
        section.node.className='ft-cell-operation ft-cell-operation-insert';section.code.className='ft-managed-stream-code';
        section.node.append(section.title,section.code);this.sections.push(section);this.node.append(section.node);
      }
      section.title.textContent=`New ${cell.type} cell ${where} ${name}`;
      const highlighted=code[index];if(highlighted)appendCodeLines(section.code,highlighted);else section.code.textContent=cell.source;
    });
    for(const section of this.sections.splice(inserted.length))section.node.remove();
  }
  insertion(index:number):{node:HTMLElement;code:HTMLElement}|undefined{return this.sections[index];}
  get diff():HTMLElement{return this.review.node;}
}
