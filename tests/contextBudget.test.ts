import {it,expect,vi,afterEach} from 'vitest';
import {askReferenceBudget,fitsContextWindow,MAX_ASK_CONTEXT} from '../src/ContextBudget';
import {normalizeSettings,DEFAULTS} from '../src/config';
import {askNotebookContext} from '../src/AskNotebookContext';
import {fetchModelCatalog} from '../src/providers/ModelCatalog';
import {OpenAICompatibleProvider} from '../src/providers/OpenAICompatibleProvider';
afterEach(()=>vi.unstubAllGlobals());
it('supports million-token Ask budgets without increasing economical defaults',()=>{
 const settings=normalizeSettings({contextWindow:2097152,askContextTokens:99999999});
 expect(settings.askContextTokens).toBe(MAX_ASK_CONTEXT);expect(settings.contextWindow).toBe(2097152);
 expect(DEFAULTS.askContextTokens).toBe(4000);expect(DEFAULTS.before).toBe(2000);expect(DEFAULTS.after).toBe(300);
});
it('reserves output, selected source, optional outputs and protocol overhead',()=>{
 const settings={contextWindow:32768,maxTokens:4096,askContextTokens:1000000};
 const budget=askReferenceBudget(settings,'source'.repeat(1000),2000);
 expect(budget).toBeGreaterThan(0);expect(budget).toBeLessThan(32768-4096-2000);
 expect(askReferenceBudget({...settings,contextWindow:4096},'source')).toBe(0);
 expect(askReferenceBudget({...settings,askContextTokens:0},'source')).toBe(0);
});
it('includes large complete reference cells beyond the old 16k ceiling',()=>{
 const source='definition = 1\n'+'# reference text\n'.repeat(6000);
 const context=askNotebookContext([{index:0,type:'code',source}],1,50000*4,'whole')!;
 expect(context.cells[0].source).toBe(source);expect(context.coverage.limited).toBe(false);
});
it('extracts advertised capacity conservatively without inventing missing limits',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({data:[
  {id:'large',context_length:1048576,top_provider:{context_length:1000000}},
  {id:'local',max_model_len:131072},{id:'unknown'},
  {id:'invalid',context_length:'huge'},{id:'small',context_length:32768},{id:'small',context_length:65536}
 ]}))));
 expect(await fetchModelCatalog('https://example.test/v1','',{},new AbortController().signal)).toEqual([
  {id:'invalid'},{id:'large',contextWindow:1000000},{id:'local',contextWindow:131072},{id:'small',contextWindow:32768},{id:'unknown'}
 ]);
});
it('checks the final wire payload and counts output allowance',()=>{
 expect(fitsContextWindow({content:'a'.repeat(4000)},1000,4096)).toBe(true);
 expect(fitsContextWindow({content:'a'.repeat(16000)},4096,4096)).toBe(false);
 expect(fitsContextWindow({},80)).toBe(true);
});
it('rejects an estimated oversized direct request before any network call',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 const provider=new OpenAICompatibleProvider({id:'test',baseURL:'https://example.test/v1',apiKey:'',model:'small',headers:{},temperature:0.2,streaming:false,contextWindow:1024});
 await expect(async()=>{for await(const _ of provider.complete({prefix:'a'.repeat(8000),maxTokens:80})){/* no output */}}).rejects.toThrow('configured model context window');expect(fetch).not.toHaveBeenCalled();
});
