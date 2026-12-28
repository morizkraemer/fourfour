import { loadPlayerTrack } from './player.svelte.ts';
import { masterPlayhead, playheadOf, type PlayheadDeck } from './playhead-deck.ts';

async function deckWith(track: { id: number }): Promise<PlayheadDeck> {
  const holding = playheadOf(track.id);
  if (holding) return holding;
  await loadPlayerTrack(track);
  return playheadOf(track.id) ?? masterPlayhead;
}

/** Seek the track to `progress` (0..1) on the deck that holds it; a track that is on no deck is loaded first. */
export async function seekTrackToProgress(track: { id: number }, progress: number): Promise<void> {
  await (await deckWith(track)).seekToProgress(progress);
}

/** Jump the track to `timeMs` on the deck that holds it; a track that is on no deck is loaded first. */
export async function seekTrackToMs(track: { id: number }, timeMs: number): Promise<void> {
  await (await deckWith(track)).seekToMs(timeMs);
}
