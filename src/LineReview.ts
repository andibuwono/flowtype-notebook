import type {DiffLine} from './diff';

/** Line changes with optional highlighting. Repeated updates touch only the rows that differ, so
 * a change can grow line by line and finish without being drawn again. */
export class LineReview {
  readonly node=document.createElement('div');
  private keys:string[]=[];
  constructor(){this.node.className='ft-managed-diff';}
  update(lines:readonly DiffLine[],oldLines?:readonly HTMLElement[],newLines?:readonly HTMLElement[],writing=-1):void {
    let before=0,after=0;
    const rows=lines.map((line,index)=>{
      // Text may be ahead of the highlighting, or a line may not be reached yet: only use an exact match.
      const code=[line.kind==='remove'?undefined:newLines?.[after],line.kind==='add'?undefined:oldLines?.[before]].find(item=>item?.textContent===line.text);
      if(line.kind!=='add')before++;
      if(line.kind!=='remove')after++;
      return {line,code,writing:index===writing,key:[line.kind,index===writing,code?.innerHTML??'',line.text].join('\0')};
    });
    let from=0,tail=0;
    while(from<rows.length&&from<this.keys.length&&rows[from].key===this.keys[from])from++;
    while(tail<rows.length-from&&tail<this.keys.length-from&&rows[rows.length-1-tail].key===this.keys[this.keys.length-1-tail])tail++;
    const end=this.node.children[this.keys.length-tail]??null;
    for(let index=this.keys.length-tail-1;index>=from;index--)this.node.children[index].remove();
    for(const {line,code,writing} of rows.slice(from,rows.length-tail)){
      const row=document.createElement('div'),sign=document.createElement('span'),text=document.createElement('span');
      row.className='ft-managed-row ft-managed-'+line.kind+(writing?' ft-writing':'');
      sign.className='ft-managed-sign';text.className='ft-managed-code';
      sign.textContent=line.kind==='add'?'+':line.kind==='remove'?'−':' ';
      if(code)text.append(...Array.from(code.cloneNode(true).childNodes));else text.textContent=line.text;
      row.append(sign,text);this.node.insertBefore(row,end);
    }
    this.keys=rows.map(row=>row.key);
  }
}

/** A finished change for history and file review. */
export function changeList(lines:readonly DiffLine[]):HTMLElement {
  const node=document.createElement('div');node.className='ft-diff';
  for(const line of lines){
    const row=document.createElement('div');row.textContent=line.text||' ';
    row.className=line.kind==='add'?'add':line.kind==='remove'?'del':'';row.dataset.s=line.kind==='add'?'+':line.kind==='remove'?'−':' ';node.append(row);
  }
  return node;
}
