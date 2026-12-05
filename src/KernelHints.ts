import type {Kernel} from '@jupyterlab/services';

// Query one simple receiver. Never submit selected source or a model-generated expression to a kernel.
export function hintReceiver(instruction:string,code:string,purpose:string):string|undefined {
  if(purpose==='explain'&&!/\b(methods?|attributes?|members?|completions?|available on)\b/i.test(instruction))return;
  if(!code.trim())return;
  const mentioned=instruction.match(/\b([A-Za-z_]\w{0,63})\./)?.[1];
  if(mentioned&&code.split(/\W+/).includes(mentioned))return mentioned;
  const names=new Set(Array.from(code.matchAll(/(?<![\w.])([A-Za-z_]\w{0,63})\./g),m=>m[1]));
  for(const name of names)if(instruction.split(/\W+/).includes(name))return name;
  if(names.size===1)return names.values().next().value;
}

export async function kernelHints(kernel:Kernel.IKernelConnection|null|undefined,receiver:string|undefined,signal:AbortSignal,question=''):Promise<string[]> {
  if(!kernel||kernel.status!=='idle'||!receiver||!/^\w{1,64}$/.test(receiver)||signal.aborted)return [];
  const code=receiver+'.';
  let timer:ReturnType<typeof setTimeout>|undefined;
  let stop=()=>{};
  try {
    const cancelled=new Promise<null>(resolve=>{
      stop=()=>resolve(null);timer=setTimeout(stop,600);signal.addEventListener('abort',stop,{once:true});
    });
    const reply=await Promise.race([cancelled,kernel.requestComplete({code,cursor_pos:code.length})]);
    if(signal.aborted||reply?.content.status!=='ok')return [];
    const words=new Set(question.toLowerCase().split(/[^a-z0-9]+/).filter(word=>word.length>1));
    const rank=(name:string)=>name.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase().split('_').filter(part=>words.has(part)).length;
    return [...new Set(reply.content.matches.slice(0,2048).map(name=>name.startsWith(code)?name.slice(code.length):name)
      .filter(name=>/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)))].sort((a,b)=>rank(b)-rank(a)).slice(0,12);
  }catch{return [];}finally{clearTimeout(timer);signal.removeEventListener('abort',stop);}
}
