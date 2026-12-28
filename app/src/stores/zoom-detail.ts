/** zoom-detail.ts - The 2400 columns per second series of loaded tracks, fetched once and shared by both decks. */

import { getWaveformDetail } from '../services/tauri.svelte.ts';
import { bandsFromDetailBytes, type DetailBandColumns } from '../services/waveform-bands.ts';
import { decksHolding } from './deck-registry.svelte.ts';

const CACHED_TRACKS = 3;
const cache = new Map<number, DetailBandColumns>();
const requested = new Set<number>();

export function cachedZoomDetail(trackId: number): DetailBandColumns | null {
  return cache.get(trackId) ?? null;
}

function showZoomDetail(trackId: number, bands: DetailBandColumns) {
  for (const { state } of decksHolding(trackId)) {
    if (state.track && state.track.bandsZoom !== bands) state.track = { ...state.track, bandsZoom: bands };
  }
}

/** Fetch the high-resolution series of a loaded track (once, in the background) and hand it to the zoom view. */
export async function loadZoomDetail(trackId: number) {
  const cached = cache.get(trackId);
  if (cached) {
    showZoomDetail(trackId, cached);
    return;
  }
  for (const { state } of decksHolding(trackId)) state.zoomDetailLoadingId = trackId;
  if (requested.has(trackId)) return;
  requested.add(trackId);
  try {
    const buffer = await getWaveformDetail(trackId);
    const bands = buffer ? bandsFromDetailBytes(buffer) : null;
    if (!bands) return;
    cache.set(trackId, bands);
    if (cache.size > CACHED_TRACKS) cache.delete(cache.keys().next().value!);
    showZoomDetail(trackId, bands);
  } finally {
    requested.delete(trackId);
    for (const { state } of decksHolding(trackId)) {
      if (state.zoomDetailLoadingId === trackId) state.zoomDetailLoadingId = null;
    }
  }
}

const START_FALLBACK_MS = 120;

export function afterNextPaint(task: () => void) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    task();
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(run));
  setTimeout(run, START_FALLBACK_MS);
}
