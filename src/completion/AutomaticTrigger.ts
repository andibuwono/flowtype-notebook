/** Spaces and tabs may be replaced only when they occupy the entire physical line. */
export function blankLineRange(source:string,cursor:number):{from:number;to:number}|undefined {
  const from=cursor===0?0:source.lastIndexOf('\n',cursor-1)+1;
  const newline=source.indexOf('\n',cursor);
  const to=newline===-1?source.length:newline;
  if(/^[ \t]*$/.test(source.slice(from,to)))return {from,to};
}

export function needsBlankLineTrigger(source:string,cursor:number):boolean {
  const from=cursor===0?0:source.lastIndexOf('\n',cursor-1)+1;
  // Native automatic completion skips any line with only whitespace before the caret.
  return /^[ \t]*$/.test(source.slice(from,cursor)) && !!source.trim();
}
