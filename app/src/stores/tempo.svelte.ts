/**
 * tempo.svelte.ts - the tempo and key each deck is playing at, as opposed to the analysed BPM and
 * key stored with the track. The engine does the work; this holds what the controls show and
 * pushes changes to it. Tempo and key shift go back to the track's own values on every normal load,
 * key lock stays as set. The exports without a deck mean the Master deck.
 */

import { deckSetKeyLock, deckSetKeyShift, deckSetTempo, type DeckId, type SyncState } from '../services/playback.svelte.ts';
import { clampPercent, clampShift, ratioFromPercent } from '../lib/tempo.ts';
import { mixer, type DeckTempoState } from './deck-registry.svelte.ts';

export interface DeckTempo {
  readonly state: DeckTempoState;
  setPercent(percent: number): void;
  setKeyShift(semitones: number): void;
  setKeyLock(on: boolean): void;
  reset(): void;
  /** The engine drops tempo and key shift with a fresh track; this is the page's copy. */
  forgetTrack(): void;
}

function pushed(what: string, request: Promise<void>) {
  request.catch((err) => console.error(`${what} failed:`, err));
}

interface ReportedSync {
  sync: SyncState;
  baseRatio: number;
  phaseErrorMs: number;
}

/** What the last tick said of each deck; null once something changed it here, until the next tick. */
const reported = $state<Record<DeckId, ReportedSync | null>>({ a: null, b: null });

export const reportedSync = (id: DeckId): ReportedSync | null => reported[id];

export function reportSync(id: DeckId, report: ReportedSync) {
  const last = reported[id];
  if (last) Object.assign(last, report);
  else reported[id] = report;
}

/** A change on one deck moves its follower too, so both reports go. */
export function forgetReportedSync() {
  reported.a = null;
  reported.b = null;
}

function createTempo(id: DeckId): DeckTempo {
  const state = $state<DeckTempoState>({ percent: 0, keyShift: 0, keyLock: true, liveRatio: 1 });
  return {
    state,
    setPercent(percent) {
      state.percent = clampPercent(percent);
      forgetReportedSync();
      pushed('Setting the tempo', deckSetTempo(id, ratioFromPercent(state.percent)));
    },
    setKeyShift(semitones) {
      state.keyShift = clampShift(semitones);
      pushed('Setting the key shift', deckSetKeyShift(id, state.keyShift));
    },
    setKeyLock(on) {
      state.keyLock = on;
      pushed('Setting key lock', deckSetKeyLock(id, on));
    },
    reset() {
      state.percent = 0;
      state.keyShift = 0;
      forgetReportedSync();
      pushed('Resetting the tempo', deckSetTempo(id, 1));
      pushed('Resetting the key shift', deckSetKeyShift(id, 0));
    },
    forgetTrack() {
      state.percent = 0;
      state.keyShift = 0;
      state.liveRatio = 1;
      forgetReportedSync();
    },
  };
}

const tempos: Record<DeckId, DeckTempo> = { a: createTempo('a'), b: createTempo('b') };

export const deckTempo = (id: DeckId): DeckTempo => tempos[id];

const masterTempo = (): DeckTempo => tempos[mixer.master];

export const tempo: Readonly<DeckTempoState> = {
  get percent() {
    return masterTempo().state.percent;
  },
  get keyShift() {
    return masterTempo().state.keyShift;
  },
  get keyLock() {
    return masterTempo().state.keyLock;
  },
  get liveRatio() {
    return masterTempo().state.liveRatio;
  },
};

export function tempoActive(): boolean {
  return tempo.percent !== 0 || tempo.keyShift !== 0;
}

/** The tempo is limited to what the engine can play, a quarter to four times the track's own speed. */
export const setTempoPercent = (percent: number) => masterTempo().setPercent(percent);
export const setKeyShift = (semitones: number) => masterTempo().setKeyShift(semitones);
export const setKeyLock = (on: boolean) => masterTempo().setKeyLock(on);
export const resetTempo = () => masterTempo().reset();
