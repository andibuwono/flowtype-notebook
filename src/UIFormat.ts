/** Human-readable 1-based cell sets; never imply a noncontiguous range. */
export function cellSetLabel(indexes:readonly number[]):string {
  const sorted=[...new Set(indexes)].sort((a,b)=>a-b);
  const groups:string[]=[];
  for(let i=0;i<sorted.length;i++){
    const first=sorted[i];let last=first;
    while(sorted[i+1]===last+1)last=sorted[++i];
    groups.push(first===last?String(first+1):`${first+1}–${last+1}`);
  }
  return `${sorted.length===1?'Cell':'Cells'} ${groups.join(', ')}`;
}
