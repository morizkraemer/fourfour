import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { getAnalysisData, invalidateAnalysisCache } from '../services/tauri.svelte.ts';
import { DURATION_MS, gridAt, payload, row, settle } from './deck-fixtures.env.ts';
import { decks, hotswapPick, loadToDeck, toggleHotswap } from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { library } from './library.svelte.ts';
import { clearPlayerTrack, loadPlayerTrack, loadTrackAt, queuePlayAfterLoad } from './player.svelte.ts';
import { setQuantize } from './quantize.svelte.ts';

const { a, b } = decks;
const FIRST_BAR = 370;
const UNANALYSED = 4;
const analyses = new Map<number, any>();
const plays = () => engine.calls('deckPlay').map(([, deck, , ms, opts]) => [deck, ms, opts.align]);
const at = (deck: typeof a) => deck.state.progress * DURATION_MS;
const running = (position_ms: number) => ({ loaded: true, playing: true, duration_ms: DURATION_MS, position_ms });
const analysed = (extra = {}) => payload(120, { beats: gridAt(120, FIRST_BAR), ...extra });

async function open(id: number) {
  queuePlayAfterLoad();
  await loadPlayerTrack(library.tracks.find((track) => track.id === id));
  await settle();
}
async function load(deck: 'a' | 'b', id: number, play = false) {
  await loadToDeck(deck, library.tracks.find((track) => track.id === id), { play });
  await settle();
}
async function analysisArrives(deck: typeof a) {
  analyses.set(UNANALYSED, analysed());
  invalidateAnalysisCache(UNANALYSED);
  deck.refreshAnalysis();
  await settle();
}
/** CUE while the deck plays: where it returns to. */
async function cueOf(deck: typeof a) {
  if (!deck.state.playing) await deck.play();
  engine.pausedAt = 50_000;
  await deck.cueDown();
  await deck.cueUp();
  await settle();
  return at(deck);
}

beforeEach(async () => {
  vi.useFakeTimers();
  setQuantize(true);
  invalidateAnalysisCache();
  analyses.clear();
  for (const id of [1, 2, 3]) analyses.set(id, analysed());
  library.tracks = [row(1), row(2), row(3), row(UNANALYSED, 0, false)] as any;
  vi.mocked(invoke).mockImplementation(async (command: string, args?: any): Promise<any> => {
    if (command !== 'get_analysis_data') return undefined;
    if (!analyses.has(args.trackId)) throw new Error('not analysed');
    return analyses.get(args.trackId);
  });
  clearPlayerTrack();
  for (const deck of [a, b]) if (!deck.state.syncOn) deck.setSync(true);
  await settle();
  engine.clear();
});

afterEach(() => vi.useRealTimers());

describe('a normal load is cued up at the first bar', () => {
  it.each([true, false])('paused, with the CUE point there too, quantize %s', async (on) => {
    setQuantize(on);
    await load('a', 1);
    expect(at(a)).toBeCloseTo(FIRST_BAR);
    await a.play();
    expect(plays()).toEqual([['a', FIRST_BAR, 'none']]);
    expect(await cueOf(a)).toBeCloseTo(FIRST_BAR);
  });

  it('skips bars in the silence before the music', async () => {
    analyses.set(1, analysed({ waveform_preview: Array.from({ length: 400 }, (_, i) => (i < 20 ? 0 : 28)) }));
    await load('a', 1);
    expect(at(a)).toBeGreaterThanOrEqual(12_000 - 125);
    expect(at(a)).toBeLessThan(14_000);
    expect((at(a) - FIRST_BAR) % 2_000).toBeCloseTo(0);
  });

  it('starts there when it plays, also when the analysis has to be read first', async () => {
    await open(1);
    expect(plays()).toEqual([['a', FIRST_BAR, 'none']]);
    expect(engine.calls('deckPlay')[0][4].grid).toEqual(gridAt(120, FIRST_BAR));
  });

  it.each([
    [true, true, 'bar'],
    [true, false, 'bar'],
    [false, true, 'bar'],
    [false, false, 'none'],
  ])('next to a deck that plays, quantize %s and sync %s: %s', async (quantizeOn, sync, align) => {
    setQuantize(quantizeOn);
    await open(1);
    engine.tick({ a: running(20_000) });
    if (!sync) b.setSync(false);
    engine.clear();
    await load('b', 2, true);
    expect(plays()).toEqual([['b', FIRST_BAR, align]]);
  });

  it('not when the caller says where, nor for a hotswap', async () => {
    await loadToDeck('a', row(1), { atMs: 30_000 });
    expect(at(a)).toBeCloseTo(30_000);
    await loadTrackAt(library.tracks[2], 0.5);
    await settle();
    expect(at(a)).toBeCloseTo(DURATION_MS / 2);
    toggleHotswap('b');
    await hotswapPick(library.tracks[1]);
    await settle();
    expect(at(b)).toBeGreaterThan(0.2 * DURATION_MS);
  });

  it('keeps the CUE point a track was saved with', async () => {
    analyses.set(1, analysed({ cue_points: [{ hot_cue_number: 0, time_ms: 9_000 }] }));
    await load('a', 1);
    expect(at(a)).toBeCloseTo(FIRST_BAR);
    expect(await cueOf(a)).toBeCloseTo(9_000);
  });
});

describe('a grid that comes after the load', () => {
  it('is 0:00 without one and moves the waiting deck there, once', async () => {
    await load('a', UNANALYSED);
    expect(at(a)).toBe(0);
    await analysisArrives(a);
    expect(at(a)).toBeCloseTo(FIRST_BAR);
    a.shift(40);
    expect(at(a)).toBeCloseTo(FIRST_BAR);
    expect(await cueOf(a)).toBeCloseTo(FIRST_BAR + 40);
  });

  it('goes on to the bar of the grid when the analysis was only half finished', async () => {
    analyses.set(UNANALYSED, payload(120, { beats: [], analysis_pending: true, analysis_stages: 1 }));
    await getAnalysisData(UNANALYSED);
    await load('a', UNANALYSED);
    expect(at(a)).toBeLessThan(FIRST_BAR);
    await analysisArrives(a);
    expect(at(a)).toBeCloseTo(FIRST_BAR);
    expect(await cueOf(a)).toBeCloseTo(FIRST_BAR);
  });

  it('never moves a deck that plays, only its CUE point', async () => {
    await load('a', UNANALYSED, true);
    engine.tick({ a: running(5_000) });
    engine.clear();
    await analysisArrives(a);
    expect(at(a)).toBeCloseTo(5_000);
    expect(engine.calls('deckSeek', 'deckSetPosition')).toEqual([]);
    expect(await cueOf(a)).toBeCloseTo(FIRST_BAR);
  });

  it('never moves a deck the user has moved, played or cued', async () => {
    await load('a', UNANALYSED);
    await a.seekToMs(7_000);
    await analysisArrives(a);
    expect(at(a)).toBeCloseTo(7_000);

    analyses.delete(UNANALYSED);
    invalidateAnalysisCache(UNANALYSED);
    await load('a', UNANALYSED);
    await a.cueTap();
    await analysisArrives(a);
    expect(at(a)).toBe(0);
    expect(await cueOf(a)).toBe(0);
  });
});

describe('the CUE point after the load', () => {
  it('follows a grid edit until the user sets another one', async () => {
    await load('a', 1);
    a.shift(25);
    expect(await cueOf(a)).toBeCloseTo(FIRST_BAR + 25);
    await a.seekToMs(8_375);
    await a.cueTap();
    a.shift(25);
    const set = await cueOf(a);
    expect(Math.abs(set - 8_375)).toBeLessThan(70);
  });

  it('is there for a cached analysis as well', async () => {
    await getAnalysisData(2);
    await load('b', 2);
    expect(at(b)).toBeCloseTo(FIRST_BAR);
  });
});
