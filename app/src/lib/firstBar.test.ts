import { describe, expect, it } from 'vitest';
import type { BeatMarker } from './beatGrid.ts';
import { firstBarMs } from './firstBar.ts';

const DURATION_MS = 60_000;
/** 120 BPM; the grid reaches back to the start of the file as ours do, bar 1 on beat `barOne`. */
const grid = (firstMs = 100, barOne = 0): BeatMarker[] =>
  Array.from({ length: 118 }, (_, i) => ({ time_ms: firstMs + i * 500, bar_position: ((i - barOne + 4) % 4) + 1 }));

/** 150 columns per second: quiet noise until `soundMs`, then music. */
function bands(soundMs: number, noise = 0) {
  const column = (level: number) => Float32Array.from({ length: 9_000 }, (_, i) => (i >= (soundMs * 150) / 1000 ? level : noise));
  return { low: column(0.8), mid: column(0.4), high: column(0.2) };
}
const first = (soundMs: number, beats = grid(), noise = 0) => firstBarMs({ bands: bands(soundMs, noise), beats, durationMs: DURATION_MS });

describe('the first bar of a track', () => {
  it('is the first bar 1 of the grid when the music starts at once', () => {
    expect(first(0)).toBe(100);
    expect(first(0, grid(100, 2))).toBe(1_100);
  });

  it('is never one in the silence or the hiss before the music', () => {
    expect(first(4_100)).toBe(4_100);
    expect(first(4_100, grid(), 0.01)).toBe(4_100);
  });

  it('is in a quiet intro, not where the track gets loud', () => {
    expect(first(20_100, grid(), 0.03)).toBe(100);
  });

  it('allows for a sound a little before or behind its bar 1', () => {
    expect(first(4_060)).toBe(4_100);
    expect(first(4_190)).toBe(4_100);
  });

  it('after a pickup is the bar 1 the pickup leads to', () => {
    for (const pickupMs of [2_600, 3_600, 3_900]) expect(first(pickupMs)).toBe(4_100);
  });

  it('counts from the start of the file without a waveform, and is none without a grid', () => {
    expect(firstBarMs({ bands: null, beats: grid(), durationMs: DURATION_MS })).toBe(100);
    expect(first(59_900)).toBe(100);
    expect(first(0, [])).toBeNull();
    expect(first(0, grid().slice(0, 1))).toBeNull();
  });
});
