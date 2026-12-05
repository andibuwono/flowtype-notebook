import {caretDownIcon,checkIcon} from '@jupyterlab/ui-components';
let sequence=0;
/** Explicit catalog browsing and manual model IDs share one accessible field. */
export class ModelPicker {
 private models:string[]=[];private filtered:string[]=[];private active=-1;private opened=false;private disposed=false;private choosing=false;
 readonly node=document.createElement('span');
 private button=document.createElement('button');private list=document.createElement('div');
 constructor(private input:HTMLInputElement){
  this.node.className='ft-model-control';this.button.type='button';this.button.className='ft-model-browse';this.button.setAttribute('aria-label','Browse loaded models');this.button.setAttribute('aria-haspopup','listbox');
  const icon=caretDownIcon.element({height:'16px',width:'16px'});icon.setAttribute('aria-hidden','true');this.button.append(icon);
  this.list.id=`ft-model-options-${++sequence}`;this.list.className='ft-model-options';this.list.setAttribute('role','listbox');this.list.setAttribute('aria-label','Available models');this.list.hidden=true;
  input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls',this.list.id);input.setAttribute('aria-expanded','false');input.setAttribute('aria-haspopup','listbox');
  input.replaceWith(this.node);this.node.append(input,this.button);
  this.button.addEventListener('click',()=>{if(this.opened)this.close();else{input.focus({preventScroll:true});this.openAll();}});
  input.addEventListener('focus',()=>{if(this.models.length&&!this.choosing)this.openAll();});
  input.addEventListener('input',()=>{if(!this.choosing)this.show(input.value);});
  input.addEventListener('blur',()=>queueMicrotask(()=>{if(!this.disposed&&!this.node.contains(document.activeElement)&&!this.list.contains(document.activeElement))this.close();}));
  document.addEventListener('keydown',this.keyboard,true);document.addEventListener('pointerdown',this.outside,true);window.addEventListener('resize',this.position);window.addEventListener('scroll',this.position,true);
 }
 setModels(models:readonly string[]):void{this.models=[...new Set(models)];this.close();this.list.replaceChildren();this.filtered=[];this.active=-1;}
 openAll():void{this.show('');}
 private show(query:string):void{
  if(this.disposed||!this.input.isConnected)return;
  const host=this.input.closest('.jp-Dialog-content')??this.node;host.append(this.list);
  this.filtered=this.models.filter(id=>id.toLowerCase().includes(query.trim().toLowerCase()));this.active=query?-1:this.filtered.indexOf(this.input.value);
  const fragment=document.createDocumentFragment();
  for(const [index,id] of this.filtered.entries()){
   const option=document.createElement('div');option.className='ft-model-option';option.id=`${this.list.id}-${index}`;option.setAttribute('role','option');option.textContent=id;option.title=id;
   if(id===this.input.value){const selected=checkIcon.element({height:'13px',width:'13px'});selected.setAttribute('aria-hidden','true');option.prepend(selected);}
   option.addEventListener('pointerdown',event=>event.preventDefault());option.addEventListener('click',()=>this.choose(id));fragment.append(option);
  }
  if(!this.filtered.length){const empty=document.createElement('div');empty.className='ft-model-empty';empty.setAttribute('role','status');empty.textContent=this.models.length?'No matching models. A custom ID is still allowed.':'No models available. Load models or enter an ID manually.';fragment.append(empty);}
  this.list.replaceChildren(fragment);this.opened=true;this.list.hidden=false;this.input.setAttribute('aria-expanded','true');this.button.setAttribute('aria-expanded','true');this.list.scrollTop=0;this.position();this.highlight();
 }
 // Capture before JupyterLab Dialog's key handler, which otherwise submits or
 // closes the dialog before an editable combobox can handle Enter/Escape.
 private keyboard=(event:KeyboardEvent)=>{
  if(event.target!==this.input||this.disposed)return;
   if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    event.preventDefault();event.stopPropagation();if(!this.opened)this.openAll();
    this.active=this.filtered.length?(this.active<0?(event.key==='ArrowDown'?0:this.filtered.length-1):(this.active+(event.key==='ArrowDown'?1:-1)+this.filtered.length)%this.filtered.length):-1;this.highlight();
   }else if(this.opened&&event.key==='Enter'){event.preventDefault();event.stopPropagation();if(this.active>=0)this.choose(this.filtered[this.active]);else this.close();}
   else if(this.opened&&event.key==='Escape'){event.preventDefault();event.stopPropagation();this.close();}
   else if(event.key==='Tab')this.close();
 };
 private highlight(scroll=true):void{
  this.list.querySelectorAll<HTMLElement>('[role=option]').forEach((option,index)=>{option.setAttribute('aria-selected',String(index===this.active));option.classList.toggle('ft-model-option-active',index===this.active);});
  if(this.active<0){this.input.removeAttribute('aria-activedescendant');return;}
  const id=`${this.list.id}-${this.active}`;this.input.setAttribute('aria-activedescendant',id);if(scroll)document.getElementById(id)?.scrollIntoView({block:'nearest'});
 }
 private choose(id:string):void{
  this.choosing=true;this.input.value=id;this.input.dispatchEvent(new Event('input',{bubbles:true}));this.close();this.input.focus({preventScroll:true});this.choosing=false;
 }
 private outside=(event:PointerEvent)=>{const target=event.target as Node;if(!this.node.contains(target)&&!this.list.contains(target))this.close();};
 private position=()=>{
  if(!this.opened||this.disposed)return;const rect=this.node.getBoundingClientRect(),panel=this.input.closest('.ft-settings-panel')?.getBoundingClientRect();if(rect.bottom<0||rect.top>innerHeight||(panel&&(rect.bottom<=panel.top||rect.top>=panel.bottom))){this.close();return;}
  const below=innerHeight-rect.bottom-12,above=rect.top-12,down=below>=Math.min(240,above),height=Math.max(48,Math.min(260,down?below:above));
  this.list.style.width=`${Math.min(rect.width,innerWidth-16)}px`;this.list.style.maxHeight=`${height}px`;this.list.style.left=`${Math.max(8,Math.min(rect.left,innerWidth-rect.width-8))}px`;
  this.list.style.top=`${down?rect.bottom+4:Math.max(8,rect.top-this.list.getBoundingClientRect().height-4)}px`;
 };
 close():void{this.opened=false;this.list.hidden=true;this.input.setAttribute('aria-expanded','false');this.button.setAttribute('aria-expanded','false');this.input.removeAttribute('aria-activedescendant');}
 dispose():void{this.disposed=true;this.close();this.list.remove();document.removeEventListener('keydown',this.keyboard,true);document.removeEventListener('pointerdown',this.outside,true);window.removeEventListener('resize',this.position);window.removeEventListener('scroll',this.position,true);}
}
