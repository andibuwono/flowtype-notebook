export type DiffLine = { kind: 'same' | 'add' | 'remove'; text: string };

/** Bounded line diff for replacement previews. Falls back to whole-block changes for large inputs. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const oldLines=before.split('\n'),newLines=after.split('\n');let prefix=0,suffix=0;
  while(prefix<oldLines.length&&prefix<newLines.length&&oldLines[prefix]===newLines[prefix])prefix++;
  while(suffix<oldLines.length-prefix&&suffix<newLines.length-prefix&&oldLines[oldLines.length-1-suffix]===newLines[newLines.length-1-suffix])suffix++;
  return [...oldLines.slice(0,prefix).map(text=>({kind:'same' as const,text})),...changedLines(oldLines.slice(prefix,oldLines.length-suffix),newLines.slice(prefix,newLines.length-suffix)),...oldLines.slice(oldLines.length-suffix).map(text=>({kind:'same' as const,text}))];
}
function changedLines(oldLines:readonly string[],newLines:readonly string[]):DiffLine[] {
  if (oldLines.length * newLines.length > 40000) {
    return [...oldLines.map(text => ({kind:'remove' as const,text})), ...newLines.map(text => ({kind:'add' as const,text}))];
  }
  const rows = oldLines.length + 1, cols = newLines.length + 1;
  const lcs = new Uint32Array(rows * cols);
  for (let i=oldLines.length-1; i>=0; i--) {
    for (let j=newLines.length-1; j>=0; j--) {
      lcs[i*cols+j] = oldLines[i] === newLines[j] ? 1+lcs[(i+1)*cols+j+1] : Math.max(lcs[(i+1)*cols+j],lcs[i*cols+j+1]);
    }
  }
  const result: DiffLine[]=[];
  let i=0,j=0;
  while(i<oldLines.length || j<newLines.length) {
    if(i<oldLines.length && j<newLines.length && oldLines[i]===newLines[j]) {result.push({kind:'same',text:oldLines[i]});i++;j++;}
    else if(i<oldLines.length && (j===newLines.length || lcs[(i+1)*cols+j]>=lcs[i*cols+j+1])) {result.push({kind:'remove',text:oldLines[i++]});}
    else {result.push({kind:'add',text:newLines[j++]});}
  }
  return result;
}

export type CompactDiffRow = DiffLine | {kind:'gap';count:number};
/** Fold unchanged runs while keeping every change and its nearest context visible. */
export function compactDiff(lines:readonly DiffLine[],context=1):CompactDiffRow[] {
  const keep=new Uint8Array(lines.length);
  const radius=Math.max(0,Math.min(5,Math.floor(context)));
  for(let index=0;index<lines.length;index++) {
    if(lines[index].kind==='same')continue;
    for(let nearby=Math.max(0,index-radius);nearby<=Math.min(lines.length-1,index+radius);nearby++)keep[nearby]=1;
  }
  const rows:CompactDiffRow[]=[];
  let hidden=0;
  for(let index=0;index<lines.length;index++) {
    if(!keep[index]){hidden++;continue;}
    if(hidden){rows.push({kind:'gap',count:hidden});hidden=0;}
    rows.push(lines[index]);
  }
  if(hidden && rows.length)rows.push({kind:'gap',count:hidden});
  return rows;
}
