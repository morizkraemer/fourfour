/** mixer.svelte.ts - What the two decks share: which one is Master, the crossfader and the filter swap. */

import {
  mixerSetCrossfader,
  mixerSetMaster,
  mixerSwapFilters,
  type PlaybackTick,
} from '../services/playback.svelte.ts';
import { crossfaderLock, deckById, mixer, otherDeckId, type DeckId } from './deck-registry.svelte.ts';
import { forgetReportedSync } from './tempo.svelte.ts';

const GLIDE_MS = 150;
/** Ticks sent before the engine heard of a new Master may still name the old one for this long. */
const MASTER_SETTLE_MS = 500;

let asked: { deck: DeckId; at: number } | null = null;

function pushed(what: string, request: Promise<void>) {
  request.catch((err) => console.error(`${what} failed:`, err));
}

/** The new Master keeps the tempo it is playing at. The Master is not an audition deck, so its hotswap goes off. */
function takeMaster(id: DeckId, by: { app: true } | { app: false; ratio?: number }) {
  const deck = deckById(id);
  if (deck?.state.sync === 'locked') {
    deck.latchTempo((by.app ? undefined : by.ratio) ?? deck.state.baseRatio, by.app);
  }
  mixer.master = id;
  if (mixer.hotswap === id) mixer.hotswap = null;
  forgetReportedSync();
}

/** An empty deck cannot lead a loaded one. */
export function setMaster(id: DeckId) {
  if (id === mixer.master) return;
  if (!deckById(id)?.state.track && deckById(otherDeckId(id))?.state.track) return;
  takeMaster(id, { app: true });
  asked = { deck: id, at: performance.now() };
  pushed('Setting the Master deck', mixerSetMaster(id));
}

/** Follows the engine, which hands Master over by itself when the Master deck ends or stops. */
export function mirrorMaster(tick: PlaybackTick) {
  const { master, decks } = tick;
  if (!master) return;
  if (asked) {
    const settling = master !== asked.deck && performance.now() - asked.at < MASTER_SETTLE_MS;
    if (settling) return;
    asked = null;
  }
  if (master === mixer.master) return;
  const report = decks?.[master];
  takeMaster(master, { app: false, ratio: report && deckById(master)?.accepts(report) ? report.base_ratio : undefined });
}

export function setCrossfader(value: number) {
  if (crossfaderLock() !== null) return;
  mixer.crossfader = Math.min(1, Math.max(-1, value));
  pushed('Moving the crossfader', mixerSetCrossfader(mixer.crossfader));
}

export function glideCrossfader(value: number) {
  if (mixer.crossfader === value) return;
  mixer.crossfader = value;
  pushed('Moving the crossfader', mixerSetCrossfader(value, GLIDE_MS));
}

export function swapFilters() {
  const [a, b] = [deckById('a'), deckById('b')];
  if (!a || !b) return;
  const swapped = a.state.filter;
  a.showFilter(b.state.filter);
  b.showFilter(swapped);
  pushed('Swapping the filters', mixerSwapFilters());
}
