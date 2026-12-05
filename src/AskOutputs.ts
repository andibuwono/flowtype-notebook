export interface OutputContext {cell:number;text:string}
const string=(value:unknown)=>typeof value==='string'?value.slice(-4000):Array.isArray(value)?value.slice(-20).filter((item):item is string=>typeof item==='string').map(item=>item.slice(-4000)).join('').slice(-4000):'';
/** Plain text only. No HTML, images, widgets, attachments, or notebook metadata. */
export function askOutputs(cells:readonly {index:number;outputs:readonly unknown[]}[],limit=6000):OutputContext[]{
 const result:OutputContext[]=[];
 for(const cell of cells){
  const pieces:string[]=[];
  for(const raw of cell.outputs.slice(-20)){
   if(!raw||typeof raw!=='object')continue;const output=raw as Record<string,unknown>;
   const text=output.output_type==='error'?[string(output.ename),string(output.evalue),...((Array.isArray(output.traceback)?output.traceback.slice(-20):[]).map(string))].join('\n'):output.output_type==='stream'?string(output.text):string((output.data as Record<string,unknown>|undefined)?.['text/plain']);
   if(text)pieces.push(text.replace(/\x1b\[[0-9;]*[A-Za-z]/g,'').slice(-4000));
  }
  const text=pieces.join('\n').slice(-4000);if(!text)continue;
  const row={cell:cell.index+1,text};result.push(row);
  while(row.text && JSON.stringify(result).length>limit)row.text=row.text.slice(Math.min(100,row.text.length));
  if(!row.text)result.pop();
 }
 return result;
}
