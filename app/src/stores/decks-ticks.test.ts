import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { invalidateAnalysisCache } from '../services/tauri.svelte.ts';
import type { DeckTick } from '../services/playback.svelte.ts';
import { DURATION_MS, payload, row, settle } from './deck-fixtures.env.ts';
import { decks, hotswapPick, loadToDeck, toggleHotswap } from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { library } from './library.svelte.ts';
import { clearPlayerTrack, cuePreviewStart, cuePreviewStop } from './player.svelte.ts';

const { a, b } = decks;
const invokeMock = vi.mocked(invoke);
const running = (position_ms: number, extra: Partial<DeckTick> = {}): Partial<DeckTick> => ({
  loaded: true,
  playing: true,
  duration_ms: DURATION_MS,
  position_ms,
  ...extra,
});
const positionOf = (deck: typeof a) => Math.round(deck.state.progress * DURATION_MS);

/** The deck plays track `id`, and the engine has reported `positionMs`. */
async function playAt(deck: 'a' | 'b', id: number, positionMs: number) {
  await loadToDeck(deck, row(id), { play: true });
  await settle();
  engine.tick({ [deck]: running(positionMs) });
}

beforeEach(async () => {
  vi.useFakeTimers();
  invalidateAnalysisCache();
  library.tracks = [row(1), row(2), row(3)];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string): Promise<any> => (command === 'get_analysis_data' ? payload() : undefined));
  clearPlayerTrack();
  await settle();
  await vi.advanceTimersByTimeAsync(600);
  engine.clear();
});

afterEach(() => {
  engine.release();
  vi.useRealTimers();
});

describe('a tick from before the last command', () => {
  it.each([
    ['unanswered', true],
    ['answered', false],
  ])('never brings back the old track after a load (%s)', async (_name, unanswered) => {
    await playAt('a', 1, 90_000);
    const old = engine.seq.a;
    if (unanswered) engine.hold();
    await loadToDeck('a', row(2), { play: true });
    await settle();
    engine.tick({ a: running(90_050, { seq: old, tempo_ratio: 1.3, base_ratio: 1.3 }) });
    expect(positionOf(a)).toBe(0);
    expect(a.state).toMatchObject({ playing: true, baseRatio: 1, liveRatio: 1 });
    engine.tick({ a: running(50) });
    expect(positionOf(a)).toBe(50);
    engine.release();
    await settle();
    engine.tick({ a: running(100) });
    engine.tick({ a: running(90_100, { seq: old, playing: false }) });
    expect(positionOf(a)).toBe(100);
    expect(a.state.playing).toBe(true);
  });

  it('never starts a deck again that a silent load stopped', async () => {
    await playAt('a', 1, 90_000);
    const old = engine.seq.a;
    await loadToDeck('a', row(2));
    engine.tick({ a: running(90_050, { seq: old }) });
    expect(a.state).toMatchObject({ playing: false, progress: 0 });
  });

  it('never moves the playhead back after a seek, however far or near', async () => {
    await playAt('a', 1, 90_000);
    for (const target of [30_000, 30_100]) {
      const old = engine.seq.a;
      engine.hold();
      void a.seekToMs(target);
      await settle();
      engine.tick({ a: running(90_050, { seq: old }) });
      expect(positionOf(a)).toBe(target);
      expect(a.currentPositionMs()).toBeCloseTo(target);
      engine.release();
      await settle();
      engine.tick({ a: running(90_100, { seq: old }) });
      expect(positionOf(a)).toBe(target);
      engine.tick({ a: running(target + 50) });
      expect(positionOf(a)).toBe(target + 50);
      expect(a.currentPositionMs()).toBeCloseTo(target + 50);
    }
  });

  it('takes the place an aligned seek really landed at with the first tick, without easing', async () => {
    await playAt('a', 1, 90_000);
    await a.seekToMs(30_000);
    engine.tick({ a: running(29_800) });
    expect(a.currentPositionMs()).toBeCloseTo(29_800);
  });

  it('never makes a paused deck play', async () => {
    await playAt('a', 1, 90_000);
    const old = engine.seq.a;
    engine.pausedAt = 90_020.5;
    engine.hold();
    const pausing = a.pause();
    engine.tick({ a: running(90_050, { seq: old }) });
    expect(positionOf(a)).toBe(90_000);
    engine.release();
    await pausing;
    engine.tick({ a: running(90_100, { seq: old }) });
    expect(a.state.playing).toBe(false);
    expect(a.currentPositionMs()).toBeCloseTo(90_020.5);
  });

  it('never brings back the last candidate after quick hotswaps', async () => {
    await playAt('a', 1, 10_000);
    toggleHotswap('b');
    await hotswapPick(row(2));
    await settle();
    const landed = positionOf(b);
    engine.tick({ a: running(10_050), b: running(landed + 40) });
    const old = engine.seq.b;
    engine.hold();
    await hotswapPick(row(3));
    await settle();
    await hotswapPick(row(2));
    await settle();
    engine.tick({ a: running(10_100), b: running(5, { seq: old, playing: false }) });
    engine.tick({ a: running(10_150), b: running(6, { seq: old + 1 }) });
    expect(b.state).toMatchObject({ playing: true, track: { id: 2 } });
    expect(positionOf(b)).toBe(landed);
    expect(positionOf(a)).toBe(10_150);
    engine.tick({ a: running(10_200), b: running(landed + 10) });
    expect(positionOf(b)).toBe(landed + 10);
  });

  it('is told apart per deck', async () => {
    await playAt('a', 1, 10_000);
    await playAt('b', 2, 20_000);
    const old = engine.seq.b;
    await b.seekToMs(50_000);
    engine.tick({ a: running(10_050), b: running(20_050, { seq: old }) });
    expect([positionOf(a), positionOf(b)]).toEqual([10_050, 50_000]);
  });
});

describe('an answer that comes late', () => {
  it('to a pause does not stop or move the track loaded meanwhile', async () => {
    await playAt('a', 1, 90_000);
    engine.pausedAt = 90_000;
    engine.hold();
    const pausing = a.pause();
    await loadToDeck('a', row(2), { play: true });
    await settle();
    engine.release();
    await pausing;
    await settle();
    expect(a.state).toMatchObject({ playing: true, progress: 0, track: { id: 2 } });
  });

  it('to a cue press does not keep a released preview playing', async () => {
    await loadToDeck('a', row(1));
    await a.seekToMs(8_000);
    engine.pausedAt = 8_100;
    engine.hold();
    const down = cuePreviewStart();
    await settle();
    expect(a.state.playing).toBe(true);
    const up = cuePreviewStop();
    await settle();
    engine.release();
    await settle();
    await Promise.all([down, up]);
    expect(a.state.playing).toBe(false);
    expect(positionOf(a)).toBe(8_000);
    expect(engine.calls('deckPlay', 'deckPause', 'deckSetPosition').map(([command]) => command).slice(-3)).toEqual(['deckPlay', 'deckPause', 'deckSetPosition']);
  });
});

describe('what the engine says about a deck', () => {
  it('stops it here when the engine let go of the track, and the playhead stays', async () => {
    await playAt('a', 1, 90_000);
    engine.seq.a += 1;
    engine.tick({});
    expect(a.state.playing).toBe(false);
    expect(positionOf(a)).toBe(90_000);
  });

  it('leaves the playhead of a deck it does not have alone', async () => {
    await playAt('a', 1, 90_000);
    await loadToDeck('b', row(2));
    await b.seekToMs(12_000);
    engine.tick({ a: running(90_050) });
    expect(positionOf(b)).toBe(12_000);
    await b.play();
    expect(engine.calls('deckPlay').at(-1)!.slice(1, 4)).toEqual(['b', '/music/2.wav', 12_000]);
  });
});
