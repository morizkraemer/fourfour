import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const events = vi.hoisted(() => ({}) as Record<string, (event: { payload: unknown }) => void>);
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    events[name] = handler;
    return () => {};
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { gridAt, payload, row, settle } from './deck-fixtures.env.ts';
import { decks, loadToDeck } from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { analyzeTrackIds, library } from './library.svelte.ts';
import { initPlayerAnalysisRefresh } from './player.svelte.ts';

const { a, b } = decks;
const WAVEFORM_ONLY = 1;
let stored: ReturnType<typeof payload>;

async function analysed(event: 'analysis-partial' | 'analysis-progress') {
  events[event]({ payload: { current: 1, total: 1, message: '', track_id: 1 } });
  await settle();
}

beforeEach(async () => {
  vi.useFakeTimers();
  stored = payload(120);
  library.tracks = [row(1), row(2)];
  vi.mocked(invoke).mockImplementation(async (command: string): Promise<any> => (command === 'get_analysis_data' ? stored : undefined));
  initPlayerAnalysisRefresh();
  await loadToDeck('a', row(1), { play: true });
  await loadToDeck('b', row(1), { play: true });
  await settle();
  engine.clear();
});

afterEach(() => vi.useRealTimers());

describe('analysing a loaded track again', () => {
  it('plays on with the old grid until the new one is there, on both decks', async () => {
    await analyzeTrackIds([1]);
    for (const { state } of [a, b]) expect(state).toMatchObject({ playing: true, track: { bands: null, bpm: '—' } });

    stored = payload(120, { analysis_stages: WAVEFORM_ONLY, beats: [], bpm: null });
    await analysed('analysis-partial');
    for (const { state } of [a, b]) expect(state.track?.bands).not.toBeNull();
    a.state.track = { ...a.state.track!, key: '9A' };
    expect(a.state.track?.key).toBe('9A');
    expect(engine.calls('deckSetGrid')).toEqual([]);
    await a.seekToMsAndPlay(1_000);
    await a.pause();
    await a.play();
    expect(engine.calls('deckPlay').at(-1)![4].grid).toEqual(gridAt(120));

    stored = payload(124);
    await analysed('analysis-progress');
    expect(engine.calls('deckSetGrid')).toEqual([['deckSetGrid', 'a', gridAt(124)], ['deckSetGrid', 'b', gridAt(124)]]);
    for (const { state } of [a, b]) expect(state).toMatchObject({ playing: true, track: { bpm: '124.00' } });
  });

  it('clears the old grid when the finished analysis found none', async () => {
    await analyzeTrackIds([1]);
    stored = payload(120, { analysis_stages: WAVEFORM_ONLY, beats: [], bpm: null });
    await analysed('analysis-partial');
    stored = payload(120, { beats: [], bpm: null });
    await analysed('analysis-progress');
    expect(engine.calls('deckSetGrid')).toEqual([['deckSetGrid', 'a', []], ['deckSetGrid', 'b', []]]);
  });
});
