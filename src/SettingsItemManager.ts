import {addIcon} from '@jupyterlab/ui-components';

function node<K extends keyof HTMLElementTagNameMap>(tag:K,css='',text=''){
  const result=document.createElement(tag);result.className=css;result.textContent=text;return result;
}

export function settingsItemManager(noun:string,title:string,custom:()=>void){
  const root=node('div','ft-item-manager');

  const rail=node('section','ft-item-rail'),heading=node('strong','',title);
  const list=node('div','ft-connection-list');list.setAttribute('aria-label',title);list.setAttribute('role','group');
  const editor=node('section','ft-item-editor'),picker=node('section','ft-item-picker');
  const add=node('button','ft-guidance-add'),blank=node('button','ft-guidance-add','New custom '+noun);
  add.type=blank.type='button';add.append(addIcon.element({width:'14px',height:'14px'}),'Add '+noun);
  picker.append(blank,node('strong','','Predefined '+(noun==='skill'?'skills':'rules')));
  rail.append(heading,list,add);root.append(rail,editor,picker);
  let selected:HTMLElement|undefined;
  const back=node('button','ft-guidance-add','Back to saved skills');back.type='button';
  if(noun==='skill'){picker.append(back);back.onclick=()=>{if(selected){choose(selected);add.focus();}};}
  function choose(panel:HTMLElement){
    add.hidden=false;
    selected=panel;picker.hidden=true;editor.hidden=false;add.setAttribute('aria-expanded','false');
    for(const child of Array.from(editor.children)) (child as HTMLElement).hidden=child!==panel;
    const index=Array.from(editor.children).indexOf(panel);
    Array.from(list.querySelectorAll('.ft-connection-item')).forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
  }
  function showPicker(){
    add.hidden=noun==='skill';back.hidden=!selected;
    editor.hidden=true;picker.hidden=false;add.setAttribute('aria-expanded','true');
    for(const button of Array.from(list.querySelectorAll('.ft-connection-item')))button.setAttribute('aria-pressed','false');
  }
  add.onclick=()=>{if(!picker.hidden&&selected)choose(selected);else {showPicker();blank.focus();}};
  blank.onclick=custom;showPicker();
  function attach(panel:HTMLElement){
    const button=node('button','ft-connection-item');button.type='button';
    const card=node('div','ft-saved-item');card.append(button);
    const label=node('strong'),meta=node('small');button.append(label,meta);list.append(card);
    editor.append(panel);panel.hidden=true;button.onclick=()=>{choose(panel);};
    if(!selected)choose(panel);
    return {
      card,select:()=>choose(panel),
      update(name:string,detail=''){label.textContent=name;meta.textContent=detail;meta.hidden=!detail;button.setAttribute('aria-label','Edit '+noun+' '+name);},
      remove(){
        const neighbor=(card.nextElementSibling??card.previousElementSibling)?.querySelector('button');
        card.remove();panel.remove();
        if(selected===panel){selected=undefined;if(neighbor){(neighbor as HTMLButtonElement).click();(neighbor as HTMLButtonElement).focus();}else{showPicker();blank.focus();}}
      }
    };
  }
  return {root,picker,blank,attach};
}
