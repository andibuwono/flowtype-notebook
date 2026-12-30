import {applyFisheyeDots,fisheyeWeight} from '../src/VerticalDots';
import {describe,expect,it} from 'vitest';

describe('vertical fisheye dot weights',()=>{
  it('keeps two-point rails neutral and symmetric around the active dot',()=>{
    expect([0,1].map(index=>fisheyeWeight(index,2,0))).toEqual([1,1]);
    const weights=[0,1,2,3,4].map(index=>fisheyeWeight(index,5,2));
    expect(weights).toEqual([...weights].reverse());
    expect(weights[2]).toBeGreaterThan(weights[1]);
    expect(weights[1]).toBeGreaterThan(weights[0]);
  });
  it('expands the active dot and neighbors while compressing distant dots',()=>{
    const weights=[0,1,2,3,4,5].map(index=>fisheyeWeight(index,6,2));
    expect(weights[2]).toBeGreaterThan(weights[1]);
    expect(weights[1]).toBeGreaterThan(weights[4]);
    expect(weights[4]).toBeGreaterThan(weights[5]);
    expect(weights[0]).toBeCloseTo(1);
  });
  it('damps the fisheye expansion at rail edges',()=>{
    const center=fisheyeWeight(3,7,3),edge=fisheyeWeight(0,7,0);
    expect(center).toBeGreaterThan(edge);
    expect(edge).toBeGreaterThan(1);
  });
  it('writes the computed weights as CSS custom properties',()=>{
    const written:string[]=[];
    const dots=Array.from({length:4},()=>({style:{setProperty:(name:string,value:string)=>written.push(`${name}=${value}`)}}));
    applyFisheyeDots(dots as unknown as HTMLElement[],1);
    expect(written).toEqual(expect.arrayContaining(['--ft-dot-weight=1.000','--ft-dot-weight=1.737']));
    expect(written).toHaveLength(4);
  });
});
