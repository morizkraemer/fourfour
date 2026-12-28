/**
 * player.svelte.ts - The player as one thing: the Master deck, plus what the whole player shares (big or small,
 * levels). `player` and the functions here act on the Master deck, loads go to `loadTarget()`; with deck B empty both
 * are deck A. The decks themselves are in `decks.svelte.ts`.
 */

import { stickTrackPath } from '../services/tauri.svelte.ts';
import { artwork } from './artwork.svelte.ts';
import {
  deckHolding,
  decks,
  disarmHotswap,
  followAnalysis,
  hotswapPick,
  loadTarget,
  loadToDeck,
  masterDeck,
  mixer,
  type Deck,
} from './decks.svelte.ts';
import { ensureTransport, levels, resetTransport } from './transport.svelte.ts';
import { normalizeTrackInput, type PlayerTrack } from './player-track.ts';
import { tempo } from './tempo.svelte.ts';

export type { BeatMarker } from '../lib/beatGrid.ts';
export type { ColorWaveSample, PlayerTrack } from './player-track.ts';
export { flushBeatGridEdits, refreshLoadedBeatGrid } from './deck.svelte.ts';
export { loadZoomDetail } from './zoom-detail.ts';

let expanded = $state(false);

const master = () => masterDeck().state;

export const player = {
  get playing() {
    return master().playing;
  },
  set playing(value: boolean) {
    master().playing = value;
  },
  get progress() {
    return master().progress;
  },
  set progress(value: number) {
    master().progress = value;
  },
  get track() {
    return master().track;
  },
  set track(value: PlayerTrack | null) {
    master().track = value;
  },
  get loading() {
    return master().loading;
  },
  set loading(value: boolean) {
    master().loading = value;
  },
  get zoomDetailLoadingId() {
    return master().zoomDetailLoadingId;
  },
  set zoomDetailLoadingId(value: number | null) {
    master().zoomDetailLoadingId = value;
  },
  get error() {
    return master().error;
  },
  set error(value: string | null) {
    master().error = value;
  },
  get trackBpmMode() {
    return master().trackBpmMode;
  },
  set trackBpmMode(value: boolean) {
    master().trackBpmMode = value;
  },
  get trackKeyMode() {
    return master().trackKeyMode;
  },
  set trackKeyMode(value: boolean) {
    master().trackKeyMode = value;
  },
  get expanded() {
    return expanded;
  },
  set expanded(value: boolean) {
    setExpanded(value);
  },
  get levelLeft() {
    return levels.left;
  },
  set levelLeft(value: number) {
    levels.left = value;
  },
  get levelRight() {
    return levels.right;
  },
  set levelRight(value: number) {
    levels.right = value;
  },
  get tempo() {
    return tempo;
  },
  get cover() {
    const { track } = master();
    return track ? artwork.get(track.id, track.hasArtwork) : '';
  },
};

/** Switch between the small player and the big one with both decks. */
export function toggleExpanded() {
  setExpanded(!expanded);
}

/** Closing the big player leaves both decks as they are, but nothing may load by hotswap out of sight. */
export function setExpanded(value: boolean) {
  expanded = value;
  if (value) return;
  closeTrackModes();
  disarmHotswap();
}

export function endTrackModes() {
  player.trackBpmMode = false;
  player.trackKeyMode = false;
}

/** The BPM and key popups of both decks; false when none was open. */
export function closeTrackModes(): boolean {
  const open = [decks.a.state, decks.b.state].filter((deck) => deck.trackBpmMode || deck.trackKeyMode);
  for (const deck of open) {
    deck.trackBpmMode = false;
    deck.trackKeyMode = false;
  }
  return open.length > 0;
}

/** The grid tool rows of both decks in the big player; false when none was open. */
export function closeGridRows(): boolean {
  const open = expanded ? [decks.a.state, decks.b.state].filter((deck) => deck.gridOpen) : [];
  for (const deck of open) deck.gridOpen = false;
  return open.length > 0;
}

export function setTrackMode(field: 'bpm' | 'key', on: boolean) {
  const allowed = on && expanded && player.track != null;
  if (field === 'bpm') player.trackBpmMode = allowed;
  else player.trackKeyMode = allowed;
}

/** Drop the playback subscription (e.g. after switching mock ↔ CoreAudio). */
export const resetPlayerTransport = resetTransport;

function clock(seconds: number): string {
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function currentTime() {
  return player.track ? clock(player.progress * player.track.totalSeconds) : '0:00';
}

export function currentTimeMs() {
  if (!player.track) return '.0';
  const seconds = player.progress * player.track.totalSeconds;
  return `.${Math.floor(seconds * 10) % 10}`;
}

export function totalTime() {
  return player.track ? clock(player.track.totalSeconds) : '0:00';
}

/** Subscribe to transport ticks (position + master levels). Safe to call repeatedly. */
export const initPlayerTransport = (): Promise<void> => ensureTransport();

/** Refresh the player strip when background analysis finishes for a loaded track. */
export const initPlayerAnalysisRefresh = (): void => followAnalysis();

let playPending = false;

/** Start playback after the current selection finishes loading in the player. */
export function queuePlayAfterLoad() {
  playPending = true;
}

/**
 * Load track metadata + waveform from a library selection (UI row or backend track). While hotswap is armed, a load
 * that plays (a double-click) is a hotswap.
 */
export async function loadPlayerTrack(input: any) {
  const play = playPending;
  playPending = false;
  if (play && mixer.hotswap) await hotswapPick(input);
  else await loadToDeck(loadTarget(), input, { play });
}

/** A click on a row's mini waveform: that track at that point (a seek if a deck already holds it, playing or not). */
export async function loadTrackAt(input: any, progress: number) {
  const id = normalizeTrackInput(input)?.id;
  if (id == null) return;
  const holding = deckHolding(id);
  const target = holding ?? loadTarget();
  if (!holding) await loadToDeck(target, input);
  if (decks[target].state.track?.id === id) await decks[target].seekToProgress(progress);
}

/** Plays a library track from its copy on the stick; the library file when the stick has none. */
export async function playStickTrack(volumePath: string, track: any): Promise<void> {
  let stickPath: string | null = null;
  try {
    stickPath = await stickTrackPath(volumePath, track.id);
  } catch (err) {
    console.warn(`stick copy of track ${track.id} unavailable:`, err);
  }
  const input = stickPath
    ? { ...track, filePath: stickPath, raw: track.raw ? { ...track.raw, source_path: stickPath } : undefined }
    : track;
  queuePlayAfterLoad();
  await loadPlayerTrack(input);
}

/** Empties the player, both decks (the library was reset). */
export function clearPlayerTrack() {
  playPending = false;
  disarmHotswap();
  void decks.b.eject();
  void decks.a.eject();
  levels.left = 0;
  levels.right = 0;
}

/** Play the loaded track from the beginning. */
export const playFromStart = (): Promise<void> => masterDeck().playFromStart();
export const togglePlay = (): Promise<void> => masterDeck().togglePlay();
export const play = (): Promise<void> => masterDeck().play();
export const pause = (): Promise<void> => masterDeck().pause();

let heldCue: Deck | null = null;

/** CUE pressed (CDJ): playing returns to the cue point and pauses; paused sets the cue point here and plays while held. */
export function cuePreviewStart(): Promise<void> {
  heldCue = masterDeck();
  return heldCue.cueDown();
}

/** CUE released: a preview goes back to the cue point and pauses, also when Master moved on meanwhile. */
export function cuePreviewStop(): Promise<void> {
  const deck = heldCue ?? masterDeck();
  heldCue = null;
  return deck.cueUp();
}

/** CUE as a single key press (keyboard has no hold): playing returns to the cue point, paused sets it at the playhead. */
export const cueTapPress = (): Promise<void> => masterDeck().cueTap();

export const currentPositionMs = (): number => masterDeck().currentPositionMs();
export const seekToProgress = (progress: number): Promise<void> => masterDeck().seekToProgress(progress);
export const seekToMs = (ms: number): Promise<void> => masterDeck().seekToMs(ms);
/** Jump to `ms` and play: a seek while playing, one play command from `ms` while paused. */
export const seekToMsAndPlay = (ms: number): Promise<void> => masterDeck().seekToMsAndPlay(ms);

export const beatGridShift = (deltaMs: number): void => masterDeck().shift(deltaMs);
export const beatGridNudgeLeft = (stepMs?: number): void => masterDeck().nudgeLeft(stepMs);
export const beatGridNudgeRight = (stepMs?: number): void => masterDeck().nudgeRight(stepMs);
export const beatGridShiftByBeat = (direction: 1 | -1): void => masterDeck().shiftByBeat(direction);
/** Snap the grid so the nearest downbeat lands on the current playhead. */
export const beatGridSetCurrent = (): void => masterDeck().setDownbeatAtPlayhead();
