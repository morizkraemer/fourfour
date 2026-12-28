/**
 * Tests only: a playback service that records what the app sends and says only what the test tells it to. Use with
 * `vi.mock('../services/playback.svelte.ts', async () => (await import('./fake-engine.env.ts')).service)`.
 */
import type { DeckId, DeckTick, PlaybackErrorEvent, PlaybackTick } from '../services/playback.svelte.ts';

type Call = [command: string, ...args: any[]];

const seq = { a: 0, b: 0 };
let calls: Call[] = [];
let onTick: ((tick: PlaybackTick) => void) | null = null;
let onError: ((event: PlaybackErrorEvent) => void) | null = null;
let held: Array<() => void> | null = null;

function answer<T>(value: T): Promise<T> {
  if (!held) return Promise.resolve(value);
  return new Promise((resolve) => held!.push(() => resolve(value)));
}

const transport =
  (command: string, reply: (deck: DeckId) => unknown = (deck) => seq[deck]) =>
  (deck: DeckId, ...args: unknown[]) => {
    calls.push([command, deck, ...args]);
    seq[deck] += 1;
    return answer(reply(deck));
  };

const setting =
  (command: string) =>
  (...args: unknown[]) => {
    calls.push([command, ...args]);
    return Promise.resolve();
  };

export const service = {
  deckPlay: transport('deckPlay'),
  deckPause: transport('deckPause', (deck) => ({ position_ms: engine.pausedAt, seq: seq[deck] })),
  deckSeek: transport('deckSeek'),
  deckSetPosition: transport('deckSetPosition'),
  deckStop: transport('deckStop'),
  deckSetGrid: setting('deckSetGrid'),
  deckSetTempo: setting('deckSetTempo'),
  deckSetKeyShift: setting('deckSetKeyShift'),
  deckSetKeyLock: setting('deckSetKeyLock'),
  deckSetSync: setting('deckSetSync'),
  mixerSetMaster: setting('mixerSetMaster'),
  mixerSetCrossfader: setting('mixerSetCrossfader'),
  mixerSetFilter: setting('mixerSetFilter'),
  mixerSwapFilters: setting('mixerSwapFilters'),
  subscribePlaybackTick: async (handler: (tick: PlaybackTick) => void) => {
    onTick = handler;
    return () => {};
  },
  subscribePlaybackError: async (handler: (event: PlaybackErrorEvent) => void) => {
    onError = handler;
    return () => {};
  },
};

export const engine = {
  pausedAt: 0,
  seq,
  /** Every command since the last `clear`, or only the ones named. */
  calls: (...commands: string[]): Call[] =>
    commands.length ? calls.filter(([command]) => commands.includes(command)) : calls,
  clear() {
    calls = [];
  },
  /** From here on transport commands stay unanswered until `release`. */
  hold() {
    held = [];
  },
  release() {
    const waiting = held ?? [];
    held = null;
    waiting.forEach((resolve) => resolve());
  },
  fail: (event: PlaybackErrorEvent) => onError?.(event),
  /** One tick; a deck that is left out is an unloaded one. */
  tick(decks: { a?: Partial<DeckTick>; b?: Partial<DeckTick> }, master: DeckId = 'a') {
    const report = (id: DeckId): DeckTick => ({
      seq: seq[id],
      loaded: decks[id] !== undefined,
      position_ms: 0,
      duration_ms: 0,
      playing: false,
      tempo_ratio: 1,
      base_ratio: 1,
      sync: id === master ? 'off' : 'free',
      phase_error_ms: 0,
      ...decks[id],
    });
    const [a, b] = [report('a'), report('b')];
    const { position_ms, duration_ms, playing, tempo_ratio } = a;
    onTick?.({ position_ms, duration_ms, playing, tempo_ratio, level_left: 0, level_right: 0, decks: { a, b }, master });
  },
};
