/**
 * decks.svelte.ts - The two decks and the rules between them: where a load goes, hotswap, ejecting, and what a removed
 * or re-analysed track does to them.
 */

import { invalidateAnalysisCache, listenToAnalysisPartial, listenToAnalysisProgress } from '../services/tauri.svelte.ts';
import { landingMs } from '../lib/landing.ts';
import { artwork } from './artwork.svelte.ts';
import { dropCueEdits } from './cues.svelte.ts';
import {
  analysisForLoad,
  createDeck,
  dropBeatGridEdits,
  flushTrackEdits,
  loadCount,
  trackForDeck,
} from './deck.svelte.ts';
import {
  decksHolding,
  mixer,
  otherDeckId,
  type Deck,
  type DeckId,
  type DeckLoadOptions,
} from './deck-registry.svelte.ts';
import { libraryTrackById, onAnalysisStart } from './library.svelte.ts';
import { setMaster } from './mixer.svelte.ts';
import { normalizeTrackInput } from './player-track.ts';

export { crossfaderLock, deckHolding, mixer } from './deck-registry.svelte.ts';
export { setCrossfader, setMaster, swapFilters } from './mixer.svelte.ts';
export type { Deck, DeckId, DeckLoadOptions, DeckState } from './deck-registry.svelte.ts';

export const decks: Record<DeckId, Deck> = { a: createDeck('a'), b: createDeck('b') };

artwork.keep('player', () => [decks.a, decks.b].flatMap(({ state }) => (state.track ? [state.track.id] : [])));

export const masterDeck = (): Deck => decks[mixer.master];

/** Where a load without a deck goes. */
export function loadTarget(): DeckId {
  if (mixer.hotswap) return mixer.hotswap;
  return decks.b.state.track ? otherDeckId(mixer.master) : 'a';
}

export function loadToDeck(id: DeckId, input: unknown, opts?: DeckLoadOptions): Promise<void> {
  return decks[id].load(input, opts);
}

export const ejectDeck = (id: DeckId): Promise<void> => decks[id].eject();

// ── Hotswap ────────────────────────────────────────────────────────────────

const SETTLE_MS = 120;
/** A double-click picks twice: its first click may just have settled. */
const DOUBLE_PICK_MS = 500;

let settling: ReturnType<typeof setTimeout> | undefined;
let picks = 0;
let lastPick: { trackId: number; at: number } | null = null;

function dropPendingPick() {
  clearTimeout(settling);
  picks += 1;
}

export function disarmHotswap() {
  dropPendingPick();
  mixer.hotswap = null;
}

/** Arms `id`, or the deck that is not Master; the armed deck goes off again. A Master steps down when the other deck plays. */
export function toggleHotswap(id?: DeckId) {
  const target = id ?? mixer.hotswap ?? otherDeckId(mixer.master);
  const arm = mixer.hotswap !== target;
  disarmHotswap();
  if (!arm) return;
  const other = otherDeckId(target);
  if (target === mixer.master && decks[other].state.playing) setMaster(other);
  mixer.hotswap = target;
}

/** Loads a track onto the armed deck and plays it from its landing point, bar on bar with the other deck. */
export async function hotswapPick(input: unknown): Promise<void> {
  const id = mixer.hotswap;
  const info = id && normalizeTrackInput(input);
  if (!id || !info) return;
  const held = decks[id].state;
  const pickedJustNow = lastPick?.trackId === info.id && performance.now() - lastPick.at < DOUBLE_PICK_MS;
  if (pickedJustNow && held.track?.id === info.id && held.playing) return;

  dropPendingPick();
  const pick = picks;
  const loadsBefore = loadCount();
  const analysis = await analysisForLoad(info);
  if (pick !== picks || mixer.hotswap !== id || loadsBefore !== loadCount()) return;

  const track = trackForDeck(id, info, analysis);
  const analysed = track.bands !== null || track.beats.length > 0;
  const landing = analysed
    ? landingMs({ bands: track.bandsOverview, beats: track.beats, durationMs: track.durationMs })
    : { ms: 0, aligned: false };
  lastPick = { trackId: info.id, at: performance.now() };
  await decks[id].load(input, {
    play: true,
    align: landing.aligned ? 'bar' : 'none',
    atMs: landing.ms,
    keepMixer: true,
  });
}

/** The table's selection moved. `plain`: by a click or key without modifiers, onto one row. */
export function hotswapSelectionChanged(track: { id: number } | null | undefined, how: { plain: boolean }) {
  dropPendingPick();
  const id = mixer.hotswap;
  if (!id || !how.plain || !track || decks[id].state.track?.id === track.id) return;
  const loadsBefore = loadCount();
  settling = setTimeout(() => {
    if (mixer.hotswap === id && loadsBefore === loadCount()) void hotswapPick(track);
  }, SETTLE_MS);
}

// ── Library changes ────────────────────────────────────────────────────────

/** Tracks were removed from the library: their edits have nowhere to go and their decks become empty. */
export async function ejectRemovedTracks(trackIds: number[]): Promise<void> {
  for (const trackId of trackIds) {
    dropBeatGridEdits(trackId);
    dropCueEdits(trackId);
  }
  const removed = new Set(trackIds);
  const holding = [decks.a, decks.b].filter(({ state }) => state.track && removed.has(state.track.id));
  await Promise.all(holding.map((deck) => deck.eject()));
}

function showAnalysisStarted(trackIds: number[]) {
  for (const { state } of [decks.a, decks.b]) {
    if (!state.track || !trackIds.includes(state.track.id)) continue;
    const row = libraryTrackById(state.track.id);
    state.track = {
      ...state.track,
      bands: null,
      bandsDetail: null,
      bandsOverview: null,
      bpm: row?.bpmLocked ? state.track.bpm : '—',
      key: row?.keyLocked ? state.track.key : '—',
    };
  }
}

async function refreshHoldingDecks(trackId?: number) {
  if (!trackId || !decksHolding(trackId).length) return;
  await flushTrackEdits();
  invalidateAnalysisCache(trackId);
  for (const deck of decksHolding(trackId)) deck.refreshAnalysis();
}

let followingAnalysis = false;

/** Refresh a loaded track when its background analysis starts, gets further and finishes. */
export function followAnalysis() {
  if (followingAnalysis) return;
  followingAnalysis = true;
  onAnalysisStart(showAnalysisStarted);
  listenToAnalysisProgress((progress) => refreshHoldingDecks(progress.track_id));
  listenToAnalysisPartial((partial) => refreshHoldingDecks(partial.track_id));
}
