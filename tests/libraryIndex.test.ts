import {expect,it,vi} from 'vitest';
import {LibraryIndex,libraryPaths,type SourceEntry,type ReadSource} from '../src/LibraryIndex';
import {askPrompt,captureTargets,parseEdits} from '../src/notebookEdits';
import {normalizeSettings} from '../src/config';
function fixture(){
 const entries:Record<string,SourceEntry>={
  lib:{path:'lib',type:'directory',content:[{path:'lib/clean.py',type:'file',size:200},{path:'lib/unrelated.py',type:'file',size:50},{path:'lib/.env',type:'file'},{path:'lib/node_modules',type:'directory'},{path:'lib/notebook.ipynb',type:'file'},{path:'outside/leak.py',type:'file'}]},
  'lib/clean.py':{path:'lib/clean.py',type:'file',content:'def clean_data(frame, threshold=0.7):\n    """Remove incomplete rows."""\n    return frame.dropna(thresh=threshold)'},
  'lib/unrelated.py':{path:'lib/unrelated.py',type:'file',content:'def unrelated():\n    return 7'}
 };
 const read=vi.fn<ReadSource>(async path=>{if(!entries[path])throw Error('not found');return entries[path];});
 return {index:new LibraryIndex(read),read,entries};
}
it('bounds and normalizes explicitly selected relative folders',()=>{
 expect(libraryPaths(['lib/','lib','../private','/home/user','lib/../private','lib/.git','lib\\private','https://host','lib/node_modules','lib\nsecret'])).toEqual(['lib']);
 expect(normalizeSettings({libraryPaths:['lib','../private']}).libraryPaths).toEqual(['lib']);
 expect(normalizeSettings({}).libraryPaths).toEqual([]);
});
it('retrieves relevant source with path and line, without reading ignored or escaped paths',async()=>{
 const {index,read}=fixture();await index.prepare(['lib']);
 expect(read.mock.calls.map(call=>call[0])).toEqual(['lib','lib/clean.py','lib/unrelated.py']);
 const capture=index.retrieve('from lib.clean import clean_data\nclean_data(frame)');
 expect(capture.excerpts).toHaveLength(1);expect(capture.excerpts[0]).toMatchObject({path:'lib/clean.py',line:1});
 expect(capture.excerpts[0].source).toContain('threshold=0.7');expect(capture.valid()).toBe(true);
 index.invalidate();expect(capture.valid()).toBe(false);
});
it('caches in session, refreshes explicitly, and invalidates captured source when refreshed',async()=>{
 const {index,read}=fixture();await index.prepare(['lib']);const capture=index.retrieve('clean_data');
 await index.prepare(['lib']);expect(read).toHaveBeenCalledTimes(3);
 await index.prepare(['lib'],undefined,true);expect(read).toHaveBeenCalledTimes(6);expect(capture.valid()).toBe(false);
 index.clear();expect(index.retrieve('clean_data').excerpts).toEqual([]);
});
it('keeps source excerpts within the JSON budget and never authorizes library edits',async()=>{
 const {index}=fixture();await index.prepare(['lib']);
 expect(JSON.stringify(index.retrieve('clean_data',150).excerpts).length).toBeLessThanOrEqual(150);
 const targets=captureTargets([{id:'cell',type:'code',source:'clean_data(frame)'}],[0]);
 const prompt=JSON.parse(askPrompt('Use the helper',targets,undefined,index.retrieve('clean_data').excerpts));
 expect(prompt.readOnlyLibrarySources[0].path).toBe('lib/clean.py');expect(prompt.targets).toHaveLength(1);
 expect(()=>parseEdits('{"edits":[{"id":"lib/clean.py","source":"bad"}]}',targets)).toThrow();
});
it('caps scanning and skips oversized files',async()=>{
 const read=vi.fn<ReadSource>(async(path,options)=>options.type==='directory'?{path,type:'directory',content:[{path:'lib/large.py',type:'file',size:100000},...Array.from({length:110},(_,n)=>({path:`lib/f${n}.py`,type:'file'}))]}:{path,type:'file',content:'def helper(): pass'});
 const index=new LibraryIndex(read);await index.prepare(['lib']);expect(index.report.files).toBe(100);expect(index.report.limited).toBe(true);expect(read).toHaveBeenCalledTimes(101);
});
it('cancels a pending read without waiting for the Contents request or committing a partial index',async()=>{
 const read=vi.fn<ReadSource>(()=>new Promise(()=>{}));const index=new LibraryIndex(read),abort=new AbortController();
 const pending=index.prepare(['lib'],abort.signal);abort.abort();await expect(pending).rejects.toMatchObject({name:'AbortError'});expect(index.report.files).toBe(0);
});
it('does not read anything when disabled and reports inaccessible folders',async()=>{
 const {index,read}=fixture();await index.prepare([]);expect(read).not.toHaveBeenCalled();
 await index.prepare(['missing']);expect(index.report.unavailable).toBe(1);expect(index.retrieve('anything').excerpts).toEqual([]);
});
it('does not reuse old cached source after a cancelled refresh and ignores unrelated save events',async()=>{
 const {index,read,entries}=fixture();await index.prepare(['lib']);const capture=index.retrieve('clean_data');
 index.invalidatePath('Synthetic.ipynb');expect(capture.valid()).toBe(true);
 const abort=new AbortController();abort.abort();await expect(index.prepare(['lib'],abort.signal,true)).rejects.toMatchObject({name:'AbortError'});
 entries['lib/clean.py'].content='def clean_data(frame, threshold=0.9):\n    return frame';
 await index.prepare(['lib']);expect(read).toHaveBeenCalledTimes(6);expect(index.retrieve('clean_data').excerpts[0].source).toContain('threshold=0.9');
 const latest=index.retrieve('clean_data');index.invalidatePath('lib/clean.py');expect(latest.valid()).toBe(false);
});
