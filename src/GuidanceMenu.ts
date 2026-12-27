import {isCompact} from './Compact';
import {icon} from './icons/icons';
import type {Guidance} from './Guidance';

/** Per-task selection. Undefined asks the engine to discover a relevant skill. */
export class GuidanceMenu {
  readonly node=document.createElement('span');
  readonly button=document.createElement('button');
  private panel=document.createElement('div');
  private label=document.createElement('span');
  private manual?:Set<string>;
  private guidance:Guidance={preferences:'',skills:[]};
  private auto=document.createElement('input');
  private options=document.createElement('div');
  private note=document.createElement('p');

  get selected():string[]|undefined {return this.manual && [...this.manual];}

  constructor(){
    this.node.className='ft-skill-menu';
    this.button.type='button';this.button.className='ft-chip';this.button.append(icon('guidance'),this.label,icon('expand'));
    this.panel.className='ft ft-popup ft-skill-popup';this.panel.popover='auto';
    this.panel.setAttribute('role','group');this.panel.setAttribute('aria-label','Task guidance');
    this.button.popoverTargetElement=this.panel;
    this.options.className='ft-skill-choices';
    this.options.setAttribute('role','group');this.options.setAttribute('aria-label','Skills');
    this.auto.type='checkbox';
    const autoLabel=document.createElement('label');autoLabel.className='ft-choice';autoLabel.append(this.auto,'Choose skills for me');
    this.auto.onchange=()=>{this.manual=this.auto.checked?undefined:new Set();this.sync();};
    this.panel.append(autoLabel,this.options,this.note);this.node.append(this.button,this.panel);
    this.panel.addEventListener('toggle',()=>{if(this.panel.matches(':popover-open'))this.position();});
    this.panel.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();this.panel.hidePopover();this.button.focus();}
    });
    this.position=this.position.bind(this);
    window.addEventListener('resize',this.position);
    window.addEventListener('scroll',this.position,true);
    window.visualViewport?.addEventListener('resize',this.position);
    window.visualViewport?.addEventListener('scroll',this.position);
    this.update(this.guidance);
  }

  update(guidance:Guidance):void {
    this.guidance=guidance;
    const names=guidance.skills.map(s=>s.name);
    for(const name of this.manual??[])if(!names.includes(name))this.manual!.delete(name);
    this.options.replaceChildren();
    for(const name of names){
      const input=document.createElement('input');input.type='checkbox';input.value=name;
      const label=document.createElement('label');label.className='ft-choice';label.append(input,name);this.options.append(label);
      input.onchange=()=>{
        if(!this.manual)return;
        if(input.checked)this.manual.add(name);else this.manual.delete(name);
        this.sync();
      };
    }
    this.note.textContent=guidance.preferences||(!names.length?'No skills yet. Add them in Settings.':'');
    this.note.hidden=!this.note.textContent;
    this.sync();
  }

  private sync():void{
    this.auto.checked=!this.manual;
    const count=this.manual?.size;this.label.textContent=count===undefined?'Guidance · Auto':count?`Guidance · ${count} ${count===1?'skill':'skills'}`:'Guidance · No skills';
    this.button.title=count===undefined?'Skills are chosen to fit your request':'Skills used for this request';
    this.options.querySelectorAll('input').forEach(input=>{
      input.disabled=this.auto.checked;
      input.checked=this.manual?.has(input.value)??false;
    });
  }

  private position():void{
    if(!this.panel.matches(':popover-open'))return;
    const trigger=this.button.getBoundingClientRect();
    const viewport=window.visualViewport;
    const left=(viewport?.offsetLeft??0)+6,top=(viewport?.offsetTop??0)+6;
    const right=left+(viewport?.width??innerWidth)-12,bottom=top+(viewport?.height??innerHeight)-12;
    if(isCompact()){
      this.panel.style.width=Math.min(Math.max(trigger.width,260),right-left)+'px';
    }else this.panel.style.removeProperty('width');
    const below=bottom-trigger.bottom-4,above=trigger.top-top-4;
    const needed=Math.min(this.panel.scrollHeight+2,320);
    const upwards=below<needed&&above>below;
    this.panel.style.maxHeight=Math.max(0,Math.min(320,upwards?above:below))+'px';
    this.panel.style.left=Math.max(left,Math.min(trigger.left,right-this.panel.offsetWidth))+'px';
    this.panel.style.top=Math.max(top,upwards?trigger.top-this.panel.offsetHeight-4:trigger.bottom+4)+'px';
  }

  dispose():void{
    window.removeEventListener('resize',this.position);
    window.removeEventListener('scroll',this.position,true);
    window.visualViewport?.removeEventListener('resize',this.position);
    window.visualViewport?.removeEventListener('scroll',this.position);
    this.panel.remove();
  }
}
