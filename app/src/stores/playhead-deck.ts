import { deckById, deckHolding, type Deck } from './deck-registry.svelte.ts';
import { currentPositionMs, player, seekToMs, seekToMsAndPlay, seekToProgress } from './player.svelte.ts';

/** What cues and seeking need of a deck: its track, its playhead and a way to move it. */
export type PlayheadDeck = Pick<Deck, 'currentPositionMs' | 'seekToMs' | 'seekToMsAndPlay' | 'seekToProgress'> & {
  readonly state: Pick<Deck['state'], 'track' | 'progress'>;
};

/** Whichever deck is Master at the moment. */
export const masterPlayhead: PlayheadDeck = {
  state: player,
  currentPositionMs: () => currentPositionMs(),
  seekToMs: (ms) => seekToMs(ms),
  seekToMsAndPlay: (ms) => seekToMsAndPlay(ms),
  seekToProgress: (progress) => seekToProgress(progress),
};

/** The deck a track is on, null when it is on none. */
export function playheadOf(trackId: number): PlayheadDeck | null {
  const holding = deckHolding(trackId);
  if (holding) return deckById(holding) ?? null;
  return player.track?.id === trackId ? masterPlayhead : null;
}
