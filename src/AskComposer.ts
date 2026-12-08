import {infoIcon} from '@jupyterlab/ui-components';

/** The same composer and keyboard navigation for notebook and file selections. */
export class AskComposer {
  readonly main=document.createElement('div');
  readonly tabs=document.createElement('div');
  readonly ask=document.createElement('button');
  readonly explain=document.createElement('button');
  readonly prompt=document.createElement('textarea');
  readonly controls=document.createElement('div');
  readonly generate=document.createElement('button');

  readonly header=document.createElement('div');
  readonly frame=document.createElement('div');
  private input=document.createElement('div');
  private footerHome=document.createComment('Task footer');

  /** Move the existing controls, preserving their state when the viewport changes. */
  desktop(footer:HTMLElement,mark:HTMLElement,scope:HTMLElement,tools:HTMLElement[]):void{
    this.header.className='ft-composer-header';
    this.header.replaceChildren(mark,this.tabs,scope,...tools);
    this.frame.className='ft-composer-frame';
    footer.before(this.footerHome);
    this.frame.append(this.input,footer);this.main.replaceChildren(this.header,this.frame);
    this.main.classList.add('ft-composer-desktop');
  }

  compact(footer:HTMLElement):void{
    this.footerHome.replaceWith(footer);
    this.controls.append(this.generate);
    this.main.replaceChildren(this.tabs,this.input,this.controls);
    this.main.classList.remove('ft-composer-desktop');
  }

  constructor(){
    this.main.className='ft-managed-main';
    this.tabs.className='ft-managed-tabs';
    this.tabs.setAttribute('role','tablist');
    this.tabs.setAttribute('aria-label','Ask or Explain');
    const spark=document.createElementNS('http://www.w3.org/2000/svg','svg');
    spark.setAttribute('viewBox','0 0 16 16');
    spark.setAttribute('aria-hidden','true');
    spark.innerHTML='<path d="M8 1.8 9.4 6 13.6 7.4 9.4 8.8 8 13 6.6 8.8 2.4 7.4 6.6 6Z" fill="currentColor"/>';
    const info=infoIcon.element({height:'12px',width:'12px'});
    spark.classList.add('ft-managed-tab-icon');info.classList.add('ft-managed-tab-icon');
    this.ask.append(spark,'Ask');this.explain.append(info,'Explain');
    for(const button of [this.ask,this.explain]){
      button.type='button';button.className='ft-managed-tab';button.setAttribute('role','tab');
      this.tabs.append(button);
    }
    this.tabs.addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      const next=event.key==='Home'?this.ask:event.key==='End'?this.explain:document.activeElement===this.ask?this.explain:this.ask;
      event.preventDefault();next.click();next.focus();
    });
    const input=this.input;input.className='ft-managed-input';
    this.prompt.className='ft-managed-prompt';this.prompt.rows=3;
    input.append(this.prompt);
    this.controls.className='ft-managed-composer-controls';
    this.generate.type='button';this.generate.className='ft-managed-generate';
    this.controls.append(this.generate);this.main.append(this.tabs,input,this.controls);
    this.select('edit');
  }

  select(mode:'edit'|'explain'){
    for(const tab of [this.ask,this.explain]){
      const selected=tab===(mode==='edit'?this.ask:this.explain);
      tab.setAttribute('aria-selected',String(selected));
      tab.tabIndex=selected?0:-1;tab.classList.toggle('on',selected);
    }
  }
}
