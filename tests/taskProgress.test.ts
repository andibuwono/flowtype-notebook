import {afterEach,it,expect,vi} from 'vitest';
import {TaskProgress,elapsedLabel} from '../src/TaskProgress';
afterEach(()=>vi.useRealTimers());
it('shows elapsed time and retains request count while tool phases change',async()=>{
 vi.useFakeTimers();const update=vi.fn(),progress=new TaskProgress(update);progress.start();progress.record('Request 2/5 · Preparing changes…');
 await vi.advanceTimersByTimeAsync(48000);progress.record('Checking code…');
 expect(update.mock.lastCall![0]).toMatchObject({running:true,elapsed:48,request:'Request 2/5'});
 expect(update.mock.lastCall![0].steps).toEqual(['0s · Request 2/5 · Preparing changes…','48s · Checking code…']);
 progress.stop();await vi.advanceTimersByTimeAsync(10000);expect(update.mock.lastCall![0].elapsed).toBe(48);expect(vi.getTimerCount()).toBe(0);
});
it('deduplicates identical phases, bounds activity and clears on a new task/disposal',()=>{
 vi.useFakeTimers();const update=vi.fn(),progress=new TaskProgress(update);progress.start();progress.record('Streaming changes…');progress.record('Streaming changes…');expect(update.mock.lastCall![0].steps).toHaveLength(1);
 for(let step=0;step<80;step++)progress.record('Step '+step);expect(update.mock.lastCall![0].steps).toHaveLength(40);
 progress.start();expect(update.mock.lastCall![0]).toMatchObject({elapsed:0,request:'',steps:[]});progress.clear();expect(vi.getTimerCount()).toBe(0);
 expect(elapsedLabel(125)).toBe('2m 5s');
});
