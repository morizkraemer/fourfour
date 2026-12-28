import { describe, expect, it } from 'vitest';
import { followRatio } from './followTempo.ts';

describe('the tempo of a follower', () => {
  it.each([
    [126, 1, 120, 1.05],
    [120, 1.1, 120, 1.1],
    [140, 1, 70, 1],
    [70, 1, 140, 1],
    [174, 1, 90, 174 / 180],
  ])('Master %i BPM at x%f, own %i BPM', (master, ratio, own, expected) => {
    expect(followRatio(master, ratio, own).ratio).toBeCloseTo(expected);
  });

  it('keeps half, same or double time until another is over 5 % nearer', () => {
    expect(followRatio(143, 1, 100, 1).multiplier).toBe(1);
    expect(followRatio(150, 1, 100, 1).multiplier).toBe(0.5);
  });
});
