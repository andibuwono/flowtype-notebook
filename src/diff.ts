export type DiffLine = { kind: 'same' | 'add' | 'remove'; text: string };

/** Bounded line diff for replacement previews. Falls back to whole-block changes for large inputs. */
export function lineDiff(before: string, after: string): DiffLine[] {
  // An empty cell has no line to remove or add.
  const oldLines=before?before.split('\n'):[],newLines=after?after.split('\n'):[];let prefix=0,suffix=0;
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

/** A change that is still being written. Lines the model has not reached stay neutral, never removed.
 * `writing` is the row that receives the unfinished last line, or -1. */
export function streamDiff(before:string,draft:string):{rows:DiffLine[];writing:number} {
  const oldLines=before?before.split('\n'):[],newLines=draft.split('\n'),partial=newLines.pop()!;
  let same=0;while(same<oldLines.length&&same<newLines.length&&oldLines[same]===newLines[same])same++;
  const rest=newLines.slice(same),old=oldLines.slice(same);
  const reached=same+reachedLines(old,rest);
  const rows:DiffLine[]=[...oldLines.slice(0,same).map(text=>({kind:'same' as const,text})),...changedLines(oldLines.slice(same,reached),rest)];
  const pending=oldLines.slice(reached).map(text=>({kind:'same' as const,text}));
  // An unfinished line that still matches the next existing line is probably that line, unchanged.
  if(!partial||pending[0]?.text.startsWith(partial))return {rows:[...rows,...pending],writing:-1};
  return {rows:[...rows,{kind:'add',text:partial},...pending],writing:rows.length};
}
/** How many existing lines the finished new lines account for: the cheapest alignment, then the shortest.
 * A repeated line is stronger evidence than a removed one; a blank line is almost none. */
function reachedLines(oldLines:readonly string[],newLines:readonly string[]):number {
  if(!newLines.length||oldLines.length*newLines.length>40000)return 0;
  let row=Uint32Array.from({length:oldLines.length+1},(_,index)=>2*index);
  for(let i=1;i<=newLines.length;i++){
    const next=new Uint32Array(row.length);next[0]=3*i;
    for(let j=1;j<row.length;j++)next[j]=Math.min(row[j]+3,next[j-1]+2,newLines[i-1]===oldLines[j-1]?row[j-1]+(newLines[i-1].trim()?0:1):Infinity);
    row=next;
  }
  let best=0;for(let j=1;j<row.length;j++)if(row[j]<row[best])best=j;
  return best;
}
export function lineCounts(lines:readonly DiffLine[]):{added:number;removed:number} {
  let added=0,removed=0;for(const line of lines)if(line.kind==='add')added++;else if(line.kind==='remove')removed++;
  return {added,removed};
}
