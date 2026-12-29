import { describe, expect, it } from 'vitest';
import { cueCells, cueColumns, shownColumns, sideWidth, type CueColumns, type ShownColumns } from './layout.ts';

describe('the hot cue block', () => {
  it('counts "+" as the next cell until all eight are set', () => {
    expect([0, 3, 4, 7, 8].map(cueCells)).toEqual([1, 4, 5, 8, 8]);
  });

  it('has no column without hot cues, one up to three and two from four on, where "+" starts the second', () => {
    expect([0, 1, 3, 4, 5, 8].map(cueColumns)).toEqual([0, 1, 1, 2, 2, 2]);
  });

  it('leaves only the slim "+" beside the buttons when there is no column', () => {
    expect([0, 1, 2].map((columns) => sideWidth(columns as CueColumns))).toEqual([91, 134, 202]);
  });
});

describe('the columns that show', () => {
  const run = (steps: [needed: CueColumns, tracks: string, hold: boolean][]) => {
    let last: ShownColumns | null = null;
    return steps.map(([needed, tracks, hold]) => (last = shownColumns(last, needed, tracks, hold)).columns);
  };

  it('follow the cues when nothing holds them', () => {
    expect(run([[0, '1/', false], [2, '1/', false], [1, '1/', false], [0, '1/', false]])).toEqual([0, 2, 1, 0]);
  });

  it('keep their width over a change of track during hotswap, and while the new cues are read', () => {
    expect(run([[2, '1/2', true], [0, '1/3', true], [1, '1/3', true], [0, '1/4', true]])).toEqual([2, 2, 2, 2]);
  });

  it('narrow at once when a hot cue is deleted during hotswap', () => {
    expect(run([[2, '1/2', true], [1, '1/2', true], [0, '1/2', true]])).toEqual([2, 1, 0]);
    expect(run([[2, '1/2', true], [0, '1/3', true], [1, '1/3', true], [0, '1/3', true]])).toEqual([2, 2, 2, 0]);
  });

  it('give the room back when hotswap is switched off', () => {
    expect(run([[2, '1/2', true], [0, '1/3', true], [0, '1/3', false]])).toEqual([2, 2, 0]);
  });
});
