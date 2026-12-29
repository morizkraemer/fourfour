import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { invalidateAnalysisCache } from '../services/tauri.svelte.ts';
import { DURATION_MS, gridAt, payload, row, settle } from './deck-fixtures.env.ts';
import {
  crossfaderLock,
  deckHolding,
  decks,
  ejectDeck,
  ejectRemovedTracks,
  loadTarget,
  loadToDeck,
  masterDeck,
  mixer,
  setCrossfader,
  setMaster,
} from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { library, removeTracks } from './library.svelte.ts';
import {
  beatGridNudgeRight,
  clearPlayerTrack,
  loadPlayerTrack,
  loadTrackAt,
  player,
  playFromStart,
  queuePlayAfterLoad,
} from './player.svelte.ts';
import { setQuantize } from './quantize.svelte.ts';
import { commitTrackBpm } from './track-edits.svelte.ts';

const { a, b } = decks;
const invokeMock = vi.mocked(invoke);
const analyses = new Map<number, ReturnType<typeof payload>>();
const commands = () => engine.calls().map(([command, deck]) => `${command} ${deck}`);

/** A double-click on a row. */
async function open(input: unknown) {
  queuePlayAfterLoad();
  await loadPlayerTrack(input);
  await settle();
}

async function load(id: 'a' | 'b', trackId: number, play = false) {
  await loadToDeck(id, row(trackId), { play });
  await settle();
}

const playing = { loaded: true, playing: true, duration_ms: DURATION_MS };

beforeEach(async () => {
  vi.useFakeTimers();
  invalidateAnalysisCache();
  analyses.clear();
  for (const [id, bpm] of [[1, 120], [2, 126], [3, 100]]) analyses.set(id, payload(bpm));
  library.tracks = [row(1, 120), row(2, 126), row(3, 100), row(4, 0, false)];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string, args?: any): Promise<any> => {
    if (command !== 'get_analysis_data') return undefined;
    const analysis = analyses.get(args.trackId);
    if (!analysis) throw new Error('not analysed');
    return analysis;
  });
  clearPlayerTrack();
  await settle();
  engine.clear();
});

afterEach(() => vi.useRealTimers());

describe('loading a track', () => {
  it('that plays is one start with the grid and a fresh tempo, without a stop before it', async () => {
    await load('a', 1);
    engine.clear();
    await open(row(3));
    expect(commands().filter((command) => !command.startsWith('deckSetGrid'))).toEqual(['deckPlay a']);
    expect(engine.calls('deckPlay')[0]).toEqual([
      'deckPlay', 'a', '/music/3.wav', 0, { durationMs: DURATION_MS, align: 'none', grid: gridAt(100), fresh: true },
    ]);
    expect(engine.calls('deckSetGrid')).toEqual([]);
    expect(a.state.playing).toBe(true);
  });

  it('that plays has its grid with it when the analysis is at hand', async () => {
    await load('a', 1);
    engine.clear();
    await open(row(1));
    expect(engine.calls('deckPlay')[0][4]).toMatchObject({ grid: gridAt(120), fresh: true });
    expect(engine.calls('deckSetGrid')).toEqual([]);
  });

  it('that does not play stops the deck and sends the grid, for a deck that follows it, and again with the first play', async () => {
    await load('a', 1);
    expect(commands()).toEqual(['deckStop a', 'deckSetGrid a']);
    await a.togglePlay();
    expect(engine.calls('deckPlay')).toEqual([
      ['deckPlay', 'a', '/music/1.wav', 0, { durationMs: DURATION_MS, align: 'none', grid: gridAt(120), fresh: false }],
    ]);
  });

  it('goes to A while B is empty, then to the deck that is not Master', async () => {
    expect(loadTarget()).toBe('a');
    await open(row(1));
    expect(loadTarget()).toBe('a');
    await load('b', 2);
    expect(loadTarget()).toBe('b');
    setMaster('b');
    expect(loadTarget()).toBe('a');
  });

  it('with both decks loaded lands on the other deck, on the bar of the Master', async () => {
    await open(row(1));
    await load('b', 2);
    engine.clear();
    await open(row(3));
    expect(a.state.track?.id).toBe(1);
    expect(engine.calls('deckPlay')).toEqual([
      ['deckPlay', 'b', '/music/3.wav', 0, { durationMs: DURATION_MS, align: 'bar', grid: gridAt(100), fresh: true }],
    ]);
  });

  it('starts off the beat with quantize and sync off', async () => {
    await open(row(1));
    b.setSync(false);
    setQuantize(false);
    await load('b', 2, true);
    b.setSync(true);
    setQuantize(true);
    expect(engine.calls('deckPlay').at(-1)![4].align).toBe('none');
  });

  it('resets the filter, tempo and key shift of its deck only', async () => {
    await load('a', 1);
    await load('b', 2);
    a.setFilter(0.5);
    b.setFilter(-0.4);
    a.setTempoPercent(3);
    a.setKeyShift(2);
    b.setKeyShift(1);
    engine.clear();
    await load('a', 3);
    expect(engine.calls('mixerSetFilter')).toEqual([['mixerSetFilter', 'a', 0]]);
    expect([a.state.filter, b.state.filter]).toEqual([0, -0.4]);
    expect(a.state.tempo).toMatchObject({ percent: 0, keyShift: 0, keyLock: true });
    expect(b.state.tempo.keyShift).toBe(1);
  });

  it('takes an edited grid from the other deck before it is saved', async () => {
    await load('a', 1);
    a.nudgeRight(7);
    await load('b', 1);
    expect(b.state.track!.beats).toEqual(a.state.track!.beats);
    expect(b.state.track!.beats[0].time_ms).toBe(7);
  });

  it('drops a load that a later one overtook', async () => {
    await open(row(1));
    const slow = loadToDeck('b', row(2), { play: true });
    const fast = loadToDeck('b', row(3), { play: true });
    await Promise.all([slow, fast]);
    await settle();
    expect(b.state.track?.id).toBe(3);
    expect(engine.calls('deckPlay').filter(([, deck]) => deck === 'b')).toHaveLength(1);
  });
});

describe('the crossfader and the Master', () => {
  it('glides to the middle for the first track on B and stays with the DJ after that', async () => {
    await open(row(1));
    expect(crossfaderLock()).toBe(-1);
    setCrossfader(0.5);
    expect(mixer.crossfader).toBe(-1);

    await load('b', 2);
    expect(engine.calls('mixerSetCrossfader')).toEqual([['mixerSetCrossfader', 0, 150]]);
    expect(crossfaderLock()).toBeNull();
    setCrossfader(0.6);
    engine.clear();
    await load('b', 3);
    await load('a', 2);
    expect(engine.calls('mixerSetCrossfader')).toEqual([]);
    expect(mixer.crossfader).toBe(0.6);
  });

  it('leaves both alone on a load into A', async () => {
    await open(row(1));
    expect(engine.calls('mixerSetCrossfader', 'mixerSetMaster')).toEqual([]);
    expect(masterDeck()).toBe(a);
  });

  it('makes B the Master when it is the only deck with a track', async () => {
    await load('b', 2);
    expect(mixer.master).toBe('b');
    expect(player.track?.id).toBe(2);
    expect(crossfaderLock()).toBe(1);
  });

  it('hands Master over before a silent load replaces the playing Master', async () => {
    await open(row(1));
    await load('b', 2, true);
    engine.clear();
    await load('a', 3);
    expect(commands()).toEqual(['deckSetTempo b', 'mixerSetMaster b', 'deckStop a', 'deckSetGrid a']);
  });
});

describe('ejecting', () => {
  it('B stops it, resets its filter and brings Master and crossfader back to A', async () => {
    await open(row(1));
    await load('b', 2, true);
    setMaster('b');
    setCrossfader(0.8);
    b.setFilter(-0.5);
    engine.tick({ a: { ...playing, sync: 'locked', base_ratio: 1.05 }, b: playing }, 'b');
    engine.clear();
    await ejectDeck('b');
    expect(engine.calls('mixerSetMaster', 'deckStop', 'mixerSetFilter', 'mixerSetCrossfader')).toEqual([
      ['mixerSetMaster', 'a'],
      ['deckStop', 'b'],
      ['mixerSetFilter', 'b', 0],
      ['mixerSetCrossfader', -1, 150],
    ]);
    expect(b.state).toMatchObject({ track: null, playing: false, progress: 0, filter: 0 });
    expect(a.state.tempo.percent).toBeCloseTo(5);
    expect(mixer).toMatchObject({ master: 'a', crossfader: -1 });
    expect(crossfaderLock()).toBe(-1);
  });

  it('A leaves B playing as Master with the crossfader held on its side', async () => {
    await open(row(1));
    await load('b', 2, true);
    await ejectDeck('a');
    expect(mixer).toMatchObject({ master: 'b', crossfader: 1 });
    expect(b.state.playing).toBe(true);
    expect(loadTarget()).toBe('a');
    engine.clear();
    await load('a', 3);
    expect(engine.calls('mixerSetCrossfader')).toEqual([['mixerSetCrossfader', 0, 150]]);
  });
});

describe('a track removed from the library', () => {
  const saves = () => invokeMock.mock.calls.map(([command]) => command).filter((command) => /^(set_beat_grid|set_cues|rescale_beat_grid)$/.test(command));

  it('leaves every deck that holds it, its unsaved edits with it', async () => {
    await open(row(1));
    await load('b', 1);
    a.nudgeRight();
    await ejectRemovedTracks([1, 99]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect([a.state.track, b.state.track]).toEqual([null, null]);
    expect(saves()).toEqual([]);
  });

  it('is ejected by removing it, the other deck plays on', async () => {
    await open(row(1));
    await load('b', 2, true);
    commitTrackBpm(1, 121);
    await removeTracks([1]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.state.track).toBeNull();
    expect(b.state).toMatchObject({ playing: true });
    expect(mixer.master).toBe('b');
    expect(saves()).toEqual([]);
  });
});

describe('a grid change of a loaded track', () => {
  it('reaches the engine and every deck that holds the track', async () => {
    await open(row(1));
    await load('b', 1, true);
    engine.clear();
    beatGridNudgeRight(5);
    expect(a.state.track!.beats[0].time_ms).toBe(5);
    expect(b.state.track!.beats).toBe(a.state.track!.beats);
    expect(engine.calls('deckSetGrid').map(([, deck, beats]) => [deck, beats[0].time_ms])).toEqual([['a', 5], ['b', 5]]);
    await vi.advanceTimersByTimeAsync(500);
    expect(invokeMock.mock.calls.filter(([command]) => command === 'set_beat_grid')).toHaveLength(1);
  });

  it('by a new BPM re-spaces it on both decks', async () => {
    await open(row(1));
    await load('b', 1, true);
    engine.clear();
    commitTrackBpm(1, 60);
    expect([a, b].map(({ state }) => [state.track!.bpm, state.track!.beats[1].time_ms])).toEqual([['60.00', 1000], ['60.00', 1000]]);
    expect(engine.calls('deckSetGrid').map(([, deck]) => deck)).toEqual(['a', 'b']);
  });
});

describe('a click on a mini waveform', () => {
  it('seeks the deck that holds the track, Master or not', async () => {
    await open(row(1));
    await load('b', 2);
    engine.clear();
    await loadTrackAt(row(2), 0.5);
    await loadTrackAt(row(1), 0.25);
    expect(engine.calls()).toEqual([
      ['deckSetPosition', 'b', DURATION_MS / 2],
      ['deckSeek', 'a', DURATION_MS / 4, 'none'],
    ]);
  });

  it('loads a track that is on no deck where a load goes, and seeks there', async () => {
    await open(row(1));
    await load('b', 2);
    await loadTrackAt(row(3), 0.5);
    expect(deckHolding(3)).toBe('b');
    expect(b.state.progress).toBe(0.5);
    expect(a.state.track?.id).toBe(1);
  });
});

describe('the player store', () => {
  it('is the Master deck, to read and to assign', async () => {
    await open(row(1));
    await load('b', 2);
    setMaster('b');
    expect(player.track?.id).toBe(2);
    player.error = 'trouble';
    expect([a.state.error, b.state.error]).toEqual([null, 'trouble']);
    engine.clear();
    await playFromStart();
    expect(engine.calls('deckPlay')[0].slice(0, 3)).toEqual(['deckPlay', 'b', '/music/2.wav']);
  });

  it('shows an error on the deck it belongs to', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await open(row(1));
    await load('b', 2, true);
    engine.fail({ message: 'late', path: '/music/3.wav', deck: 'b' });
    expect(b.state).toMatchObject({ playing: true, error: null });
    engine.fail({ message: 'bad frame', path: '/music/2.wav', deck: 'b' });
    expect(b.state.playing).toBe(false);
    expect(b.state.error).toContain('2.wav');
    expect(a.state).toMatchObject({ playing: true, error: null });
    engine.fail({ message: 'device lost' });
    expect(a.state.playing).toBe(false);
    expect(library.statusMessage).toContain("Can't play");
  });
});
