/** Spacing weight for a vertical fisheye dot rail: the active dot and its neighbors expand,
 * while distant dots compress. All cells keep equal weight; only focus changes spacing. */
export function fisheyeWeight(index:number,count:number,active:number):number {
  if(count<=2)return 1;
  const distance=Math.abs(index-active);
  if(distance>=3)return 0.72;
  const focus=0.65+0.35*Math.sin(Math.PI*(active+1)/(count+1));
  const base=distance===0?1.75:distance===1?1.32:1;
  return 1+(base-1)*focus;
}

export function applyFisheyeDots(dots:ArrayLike<HTMLElement>,active:number):void {
  const count=dots.length;
  for(let index=0;index<count;index++)dots[index].style.setProperty('--ft-dot-weight',fisheyeWeight(index,count,active).toFixed(3));
}
