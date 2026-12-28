import { describe, expect, it } from 'vitest';
import type { BeatMarker } from './beatGrid.ts';
import { landingMs, type LandingBands } from './landing.ts';

const BEAT_MS = 500;
const BAR_MS = 4 * BEAT_MS;
const DURATION_MS = 300_000;
const COLUMNS = 1200;

function grid(durationMs = DURATION_MS, firstMs = 0): BeatMarker[] {
  const beats: BeatMarker[] = [];
  for (let i = 0; firstMs + i * BEAT_MS < durationMs; i++) beats.push({ time_ms: firstMs + i * BEAT_MS, bar_position: (i % 4) + 1 });
  return beats;
}

/** `[until, low, mid, high]` sections, `until` as a share of the track. */
function envelope(sections: Array<[number, number, number, number]>): LandingBands {
  const bands = { low: new Float32Array(COLUMNS), mid: new Float32Array(COLUMNS), high: new Float32Array(COLUMNS) };
  for (let i = 0; i < COLUMNS; i++) {
    const [, low, mid, high] = sections.find(([until]) => (i + 0.5) / COLUMNS < until) ?? sections[sections.length - 1];
    bands.low[i] = low;
    bands.mid[i] = mid;
    bands.high[i] = high;
  }
  return bands;
}

const land = (bands: LandingBands | null, beats = grid(), durationMs = DURATION_MS) => landingMs({ bands, beats, durationMs });
const QUIET: [number, number, number] = [0.05, 0.1, 0.1];
const LOUD: [number, number, number] = [0.9, 0.6, 0.5];

describe('where a hotswapped track starts', () => {
  it('is the first bar 1 of the loud section after a quiet intro', () => {
    const landing = land(envelope([[0.4, ...QUIET], [1, ...LOUD]]));
    expect(landing.aligned).toBe(true);
    // 80 % of the loudness is reached while up to a fifth of the 8 bars is still intro.
    expect(landing.ms).toBeGreaterThanOrEqual(0.4 * DURATION_MS - 2 * BAR_MS);
    expect(landing.ms).toBeLessThanOrEqual(0.4 * DURATION_MS + BAR_MS);
    expect(landing.ms % BAR_MS).toBe(0);
  });

  it('is not held back by a louder outro', () => {
    const landing = land(envelope([[0.3, ...QUIET], [0.7, 0.5, 0.3, 0.3], [1, 1, 1, 1]]));
    expect(landing.ms).toBeLessThan(0.32 * DURATION_MS);
    expect(landing.ms).toBeGreaterThan(0.27 * DURATION_MS);
  });

  it('prefers the kick to a pad-only breakdown that looks as tall', () => {
    const pad: [number, number, number] = [0.05, 0.9, 0.9];
    const kick: [number, number, number] = [0.9, 0.3, 0.2];
    const landing = land(envelope([[0.45, ...pad], [1, ...kick]]));
    expect(landing.ms).toBeGreaterThan(0.42 * DURATION_MS);
    expect(landing.ms).toBeLessThan(0.47 * DURATION_MS);
  });

  it('is the first bar 1 of the search range when the track is equally loud throughout', () => {
    expect(land(envelope([[1, ...LOUD]]))).toEqual({ ms: 0.2 * DURATION_MS, aligned: true });
    expect(land(envelope([[1, 0, 0, 0]]))).toEqual({ ms: 0.2 * DURATION_MS, aligned: true });
  });

  it('keeps to the bar 1 of a grid that starts late', () => {
    const landing = land(envelope([[1, ...LOUD]]), grid(DURATION_MS, 350));
    expect((landing.ms - 350) % BAR_MS).toBe(0);
  });

  it('is the bar 1 nearest 35 % without a waveform', () => {
    expect(land(null)).toEqual({ ms: 104_000, aligned: true });
    expect(land({ low: [], mid: [], high: [] })).toEqual({ ms: 104_000, aligned: true });
  });

  it('is the nearest beat when the grid has no bar 1', () => {
    const beats = grid().map((beat) => ({ ...beat, bar_position: 2 }));
    expect(land(envelope([[1, ...LOUD]]), beats)).toEqual({ ms: 105_000, aligned: true });
  });

  it('is 35 % in, unsynced, without a grid', () => {
    expect(land(envelope([[1, ...LOUD]]), [])).toEqual({ ms: 105_000, aligned: false });
    expect(land(null, [{ time_ms: 0, bar_position: 1 }])).toEqual({ ms: 105_000, aligned: false });
  });

  it('still finds a bar 1 in a track shorter than 8 bars', () => {
    const durationMs = 12_000;
    const landing = land(envelope([[1, ...LOUD]]), grid(durationMs), durationMs);
    expect(landing).toEqual({ ms: 4_000, aligned: true });
    expect(land(envelope([[1, ...LOUD]]), grid(1_500), 1_500)).toEqual({ ms: 0, aligned: true });
    expect(land(null, [], 0)).toEqual({ ms: 0, aligned: false });
  });
});
