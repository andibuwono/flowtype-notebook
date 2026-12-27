import {Compartment,StateEffect,StateField} from '@codemirror/state';
import {Decoration,EditorView,WidgetType,type DecorationSet} from '@codemirror/view';

const showChange=StateEffect.define<HTMLElement|undefined>();
const slots=new WeakMap<EditorView,Compartment>();
const reviewSlots=new WeakMap<EditorView,Compartment>();

class AskBlock extends WidgetType {
  constructor(private card:HTMLElement){super();}
  toDOM(){return this.card;}
  eq(other:AskBlock){return other.card===this.card;}
}

/** Mount the composer below the lines. A change takes the place of the lines on screen; the document
 * itself stays the same until the person applies it. */
export function mountFileAsk(view:EditorView,from:number,to:number,card:HTMLElement){
  const doc=view.state.doc;
  const last=doc.lineAt(to);
  const composer=Decoration.widget({widget:new AskBlock(card),block:true,side:1}).range(last.to);
  const target=from<to?Decoration.mark({class:'ft-file-target'}).range(from,to):Decoration.line({class:'ft-file-target'}).range(last.from);
  const decorations=(change?:HTMLElement):DecorationSet=>Decoration.set([
    change?Decoration.replace({widget:new AskBlock(change),block:true}).range(doc.lineAt(from).from,last.to):target,composer
  ],true);
  const field=StateField.define<DecorationSet>({
    create:()=>decorations(),
    update:(value,tr)=>{
      for(const effect of tr.effects)if(effect.is(showChange))return decorations(effect.value);
      return value.map(tr.changes);
    },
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
  let shown:HTMLElement|undefined;
  return {
    show(change?:HTMLElement){
      if(change===shown)return;
      if(shown)observer.unobserve(shown);
      shown=change;if(change)observer.observe(change);
      view.dispatch({effects:showChange.of(change)});
    },
    unmount(disposed:boolean){
      observer.disconnect();
      if(!disposed&&slot.get(view.state)!==undefined)view.dispatch({effects:slot.reconfigure([])});
    }
  };
}

/** Show a companion-file hunk review over its line range without changing the document. */
export function mountFileReview(view:EditorView,from:number,to:number,card:HTMLElement){
  const doc=view.state.doc;
  const start=Math.max(0,Math.min(from,doc.length));
  const end=Math.max(start,Math.min(to,doc.length));
  const block=Decoration.replace({widget:new AskBlock(card),block:true});
  const range=end>start?block.range(start,end):Decoration.widget({widget:new AskBlock(card),block:true}).range(start);
  const field=StateField.define<DecorationSet>({
    create:()=>Decoration.set([range],true),
    update:(value,tr)=>value.map(tr.changes),
    provide:field=>EditorView.decorations.from(field)
  });
  const slot=reviewSlots.get(view)??new Compartment();
  reviewSlots.set(view,slot);
  view.dispatch({effects:[
    slot.get(view.state)===undefined?StateEffect.appendConfig.of(slot.of(field)):slot.reconfigure(field),
    EditorView.scrollIntoView(start,{y:'center'})
  ]});
  const observer=new ResizeObserver(()=>view.requestMeasure());
  observer.observe(card);
  return {
    unmount(disposed:boolean){
      observer.disconnect();
      if(!disposed&&slot.get(view.state)!==undefined)view.dispatch({effects:slot.reconfigure([])});
    }
  };
}
