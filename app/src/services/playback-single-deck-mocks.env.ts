/**
 * Tests only, wired up in `vitest.config.ts`. The deck stores use the `deck*` functions of `playback.svelte.ts`, while
 * many tests replace that module with the older `playback*` functions alone. For those, deck A's commands go to the
 * older function (by contract `playback_*` means deck A) and what has none does nothing. A function the module does
 * have, real or replaced by the test, is called as it is.
 */
import * as service from './playback.svelte.ts';

export * from './playback.svelte.ts';

type Service = typeof service;
type Command = {
  [K in keyof Service]: Service[K] extends (...args: any[]) => Promise<any> ? K : never;
}[keyof Service];

const seq = { a: 0, b: 0 };

function withFallback<K extends Command>(name: K, older: (...args: Parameters<Service[K]>) => Promise<unknown>): Service[K] {
  return (async (...args: Parameters<Service[K]>) => {
    if (name in service) return (service[name] as (...args: any[]) => Promise<unknown>)(...args);
    return older(...args);
  }) as Service[K];
}

export const deckPlay = withFallback('deckPlay', async (deck, path, positionMs, opts) => {
  if (deck === 'a') await service.playbackPlay(path, positionMs, opts?.durationMs);
  return ++seq[deck];
});
export const deckPause = withFallback('deckPause', async (deck) => ({
  position_ms: deck === 'a' ? await service.playbackPause() : 0,
  seq: ++seq[deck],
}));
export const deckSeek = withFallback('deckSeek', async (deck, positionMs) => {
  if (deck === 'a') await service.playbackSeek(positionMs);
  return ++seq[deck];
});
export const deckSetPosition = withFallback('deckSetPosition', async (deck, positionMs) => {
  if (deck === 'a') await service.playbackSetPosition(positionMs);
  return ++seq[deck];
});
export const deckStop = withFallback('deckStop', async (deck) => {
  if (deck === 'a') await service.playbackStop();
  return ++seq[deck];
});
export const deckSetTempo = withFallback('deckSetTempo', async (deck, ratio) => {
  if (deck === 'a' && 'playbackSetTempo' in service) await service.playbackSetTempo(ratio);
});
export const deckSetKeyShift = withFallback('deckSetKeyShift', async (deck, semitones) => {
  if (deck === 'a' && 'playbackSetKeyShift' in service) await service.playbackSetKeyShift(semitones);
});
export const deckSetKeyLock = withFallback('deckSetKeyLock', async (deck, on) => {
  if (deck === 'a' && 'playbackSetKeyLock' in service) await service.playbackSetKeyLock(on);
});

const nothing = async () => {};
export const deckSetGrid = withFallback('deckSetGrid', nothing);
export const deckSetSync = withFallback('deckSetSync', nothing);
export const mixerSetMaster = withFallback('mixerSetMaster', nothing);
export const mixerSetCrossfader = withFallback('mixerSetCrossfader', nothing);
export const mixerSetFilter = withFallback('mixerSetFilter', nothing);
export const mixerSwapFilters = withFallback('mixerSwapFilters', nothing);
