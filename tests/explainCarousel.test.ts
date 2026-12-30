import {explanationEntries,fallbackExplainSummaries,parseChunkSummaries,parseExplainSummaries,summarySentenceForCell,summarySentenceForChunk} from '../src/ExplainCarousel';
import {describe,expect,it} from 'vitest';

describe('Explain per-cell summaries',()=>{
  it('extracts the cell summaries section and removes it from the answer body',()=>{
    const markdown=['### In brief','Cell 2 divides orders.','','### Cell summaries','- @cell 2: Divides total orders by the count.','- **Cell 3**: Calls the average with an empty list.',''].join('\n');
    const {body,summaries}=parseExplainSummaries(markdown);
    expect(body).toBe('### In brief\nCell 2 divides orders.');
    expect([...summaries]).toEqual([[2,'Divides total orders by the count.'],[3,'Calls the average with an empty list.']]);
  });
  it('accepts a bold summary heading and bold cell labels',()=>{
    const markdown=['In brief: cells are simple.','','**Cell summaries**','- **Cell 1:** Assigns a constant.','- **Cell 4:** Sets a flag.'].join('\n');
    const {body,summaries}=parseExplainSummaries(markdown);
    expect(body).toBe('In brief: cells are simple.');
    expect(summaries.get(1)).toBe('Assigns a constant.');
    expect(summaries.get(4)).toBe('Sets a flag.');
  });
  it('keeps selected cells in selection order and appends cited extras',()=>{
    const entries=explanationEntries(new Map([[1,'First'],[2,'Second'],[5,'Third']]),[2,5]);
    expect(entries).toEqual([{cell:2,text:'Second'},{cell:5,text:'Third'},{cell:1,text:'First'}]);
  });
  it('falls back to the answer sentence for a cell when the model omits summaries',()=>{
    const body='Cell 2 totals the orders. Cell 3 passes an empty list and fails with ZeroDivisionError.';
    expect(summarySentenceForCell(body,3)).toBe('Cell 3 passes an empty list and fails with ZeroDivisionError.');
    expect(fallbackExplainSummaries(body,[2,3]).get(2)).toContain('totals the orders');
  });
  it('extracts per-chunk summaries for file explanations and falls back to the answer sentence',()=>{
    const markdown=['@chunk 1 updates the helper. @chunk 2 handles empty totals.','','### Chunk summaries','- @chunk 1: Adds the empty-order guard.','- **Chunk 2**: Returns an empty Series before sorting.',''].join('\n');
    const {body,summaries}=parseChunkSummaries(markdown);
    expect(body).toBe('@chunk 1 updates the helper. @chunk 2 handles empty totals.');
    expect(summaries.get(1)).toBe('Adds the empty-order guard.');
    expect(summaries.get(2)).toBe('Returns an empty Series before sorting.');
    expect(summarySentenceForChunk('Chunk 2 guards against an empty store. Chunk 1 keeps rows.',2)).toContain('guards against');
  });
});
