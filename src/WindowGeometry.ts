export interface WindowBounds {left:number;top:number;width:number;height:number}
export interface WindowViewport {left:number;top:number;width:number;height:number}
/** Float only when the card's start scrolls out; a small hysteresis avoids edge flicker. */
export function shouldFloatAsk(homeTop:number,top:number,bottom:number,floating:boolean):boolean {
 // Fractional Jupyter viewport edges must not pin a visible card in floating mode.
 const tolerance=floating?1:2;
 return homeTop<top-tolerance||homeTop>bottom-48+tolerance;
}
/** Keep every edge reachable after viewport and virtual-keyboard changes. */
export function fitAskWindow(bounds:WindowBounds,viewport:WindowViewport):WindowBounds {
 const width=Math.max(1,Math.min(bounds.width,viewport.width-16));
 const height=Math.max(1,Math.min(bounds.height,viewport.height-16));
 return {width,height,left:Math.max(viewport.left+8,Math.min(bounds.left,viewport.left+viewport.width-width-8)),top:Math.max(viewport.top+8,Math.min(bounds.top,viewport.top+viewport.height-height-8))};
}
