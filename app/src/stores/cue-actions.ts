/**
 * cue-actions.ts — What a DJ does with cues: set one at the playhead, jump to one, rename, recolour, delete.
 * Setting needs the playhead, so it only works on a loaded track (the Master deck's unless a deck is given); the other
 * edits work on any track.
 */

import { masterPlayhead, type PlayheadDeck } from './playhead-deck.ts';
import { cuesOf, editCues } from './cues.svelte.ts';
import { quantizeMs } from './quantize.svelte.ts';
import {
  hotCueIn,
  withCueColor,
  withCuePad,
  withCueMoved,
  withCueName,
  withHotCue,
  withMemoryCue,
  withoutCue,
  type Cue,
} from '../lib/cues.ts';

/** Set hot cue `slot` (or the first free slot) at the playhead; false when the slot or every slot is taken. */
export function addHotCueAtPlayhead(slot: number | null = null, deck: PlayheadDeck = masterPlayhead): boolean {
  return deck.state.track ? addHotCueAt(deck.currentPositionMs(), slot, deck) : false;
}

/** Sets a hot cue at `timeMs` of the deck's track, on the grid when Q is on. False when there is no room for it. */
export function addHotCueAt(timeMs: number, slot: number | null = null, deck: PlayheadDeck = masterPlayhead): boolean {
  const track = deck.state.track;
  if (!track) return false;
  let added = false;
  editCues(track.id, (cues) => {
    const result = withHotCue(cues, quantizeMs(track.beats ?? [], timeMs), slot);
    added = result !== null;
    return result ? result.cues : cues;
  });
  return added;
}

/** Moves a hot cue to `timeMs` (the caller snaps it to the grid when it should). */
export function moveHotCue(trackId: number, key: string, timeMs: number): void {
  editCues(trackId, (cues) => withCueMoved(cues, key, timeMs));
}

export function addMemoryCueAtPlayhead(deck: PlayheadDeck = masterPlayhead): void {
  if (deck.state.track) addMemoryCueAt(deck.currentPositionMs(), deck);
}

/** Sets a memory cue at `timeMs` of the deck's track, on the grid when Q is on. */
export function addMemoryCueAt(timeMs: number, deck: PlayheadDeck = masterPlayhead): void {
  const track = deck.state.track;
  if (!track) return;
  editCues(track.id, (cues) => withMemoryCue(cues, quantizeMs(track.beats ?? [], timeMs)).cues);
}

/** A hot cue pad: an empty slot is set at the playhead, a set one jumps there and plays. */
export async function triggerHotCue(slot: number, deck: PlayheadDeck = masterPlayhead): Promise<void> {
  const track = deck.state.track;
  if (!track) return;
  const cue = hotCueIn(cuesOf(track.id), slot);
  if (!cue) {
    addHotCueAtPlayhead(slot, deck);
    return;
  }
  await deck.seekToMsAndPlay(quantizeMs(track.beats ?? [], cue.timeMs));
}

export async function jumpToHotCue(slot: number, deck: PlayheadDeck = masterPlayhead): Promise<void> {
  const track = deck.state.track;
  const cue = track && hotCueIn(cuesOf(track.id), slot);
  if (cue) await deck.seekToMs(quantizeMs(track.beats ?? [], cue.timeMs));
}

export function clearAllCues(deck: PlayheadDeck = masterPlayhead): void {
  const track = deck.state.track;
  if (track) editCues(track.id, (cues) => (cues.length ? [] : cues));
}

/** A memory cue fires like a hot cue pad: jump to it (on the grid when Q is on) and play. */
export function fireMemoryCue(cue: Pick<Cue, 'timeMs'>, deck: PlayheadDeck = masterPlayhead): Promise<void> {
  return deck.seekToMsAndPlay(quantizeMs(deck.state.track?.beats ?? [], cue.timeMs));
}

export function deleteHotCue(slot: number, deck: PlayheadDeck = masterPlayhead): void {
  const track = deck.state.track;
  if (!track) return;
  const cue = hotCueIn(cuesOf(track.id), slot);
  if (cue) deleteCue(track.id, `h${slot}`);
}

export function deleteCue(trackId: number, key: string): void {
  editCues(trackId, (cues) => withoutCue(cues, key));
}

export function renameCue(trackId: number, key: string, name: string): void {
  editCues(trackId, (cues) => withCueName(cues, key, name));
}

export function recolorCue(trackId: number, key: string, color: string): void {
  editCues(trackId, (cues) => withCueColor(cues, key, color));
}

export function setCuePad(trackId: number, key: string, slot: number | null): void {
  editCues(trackId, (cues) => withCuePad(cues, key, slot) ?? cues);
}
