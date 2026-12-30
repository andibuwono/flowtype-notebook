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
it('uses the free space beside the cursor instead of covering a previous code line',()=>{
 const previous={left:100,top:110,right:500,bottom:129};
 const point=cuePosition({left:200,top:129,bottom:147},{width:160,height:24},{width:1000,height:600},{avoid:[previous],right:210,lineHeight:18});
 expect(point).toEqual({left:210,top:153});
});
it('keeps the cue inside the viewport and away from the code line above when it can',()=>{
 const above={left:100,top:100,right:500,bottom:120},below={left:100,top:138,right:500,bottom:156};
 const point=cuePosition({left:200,top:120,bottom:138},{width:160,height:24},{width:1000,height:600},{avoid:[above,below],right:210,lineHeight:18});
 expect(point.left).toBeGreaterThanOrEqual(8);expect(point.top).toBeGreaterThanOrEqual(8);
 expect(point.left+160).toBeLessThanOrEqual(992);expect(point.top+24).toBeLessThanOrEqual(592);
});
