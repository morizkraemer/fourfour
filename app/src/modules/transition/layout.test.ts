import { describe, expect, it } from 'vitest';
import { cueBlockWidth, shownBlock, sideWidth, type ShownBlock } from './layout.ts';

describe('the hot cue block', () => {
  it('is the slim "+" without hot cues, one column up to four and two from the fifth on', () => {
    expect([0, 1, 3, 4, 5, 8].map(cueBlockWidth)).toEqual([20, 63, 63, 88, 131, 131]);
  });

  it('keeps four hot cues in one column: only the slim "+" is added beside it', () => {
    expect(cueBlockWidth(4) - cueBlockWidth(3)).toBe(25);
    expect(cueBlockWidth(4)).toBeLessThan(cueBlockWidth(5));
  });

  it('puts the waves behind it', () => {
    expect([0, 3, 4, 5].map((count) => sideWidth(cueBlockWidth(count)))).toEqual([91, 134, 159, 202]);
  });
});

describe('the block width that shows', () => {
  const run = (steps: [needed: number, tracks: string, hold: boolean][]) => {
    let last: ShownBlock | null = null;
    return steps.map(([needed, tracks, hold]) => (last = shownBlock(last, needed, tracks, hold)).width);
  };

  it('follows the cues when nothing holds it', () => {
    expect(run([[20, '1/', false], [131, '1/', false], [63, '1/', false], [20, '1/', false]])).toEqual([20, 131, 63, 20]);
  });

  it('keeps its width over a change of track during hotswap, and while the new cues are read', () => {
    expect(run([[131, '1/2', true], [20, '1/3', true], [63, '1/3', true], [20, '1/4', true]])).toEqual([131, 131, 131, 131]);
  });

  it('narrows at once when a hot cue is deleted during hotswap', () => {
    expect(run([[131, '1/2', true], [88, '1/2', true], [63, '1/2', true], [20, '1/2', true]])).toEqual([131, 88, 63, 20]);
    expect(run([[131, '1/2', true], [20, '1/3', true], [63, '1/3', true], [20, '1/3', true]])).toEqual([131, 131, 131, 20]);
  });

  it('gives the room back when hotswap is switched off', () => {
    expect(run([[131, '1/2', true], [20, '1/3', true], [20, '1/3', false]])).toEqual([131, 131, 20]);
  });
});
