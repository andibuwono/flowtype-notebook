import {icon} from './icons/icons';

export type StripState=''|'waiting'|'writing'|'ready'|'applied'|'discarded'|'unchanged';
export interface StripCell {id:string;label:string;state:StripState;added?:number;removed?:number;note?:string}
const WORDS:Record<StripState,string>={'':'',waiting:'Waiting',writing:'Writing',ready:'',applied:'Applied',discarded:'Discarded',unchanged:'No change'};

/** Added and removed lines, spoken as words and shown as numbers. */
export function counts(added=0,removed=0):HTMLElement {
  const node=document.createElement('span');node.className='ft-counts';
  for(const [value,sign,className] of [[added,'+','plus'],[removed,'−','minus']] as const)if(value){
    const part=document.createElement('span');part.className=className;part.textContent=sign+value;
    if(node.childNodes.length)node.append(' ');node.append(part);
  }
  return node;
}


/** Line-count badge with the same add/remove icons as the review preview. */
export function diffstat(added=0,removed=0):HTMLElement {
  const node=document.createElement('span');node.className='ft-diffstat diffstat';
  const labels:string[]=[];
  if(added){const part=document.createElement('span');part.className='stat-add';part.append(icon('linesAdded'),String(added));node.append(part);labels.push(`${added} line${added===1?'':'s'} added`);}
  if(removed){const part=document.createElement('span');part.className='stat-rem';part.append(icon('linesRemoved'),String(removed));node.append(part);labels.push(`${removed} line${removed===1?'':'s'} removed`);}
  node.setAttribute('aria-label',labels.length?labels.join(', '):'No line changes');
  return node;
}

/** One button for each cell in the task. It shows progress and takes you to the cell. */
export class CellStrip {
  readonly node=document.createElement('div');
  private buttons=new Map<string,HTMLButtonElement>();
  private signature='';
  constructor(private jump:(id:string)=>void){
    this.node.className='ft-strip';this.node.setAttribute('role','group');this.node.setAttribute('aria-label','Cells in this task');
  }
  update(cells:readonly StripCell[]):void{
    this.node.hidden=!cells.length;
    const signature=JSON.stringify(cells);if(signature===this.signature)return;this.signature=signature;
    for(const [id,button] of this.buttons)if(!cells.some(cell=>cell.id===id)){button.remove();this.buttons.delete(id);}
    cells.forEach((cell,index)=>{
      let button=this.buttons.get(cell.id);
      if(!button){button=document.createElement('button');button.type='button';button.className='ft-strip-cell';button.onclick=()=>this.jump(cell.id);this.buttons.set(cell.id,button);}
      button.dataset.state=cell.state;button.title='Go to '+cell.label;
      const parts:(Node|string)[]=[];
      if(cell.state==='writing'){const dot=document.createElement('span');dot.className='ft-dot busy';parts.push(dot);}
      else if(cell.state==='ready'||cell.state==='applied')parts.push(icon('accept'));
      const text=document.createElement('span');text.textContent=cell.label;parts.push(text);
      const note=cell.note||WORDS[cell.state];
      if(note){const span=document.createElement('span');span.textContent=note;parts.push(span);}
      else if(cell.state==='ready'&&(cell.added||cell.removed))parts.push(counts(cell.added,cell.removed));
      button.replaceChildren(...parts);
      if(this.node.children[index]!==button)this.node.insertBefore(button,this.node.children[index]??null);
    });
  }
}
