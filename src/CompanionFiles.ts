import {stdlib,type FileScope} from './FileScope';
import type {Contents} from '@jupyterlab/services';
import {parser} from '@lezer/python';
import type {IRenderMimeRegistry} from '@jupyterlab/rendermime';
import {lineCounts,lineDiff,type DiffLine} from './diff';
import {parseEdits,replacedCell,type Target} from './notebookEdits';

export interface FileChange {path:string;before:string|null;after:string|null}
export interface ReviewRow {label:string;before:string;after:string;path?:string;cellId?:string}
export interface FileReview {kind:'files';rows:ReviewRow[];warnings:readonly string[];review:(signal:AbortSignal)=>Promise<boolean>}
export interface FileHunk {
  added:number;removed:number;
  /** First and last source lines the changed lines occupy in the file before applying. */
  startLine:number;endLine:number;
  /** Line range covered by the displayed hunk including surrounding context. */
  displayStartLine:number;displayEndLine:number;
  beforeLines:number;afterLines:number;
  lines:DiffLine[];display:DiffLine[];
}
export interface CompanionReviewState {active:boolean;applying:boolean;error:string;outcome?:'applied'|'discarded'}
export interface CompanionReviewActions {
  /** Applies all files and cells in the proposal together; rejects on failure. */
  apply:()=>Promise<boolean>;
  /** Discards the dependent file and cell changes as one group. */
  discard:()=>void;
  /** Returns to the notebook review card. */
  back:()=>Promise<void>|void;
  state:()=>CompanionReviewState;
  subscribe:(listener:()=>void)=>()=>void;
}
export interface CompanionExplainContext {
  path:string;before:string;after:string;focusChunk:number;
  chunks:readonly {index:number;label:string;changes:string}[];
  question:string;previous?:string;
}
export interface CompanionFileReview {
  path:string;row:ReviewRow;rows:readonly ReviewRow[];hunk:FileHunk;
  index:number;warnings:readonly string[];actions:CompanionReviewActions;
  mime?:IRenderMimeRegistry;
  explain?:(context:CompanionExplainContext,signal:AbortSignal,update:(raw:string)=>void)=>Promise<string>;
}
export type FileService=Pick<Contents.IManager,'get'|'save'|'rename'|'newUntitled'|'delete'>;

/** One reviewable hunk for a companion file. A trailing final newline is not a code line. */
export function fileHunk(row:Pick<ReviewRow,'before'|'after'>,context=1):FileHunk {
  let lines=lineDiff(row.before,row.after);
  const lastLine=lines[lines.length-1];
  if(lastLine&&lastLine.text===''&&lastLine.kind!=='remove'&&/\r?\n$/.test(row.after))lines=lines.slice(0,-1);
  const {added,removed}=lineCounts(lines);
  const beforeLines=lines.filter(line=>line.kind!=='add').length;
  const afterLines=lines.filter(line=>line.kind!=='remove').length;
  let first=lines.findIndex(line=>line.kind!=='same');
  let last=lines.length-1;
  while(last>=0&&lines[last].kind==='same')last--;
  if(first<0||last<first){first=0;last=lines.length?lines.length-1:0;}
  const oldBefore=lines.slice(0,first).filter(line=>line.kind!=='add').length;
  const oldChanged=lines.slice(first,last+1).filter(line=>line.kind!=='add').length;
  const startLine=Math.min(Math.max(1,beforeLines),oldBefore+1);
  const endLine=oldChanged?Math.min(Math.max(1,beforeLines),oldBefore+oldChanged):startLine;
  const from=Math.max(0,first-context),to=Math.min(lines.length,last+context+1);
  const display=lines.slice(from,Math.max(to,from));
  const oldBeforeDisplay=lines.slice(0,from).filter(line=>line.kind!=='add').length;
  const oldInDisplay=display.filter(line=>line.kind!=='add').length;
  const displayStartLine=Math.min(Math.max(1,beforeLines),oldBeforeDisplay+1);
  const displayEndLine=oldInDisplay?Math.min(Math.max(1,beforeLines),oldBeforeDisplay+oldInDisplay):displayStartLine;
  return {added,removed,startLine,endLine,displayStartLine,displayEndLine,beforeLines,afterLines,lines,display};
}

export async function readFile(service:FileService,path:string):Promise<string|null>{
  try {
    const file=await service.get(path,{content:true,format:'text'});
    if(file.type!=='file'||file.format!=='text'||typeof file.content!=='string'||file.content.length>128000)
      throw new Error(`Cannot review ${path} as a small text file.`);
    return file.content;
  } catch(error){
    if((error as {response?:{status:number}})?.response?.status===404)return null;
    throw error;
  }
}

export function importedRoots(source:string):Set<string>{
  const roots=new Set<string>();
  parser.parse(source).iterate({enter(node){
    if(node.name!=='ImportStatement')return;
    const statement=source.slice(node.from,node.to);
    const from=/^from\s+([\w.]+)\s+import\b/.exec(statement);
    for(const item of from?[from[1]]:statement.replace(/^import\s+/,'').split(',')){
      const name=/^[A-Za-z_]\w*/.exec(item.trim())?.[0];if(name)roots.add(name);
    }
    return false;
  }});
  return roots;
}

function mergePackages(original:string,packages:unknown,imports:Set<string>,local:Set<string>):string{
  if(!Array.isArray(packages)||packages.length>64)throw new Error('Expected a short list of imported packages.');
  const normalize=(name:string)=>name.toLowerCase().replace(/[-_.]+/g,'-');
  const existing=new Set(original.split(/\r?\n/).flatMap(line=>{
    const name=/^\s*([\w.-]+)/.exec(line)?.[1];return name?[normalize(name)]:[];
  }));
  const additions:string[]=[];
  for(const item of packages){
    if(!item||typeof item.distribution!=='string'||!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$/.test(item.distribution)||typeof item.importName!=='string')
      throw new Error('Requirements must be bare distribution names with their Python import name.');
    if(!imports.has(item.importName)||stdlib.has(item.importName)||local.has(item.importName))continue;
    const key=normalize(item.distribution);
    if(!existing.has(key)){existing.add(key);additions.push(item.distribution);}
  }
  if(!additions.length)return original;
  const nl=original.includes('\r\n')?'\r\n':'\n';
  return original+(original&&!original.endsWith('\n')?nl:'')+additions.join(nl)+nl;
}

export function planFiles(raw:string,scope:FileScope,folder:string,targets:Target[],requirements:string|null,local:Set<string>){
  if(raw.length>128000)throw new Error('File proposal is too large.');
  const value=JSON.parse(raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/,'$1'));
  if(!value||!Array.isArray(value.edits)||Object.keys(value).some(key=>!['edits',...(scope.module?['moduleSource']:[]),...(scope.requirements?['packages']:[])].includes(key)))throw new Error('Unexpected file proposal format.');
  const edits=value.edits.length?parseEdits(JSON.stringify({edits:value.edits}),targets):[];
  if(edits.some(e=>e.delete||e.insertBefore||e.insertAfter))throw new Error('File proposals support replacements in selected cells only.');
  const files:FileChange[]=[];
  const sources=targets.filter(t=>t.type==='code').map(t=>{const edit=edits.find(e=>e.id===t.id);return edit?replacedCell(t,edit):t.source;});
  if(scope.module){
    if(typeof value.moduleSource!=='string'||!value.moduleSource.trim()||/^\s*```/m.test(value.moduleSource))throw new Error('Expected complete Python module source.');
    const moduleName=scope.module.slice(0,-3);
    if(!sources.some(source=>importedRoots(source).has(moduleName)))throw new Error(`The selected notebook cells must import ${moduleName}.`);
    let invalid=false;parser.parse(value.moduleSource).iterate({enter(n){if(n.type.isError)invalid=true;}});
    if(invalid)throw new Error('The proposed Python module contains a syntax error.');
    sources.push(value.moduleSource);local=new Set([...local,moduleName]);
    files.push({path:folder+scope.module,before:null,after:value.moduleSource});
  }
  if(scope.requirements){
    const imports=new Set(sources.flatMap(source=>[...importedRoots(source)]));
    const after=mergePackages(requirements??'',value.packages,imports,local);
    if(after!==requirements)files.push({path:folder+'requirements.txt',before:requirements,after});
  }
  return {files,edits};
}

export const FILE_GUIDANCE='Return one JSON object with edits and the explicitly requested file fields. For changed notebook text use the selected cell IDs and the normal edit format. Return edits:[] for no notebook change. For a Python module return moduleSource as plain Python, with its own imports. Move the requested definitions into it, import the module or its definitions in the selected notebook cells and preserve existing calls. For requirements return packages as an array of {importName,distribution} for directly imported third-party packages. Use bare distribution names only. Never use shell, pip, file-writing code, or execute generated code.';

const inFlight=new WeakMap<FileService,Set<string>>();

// Compare each reviewed snapshot immediately before changing it. New files are renamed
// into place to let the standard Contents manager reject a concurrent creation.
export async function applyFileGroup(service:FileService,files:readonly FileChange[],guard:(path:string)=>void,commitCells:()=>void,guardRollback:(path:string)=>void=()=>{}){
  const check=async(file:FileChange)=>{
    guard(file.path);
    if(await readFile(service,file.path)!==file.before)throw new Error(`${file.path} changed since review. Generate a fresh proposal.`);
    guard(file.path);
  };
  const write=async(file:FileChange)=>{
    if(file.after===null){await service.delete(file.path);return;}
    const data={type:'file' as const,format:'text' as const,content:file.after};
    if(file.before!==null){await service.save(file.path,data);return;}
    const dir=file.path.slice(0,Math.max(0,file.path.lastIndexOf('/')));
    const temp=await service.newUntitled({path:dir,type:'file',ext:'.tmp'});
    try {await service.save(temp.path,data);await service.rename(temp.path,file.path);}
    catch(error){await service.delete(temp.path).catch(()=>{});throw error;}
  };
  let locks=inFlight.get(service);
  if(!locks){locks=new Set();inFlight.set(service,locks);}
  if(files.some(file=>locks.has(file.path)))throw new Error('Another file proposal is being applied. Try again after it finishes.');
  for(const file of files)locks.add(file.path);
  const done:FileChange[]=[];
  let current='';
  try{
    for(const file of files)await check(file);
    for(const file of files){current=file.path;await check(file);await write(file);done.push(file);}
    for(const file of done){guard(file.path);if(await readFile(service,file.path)!==file.after)throw new Error(file.path+' changed during Apply.');}
    commitCells();
  }catch(error){
    const unresolved:string[]=[];
    for(const file of done.reverse()){
      try{
        const undo={path:file.path,before:file.after,after:file.before};
        if(await readFile(service,file.path)!==undo.before)throw new Error();
        guardRollback(file.path);
        await write(undo);
      }catch{unresolved.push(file.path);}
    }
    if(unresolved.length)throw new Error('Could not restore these files after an interrupted change: '+unresolved.join(', ')+'. Inspect them before retrying.');
    if(error instanceof Error && /changed|review|notebook|unsaved|cancel/i.test(error.message))throw error;
    throw new Error(`Could not complete the change${current?' at '+current:''}. Check the files before retrying.`);
  }finally{for(const file of files)locks.delete(file.path);}
}
