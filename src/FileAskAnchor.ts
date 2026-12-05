import {Compartment,StateEffect,StateField} from '@codemirror/state';
import {Decoration,EditorView,WidgetType} from '@codemirror/view';

const slots=new WeakMap<EditorView,Compartment>();

class AskBlock extends WidgetType {
  constructor(private card:HTMLElement){super();}
  toDOM(){return this.card;}
}

/** Keep the source in CodeMirror and mount the review between real document lines. */
export function mountFileAsk(view:EditorView,from:number,to:number,card:HTMLElement){
  const doc=view.state.doc;
  const last=doc.lineAt(to);
  const decorations=[Decoration.widget({widget:new AskBlock(card),block:true,side:1}).range(last.to)];
  if(from<to)decorations.push(Decoration.mark({class:'ft-file-target'}).range(from,to));
  else decorations.push(Decoration.line({class:'ft-file-target'}).range(last.from));
  const field=StateField.define({
    create:()=>Decoration.set(decorations,true),
    update:(value,tr)=>value.map(tr.changes),
    provide:field=>EditorView.decorations.from(field)
  });
  const slot=slots.get(view)??new Compartment();
  slots.set(view,slot);
  view.dispatch({effects:[
    slot.get(view.state)===undefined?StateEffect.appendConfig.of(slot.of(field)):slot.reconfigure(field),
    EditorView.scrollIntoView(last.to,{y:'nearest'})
  ]});
  const observer=new ResizeObserver(()=>view.requestMeasure());
  observer.observe(card);
  return (disposed:boolean)=>{
    observer.disconnect();
    if(!disposed&&slot.get(view.state)!==undefined)view.dispatch({effects:slot.reconfigure([])});
  };
}
