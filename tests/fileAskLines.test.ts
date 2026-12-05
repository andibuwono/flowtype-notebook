import {Text} from '@codemirror/state';
import {expect,it} from 'vitest';
import {fileAskLines} from '../src/FileAskLines';

const doc=Text.of(['first','  price = 2','', 'last']);
it.each([
  [8,10,2,2,'  price = 2'],
  [8,8,2,2,'  price = 2'],
  [3,9,1,2,'first\n  price = 2'],
  [3,doc.line(2).from,1,1,'first'],
  [doc.line(3).from,doc.line(4).from,3,3,''],
  [doc.length,doc.length,4,4,'last']
] as const)('resolves offsets %i..%i to complete lines',(from,to,firstLine,lastLine,text)=>{
  const range=fileAskLines(doc,from,to);
  expect([range.firstLine,range.lastLine]).toEqual([firstLine,lastLine]);
  expect(doc.sliceString(range.from,range.to)).toBe(text);
});
