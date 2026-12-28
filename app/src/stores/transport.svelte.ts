/** transport.svelte.ts - The one subscription to the engine's ticks and errors, handed to the decks. */

import {
  subscribePlaybackError,
  subscribePlaybackTick,
  type PlaybackErrorEvent,
  type PlaybackTick,
} from '../services/playback.svelte.ts';
import { allDecks, deckById } from './deck-registry.svelte.ts';
import { mirrorMaster } from './mixer.svelte.ts';

/** Peaks of the master bus, 0..1. */
export const levels = $state({ left: 0, right: 0 });

function onTick(tick: PlaybackTick) {
  levels.left = tick.level_left ?? 0;
  levels.right = tick.level_right ?? 0;
  mirrorMaster(tick);
  deckById('a')?.receive(tick.decks?.a ?? tick);
  if (tick.decks) deckById('b')?.receive(tick.decks.b);
}

/** An error without a deck comes from the output, so it stops whatever plays. */
function onError(event: PlaybackErrorEvent) {
  const playing = allDecks().filter((deck) => deck.state.playing);
  const named = event.deck ? deckById(event.deck) : undefined;
  const shown = named?.state.track?.sourcePath;
  if (shown && event.path && event.path !== shown) {
    console.warn('playback error of a track that is no longer loaded:', event.message);
    return;
  }
  const failed = named ? [named] : playing.length ? playing : allDecks().slice(0, 1);
  for (const deck of failed) deck.fail(event.message, event.path, event.kind);
}

let subscription: Promise<Array<() => void>> | null = null;

/** Subscribes once; safe to call before every command. */
export async function ensureTransport(): Promise<void> {
  const opening = (subscription ??= Promise.all([subscribePlaybackError(onError), subscribePlaybackTick(onTick)]));
  try {
    await opening;
  } catch (err) {
    if (subscription === opening) subscription = null;
    throw err;
  }
}

/** Drop the subscription (e.g. after switching mock ↔ CoreAudio); the next command opens a new one. */
export function resetTransport() {
  const closing = subscription;
  subscription = null;
  closing?.then((unlisten) => unlisten.forEach((stop) => stop())).catch(() => {});
}
