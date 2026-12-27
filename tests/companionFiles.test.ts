import {fileScope} from '../src/FileScope';
import {describe,expect,it,vi} from 'vitest';
import {applyFileGroup,fileHunk,planFiles,type FileService} from '../src/CompanionFiles';
import {captureTargets} from '../src/notebookEdits';

const targets=captureTargets([{id:'a',type:'code',source:'print(4)'}],[0]);
const scope=fileScope('Extract this into helpers.py and update requirements.txt')!;
const output={edits:[{id:'a',source:'from helpers import clean\nclean()'}],
  moduleSource:'import os, local_inputs\nimport pandas as pd\nfrom sklearn import metrics\ndef clean():\n    return pd.DataFrame()\n',
  packages:[{importName:'os',distribution:'os'},{importName:'local_inputs',distribution:'local-inputs'},
    {importName:'helpers',distribution:'helpers'},{importName:'pandas',distribution:'pandas'},
    {importName:'sklearn',distribution:'scikit-learn'},{importName:'not_imported',distribution:'nope'}]};

describe('companion file review',()=>{
  it('limits proposals to named sibling files',()=>{
    expect(scope).toEqual({module:'helpers.py',requirements:true});
    expect(fileScope('Summarize the code')).toBeUndefined();
    expect(()=>fileScope('Write ../outside.py')).toThrow();
    expect(()=>fileScope('Write os.py')).toThrow();
    expect(()=>fileScope('Write a.py and b.py')).toThrow();
  });
  it('retains pins, comments and line endings and excludes unrelated, local and standard imports',()=>{
    const before='# Used by plots\r\npandas[plot]>=2 # keep';
    const plan=planFiles(JSON.stringify(output),scope,'work/',targets,before,new Set(['local_inputs']));
    expect(plan.files.map(f=>f.path)).toEqual(['work/helpers.py','work/requirements.txt']);
    expect(plan.files[1].after).toBe(before+'\r\nscikit-learn\r\n');
  });
  it('rejects model-selected paths, invalid code, missing imports and pip directives',()=>{
    for(const change of [{path:'secrets.py'},{moduleSource:'def ('},{edits:[]},{packages:[{importName:'pandas',distribution:'-r other.txt'}]}]){
      expect(()=>planFiles(JSON.stringify({...output,...change}),scope,'',targets,null,new Set())).toThrow();
    }
  });
  it('frames one companion hunk with context and without a phantom final-newline line',()=>{
    const fresh=fileHunk({before:'',after:'one\ntwo\nthree\nfour\n'});
    expect(fresh).toMatchObject({added:4,removed:0,beforeLines:0,afterLines:4,startLine:1,displayStartLine:1,displayEndLine:1});
    expect(fresh.display.map(line=>line.text)).toEqual(['one','two','three','four']);
    const appended=fileHunk({before:'# pin\nnumpy==2\n',after:'# pin\nnumpy==2\npandas\n'});
    expect(appended).toMatchObject({added:1,removed:0,beforeLines:2,afterLines:3,displayStartLine:2,displayEndLine:2});
    expect(appended.display.map(line=>[line.kind,line.text])).toEqual([['same','numpy==2'],['add','pandas']]);
  });
});

function store(initial:Record<string,string>){
 const contents=new Map(Object.entries(initial));
 const service={async get(path:string){if(!contents.has(path))throw {response:{status:404}};return {type:'file',format:'text',content:contents.get(path)};},
  async newUntitled(){contents.set('temp','');return {path:'temp'};},
  async save(path:string,value:{content:string}){contents.set(path,value.content);},
  async rename(from:string,to:string){if(contents.has(to))throw new Error('conflict');contents.set(to,contents.get(from)!);contents.delete(from);},
  async delete(path:string){contents.delete(path);}};
 return {contents,service:service as unknown as FileService};
}
const files=[{path:'helpers.py',before:null,after:'def clean(): pass'},{path:'requirements.txt',before:'pandas\n',after:'pandas\nscipy\n'}];
it('saves reviewed files before updating cells and reverses the whole group',async()=>{
 const {service,contents}=store({'requirements.txt':'pandas\n'});
 await applyFileGroup(service,files,()=>{},()=>expect(contents.get('helpers.py')).toBe(files[0].after));
 await applyFileGroup(service,files.map(f=>({...f,before:f.after,after:f.before})),()=>{},()=>{});
 expect(Object.fromEntries(contents)).toEqual({'requirements.txt':'pandas\n'});
});
it('rejects a changed baseline and rolls back a prior save if cells become stale',async()=>{
 const {service,contents}=store({'requirements.txt':'pandas\n'});
 const cells=vi.fn();
 contents.set('helpers.py','other owner');
 await expect(applyFileGroup(service,files,()=>{},cells)).rejects.toThrow('changed');
 expect(cells).not.toHaveBeenCalled();expect(contents.get('helpers.py')).toBe('other owner');
 contents.delete('helpers.py');
 await expect(applyFileGroup(service,files,()=>{},()=>{throw new Error('Notebook changed');})).rejects.toThrow();
 expect(Object.fromEntries(contents)).toEqual({'requirements.txt':'pandas\n'});
});
