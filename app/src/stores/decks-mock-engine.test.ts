import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { mockMixerState } from '../services/playback.svelte.ts';
import { DURATION_MS, payload, row, settle } from './deck-fixtures.env.ts';
import { decks, ejectDeck, loadToDeck, mixer, setCrossfader, setMaster, swapFilters } from './decks.svelte.ts';
import { library } from './library.svelte.ts';
import { loadPlayerTrack, player, queuePlayAfterLoad } from './player.svelte.ts';

const { a, b } = decks;
const BPM: Record<number, number> = { 1: 120, 2: 126 };
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  library.tracks = [row(1, BPM[1]), row(2, BPM[2])];
  vi.mocked(invoke).mockImplementation(async (command: string, args?: any): Promise<any> =>
    command === 'get_analysis_data' ? payload(BPM[args.trackId]) : undefined,
  );
});

afterEach(() => vi.useRealTimers());

describe('the stores on the mock engine', () => {
  it('play a pair in sync through hand-over, end of track and eject', async () => {
    queuePlayAfterLoad();
    await loadPlayerTrack(library.tracks[0]);
    await run(1_000);
    expect(player).toMatchObject({ playing: true, track: { id: 1 } });
    expect(a.currentPositionMs()).toBeGreaterThan(900);

    await loadToDeck('b', library.tracks[1], { play: true });
    await run(200);
    expect(b.state).toMatchObject({ playing: true, sync: 'locked' });
    expect(b.shownBpm()).toBeCloseTo(120);
    expect(mockMixerState()).toMatchObject({ master: 'a', crossfader: 0 });

    b.setTempoPercent(0);
    await run(100);
    expect([a.shownBpm(), b.shownBpm()]).toEqual([expect.closeTo(126), expect.closeTo(126)]);

    a.setFilter(-0.5);
    swapFilters();
    setCrossfader(0.3);
    expect(mockMixerState()).toMatchObject({ crossfader: 0.3, filter: { a: 0, b: -0.5 } });

    await a.seekToMs(DURATION_MS - 500);
    await run(1_000);
    expect(mixer.master).toBe('b');
    expect(a.state).toMatchObject({ playing: false, progress: 1, track: { id: 1 } });
    expect(b.state).toMatchObject({ playing: true, sync: 'off' });
    expect(b.state.tempo.percent).toBeCloseTo(0);

    setMaster('a');
    expect(mockMixerState().master).toBe('a');
    await ejectDeck('b');
    await settle();
    expect(mockMixerState()).toMatchObject({ master: 'a', crossfader: -1, filter: { a: 0, b: 0 } });
    expect(b.state.track).toBeNull();
  });
});
