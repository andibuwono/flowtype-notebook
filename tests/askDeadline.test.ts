import {afterEach,expect,it,vi} from 'vitest';
import {AskDeadline,ASK_IDLE_MS,ASK_MAX_DURATION_MS} from '../src/AskDeadline';
import {observeResponse} from '../src/utils/activity';
afterEach(()=>vi.useRealTimers());
it('allows slow first responses beyond the former 30/60-second cutoffs',async()=>{
 vi.useFakeTimers();const expire=vi.fn(),deadline=new AskDeadline(expire);
 await vi.advanceTimersByTimeAsync(90_000);expect(expire).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(30_000);expect(expire).toHaveBeenCalledOnce();expect(deadline.reason).toBe('idle');expect(deadline.message).toContain('2 minutes');
});
it('keeps active requests alive without extending the absolute limit',async()=>{
 vi.useFakeTimers();const expire=vi.fn(),deadline=new AskDeadline(expire);
 for(let elapsed=0;elapsed<ASK_MAX_DURATION_MS-90_000;elapsed+=90_000){await vi.advanceTimersByTimeAsync(90_000);deadline.activity();expect(expire).not.toHaveBeenCalled();}
 await vi.advanceTimersByTimeAsync(90_000);expect(expire).toHaveBeenCalledOnce();expect(deadline.reason).toBe('maximum');expect(deadline.message).toContain('15-minute');
});
it('expires after a stream stalls and cleans up on stop/success',async()=>{
 vi.useFakeTimers();const expire=vi.fn(),deadline=new AskDeadline(expire);
 await vi.advanceTimersByTimeAsync(90_000);deadline.activity();await vi.advanceTimersByTimeAsync(ASK_IDLE_MS-1);expect(expire).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(1);expect(expire).toHaveBeenCalledOnce();deadline.activity();await vi.advanceTimersByTimeAsync(ASK_MAX_DURATION_MS);expect(expire).toHaveBeenCalledOnce();
 const next=new AskDeadline(expire);next.close();next.activity();await vi.advanceTimersByTimeAsync(ASK_MAX_DURATION_MS);expect(expire).toHaveBeenCalledOnce();expect(vi.getTimerCount()).toBe(0);
});
it('counts actual streamed bytes, including hidden reasoning and keepalives, without altering them',async()=>{
 const activity=vi.fn();let controller!:ReadableStreamDefaultController<Uint8Array>;
 const response=observeResponse(new Response(new ReadableStream({start(c){controller=c;}}),{headers:{'x-request-id':'synthetic'}}),activity);
 expect(activity).toHaveBeenCalledOnce();expect(response.headers.get('x-request-id')).toBe('synthetic');
 const reader=response.body!.getReader(),encoder=new TextEncoder();
 for(const raw of [': keepalive\n\n','data: {"choices":[{"delta":{"reasoning_content":"private reasoning"}}]}\n\n']){
  const pending=reader.read();controller.enqueue(encoder.encode(raw));expect(new TextDecoder().decode((await pending).value)).toBe(raw);
 }
 expect(activity).toHaveBeenCalledTimes(3);controller.close();await reader.read();
 const original=new Response('unchanged');expect(observeResponse(original)).toBe(original);
});
it('signals prolonged provider silence and clears the notice timer on close',async()=>{
 vi.useFakeTimers();const warning=vi.fn(),deadline=new AskDeadline(vi.fn(),ASK_IDLE_MS,ASK_MAX_DURATION_MS,warning);
 await vi.advanceTimersByTimeAsync(29000);deadline.activity();
 await vi.advanceTimersByTimeAsync(29999);expect(warning).not.toHaveBeenCalled();
 await vi.advanceTimersByTimeAsync(1);expect(warning).toHaveBeenCalledOnce();deadline.close();expect(vi.getTimerCount()).toBe(0);
});
