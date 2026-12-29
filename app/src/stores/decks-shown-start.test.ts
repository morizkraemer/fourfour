import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { invalidateAnalysisCache } from '../services/tauri.svelte.ts';
import { DURATION_MS, gridAt, payload, row, settle } from './deck-fixtures.env.ts';
import { decks, hotswapPick, loadToDeck, toggleHotswap } from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { library } from './library.svelte.ts';
import { clearPlayerTrack } from './player.svelte.ts';
import { shownApart, showWave, stubPage, type ShownWave } from './shown-wave.svelte.ts';

const { a, b } = decks;
const BPM: Record<number, number> = { 1: 120, 2: 126, 3: 124 };
const A_FROM_MS = 20_000;
const BEAT_MS = 500;
let waves: { a: ShownWave; b: ShownWave };
let startedAt = 0;

const positionOfA = () => A_FROM_MS + performance.now() - startedAt;
const running = (position_ms: number, ratio = 1) => ({
  loaded: true, playing: true, duration_ms: DURATION_MS, position_ms, tempo_ratio: ratio, base_ratio: ratio,
});
const apartMs = (id: number, beats = 4) => shownApart(waves, { a: gridAt(BPM[1]), b: gridAt(BPM[id]) }, beats) * BEAT_MS;

/** Deck A plays track 1 and the engine reports it every 50 ms, also what `b` says of deck B. */
async function run(ms: number, reportOfB?: () => object, each?: () => void) {
  for (let passed = 0; passed < ms; passed += 10) {
    await vi.advanceTimersByTimeAsync(10);
    if (Math.round(performance.now() - startedAt) % 50 === 0) engine.tick({ a: running(positionOfA()), b: reportOfB?.() });
    each?.();
  }
}

beforeEach(async () => {
  vi.useFakeTimers();
  stubPage();
  invalidateAnalysisCache();
  library.tracks = [row(1, BPM[1]), row(2, BPM[2]), row(3, BPM[3])];
  vi.mocked(invoke).mockImplementation(async (command: string, args?: any): Promise<any> =>
    command === 'get_analysis_data' ? payload(BPM[args.trackId]) : undefined,
  );
  clearPlayerTrack();
  for (const deck of [a, b]) if (!deck.state.syncOn) deck.setSync(true);
  await settle();
  waves = { a: showWave(a), b: showWave(b) };
  await loadToDeck('a', row(1, BPM[1]), { play: true, atMs: A_FROM_MS });
  await settle();
  startedAt = performance.now();
  engine.tick({ a: running(A_FROM_MS) });
});

afterEach(() => {
  waves.a.close();
  waves.b.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the wave of a deck that starts while the other one plays', () => {
  it.each([[true, 730], [true, 1_990], [false, 730]])('a hotswap, sync %s, after %d ms: bar on bar from the first frame on', async (sync, after) => {
    if (!sync) b.setSync(false);
    toggleHotswap('b');
    await run(after);
    await hotswapPick(row(2, BPM[2]));
    await settle();
    expect(b.state.playing).toBe(true);
    expect(Math.abs(apartMs(2))).toBeLessThan(15);
    const ratio = sync ? BPM[1] / BPM[2] : 1;
    const from = { ms: b.state.progress * DURATION_MS, at: performance.now() };
    await run(1_000, () => running(from.ms + (performance.now() - from.at) * ratio, ratio), () => {
      // Without sync it goes on at its own tempo.
      const drift = (performance.now() - from.at) * (BPM[2] * ratio / BPM[1] - 1);
      expect(Math.abs(apartMs(2) - drift)).toBeLessThan(15);
    });
  });

  it('the next candidate is on the bar too, and the engine is asked for the landing point itself', async () => {
    toggleHotswap('b');
    await run(700);
    await hotswapPick(row(2, BPM[2]));
    await run(330);
    await hotswapPick(row(3, BPM[3]));
    await settle();
    expect(Math.abs(apartMs(3))).toBeLessThan(15);
    const asked = engine.calls('deckPlay').at(-1)![3] as number;
    expect(gridAt(BPM[3]).find((beat) => beat.time_ms === asked)?.bar_position).toBe(1);
  });

  it('a load that plays and play on a waiting deck: beat on beat with sync on', async () => {
    await run(730);
    await loadToDeck('b', row(2, BPM[2]), { play: true, atMs: 30_100 });
    await settle();
    expect(engine.calls('deckPlay').at(-1)![4].align).toBe('beat');
    expect(Math.abs(apartMs(2, 1))).toBeLessThan(15);

    await loadToDeck('b', row(3, BPM[3]), { atMs: 40_000 });
    await run(200);
    expect(waves.b.positionMs()).toBeCloseTo(40_000);
    await b.play();
    await settle();
    const ratio = BPM[1] / BPM[3];
    const from = { ms: b.state.progress * DURATION_MS, at: performance.now() };
    await run(600, () => running(from.ms + (performance.now() - from.at) * ratio, ratio), () => {
      expect(Math.abs(apartMs(3, 1))).toBeLessThan(15);
    });
    expect(engine.calls('deckPlay').at(-1)!.slice(1, 4)).toEqual(['b', '/music/3.wav', 40_000]);
  });

  it('stays at the place asked for when the engine refuses the start', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await loadToDeck('b', row(3, BPM[3]), { atMs: 40_000 });
    await run(730);
    vi.spyOn((await import('./fake-engine.env.ts')).service, 'deckPlay').mockRejectedValueOnce(new Error('no'));
    await b.play();
    expect(b.state).toMatchObject({ playing: false });
    expect(b.currentPositionMs()).toBeCloseTo(40_000);
  });
});
