import {afterEach,expect,it,vi} from 'vitest';
import {StreamPreview} from '../src/StreamPreview';
afterEach(()=>vi.useRealTimers());
it('coalesces rapid snapshots and renders before the response is complete',async()=>{
 vi.useFakeTimers();const render=vi.fn(async()=>{}),preview=new StreamPreview(render);
 preview.push('a');preview.push('ab');await vi.advanceTimersByTimeAsync(59);expect(render).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(1);expect(render).toHaveBeenCalledExactlyOnceWith('ab');
 preview.push('abc');await vi.advanceTimersByTimeAsync(60);expect(render).toHaveBeenLastCalledWith('abc');preview.close();
});
it('serializes asynchronous renderers and keeps only the latest waiting snapshot',async()=>{
 vi.useFakeTimers();let release!:()=>void;const render=vi.fn().mockImplementationOnce(()=>new Promise<void>(resolve=>release=resolve)).mockResolvedValue(undefined),preview=new StreamPreview(render);
 preview.push('first');await vi.advanceTimersByTimeAsync(60);preview.push('second');preview.push('third');
 await vi.advanceTimersByTimeAsync(120);expect(render).toHaveBeenCalledTimes(1);
 release();await vi.advanceTimersByTimeAsync(60);expect(render).toHaveBeenCalledTimes(2);expect(render).toHaveBeenLastCalledWith('third');preview.close();
});
it('drops queued output on cancellation/finalization and never restarts after an in-flight render',async()=>{
 vi.useFakeTimers();let release!:()=>void;const render=vi.fn(()=>new Promise<void>(resolve=>release=resolve)),preview=new StreamPreview(render);
 preview.push('first');await vi.advanceTimersByTimeAsync(60);preview.push('obsolete');preview.close();expect(preview.isClosed).toBe(true);
 release();preview.push('late');await vi.advanceTimersByTimeAsync(500);expect(render).toHaveBeenCalledTimes(1);
 const next=new StreamPreview(render);next.push('queued');next.close();await vi.advanceTimersByTimeAsync(500);expect(render).toHaveBeenCalledTimes(1);
});
it('bounds previews and isolates renderer errors from final result validation',async()=>{
 vi.useFakeTimers();const render=vi.fn().mockRejectedValueOnce(new Error('renderer failed')).mockResolvedValue(undefined),preview=new StreamPreview(render);
 preview.push('x'.repeat(128001));await vi.advanceTimersByTimeAsync(60);expect(render).not.toHaveBeenCalled();
 preview.push('first');await vi.advanceTimersByTimeAsync(60);preview.push('second');await vi.advanceTimersByTimeAsync(60);expect(render).toHaveBeenLastCalledWith('second');preview.close();
});
