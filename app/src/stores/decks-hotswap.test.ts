import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { invalidateAnalysisCache } from '../services/tauri.svelte.ts';
import { landingMs } from '../lib/landing.ts';
import { DURATION_MS, gridAt, payload, row, settle } from './deck-fixtures.env.ts';
import { decks, ejectDeck, hotswapPick, hotswapSelectionChanged, loadToDeck, mixer, setCrossfader, toggleHotswap } from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { library } from './library.svelte.ts';
import { clearPlayerTrack, loadPlayerTrack, pause, player, queuePlayAfterLoad, setExpanded } from './player.svelte.ts';

const { a, b } = decks;
const invokeMock = vi.mocked(invoke);
const plays = () => engine.calls('deckPlay').map(([, deck, path]) => `${deck} ${path}`);
const click = (id: number) => hotswapSelectionChanged(library.tracks.find((track) => track.id === id), { plain: true });
let answerAnalysis: Promise<void>;

async function open(id: number) {
  queuePlayAfterLoad();
  await loadPlayerTrack(library.tracks.find((track) => track.id === id));
  await settle();
}

beforeEach(async () => {
  vi.useFakeTimers();
  invalidateAnalysisCache();
  answerAnalysis = Promise.resolve();
  library.tracks = [row(1), row(2), row(3), row(4), row(5, 0, false)];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string, args?: any): Promise<any> => {
    if (command !== 'get_analysis_data') return undefined;
    await answerAnalysis;
    if (args.trackId === 5) throw new Error('not analysed');
    return payload();
  });
  clearPlayerTrack();
  setExpanded(true);
  await open(1);
  await vi.advanceTimersByTimeAsync(1_000);
  engine.clear();
});

afterEach(() => vi.useRealTimers());

describe('arming hotswap', () => {
  it('takes the deck that is not Master, also an empty B, and a second time lets go', () => {
    toggleHotswap();
    expect(mixer.hotswap).toBe('b');
    toggleHotswap();
    expect(mixer.hotswap).toBeNull();
  });

  it('on the Master hands Master to the other deck when that one plays', async () => {
    await loadToDeck('b', row(2), { play: true });
    await settle();
    toggleHotswap('a');
    expect(mixer).toMatchObject({ hotswap: 'a', master: 'b' });
  });

  it('on the Master leaves it Master while the other deck is silent', async () => {
    await loadToDeck('b', row(2));
    toggleHotswap('a');
    expect(mixer).toMatchObject({ hotswap: 'a', master: 'a' });
    toggleHotswap('b');
    expect(mixer.hotswap).toBe('b');
  });

  it('ends when the armed deck becomes Master', async () => {
    toggleHotswap();
    await hotswapPick(row(2));
    await settle();
    engine.tick({ a: { loaded: true, position_ms: DURATION_MS }, b: { loaded: true, playing: true } }, 'b');
    expect(mixer).toMatchObject({ hotswap: null, master: 'b' });
  });

  it('ends with the big player, and a pick still settling with it', async () => {
    toggleHotswap();
    click(2);
    setExpanded(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(mixer.hotswap).toBeNull();
    expect(plays()).toEqual([]);
    expect(a.state).toMatchObject({ playing: true });
  });
});

describe('a pick', () => {
  it('plays from the landing point, bar on bar, and keeps the deck as it is set', async () => {
    await loadToDeck('b', row(2));
    await settle();
    b.setFilter(-0.6);
    b.setKeyShift(2);
    setCrossfader(0.4);
    toggleHotswap();
    engine.clear();
    await hotswapPick(row(3));
    await settle();
    const landing = landingMs({ bands: b.state.track!.bandsOverview, beats: b.state.track!.beats, durationMs: DURATION_MS });
    expect(landing.ms).toBeGreaterThan(0.25 * DURATION_MS);
    expect(engine.calls()).toEqual([
      ['deckPlay', 'b', '/music/3.wav', landing.ms, { durationMs: DURATION_MS, align: 'bar', grid: gridAt(120), fresh: false }],
    ]);
    expect(b.state).toMatchObject({ filter: -0.6, playing: true });
    expect(b.state.tempo.keyShift).toBe(2);
    expect(b.state.progress).toBeCloseTo(landing.ms / DURATION_MS);
    expect(mixer).toMatchObject({ crossfader: 0.4, hotswap: 'b' });
  });

  it('into an empty deck glides the crossfader to the middle, the next one does not', async () => {
    toggleHotswap();
    await hotswapPick(row(2));
    await hotswapPick(row(3));
    expect(engine.calls('mixerSetCrossfader')).toEqual([['mixerSetCrossfader', 0, 150]]);
  });

  it('of a track without analysis plays from its start, unsynced, and stays there when the analysis lands', async () => {
    toggleHotswap();
    await hotswapPick(row(5, 0, false));
    await settle();
    expect(engine.calls('deckPlay')[0].slice(1, 4)).toEqual(['b', '/music/5.wav', 0]);
    expect(engine.calls('deckPlay')[0][4]).toMatchObject({ align: 'none', grid: [] });
    engine.clear();
    invokeMock.mockImplementation(async () => payload(124));
    b.refreshAnalysis();
    await settle();
    expect(engine.calls()).toEqual([['deckSetGrid', 'b', gridAt(124)]]);
  });

  it('plays while the Master is paused', async () => {
    await pause();
    toggleHotswap();
    await hotswapPick(row(2));
    await settle();
    expect(b.state.playing).toBe(true);
  });

  it('leaves the old candidate playing until the new one is ready', async () => {
    toggleHotswap();
    await hotswapPick(row(2));
    await settle();
    let ready = () => {};
    answerAnalysis = new Promise((resolve) => (ready = resolve));
    const pick = hotswapPick(row(3));
    await settle();
    expect(b.state).toMatchObject({ playing: true, track: { id: 2 } });
    ready();
    await pick;
    await settle();
    expect(b.state).toMatchObject({ playing: true, track: { id: 3 } });
    expect(engine.calls('deckStop')).toEqual([]);
  });

  it('is dropped by a load or an eject that comes before its analysis', async () => {
    toggleHotswap();
    let ready = () => {};
    answerAnalysis = new Promise((resolve) => (ready = resolve));
    const pick = hotswapPick(row(3));
    await ejectDeck('b');
    ready();
    await pick;
    await settle();
    expect(b.state.track).toBeNull();
    expect(plays()).toEqual([]);
  });

  it('by double-click is the same hotswap at once, once', async () => {
    toggleHotswap();
    click(2);
    await vi.advanceTimersByTimeAsync(130);
    await open(2);
    expect(plays()).toEqual(['b /music/2.wav']);
    await open(3);
    expect(plays()).toEqual(['b /music/2.wav', 'b /music/3.wav']);
    expect(engine.calls('deckPlay').map((call) => call[4].fresh)).toEqual([false, false]);
    expect(player.track?.id).toBe(1);
  });
});

describe('moving the selection while armed', () => {
  it('loads the track it rests on for 120 ms', async () => {
    toggleHotswap();
    click(2);
    await vi.advanceTimersByTimeAsync(100);
    click(3);
    await vi.advanceTimersByTimeAsync(100);
    click(4);
    await vi.advanceTimersByTimeAsync(119);
    expect(plays()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(plays()).toEqual(['b /music/4.wav']);
  });

  it('does nothing for other ways to select, for the track already there and while off', async () => {
    click(2);
    await vi.advanceTimersByTimeAsync(500);
    toggleHotswap();
    hotswapSelectionChanged(row(2), { plain: false });
    await vi.advanceTimersByTimeAsync(500);
    hotswapSelectionChanged(null, { plain: true });
    await vi.advanceTimersByTimeAsync(500);
    expect(plays()).toEqual([]);
    await hotswapPick(row(3));
    await settle();
    click(3);
    await vi.advanceTimersByTimeAsync(500);
    expect(plays()).toEqual(['b /music/3.wav']);
  });

  it.each([
    ['switching it off', () => toggleHotswap()],
    ['another load', () => void loadToDeck('a', row(4))],
    ['a selection that is no pick', () => hotswapSelectionChanged(row(4), { plain: false })],
  ])('is dropped by %s before it settled', async (_name, interrupt) => {
    toggleHotswap();
    click(2);
    await vi.advanceTimersByTimeAsync(60);
    interrupt();
    await vi.advanceTimersByTimeAsync(500);
    expect(plays()).toEqual([]);
  });
});
