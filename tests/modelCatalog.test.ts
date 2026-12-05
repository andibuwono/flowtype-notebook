import {it,expect,vi,afterEach} from 'vitest';
import {fetchModels} from '../src/providers/ModelCatalog';
afterEach(()=>vi.unstubAllGlobals());
it('loads models from only the explicit endpoint without sending notebook content',async()=>{
 const fetch=vi.fn(async()=>new Response(JSON.stringify({data:[{id:'qwen3.8-flash'},{id:'glm-5.3-flash'},{id:'qwen3.8-flash'},{id:null}]})));vi.stubGlobal('fetch',fetch);
 expect(await fetchModels('https://example.test/v1/','session-key',{},new AbortController().signal)).toEqual(['glm-5.3-flash','qwen3.8-flash']);
 expect(fetch.mock.calls[0][0]).toBe('https://example.test/v1/models');expect((fetch.mock.calls[0] as any)[1].headers.Authorization).toBe('Bearer session-key');expect((fetch.mock.calls[0] as any)[1].body).toBeUndefined();
});
it('never exposes gateway bodies or credentials in lookup errors',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('private-key and private response',{status:401})));
 await expect(fetchModels('https://example.test/v1','private-key',{},new AbortController().signal)).rejects.toThrow('API key rejected');
});
it('keeps manual model entry possible when catalogs are malformed or unsupported',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('{"models":[]}')));
 await expect(fetchModels('https://example.test/v1','',{},new AbortController().signal)).rejects.toThrow('Enter a model ID manually');
});
it('rejects unsafe endpoints and authorization overrides before making any request',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 await expect(fetchModels('https://user:secret@example.test/v1','',{},new AbortController().signal)).rejects.toThrow();
 await expect(fetchModels('https://example.test/v1','',{Authorization:'other'},new AbortController().signal)).rejects.toThrow();expect(fetch).not.toHaveBeenCalled();
});
