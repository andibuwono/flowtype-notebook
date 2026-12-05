import {expect,it} from 'vitest';
import {taskSummary,type TaskSummaryInput} from '../src/TaskSummary';
import {fitAskWindow,shouldFloatAsk} from '../src/WindowGeometry';
const idle:TaskSummaryInput={busy:false,waiting:false,changes:0,answer:false,stages:0,appliedStages:0,phase:'',failed:false,stopped:false};
it('prioritizes clarification and generation over partial streamed proposals',()=>{
 expect(taskSummary({...idle,busy:true,changes:3,phase:'Checking code…'})).toMatchObject({state:'working',label:'Checking code…'});
 expect(taskSummary({...idle,busy:true,waiting:true,changes:3})).toMatchObject({state:'waiting'});
});
it('never labels failed or stopped partial results ready for Apply',()=>{
 expect(taskSummary({...idle,failed:true,changes:2})).toMatchObject({state:'failed'});
 expect(taskSummary({...idle,stopped:true,changes:2})).toMatchObject({state:'stopped'});
 expect(taskSummary({...idle,changes:2})).toMatchObject({state:'review',label:'2 cells ready for review'});
});
it('distinguishes explanations, stage checkpoints, completion and unchanged results',()=>{
 expect(taskSummary({...idle,answer:true})).toMatchObject({label:'Explanation ready'});
 expect(taskSummary({...idle,stages:3,appliedStages:1})).toMatchObject({label:'1 / 3 stages applied'});
 expect(taskSummary({...idle,stages:3,appliedStages:3})).toMatchObject({label:'Task complete'});
 expect(taskSummary({...idle,phase:'No changes proposed.'})).toMatchObject({label:'No changes proposed'});
});
it('keeps the floating card reachable after mobile keyboard and viewport changes',()=>{
 expect(fitAskWindow({left:1000,top:700,width:640,height:640},{left:0,top:200,width:390,height:320})).toEqual({left:8,top:208,width:374,height:304});
 expect(fitAskWindow({left:-500,top:-900,width:640,height:440},{left:10,top:20,width:1440,height:900})).toEqual({left:18,top:28,width:640,height:440});
});
it('embeds the card while its home is visible, and floats outside the notebook viewport',()=>{
 expect(shouldFloatAsk(200,90,850,false)).toBe(false);
 expect(shouldFloatAsk(87,90,850,false)).toBe(true);
 expect(shouldFloatAsk(830,90,850,false)).toBe(true);
 expect(shouldFloatAsk(200,90,850,true)).toBe(false);
});
it('uses a small return margin to avoid flapping at a scroll boundary',()=>{
 expect(shouldFloatAsk(88.5,90,850,true)).toBe(true);
 expect(shouldFloatAsk(89.5,90,850,true)).toBe(false);
 expect(shouldFloatAsk(90.609375,91,850,true)).toBe(false);
});
