/**
 * deck-registry.svelte.ts - Which decks there are, which one is Master and which holds a track.
 * It talks to no backend, so any store may import it; the commands live in `mixer.svelte.ts`.
 */

import type { Align, DeckId, DeckTick, SyncState } from '../services/playback.svelte.ts';
import type { ErrorKind } from '../services/command-error.ts';
import type { PlayerTrack } from './player-track.ts';

export type { DeckId };

export interface DeckTempoState {
  percent: number;
  keyShift: number;
  keyLock: boolean;
  liveRatio: number;
}

export interface DeckState {
  readonly id: DeckId;
  track: PlayerTrack | null;
  playing: boolean;
  progress: number;
  loading: boolean;
  zoomDetailLoadingId: number | null;
  error: string | null;
  readonly sync: SyncState;
  readonly syncOn: boolean;
  /** Tempo without the phase correction, as a ratio of the track's own: for the BPM display and the wave scale. */
  readonly baseRatio: number;
  readonly liveRatio: number;
  readonly phaseErrorMs: number;
  readonly filter: number;
  gridOpen: boolean;
  trackBpmMode: boolean;
  trackKeyMode: boolean;
  /** `percent` is the deck's own tempo; a locked follower plays at `baseRatio` instead. */
  readonly tempo: DeckTempoState;
}

export interface DeckLoadOptions {
  play?: boolean;
  /** Left out: on the beat when the other deck plays and sync is on. */
  align?: Align;
  atMs?: number;
  /** Keep filter, tempo and key shift (hotswap); a normal load resets them. */
  keepMixer?: boolean;
}

/** What the engine reports about a deck; ticks of the old shape carry no `seq`. */
export type DeckReport = Pick<DeckTick, 'position_ms' | 'duration_ms' | 'playing'> & Partial<DeckTick>;

export interface Deck {
  readonly state: DeckState;
  /** Done when the track shows; its analysis and the engine's answer may come later. */
  load(input: unknown, opts?: DeckLoadOptions): Promise<void>;
  eject(): Promise<void>;
  togglePlay(): Promise<void>;
  play(): Promise<void>;
  playFromStart(): Promise<void>;
  pause(): Promise<void>;
  cueDown(): Promise<void>;
  cueUp(): Promise<void>;
  cueTap(): Promise<void>;
  seekToProgress(progress: number): Promise<void>;
  seekToMs(ms: number): Promise<void>;
  seekToMsAndPlay(ms: number): Promise<void>;
  currentPositionMs(): number;
  /** Analysed BPM x base ratio; NaN without a BPM. */
  shownBpm(): number;
  setTempoPercent(percent: number): void;
  setKeyShift(semitones: number): void;
  setKeyLock(on: boolean): void;
  setSync(on: boolean): void;
  setFilter(value: number): void;
  shift(deltaMs: number): void;
  nudgeLeft(ms?: number): void;
  nudgeRight(ms?: number): void;
  shiftByBeat(direction: 1 | -1): void;
  setDownbeatAtPlayhead(): void;
  flushEdits(): Promise<void>;

  /**
   * The own tempo becomes `ratio`, the one the deck is playing at. The engine does the same when sync ends; telling it
   * before the command that ends sync covers a deck it does not have locked (not played yet).
   */
  latchTempo(ratio: number, tellEngine: boolean): void;
  /** Mirrors a filter value the engine already has (a swap). */
  showFilter(value: number): void;
  /** Reads the loaded track's analysis again, after a re-analysis. */
  refreshAnalysis(): void;
  accepts(report: DeckReport): boolean;
  receive(report: DeckReport): void;
  fail(message: string, path?: string | null, kind?: ErrorKind | null): void;
}

export const mixer = $state({
  master: 'a' as DeckId,
  crossfader: -1,
  hotswap: null as DeckId | null,
});

const registry: Partial<Record<DeckId, Deck>> = {};

export function registerDeck(deck: Deck) {
  registry[deck.state.id] = deck;
}

export const deckById = (id: DeckId): Deck | undefined => registry[id];
export const otherDeckId = (id: DeckId): DeckId => (id === 'a' ? 'b' : 'a');

/** Every deck, the Master first. */
export function allDecks(): Deck[] {
  return [registry[mixer.master], registry[otherDeckId(mixer.master)]].filter((deck) => deck !== undefined);
}

export function decksHolding(trackId: number | null | undefined): Deck[] {
  return trackId == null ? [] : allDecks().filter((deck) => deck.state.track?.id === trackId);
}

/** The deck a track is on, the Master when it is on both. */
export function deckHolding(trackId: number | null | undefined): DeckId | null {
  return decksHolding(trackId)[0]?.state.id ?? null;
}

/** Where the crossfader is held while a deck is empty: on the side of the other one. */
export function crossfaderLock(): number | null {
  if (!registry.b?.state.track) return -1;
  return registry.a?.state.track ? null : 1;
}
