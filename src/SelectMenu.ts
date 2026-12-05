import {caretDownIcon,checkIcon} from '@jupyterlab/ui-components';
let sequence=0;
/** Themed single-select UI with a native select retained as the settings model. */
export class SelectMenu {
  readonly node=document.createElement('span');
  readonly button=document.createElement('button');
  private label=document.createElement('span');
  private list=document.createElement('div');
  private observer:MutationObserver;
  private active=0;private opened=false;private disposed=false;private search='';private searched=0;
  constructor(private select:HTMLSelectElement){
    const name=select.getAttribute('aria-label')??'Choose an option';
    this.node.className='ft-select-menu';if(select.classList.contains('ft-mobile-connections'))this.node.classList.add('ft-mobile-select-shell');this.button.type='button';this.button.className='ft-select-trigger';
    this.button.setAttribute('role','combobox');this.button.setAttribute('aria-label',name);this.button.setAttribute('aria-haspopup','listbox');this.button.setAttribute('aria-expanded','false');
    this.list.id=`ft-select-list-${++sequence}`;this.button.id=`ft-select-trigger-${sequence}`;const parentLabel=select.closest('label');if(parentLabel)parentLabel.htmlFor=this.button.id;this.list.className='ft-select-options';this.list.setAttribute('role','listbox');this.list.setAttribute('aria-label',name);this.list.hidden=true;
    this.button.setAttribute('aria-controls',this.list.id);const arrow=caretDownIcon.element({height:'16px',width:'16px'});arrow.classList.add('ft-select-arrow');arrow.setAttribute('aria-hidden','true');this.button.append(this.label,arrow);
    select.replaceWith(this.node);select.hidden=true;select.tabIndex=-1;select.setAttribute('aria-hidden','true');select.removeAttribute('aria-label');this.node.append(select,this.button);
    this.button.addEventListener('click',()=>this.opened?this.close():this.open());
    this.button.addEventListener('keydown',this.keyboard);
    select.addEventListener('change',this.sync);
    this.observer=new MutationObserver(this.sync);this.observer.observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','selected','label']});
    document.addEventListener('pointerdown',this.outside,true);document.addEventListener('keydown',this.menuKeyboard,true);
    window.addEventListener('resize',this.position);window.addEventListener('scroll',this.position,true);window.visualViewport?.addEventListener('resize',this.position);window.visualViewport?.addEventListener('scroll',this.position);
    this.sync();
  }
  private syncLabel():void{
    const full=this.select.selectedOptions[0]?.label??'Choose…';
    const compact=this.select.classList.contains('ft-managed-context-select')&&matchMedia('(max-width:700px),(pointer:coarse)').matches;
    const names:Record<string,string>={off:'Selected',previous:'Previous',surrounding:'Nearby',whole:'Notebook'};
    this.label.textContent=compact?(names[this.select.value]??full):full;
    this.button.disabled=this.select.disabled;this.button.setAttribute('aria-description',`Selected: ${full}`);
    this.node.hidden=this.select.classList.contains('ft-mobile-connections')&&!matchMedia('(max-width:700px)').matches;
  }
  sync=():void=>{if(this.disposed)return;this.syncLabel();if(this.opened){if(this.select.disabled)this.close();else this.paint();}};
  private open():void{if(this.disposed||this.select.disabled)return;this.active=Math.max(0,this.select.selectedIndex);this.opened=true;this.button.setAttribute('aria-expanded','true');(this.select.closest('.jp-Dialog-content')??document.body).append(this.list);this.list.hidden=false;this.paint();this.position();}
  private paint():void{
    this.list.replaceChildren();
    for(const [index,option] of [...this.select.options].entries()){
      const row=document.createElement('div');row.id=`${this.list.id}-${index}`;row.className='ft-select-option';row.setAttribute('role','option');row.setAttribute('aria-selected',String(option.selected));row.setAttribute('aria-disabled',String(option.disabled));row.dataset.active=String(index===this.active);
      const check=checkIcon.element({height:'16px',width:'16px'});check.setAttribute('aria-hidden','true');row.append(check,document.createTextNode(option.label));row.addEventListener('pointerdown',event=>event.preventDefault());row.addEventListener('click',()=>this.choose(index));this.list.append(row);
    }
    this.button.setAttribute('aria-activedescendant',`${this.list.id}-${this.active}`);this.list.children[this.active]?.scrollIntoView({block:'nearest'});
  }
  private choose(index:number):void{if(this.select.options[index]?.disabled)return;this.select.selectedIndex=index;this.select.dispatchEvent(new Event('change',{bubbles:true}));this.sync();this.close();this.button.focus({preventScroll:true});}
  private close():void{this.opened=false;this.list.hidden=true;this.list.remove();this.button.setAttribute('aria-expanded','false');this.button.removeAttribute('aria-activedescendant');}
  private menuKeyboard=(event:KeyboardEvent):void=>{if(this.opened)this.keyboard(event);};
  private keyboard=(event:KeyboardEvent):void=>{
    if(event.defaultPrevented||event.isComposing)return;
    const keys=['ArrowDown','ArrowUp','Home','End','Enter',' ','Escape','Tab'];
    if(!keys.includes(event.key)&&!(this.opened&&event.key.length===1))return;
    if(event.key==='Tab'){this.close();return;}
    if(event.key==='Escape'){if(!this.opened)return;event.preventDefault();event.stopImmediatePropagation();this.close();return;}
    event.preventDefault();event.stopImmediatePropagation();
    if(!this.opened){this.open();if(event.key==='Enter'||event.key===' ')return;}
    else if(event.key==='Enter'||event.key===' '){this.choose(this.active);return;}
    const count=this.select.options.length;if(!count)return;
    if(event.key==='Home')this.active=0;else if(event.key==='End')this.active=count-1;
    else if(event.key==='ArrowDown'||event.key==='ArrowUp'){const direction=event.key==='ArrowDown'?1:-1;for(let n=0;n<count;n++){this.active=(this.active+direction+count)%count;if(!this.select.options[this.active].disabled)break;}}
    else {const now=Date.now();this.search=now-this.searched<700?this.search+event.key:event.key;this.searched=now;const found=[...this.select.options].findIndex(o=>!o.disabled&&o.label.toLowerCase().startsWith(this.search.toLowerCase()));if(found>=0)this.active=found;}
    this.paint();
  };
  private outside=(event:PointerEvent):void=>{if(this.opened&&!this.node.contains(event.target as Node)&&!this.list.contains(event.target as Node))this.close();};
  private position=():void=>{
    this.syncLabel();if(!this.opened)return;
    const viewport=window.visualViewport,vw=viewport?.width??innerWidth,vh=viewport?.height??innerHeight,x=viewport?.offsetLeft??0,y=viewport?.offsetTop??0;
    const r=this.button.getBoundingClientRect();
    const host=vw<=700?this.button.closest('.ft-ask-window,.jp-Dialog-content')?.getBoundingClientRect():undefined;
    const left=Math.max(x+8,host?.left??x),right=Math.min(x+vw-8,host?.right??x+vw);
    const width=Math.min(Math.max(r.width,240),right-left);
    this.list.style.width=`${width}px`;this.list.style.left=`${Math.max(left,Math.min(r.left,right-width))}px`;
    const height=Math.min(320,vh-24,this.list.scrollHeight+10),below=y+vh-r.bottom,above=r.top-y;
    const upwards=below<height+8&&above>below,maxHeight=Math.max(44,Math.min(320,(upwards?above:below)-16));
    this.list.style.maxHeight=`${maxHeight}px`;this.list.style.top=`${upwards?Math.max(y+8,r.top-Math.min(height,maxHeight)-6):r.bottom+6}px`;this.button.dataset.placement=upwards?'above':'below';
  };
  dispose():void{this.disposed=true;this.observer.disconnect();this.select.removeEventListener('change',this.sync);this.close();document.removeEventListener('pointerdown',this.outside,true);document.removeEventListener('keydown',this.menuKeyboard,true);window.removeEventListener('resize',this.position);window.removeEventListener('scroll',this.position,true);window.visualViewport?.removeEventListener('resize',this.position);window.visualViewport?.removeEventListener('scroll',this.position);}
}
