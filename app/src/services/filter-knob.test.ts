import { describe, expect, it } from 'vitest';
import { FILTER_OFF, filterCutoffHz, filterLabel, snapFilter, stepFilter } from '../../../prototyping/viewport/design-system/utils/filter.js';

describe('filterCutoffHz', () => {
  it('is off around the middle', () => {
    for (const value of [0, 0.03, -0.03, 0.01]) expect(filterCutoffHz(value)).toBeNull();
    expect(filterCutoffHz(0.031)).not.toBeNull();
  });

  it('sweeps the low-pass from 20 kHz down to 80 Hz and the high-pass from 20 Hz up to 8 kHz', () => {
    expect(filterCutoffHz(-0.030001)).toBeCloseTo(20000, 0);
    expect(filterCutoffHz(-1)).toBeCloseTo(80, 6);
    expect(filterCutoffHz(0.030001)).toBeCloseTo(20, 2);
    expect(filterCutoffHz(1)).toBeCloseTo(8000, 6);
  });

  it('is exponential: the middle of the travel is the geometric mean of the ends', () => {
    const middle = FILTER_OFF + (1 - FILTER_OFF) / 2;
    expect(filterCutoffHz(-middle)).toBeCloseTo(Math.sqrt(20000 * 80), 6);
    expect(filterCutoffHz(middle)).toBeCloseTo(Math.sqrt(20 * 8000), 6);
  });

  it('stays at the ends outside -1..1', () => {
    expect(filterCutoffHz(-3)).toBeCloseTo(80, 6);
    expect(filterCutoffHz(3)).toBeCloseTo(8000, 6);
  });
});

describe('filterLabel', () => {
  it('names the side and the cut-off with two digits', () => {
    expect(filterLabel(0)).toBe('Off');
    expect(filterLabel(-1)).toBe('LP 80 Hz');
    expect(filterLabel(1)).toBe('HP 8.0 kHz');
    expect(filterLabel(-0.04)).toBe('LP 19 kHz');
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
