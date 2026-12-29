import { describe, expect, it } from 'vitest';
import { FILTER_OFF, filterCutoffHz, filterLabel, midCutDb, snapFilter, stepFilter } from '../../../prototyping/viewport/design-system/utils/filter.js';

describe('filterCutoffHz', () => {
  it('is only there right of the middle', () => {
    for (const value of [0, 0.03, -0.03, 0.01, -0.5]) expect(filterCutoffHz(value)).toBeNull();
    expect(filterCutoffHz(0.031)).not.toBeNull();
  });

  it('sweeps the high-pass from 20 Hz up to 8 kHz, exponentially, and stays at the end', () => {
    expect(filterCutoffHz(0.030001)).toBeCloseTo(20, 2);
    expect(filterCutoffHz(FILTER_OFF + (1 - FILTER_OFF) / 2)).toBeCloseTo(Math.sqrt(20 * 8000), 6);
    expect(filterCutoffHz(1)).toBeCloseTo(8000, 6);
    expect(filterCutoffHz(3)).toBeCloseTo(8000, 6);
  });
});

describe('midCutDb', () => {
  it('goes from nothing at the detent to -24 dB at the left end', () => {
    for (const value of [0, -0.03, 0.5]) expect(midCutDb(value)).toBe(0);
    expect(midCutDb(-FILTER_OFF - (1 - FILTER_OFF) / 2)).toBeCloseTo(-12, 6);
    expect(midCutDb(-1)).toBeCloseTo(-24, 6);
    expect(midCutDb(-3)).toBeCloseTo(-24, 6);
  });
});

describe('filterLabel', () => {
  it('names the side and how far it goes', () => {
    expect(filterLabel(0)).toBe('Off');
    expect(filterLabel(-1)).toBe('MID -24 dB');
    expect(filterLabel(-0.04)).toBe('MID -1 dB');
    expect(filterLabel(1)).toBe('HP 8.0 kHz');
    expect(filterLabel(0.5)).toMatch(/^HP \d+0 Hz$/);
  });
});

describe('knob steps', () => {
  it('leaves the off zone at its edge, so the first small step is heard', () => {
    expect(stepFilter(0, 0.01)).toBeCloseTo(0.04);
    expect(stepFilter(0, -0.01)).toBeCloseTo(-0.04);
  });
  it('stops at off on the way through and at the ends', () => {
    expect(stepFilter(0.04, -0.05)).toBe(0);
    expect(stepFilter(-0.1, 0.2)).toBe(0);
    expect(stepFilter(0.98, 0.05)).toBe(1);
  });
  it('rests at exactly 0 inside the detent', () => {
    expect(snapFilter(0.029)).toBe(0);
    expect(snapFilter(-0.5)).toBe(-0.5);
  });
});
