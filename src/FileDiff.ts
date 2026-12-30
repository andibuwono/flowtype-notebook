import {lineCounts,lineDiff,type DiffLine} from './diff';

export interface FileRangeHunk {
  /** Changed lines plus surrounding context for display. */
  display: DiffLine[];
  added: number;
  removed: number;
  /** 1-based original line range shown next to the hunk. */
  startLine: number;
  endLine: number;
  /** Number of unchanged original lines collapsed before this hunk. */
  gapBefore: number;
}

/** Split one file replacement into reviewable hunks with collapsed unchanged gaps. */
export function fileDiffHunks(before:string,after:string,context=1,lineOffset=0):{hunks:FileRangeHunk[];gapAfter:number;lines:DiffLine[]} {
  const lines=lineDiff(before,after);
  const changed:number[]=[];
  for(let index=0;index<lines.length;index++)if(lines[index].kind!=='same')changed.push(index);
  if(!changed.length)return {hunks:[],gapAfter:0,lines};
  const groups:[number,number][]=[];
  for(const index of changed){
    const last=groups.at(-1);
    if(!last)groups.push([index,index]);
    else if(index-last[1]-1<=context*2)last[1]=index;
    else groups.push([index,index]);
  }
  const oldCount=(from:number,to:number)=>{let count=0;for(let index=from;index<to;index++)if(lines[index].kind!=='add')count++;return count;};
  const hunks:FileRangeHunk[]=[];
  let lastDisplayEnd=0;
  for(const [first,last] of groups){
    const from=Math.max(0,first-context),to=Math.min(lines.length,last+context+1);
    const display=lines.slice(from,to),{added,removed}=lineCounts(lines.slice(first,last+1));
    const oldChanged=oldCount(first,last+1);
    const startLine=lineOffset+1+oldCount(0,first);
    const endLine=Math.max(startLine,startLine+Math.max(oldChanged,1)-1);
    const gapBefore=oldCount(lastDisplayEnd,from);
    hunks.push({display,added,removed,startLine,endLine,gapBefore});
    lastDisplayEnd=to;
  }
  return {hunks,gapAfter:oldCount(lastDisplayEnd,lines.length),lines};
}
