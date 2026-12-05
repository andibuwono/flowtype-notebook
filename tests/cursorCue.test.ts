import {it,expect} from 'vitest';
import {cuePosition} from '../src/CursorCue';
it('keeps the cue beside the cursor without covering its line',()=>{
 const point=cuePosition({left:200,top:120,bottom:140},{width:160,height:24},{width:1000,height:600});
 expect(point).toEqual({left:210,top:90});
});
it('fits narrow viewports and flips below a cursor at the top edge',()=>{
 const point=cuePosition({left:355,top:4,bottom:24},{width:180,height:24},{width:375,height:600});
 expect(point).toEqual({left:187,top:30});expect(point.left+180).toBeLessThanOrEqual(367);
});
