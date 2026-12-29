import { beatIntervalMs, type BeatMarker } from './beatGrid.ts';
import type { LandingBands } from './landing.ts';

/** Of the loudest column of the track: over the faint hiss of a rip, under a quiet intro, which is music already. */
const SOUND_LEVEL = 0.02;
/** How far, in beats, the first sound may lie behind a bar 1 that still counts as its bar: a grid is not exact. */
const LATE_BEATS = 0.25;

/** Where the first sound of the track is, 0 without a waveform. */
export function musicStartMs(bands: LandingBands | null, durationMs: number): number {
  const columns = bands?.low.length ?? 0;
  if (!bands || !columns) return 0;
  const level = (i: number) => Math.max(bands.low[i], bands.mid[i], bands.high[i]);
  let loudest = 0;
  for (let i = 0; i < columns; i++) loudest = Math.max(loudest, level(i));
  if (!(loudest > 0)) return 0;
  let first = 0;
  while (level(first) < loudest * SOUND_LEVEL) first++;
  return (first / columns) * durationMs;
}

/**
 * The first bar 1 of the grid once the music has started, null without a grid. Grids reach back to the start of the
 * file, so the first bar 1 of all may lie in silence. After a pickup it is the bar 1 the pickup leads to.
 */
export function firstBarMs(input: { bands: LandingBands | null; beats: BeatMarker[]; durationMs: number }): number | null {
  const { bands, beats, durationMs } = input;
  const interval = beatIntervalMs(beats);
  if (interval === null || !(interval > 0)) return null;
  const bars = beats.filter((beat) => beat.bar_position === 1);
  if (!bars.length) return null;
  const from = musicStartMs(bands, durationMs) - LATE_BEATS * interval;
  return (bars.find((beat) => beat.time_ms >= from) ?? bars[0]).time_ms;
}
