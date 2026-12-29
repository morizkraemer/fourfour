import { describe, expect, it } from 'vitest';
import type { Align } from '../services/playback.svelte.ts';
import type { BeatMarker } from './beatGrid.ts';
import { shownStartMs } from './alignedStart.ts';

function grid(bpm: number, firstMs: number, count = 400): BeatMarker[] {
  return Array.from({ length: count }, (_, i) => ({ time_ms: firstMs + (i * 60_000) / bpm, bar_position: (i % 4) + 1 }));
}
/** Beats since the first one of `grid(bpm, firstMs)`. */
const beatOf = (ms: number, bpm: number, firstMs: number) => ((ms - firstMs) * bpm) / 60_000;
const offBy = (x: number, period: number) => Math.abs(x - Math.round(x / period) * period);

function start(bpm: number, ms: number, align: Align, runningBpm: number, positionMs: number, locked = true) {
  const multiple = [1, 0.5, 2].reduce((best, m) => (Math.abs(Math.log((runningBpm / bpm) * m)) < Math.abs(Math.log((runningBpm / bpm) * best)) ? m : best));
  const ratio = locked ? (runningBpm / bpm) * multiple : 1;
  const running = { beats: grid(runningBpm, 130), positionMs, ratio: 1 };
  return { shown: shownStartMs({ ms, align, beats: grid(bpm, 350), ratio, stretched: ratio !== 1, running }), ratio };
}

describe('where an aligned start is shown', () => {
  const landing = 350 + (32 * 60_000) / 126;

  it.each([10_000, 10_777, 11_600, 12_123.4])('bar on bar with a deck at %d ms, going on from the bar asked for', (at) => {
    for (const locked of [true, false]) {
      const { shown } = start(126, landing, 'bar', 120, at, locked);
      const lead = locked ? 0 : (10 * (126 - 120)) / 60_000;
      expect(offBy(beatOf(shown, 126, 350) - beatOf(at, 120, 130), 4)).toBeLessThan(1e-6 + lead);
      expect(shown).toBeGreaterThan(landing - 60);
      expect(shown).toBeLessThan(landing + 240_000 / 126);
    }
  });

  it('beat on beat at most half a beat from the place asked for, before the lead', () => {
    for (const ms of [20_000, 20_111, 20_333]) {
      const { shown } = start(126, ms, 'beat', 120, 10_777);
      expect(offBy(beatOf(shown, 126, 350) - beatOf(10_777, 120, 130), 1)).toBeLessThan(1e-6);
      expect(Math.abs(shown - ms)).toBeLessThan(30_000 / 126 + 60);
    }
  });

  it('at half and double time on the beats both decks share', () => {
    const half = start(70, 350 + (32 * 60_000) / 70, 'bar', 140, 10_777).shown;
    expect(offBy(2 * beatOf(half, 70, 350) - beatOf(10_777, 140, 130), 4)).toBeLessThan(1e-6);
    const double = start(140, 350 + (32 * 60_000) / 140, 'bar', 70, 10_777).shown;
    expect(offBy(beatOf(double, 140, 350) - 2 * beatOf(10_777, 70, 130), 4)).toBeLessThan(1e-6);
  });

  it('is the place asked for without alignment, a grid or a deck that plays, and never before the track', () => {
    const running = { beats: grid(120, 130), positionMs: 5_000, ratio: 1 };
    const asked = { ms: 7_000, align: 'bar' as Align, beats: grid(126, 350), ratio: 1, stretched: false, running };
    expect(shownStartMs({ ...asked, align: 'none' })).toBe(7_000);
    expect(shownStartMs({ ...asked, beats: [] })).toBe(7_000);
    expect(shownStartMs({ ...asked, running: null })).toBe(7_000);
    expect(shownStartMs({ ...asked, running: { ...running, beats: [] } })).toBe(7_000);
    for (let at = 5_000; at < 5_500; at += 25) {
      expect(shownStartMs({ ...asked, ms: 0, align: 'beat', running: { ...running, positionMs: at } })).toBeGreaterThanOrEqual(0);
    }
  });
});
