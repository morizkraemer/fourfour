import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const events = vi.hoisted(() => ({}) as Record<string, Array<(event: { payload: unknown }) => void>>);
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    (events[name] ??= []).push(handler);
    return () => {};
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { gridForStorage, rescaleBeats, type BeatMarker } from '../lib/beatGrid.ts';
import { invalidateAnalysisCache } from '../services/tauri.svelte.ts';
import { DURATION_MS, gridAt, payload, row, settle } from './deck-fixtures.env.ts';
import { decks, ejectDeck, loadToDeck, setMaster } from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { analyzeTrackIds, library, removeTracks } from './library.svelte.ts';
import { initPlayerAnalysisRefresh } from './player.svelte.ts';
import { commitTrackBpm, doubleTrackBpm, halveTrackBpm, resetTrackFieldToAnalyzed } from './track-edits.svelte.ts';

Object.assign(globalThis, { window: { __TAURI_INTERNALS__: {} } });

const { a, b } = decks;
const ANALYZED_BPM = 120;
const BPM_B = 118;

/** The library stores whole milliseconds. */
const wholeMs = (bpm: number) => gridForStorage(gridAt(bpm)).beats;

/** A library that locks an edited grid, as the real one does. */
interface Stored {
  bpm: number;
  beats: BeatMarker[];
  offsetMs: number;
  anchorMs: number | null;
  gridLocked: boolean;
  bpmLocked: boolean;
}
let stored: Record<number, Stored>;
let failing: Record<string, string>;
let held: Record<string, Promise<void>>;
let log: string[];

const analysed = (bpm = ANALYZED_BPM): Stored => ({ bpm, beats: wholeMs(bpm), offsetMs: 0, anchorMs: null, gridLocked: false, bpmLocked: false });

async function backend(command: string, args: any): Promise<any> {
  if (/^(set_beat_grid|rescale_beat_grid|release_user_field|analyze_track_ids|remove_tracks|get_analysis_data)$/.test(command)) log.push(command);
  await held[command];
  if (failing[command]) throw failing[command];
  const track = stored[args?.trackId];
  if (command === 'get_analysis_data') {
    if (!track) throw 'no analysis';
    const { bpm, beats, offsetMs, anchorMs, bpmLocked } = track;
    return payload(bpm, { beats, grid_offset_ms: offsetMs, grid_anchor_ms: anchorMs, bpm_locked: bpmLocked });
  }
  if (command === 'set_beat_grid') {
    if (!track) throw 'Track has no analysis to edit the beat grid of';
    Object.assign(track, { beats: args.beats, offsetMs: args.offsetMs, anchorMs: args.anchorMs, gridLocked: true });
  }
  if (command === 'rescale_beat_grid') {
    if (!track) throw 'Track has no analysis to rescale the beat grid of';
    const beats = gridForStorage(rescaleBeats(track.beats, args.bpm, DURATION_MS, track.anchorMs)).beats;
    Object.assign(track, { bpm: args.bpm, beats, gridLocked: true, bpmLocked: true });
  }
  if (command === 'release_user_field' && track) Object.assign(track, { offsetMs: 0, anchorMs: null, gridLocked: false, bpmLocked: false });
  if (command === 'load_state') return { tracks: [], playlists: [] };
  return undefined;
}

const sent = (command: string) => log.filter((entry) => entry === command).length;
const firstBeat = (deck: typeof a) => deck.state.track?.beats[0].time_ms;
const gridsSentTo = (deck: 'a' | 'b') => engine.calls('deckSetGrid').filter(([, id]) => id === deck).map(([, , beats]) => beats as BeatMarker[]);
const spacing = (beats: BeatMarker[]) => beats[5].time_ms - beats[4].time_ms;
const libraryRow = (id: number) => library.tracks.find((track) => track.id === id) as Record<string, any>;

/** The analysis of a track lands: a locked grid and BPM stay as they are. */
async function analysisLands(id: number, bpm = ANALYZED_BPM) {
  const track = (stored[id] ??= analysed(bpm));
  if (!track.gridLocked) track.beats = wholeMs(bpm);
  if (!track.bpmLocked) track.bpm = bpm;
  for (const handler of events['analysis-progress']) handler({ payload: { current: 1, total: 1, message: '', track_id: id } });
  await vi.advanceTimersByTimeAsync(300);
}

function hold(command: string): () => void {
  let release!: () => void;
  held[command] = new Promise((resolve) => (release = resolve));
  return () => {
    delete held[command];
    release();
  };
}

beforeEach(async () => {
  vi.useFakeTimers();
  invalidateAnalysisCache();
  stored = { 1: analysed(), 2: analysed(), 3: analysed(BPM_B) };
  [failing, held, log] = [{}, {}, []];
  vi.mocked(invoke).mockImplementation(backend as never);
  library.tracks = [row(1), row(2), row(3, BPM_B), row(4, 120, false)];
  library.analyzingTrackIds = [];
  library.statusMessage = '';
  initPlayerAnalysisRefresh();
  await loadToDeck('a', row(1), { play: true });
  await loadToDeck('b', row(3, BPM_B), { play: true });
  setMaster('a');
  await settle();
  engine.clear();
  log = [];
});

afterEach(async () => {
  held = {};
  failing = {};
  await Promise.all([ejectDeck('b'), ejectDeck('a')]);
  await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
});

describe('every grid tool', () => {
  const tools: Array<[string, () => void]> = [
    ['shift one beat later', () => b.shiftByBeat(1)],
    ['shift one beat earlier', () => b.shiftByBeat(-1)],
    ['nudge earlier', () => b.nudgeLeft(3)],
    ['nudge later', () => b.nudgeRight(3)],
    ['Set 1', () => b.setDownbeatAtPlayhead()],
    ['a typed BPM', () => commitTrackBpm(3, 127.5)],
    ['/2', () => halveTrackBpm(3)],
    ['x2', () => doubleTrackBpm(3)],
  ];

  it.each(tools)('%s on the playing follower reaches the engine at once and the library soon', async (_name, edit) => {
    engine.tick({ a: { playing: true, position_ms: 10_000 }, b: { playing: true, position_ms: 10_130, sync: 'locked', base_ratio: 120 / BPM_B } });
    expect(b.state.sync).toBe('locked');
    const [before, gridA] = [b.state.track!.beats, a.state.track!.beats];
    edit();
    expect(b.state.track!.beats).not.toBe(before);
    expect(gridsSentTo('b')).toEqual([b.state.track!.beats]);
    expect(b.state).toMatchObject({ playing: true, sync: 'locked' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent('set_beat_grid') + sent('rescale_beat_grid')).toBe(1);
    expect(stored[3].beats.map((beat) => Math.round(beat.time_ms + stored[3].offsetMs))).toEqual(b.state.track!.beats.map((beat) => Math.round(beat.time_ms)));
    expect(gridsSentTo('a')).toEqual([]);
    expect(a.state.track!.beats).toBe(gridA);
    expect(engine.calls('deckPlay', 'deckSeek', 'deckStop')).toEqual([]);
  });

  it('keeps the follower at the tempo of the Master through a new BPM', () => {
    commitTrackBpm(3, 128);
    expect(b.shownBpm()).toBeCloseTo(120, 1);
    halveTrackBpm(3);
    expect(b.state.sync).toBe('locked');
    expect(b.shownBpm()).toBeCloseTo(60, 1);
  });

  it('acts on both decks when both hold the track', async () => {
    await loadToDeck('b', row(1), { play: true });
    await settle();
    engine.clear();
    b.nudgeRight(4);
    commitTrackBpm(1, 100);
    expect(a.state.track!.beats).toBe(b.state.track!.beats);
    expect(a.state.track!.bpm).toBe('100.00');
    for (const deck of ['a', 'b'] as const) expect(gridsSentTo(deck).map((beats) => spacing(beats))).toEqual([500, 600]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(log.filter((command) => /beat_grid/.test(command))).toEqual(['set_beat_grid', 'rescale_beat_grid']);
    expect(stored[1]).toMatchObject({ bpm: 100, anchorMs: 4 });
    expect([firstBeat(a), firstBeat(b)]).toEqual([4, 4]);
  });

  it('gives a track without beats a grid when it gets a BPM', async () => {
    stored[2] = { ...analysed(), bpm: 0, beats: [] };
    await loadToDeck('b', { ...row(2), bpmExact: 0, raw: { ...row(2).raw, tempo: 0 } });
    await settle();
    expect(b.state.track!.beats).toEqual([]);
    engine.clear();
    commitTrackBpm(2, 125);
    expect(spacing(b.state.track!.beats)).toBe(480);
    await b.play();
    expect(engine.calls('deckPlay')[0][4].grid).toBe(b.state.track!.beats);
  });
});

describe('an edit that is not saved yet', () => {
  it('is written when another track loads on that deck', async () => {
    b.nudgeRight(5);
    commitTrackBpm(3, 130);
    await loadToDeck('b', row(2));
    await settle();
    expect(b.state.track!.id).toBe(2);
    expect(stored[3]).toMatchObject({ bpm: 130, anchorMs: 5, gridLocked: true, bpmLocked: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect([sent('set_beat_grid'), sent('rescale_beat_grid')]).toEqual([1, 1]);
    expect(firstBeat(b)).toBe(0);
  });

  it('is written when the deck is ejected', async () => {
    commitTrackBpm(3, 130);
    b.nudgeLeft(-5);
    await ejectDeck('b');
    await settle();
    expect(stored[3]).toMatchObject({ bpm: 130, gridLocked: true });
    expect(stored[3].beats[0].time_ms).toBe(5);
  });

  it('is there when the track loads again at once', async () => {
    commitTrackBpm(3, 130);
    b.nudgeRight(5);
    await ejectDeck('b');
    await loadToDeck('b', libraryRow(3), { play: true });
    await settle();
    expect(b.state.track!.bpm).toBe('130.00');
    expect(firstBeat(b)).toBe(5);
    expect(engine.calls('deckPlay').at(-1)![4].grid[0].time_ms).toBe(5);
  });

  it('goes with its track when that is deleted, without an error, also when it was being written', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    b.nudgeRight(5);
    commitTrackBpm(3, 130);
    const removed = removeTracks([3]);
    delete stored[3];
    await removed;
    await vi.advanceTimersByTimeAsync(1_000);
    expect([sent('set_beat_grid'), sent('rescale_beat_grid')]).toEqual([0, 0]);

    const release = hold('set_beat_grid');
    a.nudgeRight(5);
    await vi.advanceTimersByTimeAsync(500);
    expect(sent('set_beat_grid')).toBe(1);
    delete stored[1];
    await removeTracks([1]);
    release();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(errors).not.toHaveBeenCalled();
    expect(library.statusMessage).not.toMatch(/couldn't/i);
    expect([a.state.track, a.state.error, b.state.track, b.state.error]).toEqual([null, null, null, null]);
    errors.mockRestore();
  });
});

describe('editing while the track is analysed again', () => {
  it('keeps the hand edit, on the deck, in the engine and in the library', async () => {
    await analyzeTrackIds([3]);
    b.nudgeRight(7);
    await analysisLands(3, 124);
    expect(firstBeat(b)).toBe(7);
    expect(spacing(b.state.track!.beats)).toBeCloseTo(60_000 / BPM_B, -1);
    expect(b.state.track!.bands).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stored[3]).toMatchObject({ gridLocked: true, anchorMs: 7 });
    expect(gridsSentTo('b').at(-1)![0].time_ms).toBe(7);
  });

  it('keeps a BPM set just before it landed', async () => {
    commitTrackBpm(3, 130);
    await analysisLands(3, 124);
    expect(b.state.track!.bpm).toBe('130.00');
    expect(stored[3]).toMatchObject({ bpm: 130, bpmLocked: true });
    expect(libraryRow(3).bpmExact).toBe(130);
  });

  it('keeps an edit made while the new analysis was being read', async () => {
    const release = hold('get_analysis_data');
    const landing = analysisLands(3, 124);
    await settle();
    b.nudgeRight(7);
    release();
    await landing;
    await settle();
    expect(sent('set_beat_grid')).toBe(1);
    expect(firstBeat(b)).toBe(7);
    expect(gridsSentTo('b').at(-1)![0].time_ms).toBe(7);
    expect(stored[3]).toMatchObject({ gridLocked: true, anchorMs: 7 });
  });
});

describe('Reset', () => {
  it('forgets edits still waiting, releases and analyses again; the deck plays on and takes the new grid', async () => {
    b.nudgeRight(9);
    commitTrackBpm(3, 140);
    engine.clear();
    await resetTrackFieldToAnalyzed(3, 'bpm');
    expect(log.filter((command) => command !== 'get_analysis_data')).toEqual(['release_user_field', 'analyze_track_ids']);
    expect(gridsSentTo('b'), 'the stored grid, without waiting for the analysis').toEqual([wholeMs(BPM_B)]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect([sent('set_beat_grid'), sent('rescale_beat_grid')]).toEqual([0, 0]);
    expect(b.state.playing).toBe(true);
    await analysisLands(3, BPM_B);
    expect(stored[3]).toMatchObject({ gridLocked: false, bpmLocked: false, bpm: BPM_B });
    expect(b.state).toMatchObject({ playing: true, track: { bpm: BPM_B.toFixed(2), gridAnchorMs: null } });
    expect(gridsSentTo('b').at(-1)).toEqual(wholeMs(BPM_B));
    expect(engine.calls('deckPlay', 'deckStop', 'deckPause')).toEqual([]);
    expect(libraryRow(3)).toMatchObject({ bpmLocked: false });
  });

  it('shows the stored grid at once, also when the new analysis fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    commitTrackBpm(3, 125);
    await vi.advanceTimersByTimeAsync(1_000);
    const savedGrid = b.state.track!.beats;
    failing.analyze_track_ids = 'the file is gone';
    b.nudgeRight(9);
    commitTrackBpm(3, 140);
    engine.clear();
    await resetTrackFieldToAnalyzed(3, 'bpm');
    expect(b.state.track!.beats).toEqual(savedGrid);
    expect(gridsSentTo('b')).toEqual([savedGrid]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(b.state.track!.beats.map((beat) => beat.time_ms)).toEqual(stored[3].beats.map((beat) => beat.time_ms));
    expect(stored[3]).toMatchObject({ bpm: 125, gridLocked: false, bpmLocked: false });
    errors.mockRestore();
  });

  it('takes a dropped BPM and its grid off a track the analysis found no beats in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stored[2] = { ...analysed(), bpm: 0, beats: [] };
    await loadToDeck('b', { ...row(2), bpmExact: 0, raw: { ...row(2).raw, tempo: 0 } });
    await settle();
    failing.release_user_field = 'disk full';
    commitTrackBpm(2, 125);
    expect(b.state.track!.beats.length).toBeGreaterThan(0);
    await resetTrackFieldToAnalyzed(2, 'bpm');
    expect(b.state.track).toMatchObject({ bpm: '—', beats: [] });
    expect(libraryRow(2)).toMatchObject({ bpm: '—', bpmExact: 0 });
  });

  it('keeps an edit made while the stored grid was being read', async () => {
    b.nudgeRight(9);
    const release = hold('get_analysis_data');
    const reset = resetTrackFieldToAnalyzed(3, 'bpm');
    await settle();
    b.nudgeRight(4);
    release();
    await reset;
    expect(firstBeat(b)).toBe(13);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stored[3]).toMatchObject({ gridLocked: true, anchorMs: 13 });
  });

  it('waits for an edit already being written, so that one is released too', async () => {
    const release = hold('rescale_beat_grid');
    commitTrackBpm(3, 140);
    await vi.advanceTimersByTimeAsync(500);
    const reset = resetTrackFieldToAnalyzed(3, 'bpm');
    await settle();
    expect(sent('release_user_field')).toBe(0);
    release();
    await reset;
    expect(stored[3]).toMatchObject({ gridLocked: false, bpmLocked: false });
    expect(log.indexOf('release_user_field')).toBeGreaterThan(log.indexOf('rescale_beat_grid'));
  });

  it('of the key leaves a waiting grid edit alone', async () => {
    b.nudgeRight(9);
    await resetTrackFieldToAnalyzed(3, 'key');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(stored[3]).toMatchObject({ gridLocked: true, anchorMs: 9 });
  });

  it('of a track without analysis has it analysed, without an error', async () => {
    delete stored[4];
    await loadToDeck('b', row(4, 120, false));
    await settle();
    log = [];
    await resetTrackFieldToAnalyzed(4, 'bpm');
    expect(log).toEqual(['release_user_field', 'analyze_track_ids']);
    expect(library.statusMessage).toBe('Analyzing track…');
    expect(b.state.error).toBeNull();
    await analysisLands(4, 122);
    expect(b.state.track!.bpm).toBe('122.00');
  });

  it('shows the stored grid and BPM again when the library refuses', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    failing.release_user_field = 'disk full';
    b.nudgeRight(9);
    commitTrackBpm(3, 140);
    await resetTrackFieldToAnalyzed(3, 'bpm');
    expect(library.statusMessage).toMatch(/couldn't/i);
    expect(b.state.track!.bpm).toBe(BPM_B.toFixed(2));
    expect(firstBeat(b)).toBe(0);
    expect(libraryRow(3)).toMatchObject({ bpmExact: BPM_B, bpmLocked: false });
    expect(sent('analyze_track_ids')).toBe(0);
  });
});
