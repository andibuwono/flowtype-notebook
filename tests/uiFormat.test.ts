import {describe,it,expect} from 'vitest';
import {cellSetLabel} from '../src/UIFormat';
describe('cell scope labels',()=>{
 it('does not imply edits to gaps in a selection',()=>expect(cellSetLabel([1,3])).toBe('Cells 2, 4'));
 it('groups only consecutive cells and deduplicates',()=>expect(cellSetLabel([5,1,2,3,5])).toBe('Cells 2–4, 6'));
 it('labels one cell',()=>expect(cellSetLabel([0])).toBe('Cell 1'));
});
