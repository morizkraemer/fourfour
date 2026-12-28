/** Tests only: made-up library rows and analysis payloads for the deck stores. */
import { vi } from 'vitest';
import type { BeatMarker } from '../lib/beatGrid.ts';

export const DURATION_MS = 240_000;

export function gridAt(bpm: number, firstMs = 0): BeatMarker[] {
  const count = Math.floor(((DURATION_MS - firstMs) * bpm) / 60_000);
  return Array.from({ length: count }, (_, i) => ({ time_ms: firstMs + (i * 60_000) / bpm, bar_position: (i % 4) + 1 }));
}

/** The library row of a made-up track; `analyzed: false` for one the analysis has not reached. */
export function row(id: number, bpm = 120, analyzed = true) {
  return {
    id,
    title: `Track ${id}`,
    artist: 'Someone',
    filePath: `/music/${id}.wav`,
    analyzed,
    analysisPending: false,
    bpm: analyzed ? bpm.toFixed(1) : '—',
    bpmExact: analyzed ? bpm : undefined,
    key: analyzed ? '8A' : '—',
    raw: {
      id,
      source_path: `/music/${id}.wav`,
      title: `Track ${id}`,
      artist: 'Someone',
      tempo: analyzed ? bpm * 100 : 0,
      key: analyzed ? '8A' : '',
      duration_secs: DURATION_MS / 1000,
      has_analysis: analyzed,
      analysis_pending: false,
    },
  };
}

/** The payload of `get_analysis_data`: loud from 30 % of the track on. */
export function payload(bpm = 120, extra: Record<string, unknown> = {}) {
  return {
    waveform_preview: Array.from({ length: 400 }, (_, i) => (i < 120 ? 3 : 28)),
    bpm,
    key: '8A',
    beats: gridAt(bpm),
    cue_points: [],
    duration_ms: DURATION_MS,
    analysis_pending: false,
    ...extra,
  };
}

/** Lets everything already answered be taken in. */
export const settle = () => vi.advanceTimersByTimeAsync(0);
