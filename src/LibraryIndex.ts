/** Small, session-only source index. No parser, embeddings, workers, or model calls. */
export interface SourceEntry {path:string;type:string;content:unknown;size?:number}
export type ReadSource=(path:string,options:{type:'file'|'directory';content:true;format?:'text'})=>Promise<SourceEntry>;
interface FileSource {path:string;source:string;terms:Set<string>}
export interface LibraryExcerpt {path:string;line:number;source:string}
const supported=/\.(py|pyi|ts|tsx|js|md)$/i;
const ignored=/^(?:\.|__pycache__$|node_modules$|dist$|build$|venv$|env$)/;
const terms=(text:string)=>new Set((text.toLowerCase().match(/[a-z_][a-z_0-9]{2,}/g)??[]).filter(word=>!['the','and','for','from','import','with','this','that','def','return','const','function','source','cell'].includes(word)));
export function libraryPaths(value:unknown):string[] {
  if(!Array.isArray(value))return [];
  return [...new Set(value.filter((path):path is string=>typeof path==='string').map(path=>path.trim().replace(/\/+$/,''))
    .filter(path=>path.length>0 && path.length<512 && !path.startsWith('/') && !/[\\:\x00-\x1f]/.test(path) && path.split('/').every(part=>part!=='.' && part!=='..' && !ignored.test(part))))].slice(0,4);
}
export class LibraryIndex {
  private files:FileSource[]=[];private key='';private expires=0;private revision=0;
  private loading?:Promise<void>;
  report={files:0,characters:0,limited:false,unavailable:0};
  constructor(private read:ReadSource){}
  invalidate():void {this.revision++;this.expires=0;}
  invalidatePath(path:string):void {if(!path || (JSON.parse(this.key || '[]') as string[]).some(root=>path===root || path.startsWith(root+'/') || root.startsWith(path+'/')))this.invalidate();}
  clear():void {this.invalidate();this.files=[];this.key='';}
  async prepare(paths:readonly string[],signal?:AbortSignal,force=false):Promise<void> {
    if(this.loading){await this.loading;return this.prepare(paths,signal,force);}
    const roots=libraryPaths(paths),key=JSON.stringify(roots);
    if(!force && this.key===key && this.expires>Date.now())return;
    const work=this.build(roots,key,signal);this.loading=work;
    try{await work;}finally{this.loading=undefined;}
  }
  private async build(roots:string[],key:string,signal?:AbortSignal):Promise<void> {
    this.expires=0;
    const deadline=Date.now()+8000;
    const revision=++this.revision,files:FileSource[]=[];let characters=0,requests=0,limited=false,unavailable=0;
    const check=()=>{if(signal?.aborted)throw new DOMException('Cancelled','AbortError');if(revision!==this.revision)throw new Error('Library sources changed. Try again.');};
    const read=(path:string,options:Parameters<ReadSource>[1])=>new Promise<SourceEntry>((resolve,reject)=>{
      const abort=()=>finish(new DOMException('Cancelled','AbortError'));
      const timer=setTimeout(()=>finish(new Error('Library read timed out')),Math.max(1,Math.min(3000,deadline-Date.now())));
      const finish=(error:unknown,value?:SourceEntry)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve(value!);};
      signal?.addEventListener('abort',abort,{once:true});
      this.read(path,options).then(value=>finish(undefined,value),error=>finish(error));
    });
    const queue=roots.map(path=>({path,depth:0})),seen=new Set<string>();
    while(queue.length){
      check();if(files.length>=100 || requests>=150 || characters>=512000 || Date.now()>=deadline){limited=true;break;}
      const item=queue.shift()!;if(seen.has(item.path))continue;seen.add(item.path);requests++;
      let directory:SourceEntry;
      try{directory=await read(item.path,{type:'directory',content:true});}catch{check();unavailable++;continue;}
      check();if(!Array.isArray(directory.content)){unavailable++;continue;}
      // Limit even a single huge directory listing; preserve deterministic traversal.
      if(directory.content.length>500)limited=true;
      const entries=(directory.content as SourceEntry[]).slice(0,500).sort((a,b)=>a.path.localeCompare(b.path));
      for(const entry of entries){
        check();if(!entry.path.startsWith(item.path+'/') || entry.path.slice(item.path.length+1).includes('/') || ignored.test(entry.path.split('/').pop()!))continue;
        if(entry.type==='directory'){if(item.depth<3 && queue.length<150)queue.push({path:entry.path,depth:item.depth+1});else limited=true;continue;}
        if(entry.type!=='file'||!supported.test(entry.path))continue;
        if(files.length>=100 || requests>=150 || characters>=512000 || Date.now()>=deadline){limited=true;break;}
        if(typeof entry.size==='number' && entry.size>64000){limited=true;continue;}
        requests++;let file:SourceEntry;
        try{file=await read(entry.path,{type:'file',format:'text',content:true});}catch{check();unavailable++;continue;}
        check();if(typeof file.content!=='string'){unavailable++;continue;}
        if(file.content.length>32000 || characters+file.content.length>512000){limited=true;continue;}
        characters+=file.content.length;files.push({path:entry.path,source:file.content,terms:terms(entry.path.split('/').pop()!+'\n'+file.content)});
        // Yield to input/paint between files. Network reads remain asynchronous.
        await new Promise<void>(resolve=>setTimeout(resolve,0));
      }
    }
    check();this.files=files;this.key=key;this.expires=Date.now()+120000;this.report={files:files.length,characters,limited,unavailable};
  }
  retrieve(query:string,maxCharacters=6000):{excerpts:LibraryExcerpt[];valid:()=>boolean} {
    const revision=this.revision,words=terms(query.slice(0,16000)),excerpts:LibraryExcerpt[]=[];
    const ranked=this.files.map(file=>({file,score:[...words].reduce((n,word)=>n+(file.terms.has(word)?1:0),0)})).filter(row=>row.score>0).sort((a,b)=>b.score-a.score||a.file.path.localeCompare(b.file.path));
    for(const {file} of ranked.slice(0,4)){
      const lines=file.source.split('\n');let best=0,bestScore=-1;
      for(let index=0;index<lines.length;index++){const score=[...terms(lines[index])].reduce((n,w)=>n+(words.has(w)?1:0),0);if(score>bestScore){best=index;bestScore=score;}}
      const start=Math.max(0,best-3),row={path:file.path,line:start+1,source:''};excerpts.push(row);
      for(const line of lines.slice(start,start+70)){const old=row.source;row.source+=(row.source?'\n':'')+line;if(JSON.stringify(excerpts).length>maxCharacters){row.source=old;break;}}
      if(!row.source)excerpts.pop();
    }
    return {excerpts,valid:()=>excerpts.length===0 || revision===this.revision};
  }
}
