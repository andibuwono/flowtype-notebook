import {element} from './dom';
import {button,setButton} from './icons/icons';

/** Saved items as rows. "Edit" opens the item under its own row; only one is open at a time. */
export class LineList {
  readonly node=element('div','','ft-lines');
  private lines=new Set<Line>();
  add(editor:HTMLElement,control?:HTMLElement):Line {
    const line=new Line(editor,control,()=>{for(const other of this.lines)if(other!==line)other.close();},()=>this.lines.delete(line));
    this.lines.add(line);this.node.append(line.row,line.editor);return line;
  }
}
export class Line {
  readonly row=element('div','','ft-line');
  readonly editor=element('div','','ft-line-editor');
  private name=element('b');private detail=element('span','','ft-meta');private meta=element('span','','ft-meta ft-line-meta');
  private edit=button('Edit','quiet');
  constructor(content:HTMLElement,control:HTMLElement|undefined,private opening:()=>void,private removed:()=>void){
    const text=element('div');text.append(this.name,this.detail);this.row.append(text,this.meta);if(control)this.row.append(control);this.row.append(this.edit);
    this.editor.append(content);this.close();
    this.edit.onclick=()=>{if(this.editor.hidden)this.open();else this.close();};
  }
  get isOpen():boolean{return !this.editor.hidden;}
  update(name:string,detail='',meta=''):void {
    this.name.textContent=name;this.detail.textContent=detail;this.meta.textContent=meta;this.edit.dataset.name=name;this.label();
  }
  private label():void {
    const open=this.isOpen;setButton(this.edit,open?'Close':'Edit');
    this.edit.setAttribute('aria-label',`${open?'Close':'Edit'} ${this.edit.dataset.name??''}`);
    this.edit.setAttribute('aria-expanded',String(open));this.row.dataset.open=String(open);
  }
  open():void{this.opening();this.editor.hidden=false;this.label();this.editor.querySelector<HTMLElement>('input:not([readonly]),textarea')?.focus();}
  close():void{this.editor.hidden=true;this.label();}
  remove():void{
    const near=this.editor.nextElementSibling??this.row.previousElementSibling?.previousElementSibling;
    this.row.remove();this.editor.remove();this.removed();near?.querySelector<HTMLElement>('button')?.focus();
  }
}
