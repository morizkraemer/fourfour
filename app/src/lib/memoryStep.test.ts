import { describe, expect, it } from 'vitest';
import { memoryCueAt, memoryCueStep } from './memoryStep.ts';

const TIMES = [10_000, 60_000, 120_000];

describe('memoryCueAt', () => {
  it('is the last cue at or before the playhead', () => {
    expect(memoryCueAt(TIMES, 0)).toBe(-1);
    expect(memoryCueAt(TIMES, 9_999)).toBe(0);
    expect(memoryCueAt(TIMES, 60_000)).toBe(1);
    expect(memoryCueAt(TIMES, 500_000)).toBe(2);
    expect(memoryCueAt([], 5_000)).toBe(-1);
  });
});

describe('memoryCueStep', () => {
  it('goes forward one cue and stops at the last', () => {
    expect(memoryCueStep(TIMES, 0, 1)).toBe(0);
    expect(memoryCueStep(TIMES, 10_000, 1)).toBe(1);
    expect(memoryCueStep(TIMES, 120_000, 1)).toBeNull();
  });

  it('goes back one cue right after a cue fired, else to the start of the current one', () => {
    expect(memoryCueStep(TIMES, 60_500, -1)).toBe(0);
    expect(memoryCueStep(TIMES, 70_000, -1)).toBe(1);
    expect(memoryCueStep(TIMES, 10_200, -1)).toBeNull();
    expect(memoryCueStep(TIMES, 5_000, -1)).toBeNull();
  });

  it('has nowhere to go without cues', () => {
    expect(memoryCueStep([], 5_000, 1)).toBeNull();
    expect(memoryCueStep([], 5_000, -1)).toBeNull();
  });
});
