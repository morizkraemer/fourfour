import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));

import { fixtureText } from './fixtures.ts';
import type { DeckId, DeckTick, GridBeat, PlaybackTick } from './playback.svelte.ts';

type Playback = typeof import('./playback.svelte.ts');

const gridAt = (bpm: number, firstMs = 350): GridBeat[] =>
  Array.from({ length: 16 }, (_, i) => ({ time_ms: firstMs + (i * 60_000) / bpm, bar_position: (i % 4) + 1 }));

describe('the mock decks', () => {
  let playback: Playback;
  let ticks: PlaybackTick[];

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    playback = await import('./playback.svelte.ts');
    ticks = [];
    await playback.subscribePlaybackTick((tick) => ticks.push(tick));
  });
  afterEach(() => vi.useRealTimers());

  const lastTick = () => ticks[ticks.length - 1];
  function deck(id: DeckId): DeckTick {
    const decks = lastTick().decks;
    if (!decks) throw new Error('the tick has no decks');
    return decks[id];
  }
  const run = (ms: number) => vi.advanceTimersByTime(ms);
  const playGrid = (id: DeckId, bpm: number, durationMs?: number) =>
    playback.deckPlay(id, `/${id}.wav`, 0, { durationMs, grid: gridAt(bpm), fresh: true });

  it('run side by side, each at its own ratio', async () => {
    await playback.deckPlay('a', '/a.wav', 1_000);
    await playback.deckPlay('b', '/b.wav', 0, { durationMs: 90_000 });
    await playback.deckSetTempo('b', 1.5);
    run(1_000);
    expect(deck('a')).toMatchObject({ loaded: true, playing: true, position_ms: 2_000, duration_ms: 240_000, sync: 'off' });
    expect(deck('b')).toMatchObject({ loaded: true, playing: true, position_ms: 1_500, duration_ms: 90_000, sync: 'free', base_ratio: 1.5 });

    await playback.deckPause('a');
    run(1_000);
    expect(deck('a')).toMatchObject({ playing: false, position_ms: 2_000 });
    expect(deck('b').position_ms).toBe(3_000);
    expect(lastTick().playing).toBe(false);
  });

  it('lock a follower with a grid to the tempo of the Master', async () => {
    await playGrid('a', 126);
    await playGrid('b', 120);
    run(50);
    expect(deck('b')).toMatchObject({ sync: 'locked', phase_error_ms: 0 });
    expect(deck('b').base_ratio).toBeCloseTo(1.05);

    await playback.deckSetTempo('a', 1.02);
    await playback.deckSetTempo('b', 0.5);
    run(50);
    expect(deck('b').base_ratio).toBeCloseTo(1.05 * 1.02);

    await playback.deckSetGrid('b', []);
    run(50);
    expect(deck('b')).toMatchObject({ sync: 'free', base_ratio: 0.5 });
  });

  it.each([
    [140, 70, 1],
    [70, 140, 1],
    [174, 90, 174 / 180],
    [128, 126, 128 / 126],
  ])('pick half, same or double time: Master %i, follower %i', async (master, follower, ratio) => {
    await playGrid('a', master);
    await playGrid('b', follower);
    run(50);
    expect(deck('b').base_ratio).toBeCloseTo(ratio);
  });

  it('keep the half or double choice until another one is over 5 % better', async () => {
    await playGrid('a', 100);
    await playGrid('b', 100);
    await playback.deckSetTempo('a', 1.43);
    run(50);
    expect(deck('b').base_ratio).toBeCloseTo(1.43);
    await playback.deckSetTempo('a', 1.5);
    run(50);
    expect(deck('b').base_ratio).toBeCloseTo(0.75);
  });

  it('keep the tempo they play at when sync goes off or the Master changes', async () => {
    await playGrid('a', 126);
    await playGrid('b', 120);
    await playback.deckSetSync('b', false);
    run(50);
    expect(deck('b').sync).toBe('off');
    expect(deck('b').base_ratio).toBeCloseTo(1.05);

    await playback.deckSetSync('b', true);
    await playback.mixerSetMaster('b');
    await playback.deckSetTempo('b', 1);
    run(50);
    expect(lastTick().master).toBe('b');
    expect(deck('b')).toMatchObject({ sync: 'off', base_ratio: 1 });
    expect(deck('a').sync).toBe('locked');
    expect(deck('a').base_ratio).toBeCloseTo(120 / 126);
  });

  it('hand Master over when its track ends while the other deck plays', async () => {
    await playGrid('a', 126, 1_000);
    await playGrid('b', 120);
    run(1_000);
    expect(deck('a')).toMatchObject({ loaded: true, playing: false, position_ms: 1_000, sync: 'locked' });
    expect(lastTick().master).toBe('b');
    expect(deck('b')).toMatchObject({ playing: true, sync: 'off' });
    expect(deck('b').base_ratio).toBeCloseTo(1.05);
  });

  it('hand Master over on stop, but not on pause or with the other deck silent', async () => {
    await playGrid('a', 126);
    await playGrid('b', 120);
    await playback.deckPause('b');
    await playback.deckPause('a');
    expect(playback.mockMixerState().master).toBe('a');
    await playback.deckSeek('b', 0);
    expect(playback.mockMixerState().master).toBe('a');
    await playback.deckStop('a');
    expect(playback.mockMixerState().master).toBe('b');
    expect(deck('a')).toMatchObject({ loaded: false, playing: false, position_ms: 0, duration_ms: 0 });
    expect(deck('b').base_ratio).toBeCloseTo(1.05);
    run(500);
    expect(deck('b').position_ms).toBeCloseTo(525);
    await playback.deckStop('b');
    expect(playback.mockMixerState().master).toBe('b');
  });

  it('count commands per deck and show the number in the tick', async () => {
    expect(await playback.deckPlay('a', '/a.wav', 0)).toBe(1);
    expect(await playback.deckSeek('a', 500, 'bar')).toBe(2);
    expect(await playback.deckPause('a')).toEqual({ position_ms: 500, seq: 3 });
    expect(await playback.deckSetPosition('a', 200)).toBe(4);
    expect(await playback.deckPlay('b', '/b.wav', 0)).toBe(1);
    expect([deck('a').seq, deck('b').seq]).toEqual([4, 1]);
    await playback.playbackPlay('/a.wav', 0);
    await playback.playbackSeek(100);
    await playback.playbackPause();
    await playback.playbackResume();
    await playback.playbackSetPosition(0);
    await playback.playbackStop();
    expect(await playback.deckStop('a')).toBe(11);
    expect(deck('b').seq).toBe(1);
  });

  it('start a paused deck on seek and leave an empty one alone', async () => {
    await playback.deckSeek('b', 500);
    expect(deck('b')).toMatchObject({ loaded: false, playing: false, position_ms: 0 });
    await playback.deckPlay('b', '/b.wav', 0);
    await playback.deckPause('b');
    await playback.deckSetPosition('b', 700);
    expect(deck('b')).toMatchObject({ playing: false, position_ms: 700 });
    await playback.deckSeek('b', 900);
    expect(deck('b')).toMatchObject({ playing: true, position_ms: 900 });
  });

  it('keep a grid with its track and reset the tempo on a fresh load', async () => {
    await playGrid('a', 126);
    await playGrid('b', 120);
    await playback.deckPlay('b', '/b.wav', 0);
    expect(deck('b').sync).toBe('locked');
    await playback.deckPlay('b', '/other.wav', 0);
    expect(deck('b').sync).toBe('free');
    await playback.deckSetTempo('b', 1.2);
    await playback.deckPlay('b', '/other.wav', 0);
    expect(deck('b').base_ratio).toBe(1.2);
    await playback.deckPlay('b', '/other.wav', 0, { fresh: true });
    expect(deck('b').base_ratio).toBe(1);
    await playback.deckPlay('b', '/other.wav', 0, { grid: [{ time_ms: 0, bar_position: 1 }, { time_ms: 0, bar_position: 2 }] });
    expect(deck('b').sync).toBe('free');
  });

  it('store the mixer', async () => {
    expect(playback.mockMixerState()).toEqual({ master: 'a', crossfader: -1, filter: { a: 0, b: 0 }, sync: { a: true, b: true } });
    await playback.mixerSetCrossfader(0.25, 150);
    await playback.mixerSetFilter('a', -0.5);
    await playback.mixerSetFilter('b', 2);
    await playback.mixerSwapFilters();
    await playback.deckSetSync('a', false);
    await playback.deckStop('a');
    expect(playback.mockMixerState()).toEqual({ master: 'a', crossfader: 0.25, filter: { a: 1, b: -0.5 }, sync: { a: false, b: true } });
  });

  it('leave the old functions as they were: deck A, same results', async () => {
    expect(await playback.playbackPlay('/a.wav', 1_000, 5_000)).toBeUndefined();
    await playback.playbackSetTempo(2);
    run(100);
    expect(lastTick()).toMatchObject({ position_ms: 1_200, duration_ms: 5_000, playing: true, tempo_ratio: 2, master: 'a' });
    expect(deck('b')).toMatchObject({ loaded: false, playing: false });
    expect(await playback.playbackPause()).toBe(1_200);
    expect(await playback.playbackSeek(3_000)).toBeUndefined();
    expect(lastTick()).toMatchObject({ position_ms: 3_000, playing: false });
    expect(await playback.playbackResume()).toBeUndefined();
    run(10_000);
    expect(lastTick()).toMatchObject({ position_ms: 5_000, playing: false });
    expect(await playback.playbackSetPosition(10)).toBeUndefined();
    expect(await playback.playbackStop()).toBeUndefined();
    expect(lastTick()).toMatchObject({ position_ms: 0, playing: false, level_left: 0, level_right: 0, tempo_ratio: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the contract with the Rust side', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    invokeMock.mockResolvedValue(1);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    invokeMock.mockReset();
  });

  // deck_api_tests.rs reads this file into the types of the real commands. `vitest -u` rewrites it.
  it('sends every command with the arguments the engine tests accept', async () => {
    const playback = await import('./playback.svelte.ts');
    const grid = gridAt(120).slice(0, 2);
    await playback.deckPlay('a', '/music/one.wav', 0);
    await playback.deckPlay('b', '/music/two.wav', 1_234.5, { durationMs: 240_000.4, align: 'bar', grid, fresh: true });
    await playback.deckPlay('b', '/music/two.wav', 0, { grid: null, align: 'beat' });
    await playback.deckPause('a');
    await playback.deckSeek('a', 250.25);
    await playback.deckSeek('b', 0, 'beat');
    await playback.deckSetPosition('a', 10.5);
    await playback.deckStop('b');
    await playback.deckSetGrid('a', grid);
    await playback.deckSetGrid('b', []);
    await playback.deckSetTempo('a', 1.05);
    await playback.deckSetKeyShift('b', -2);
    await playback.deckSetKeyLock('a', false);
    await playback.deckSetSync('b', true);
    await playback.mixerSetMaster('b');
    await playback.mixerSetCrossfader(0);
    await playback.mixerSetCrossfader(-0.5, 150);
    await playback.mixerSetFilter('a', 0.75);
    await playback.mixerSwapFilters();
    const calls = invokeMock.mock.calls.map(([command, args = {}]) => ({ command, args }));
    await expect(`${JSON.stringify(calls, null, 2)}\n`).toMatchFileSnapshot('./fixtures/deck-commands.json');
  });

  it('keeps the old commands and their arguments', async () => {
    const playback = await import('./playback.svelte.ts');
    await playback.playbackPlay('/music/one.wav', 5, 1_000);
    await playback.playbackPlay('/music/one.wav');
    expect(await playback.playbackPause()).toBe(1);
    await playback.playbackSeek(7);
    await playback.playbackStop();
    expect(invokeMock.mock.calls).toEqual([
      ['playback_play', { path: '/music/one.wav', positionMs: 5, durationMs: 1_000 }],
      ['playback_play', { path: '/music/one.wav', positionMs: 0, durationMs: null }],
      ['playback_pause'],
      ['playback_seek', { positionMs: 7 }],
      ['playback_stop'],
    ]);
  });

  // The Rust test writes the file; the literals are checked against the TypeScript types.
  it('reads the tick and the pause result the engine sends', () => {
    const tick: Required<PlaybackTick> = {
      position_ms: 61_500,
      duration_ms: 240_000,
      playing: true,
      level_left: 0.5,
      level_right: 0.25,
      tempo_ratio: 1.03125,
      decks: {
        a: {
          seq: 7,
          loaded: true,
          position_ms: 61_500.25,
          duration_ms: 240_000,
          playing: true,
          tempo_ratio: 1.03125,
          base_ratio: 1.03125,
          sync: 'off',
          phase_error_ms: 0,
        },
        b: {
          seq: 3,
          loaded: true,
          position_ms: 90_000.5,
          duration_ms: 300_000,
          playing: true,
          tempo_ratio: 0.984375,
          base_ratio: 0.96875,
          sync: 'locked',
          phase_error_ms: -1.5,
        },
      },
      master: 'a',
    };
    const pause: Awaited<ReturnType<Playback['deckPause']>> = { position_ms: 61_500.25, seq: 8 };
    expect(JSON.parse(fixtureText('deck-tick.json'))).toStrictEqual({ tick, pause });
  });
});
