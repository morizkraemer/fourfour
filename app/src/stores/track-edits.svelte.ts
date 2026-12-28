/**
 * track-edits.svelte.ts — hand-set BPM / key of a track. A BPM change re-spaces the beat grid.
 * Persists through the library (re-analysis keeps these) and updates the table
 * row, the inspector and every deck that holds the track.
 */

import { analyzeTrackIds, library, bumpLibraryTracks, isTrackAnalyzing, libraryTrackById } from './library.svelte.ts';
import { flushBeatGridEdits, player, refreshLoadedBeatGrid, setTrackMode, toggleExpanded } from './player.svelte.ts';
import { alsoSavesGrids, dropBeatGridEdits, gridUnsaved } from './deck.svelte.ts';
import { decksHolding } from './deck-registry.svelte.ts';
import { synthesizeBeats, type PlayerTrack } from './player-track.ts';
import { selectedTrack } from './selection.svelte.ts';
import { tick } from 'svelte';
import { gridAnchorMs, rescaleBeats, type BeatMarker } from '../lib/beatGrid.ts';
import { createPersister } from '../lib/persister.ts';
import { readyAnalysisFields } from '../services/analysis-data.ts';
import { editFailureText } from '../lib/userErrors.ts';
import { BPM_MAX, BPM_MIN, camelotStep, doubleBpm, halveBpm, stepBpm } from '../lib/tempo.ts';
import type { Tier } from '../lib/tempo.ts';
import {
  getAnalysisData,
  releaseUserEdits,
  releaseUserField,
  rescaleBeatGrid,
  setTrackKey,
  setTrackRating,
  updateTrackFields,
  type TrackFieldEdits,
} from '../services/tauri.svelte.ts';

function trackById(trackId: number) {
  return libraryTrackById(trackId);
}

function reportFailure(what: string, err: unknown) {
  console.error(`${what} failed:`, err);
  library.statusMessage = editFailureText(what, err);
}

const loadedTrack = (trackId: number): PlayerTrack | null => decksHolding(trackId)[0]?.state.track ?? null;

/** The same change on every deck that holds the track; a changed grid reaches the engine from there. */
function showOnDecks(trackId: number, change: Partial<PlayerTrack>) {
  for (const { state } of decksHolding(trackId)) {
    if (state.track) state.track = { ...state.track, ...change };
  }
}

function showBpm(trackId: number, bpm: number, locked = true) {
  const track = trackById(trackId);
  if (track) {
    track.bpm = bpm > 0 ? bpm.toFixed(1) : '—';
    track.bpmExact = bpm;
    track.bpmLocked = locked;
    bumpLibraryTracks([trackId]);
  }
  showOnDecks(trackId, { bpm: bpm > 0 ? bpm.toFixed(2) : '—' });
}

let respacedGrid: { trackId: number; from: BeatMarker[]; fromAnchorMs: number | null; to: BeatMarker[] } | null = null;

/** Whether a loaded track has no beats because its analysis found none, not because that is still to come. */
function analyzedWithoutGrid(trackId: number): boolean {
  return !isTrackAnalyzing(trackId) && trackById(trackId)?.analyzed === true && decksHolding(trackId).every(({ state }) => !state.loading);
}

function respaceLoadedGrid(trackId: number, bpm: number) {
  const loaded = loadedTrack(trackId);
  if (!loaded) return;
  if (!loaded.beats.length) {
    // The library keeps only the BPM of such a track; its grid is made from that on every load, so here too.
    if (analyzedWithoutGrid(trackId)) showOnDecks(trackId, { beats: synthesizeBeats(bpm, loaded.durationMs) });
    return;
  }
  const cached = respacedGrid?.trackId === trackId && respacedGrid.to === loaded.beats ? respacedGrid : null;
  const from = cached ? cached.from : loaded.beats;
  const fromAnchorMs = cached ? cached.fromAnchorMs : loaded.gridAnchorMs;
  const durationSecs = trackById(trackId)?.raw?.duration_secs;
  const durationMs = durationSecs ? durationSecs * 1000 : loaded.durationMs;
  const to = rescaleBeats(from, bpm, durationMs, fromAnchorMs);
  respacedGrid = { trackId, from, fromAnchorMs, to };
  showOnDecks(trackId, { beats: to, gridAnchorMs: gridAnchorMs(from, fromAnchorMs) });
}

const bpmPersister = createPersister<number>(saveBpmAndGrid, (err) => reportFailure('set the BPM', err));
alsoSavesGrids(bpmPersister);

/** Forget a BPM not saved yet, of a track that is gone. */
export const dropBpmEdits = (trackId: number) => bpmPersister.drop(trackId);

function currentBpm(trackId: number): number {
  const row = trackById(trackId);
  if (row?.bpmExact) return row.bpmExact;
  return Number(loadedTrack(trackId)?.bpm);
}

/** Rows and decks show what the library has again, after an edit was not stored. A grid edited meanwhile is kept. */
async function showStoredBpmAndGrid(trackId: number): Promise<void> {
  const shown = loadedTrack(trackId)?.beats;
  try {
    const stored = await getAnalysisData(trackId, true);
    if (!stored || loadedTrack(trackId)?.beats !== shown) return;
    const bpm = readyAnalysisFields(stored).bpm ? Number(stored.bpm) || 0 : 0;
    showBpm(trackId, bpm, stored.bpm_locked === true);
    await refreshLoadedBeatGrid(trackId, shown);
  } catch (err) {
    console.warn('the stored BPM is unavailable:', err);
  }
}

async function saveBpmAndGrid(trackId: number, bpm: number): Promise<void> {
  await flushBeatGridEdits();
  const shown = loadedTrack(trackId)?.beats;
  try {
    await rescaleBeatGrid(trackId, bpm);
  } catch (err) {
    await showStoredBpmAndGrid(trackId);
    throw err;
  }
  await refreshLoadedBeatGrid(trackId, shown);
}

/** Set the track's own BPM: shown at once, the beat grid is re-spaced from its first downbeat and saved once the edits pause. */
export function commitTrackBpm(trackId: number, bpm: number): boolean {
  if (!Number.isFinite(bpm) || bpm < BPM_MIN || bpm > BPM_MAX) return false;
  showBpm(trackId, bpm);
  respaceLoadedGrid(trackId, bpm);
  bpmPersister.schedule(trackId, bpm);
  return true;
}

export function stepTrackBpm(trackId: number, units: number, tier: Tier): boolean {
  const current = currentBpm(trackId);
  return Number.isFinite(current) && commitTrackBpm(trackId, stepBpm(current, units, tier));
}

export function doubleTrackBpm(trackId: number): boolean {
  const next = doubleBpm(currentBpm(trackId));
  return next !== null && commitTrackBpm(trackId, next);
}

export function halveTrackBpm(trackId: number): boolean {
  const next = halveBpm(currentBpm(trackId));
  return next !== null && commitTrackBpm(trackId, next);
}

/** The track the BPM commands act on: the loaded one, else the selected analysed one. */
export function bpmTargetId(): number | null {
  const loaded = player.track;
  if (loaded && Number(loaded.bpm) > 0) return loaded.id;
  const selected = selectedTrack();
  return selected?.analyzed && selected.bpmExact ? selected.id : null;
}

export function loadedTrackHasBpm(): boolean {
  return Number(player.track?.bpm) > 0;
}

/** Open the big player and its track BPM popup. */
export async function requestBpmEntry(): Promise<void> {
  if (!player.expanded) {
    toggleExpanded();
    await tick();
  }
  setTrackMode('bpm', true);
}

const requestedKeys = new Map<number, string>();
let keyWrites: Promise<unknown> = Promise.resolve();

/** Set the track's key; writes run one after another, so the latest request is what stays stored. */
export function commitTrackKey(trackId: number, key: string): Promise<boolean> {
  requestedKeys.set(trackId, key);
  const write = keyWrites.then(() => saveTrackKey(trackId, key));
  keyWrites = write;
  return write.finally(() => {
    if (requestedKeys.get(trackId) === key) requestedKeys.delete(trackId);
  });
}

async function saveTrackKey(trackId: number, key: string): Promise<boolean> {
  try {
    await setTrackKey(trackId, key);
  } catch (err) {
    reportFailure('set the key', err);
    return false;
  }
  const track = trackById(trackId);
  if (track) {
    track.key = key;
    track.keyLocked = true;
    bumpLibraryTracks([trackId]);
  }
  showOnDecks(trackId, { key });
  return true;
}

export async function stepTrackKey(trackId: number, units: number): Promise<boolean> {
  const current = requestedKeys.get(trackId) ?? trackById(trackId)?.key ?? loadedTrack(trackId)?.key;
  const next = camelotStep(current ?? '', units);
  return next !== null && (await commitTrackKey(trackId, next));
}

export async function commitTrackRating(trackId: number, rating: number): Promise<boolean> {
  try {
    await setTrackRating(trackId, rating);
  } catch (err) {
    reportFailure('set the rating', err);
    return false;
  }
  const track = trackById(trackId);
  if (track) {
    track.rating = rating;
    bumpLibraryTracks([trackId]);
  }
  return true;
}

export async function releaseTrackEdits(trackId: number): Promise<void> {
  try {
    await releaseUserEdits(trackId);
  } catch (err) {
    reportFailure('give the hand-set values back to the analysis', err);
    return;
  }
  const track = trackById(trackId);
  if (track) {
    track.bpmLocked = false;
    track.keyLocked = false;
    bumpLibraryTracks([trackId]);
  }
}

/**
 * Forget the BPM and grid edits not saved yet and wait for one on its way: a write after the release would lock the
 * track again. What was dropped is taken off the decks too, they may not get a new analysis (its file is gone).
 */
async function dropBpmAndGridEdits(trackId: number): Promise<void> {
  const unsaved = gridUnsaved(trackId);
  bpmPersister.drop(trackId);
  dropBeatGridEdits(trackId);
  await bpmPersister.flush();
  await flushBeatGridEdits();
  if (unsaved) await showStoredBpmAndGrid(trackId);
}

/** Give one hand-set value back to the analysis: release only it (the BPM with its grid, or the key) and analyse the track again. */
export async function resetTrackFieldToAnalyzed(trackId: number, field: 'bpm' | 'key'): Promise<void> {
  if (field === 'bpm') await dropBpmAndGridEdits(trackId);
  try {
    await releaseUserField(trackId, field);
  } catch (err) {
    reportFailure('give the hand-set value back to the analysis', err);
    return;
  }
  const track = trackById(trackId);
  if (track) {
    if (field === 'bpm') track.bpmLocked = false;
    else track.keyLocked = false;
    bumpLibraryTracks([trackId]);
  }
  await analyzeTrackIds([trackId]);
}

export async function commitTrackFields(trackId: number, edits: TrackFieldEdits): Promise<boolean> {
  let saved;
  try {
    saved = await updateTrackFields(trackId, edits);
  } catch (err) {
    reportFailure('save the tags', err);
    return false;
  }
  const track = trackById(trackId);
  if (track) {
    track.title = saved.title;
    track.artist = saved.artist || '—';
    track.album = saved.album || '—';
    track.genre = saved.genre || '—';
    if (track.raw) track.raw = { ...track.raw, ...saved };
    bumpLibraryTracks([trackId]);
  }
  showOnDecks(trackId, { title: saved.title, artist: saved.artist || '—' });
  return true;
}
