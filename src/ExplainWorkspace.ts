/** The notebook supplies the source. This view holds the answer and its reading position. */
export class ExplainWorkspace {
 readonly node=document.createElement('section');
 private savedTop=0;
 constructor(readonly answer:HTMLElement){
  this.node.className='ft-explain-workspace ft-answer-only';
  this.node.setAttribute('aria-label','Notebook explanation');
  this.node.append(answer);
 }
 position():number{return this.answer.querySelector('.ft-managed-md')?.scrollTop??0;}
 restore(top:number):void{
  const text=this.answer.querySelector('.ft-managed-md');
  if(text)text.scrollTop=top;
 }
 detach():void{this.savedTop=this.position();this.node.remove();}
 attach(after:HTMLElement):void{after.after(this.node);this.restore(this.savedTop);}
 dispose():void{this.node.remove();}
}
