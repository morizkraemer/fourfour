import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { payload, row, settle } from './deck-fixtures.env.ts';
import { cuesOf } from './cues.svelte.ts';
import { decks, loadToDeck } from './decks.svelte.ts';
import { engine } from './fake-engine.env.ts';
import { addInspectorMemoryCue, pressInspectorPad } from './inspector-pads.ts';
import { seekTrackToProgress } from './inspector-seek.ts';
import { library } from './library.svelte.ts';
import { setQuantize } from './quantize.svelte.ts';
import { clearPlayerTrack } from './player.svelte.ts';
import { waveSliderProps } from './wave-seek.ts';

const { a, b } = decks;

beforeEach(async () => {
  vi.useFakeTimers();
  setQuantize(false);
  library.tracks = [row(1), row(2), row(3)];
  vi.mocked(invoke).mockImplementation(async (command: string): Promise<any> => (command === 'get_analysis_data' ? payload() : undefined));
  clearPlayerTrack();
  await loadToDeck('a', row(1));
  await loadToDeck('b', row(2));
  await settle();
  engine.clear();
});

afterEach(() => vi.useRealTimers());

describe('the inspector with a track on the deck that is not Master', () => {
  it('takes that deck for seeking, pads and memory cues', async () => {
    await seekTrackToProgress({ id: 2 }, 0.5);
    expect(engine.calls()).toEqual([['deckSetPosition', 'b', 120_000]]);
    await pressInspectorPad({ id: 2 }, 1, false);
    addInspectorMemoryCue({ id: 2 });
    expect(cuesOf(2).map((cue) => [cue.slot, cue.timeMs])).toEqual([[1, 120_000], [0, 120_000]]);
    expect(cuesOf(1)).toEqual([]);
    await pressInspectorPad({ id: 2 }, 1, false);
    expect(engine.calls('deckPlay').map(([, deck, , ms]) => [deck, ms])).toEqual([['b', 120_000]]);
  });

  it('loads a track that is on no deck where a load goes', async () => {
    await seekTrackToProgress(row(3), 0.25);
    expect([a.state.track?.id, b.state.track?.id]).toEqual([1, 3]);
    expect(b.state.progress).toBe(0.25);
  });

  it('moves the deck its waveform belongs to by key', () => {
    const press = { key: 'End', preventDefault() {}, stopPropagation() {}, target: 1, currentTarget: 1 } as unknown as KeyboardEvent;
    waveSliderProps(b).onkeydown?.(press);
    expect([a.state.progress, b.state.progress]).toEqual([0, 1]);
  });
});
