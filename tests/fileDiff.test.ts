import {describe,expect,it} from 'vitest';
import {fileDiffHunks} from '../src/FileDiff';

describe('file multi-hunk review',()=>{
  const original=Array.from({length:120},(_,index)=>`line ${index+1}`);
  it('keeps a small change as one hunk without navigation noise',()=>{
    const changed=[...original];changed[10]='changed 11';
    const {hunks}=fileDiffHunks(original.join('\n'),changed.join('\n'));
    expect(hunks).toHaveLength(1);
    expect(hunks[0].startLine).toBe(11);
    expect(hunks[0].display.some(line=>line.kind==='remove'&&line.text==='line 11')).toBe(true);
  });
  it('splits distant changes into hunks and counts collapsed unchanged lines',()=>{
    const changed=[...original];changed[4]='changed 5';changed[80]='changed 81';
    const {hunks,gapAfter}=fileDiffHunks(original.join('\n'),changed.join('\n'));
    expect(hunks).toHaveLength(2);
    expect(hunks.map(hunk=>[hunk.startLine,hunk.endLine])).toEqual([[5,5],[81,81]]);
    expect(hunks[0].gapBefore).toBe(3);
    expect(hunks[1].gapBefore).toBe(73);
    expect(gapAfter).toBe(38);
  });
});
