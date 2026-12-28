import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { invalidateAnalysisCache } from '../services/tauri.svelte.ts';
import { percentAfterBpmStep } from '../lib/tempo.ts';
import { DURATION_MS, payload, row, settle } from './deck-fixtures.env.ts';
import { decks, loadToDeck, mixer, setMaster, swapFilters } from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { library } from './library.svelte.ts';
import { clearPlayerTrack, pause } from './player.svelte.ts';
import { tempo } from './tempo.svelte.ts';

const { a, b } = decks;
const invokeMock = vi.mocked(invoke);
const BPM: Record<number, number> = { 1: 120, 2: 126, 3: 60 };
const playing = { loaded: true, playing: true, duration_ms: DURATION_MS };

/** Track `onA` leads on A, `onB` follows on B, both playing; the engine reports what it would. */
async function pair(onA: number, onB: number, baseRatio: number) {
  await loadToDeck('a', row(onA, BPM[onA]), { play: true });
  await settle();
  await loadToDeck('b', row(onB, BPM[onB]), { play: true });
  await settle();
  reportLocked(baseRatio);
  engine.clear();
}

const reportLocked = (baseRatio: number) =>
  engine.tick({ a: playing, b: { ...playing, sync: 'locked', base_ratio: baseRatio, tempo_ratio: baseRatio } });

beforeEach(async () => {
  vi.useFakeTimers();
  invalidateAnalysisCache();
  library.tracks = [1, 2, 3].map((id) => row(id, BPM[id]));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string, args?: any): Promise<any> =>
    command === 'get_analysis_data' ? payload(BPM[args.trackId]) : undefined,
  );
  a.setSync(true);
  b.setSync(true);
  clearPlayerTrack();
  await settle();
  // Past the time in which a tick may still name the Master from before the reset.
  await vi.advanceTimersByTimeAsync(600);
  engine.clear();
});

afterEach(() => vi.useRealTimers());

describe('a locked follower', () => {
  it('shows its own BPM at the tempo it plays, before and after the engine says so', async () => {
    await loadToDeck('a', row(1, 120));
    await loadToDeck('b', row(2, 126));
    await settle();
    expect(b.state.sync).toBe('locked');
    expect(b.shownBpm()).toBeCloseTo(120);
    a.setTempoPercent(5);
    expect(b.shownBpm()).toBeCloseTo(126);
    expect(a.shownBpm()).toBeCloseTo(126);
    await pair(1, 2, 0.95);
    expect(b.shownBpm()).toBeCloseTo(126 * 0.95);
  });

  it('changes the shared tempo: the Master moves by new BPM / shown BPM', async () => {
    await pair(1, 2, 120 / 126);
    b.setTempoPercent((123 / 126 - 1) * 100);
    expect(engine.calls('deckSetTempo')).toEqual([['deckSetTempo', 'a', expect.closeTo(123 / 120, 6)]]);
    expect(a.shownBpm()).toBeCloseTo(123);
    expect(b.shownBpm()).toBeCloseTo(123);
    expect(b.state.tempo.percent).toBe(0);
  });

  it.each([
    ['half', 1, 3, 1],
    ['double', 3, 1, 1],
  ])('does so at %s time too', async (_name, lead, follow, ratio) => {
    await pair(lead, follow, ratio);
    const shown = b.shownBpm();
    b.setTempoPercent(((shown * 1.02) / BPM[follow] - 1) * 100);
    expect(a.state.tempo.percent).toBeCloseTo(2);
    expect(b.shownBpm()).toBeCloseTo(shown * 1.02);
  });

  it('is free without a grid on either deck and then changes its own tempo', async () => {
    await pair(1, 2, 120 / 126);
    engine.tick({ a: playing, b: { ...playing, sync: 'free' } });
    b.setTempoPercent(4);
    expect(engine.calls('deckSetTempo')).toEqual([['deckSetTempo', 'b', 1.04]]);
  });
});

describe('the tempo a deck keeps', () => {
  const nextStep = (deck: typeof a) =>
    percentAfterBpmStep(Number(deck.state.track!.bpm), deck.state.tempo.percent, 1, 0.1);

  it('when its sync goes off is the one it plays at, and the next step starts from it', async () => {
    await pair(1, 2, 120 / 126);
    b.setSync(false);
    expect(b.state.sync).toBe('off');
    expect(b.shownBpm()).toBeCloseTo(120);
    b.setTempoPercent(nextStep(b));
    expect(b.shownBpm()).toBeCloseTo(120.1, 2);
    expect(engine.calls('deckSetTempo').at(-1)).toEqual(['deckSetTempo', 'b', expect.closeTo(120.1 / 126, 5)]);
    expect(a.state.tempo.percent).toBe(0);
  });

  it('when it becomes Master is the one it plays at', async () => {
    await pair(1, 2, 120 / 126);
    setMaster('b');
    expect(engine.calls('mixerSetMaster')).toEqual([['mixerSetMaster', 'b']]);
    expect(b.state.sync).toBe('off');
    expect(tempo.percent).toBeCloseTo((120 / 126 - 1) * 100);
    b.setTempoPercent(nextStep(b));
    expect(b.shownBpm()).toBeCloseTo(120.1, 2);
    expect(a.state.sync).toBe('locked');
    expect(a.shownBpm()).toBeCloseTo(120.1, 2);
  });

  it('when the Master ended is the one the engine took over with', async () => {
    await pair(1, 2, 120 / 126);
    engine.tick(
      { a: { ...playing, playing: false, position_ms: DURATION_MS, sync: 'locked', base_ratio: 1.02 }, b: { ...playing, base_ratio: 0.97 } },
      'b',
    );
    expect(mixer.master).toBe('b');
    expect(b.state.tempo.percent).toBeCloseTo(-3);
    expect(b.state).toMatchObject({ playing: true, sync: 'off' });
    expect(a.state).toMatchObject({ playing: false, progress: 1 });
    expect(a.state.track?.id).toBe(1);
    expect(engine.calls('deckSetTempo', 'mixerSetMaster', 'deckPlay')).toEqual([]);
    b.setTempoPercent(nextStep(b));
    expect(b.shownBpm()).toBeCloseTo(126 * 0.97 + 0.1, 1);
  });

  it('survives a tick from before the change', async () => {
    await pair(1, 2, 120 / 126);
    setMaster('b');
    b.setTempoPercent(0);
    reportLocked(120 / 126);
    expect(mixer.master).toBe('b');
    expect(b.state).toMatchObject({ sync: 'off' });
    b.setTempoPercent(1);
    expect(engine.calls('deckSetTempo').at(-1)).toEqual(['deckSetTempo', 'b', 1.01]);
  });
});

describe('the Master', () => {
  it('follows the engine again once the request has settled', async () => {
    await pair(1, 2, 120 / 126);
    setMaster('b');
    engine.tick({ a: playing, b: playing }, 'b');
    engine.tick({ a: playing, b: playing }, 'a');
    expect(mixer.master).toBe('a');
  });

  it('cannot be an empty deck while the other has a track', async () => {
    await loadToDeck('a', row(1));
    setMaster('b');
    expect(mixer.master).toBe('a');
  });

  it('stays Master when it is paused', async () => {
    await pair(1, 2, 1);
    await pause();
    expect(mixer.master).toBe('a');
    expect(engine.calls('mixerSetMaster')).toEqual([]);
  });
});

it('swapping the filters is one engine command, shown on both knobs', () => {
  a.setFilter(-0.5);
  b.setFilter(0.25);
  engine.clear();
  swapFilters();
  expect(engine.calls()).toEqual([['mixerSwapFilters']]);
  expect([a.state.filter, b.state.filter]).toEqual([0.25, -0.5]);
  swapFilters();
  a.setFilter(3);
  expect(a.state.filter).toBe(1);
});
