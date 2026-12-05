import type {Text} from '@codemirror/state';

/** A selection ending at column zero excludes that next line. */
export function fileAskLines(doc:Text,from:number,to:number){
  const first=doc.lineAt(from);
  const last=doc.lineAt(Math.max(from,to-1));
  return {from:first.from,to:last.to,firstLine:first.number,lastLine:last.number};
}
