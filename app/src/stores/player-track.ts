/**
 * player-track.ts - What a deck shows of a track, built from a library row and its analysis payload.
 */

import { previewBytesFromPayload, readyAnalysisFields } from '../services/analysis-data.ts';
import {
  colorBandsFromPayload,
  rowBandsFor,
  stripBandsFromAnalysis,
  type BandColumns,
  type DetailBandColumns,
} from '../services/waveform-bands.ts';
import { gridFromStorage, type BeatMarker } from '../lib/beatGrid.ts';
import { cachedZoomDetail } from './zoom-detail.ts';

export interface ColorWaveSample {
  amp: number;
  r: number;
  g: number;
  b: number;
}

export interface PlayerTrack {
  id: number;
  sourcePath: string;
  title: string;
  artist: string;
  hasArtwork: boolean;
  bpm: string;
  key: string;
  totalSeconds: number;
  durationMs: number;
  beats: BeatMarker[];
  /** The downbeat a BPM change keeps in place (`grid_anchor_ms`); null until the grid was set by hand or re-spaced. */
  gridAnchorMs: number | null;
  bands: BandColumns | null;
  // Higher-res detail + fixed overview for the expanded dual-view player.
  // (compact strip uses bands; these stay null until analysis loads.)
  bandsDetail: BandColumns | null;
  bandsOverview: BandColumns | null;
  /** 2400 columns per second, for the zoom view; arrives after the track, see `loadZoomDetail`. */
  bandsZoom: DetailBandColumns | null;
}

function formatBpm(tempo: number): string {
  if (!tempo) return '—';
  return (tempo / 100).toFixed(2);
}

// Fallback beat grid derived from BPM when the analyzer returns no beats.
// Starts at t=0, downbeat every 4 beats; not phase-aligned, but visible and
// editable via the grid tools of the big player.
export function synthesizeBeats(bpm: number, durationMs: number): BeatMarker[] {
  if (!bpm || bpm <= 0 || !durationMs) return [];
  const beatMs = 60000 / bpm;
  if (beatMs < 50) return []; // implausible tempo
  const out: BeatMarker[] = [];
  let bar = 1;
  for (let t = 0; t < durationMs; t += beatMs) {
    out.push({ time_ms: Math.round(t), bar_position: bar });
    bar = bar === 4 ? 1 : bar + 1;
  }
  return out;
}

function previewFromAnalysis(analysis: any): number[] | null {
  const preview = analysis?.waveform_preview;
  if (!preview?.length) return null;
  return previewBytesFromPayload(analysis);
}

export function beatsFromAnalysis(analysis: any): BeatMarker[] {
  return gridFromStorage(
    analysis.beats.map((b: { time_ms: number; bar_position: number }) => ({ time_ms: b.time_ms, bar_position: b.bar_position })),
    analysis.grid_offset_ms,
  );
}

export function applyAnalysisToTrack(base: PlayerTrack, analysis: any): PlayerTrack {
  const durationMs = analysis.duration_ms ?? base.durationMs;
  const next: PlayerTrack = {
    ...base,
    bandsZoom: cachedZoomDetail(base.id) ?? base.bandsZoom,
    durationMs,
    totalSeconds: Math.max(0, Math.round(durationMs / 1000)),
  };
  const ready = readyAnalysisFields(analysis);
  next.bpm = ready.bpm && analysis.bpm ? Number(analysis.bpm).toFixed(2) : ready.bpm ? base.bpm : '—';
  next.key = ready.key && analysis.key ? analysis.key : ready.key ? base.key : '—';
  next.bands = ready.waveform
    ? (colorBandsFromPayload(analysis.waveform_color) ?? rowBandsFor(previewFromAnalysis(analysis)))
    : null;
  next.bandsDetail = colorBandsFromPayload(analysis.waveform_color_detail) ?? next.bands;
  next.bands = next.bandsDetail;
  next.bandsOverview = stripBandsFromAnalysis(analysis) ?? next.bandsDetail;
  if (analysis.beats?.length) {
    next.beats = beatsFromAnalysis(analysis);
    next.gridAnchorMs = analysis.grid_anchor_ms ?? null;
  } else {
    // No detected beats: synthesize a grid from BPM so one is always shown.
    const numBpm = Number(analysis.bpm) || Number(next.bpm) || 0;
    next.beats = synthesizeBeats(numBpm, durationMs);
  }
  return next;
}

/** False for a payload written before the grid stage of an analysis: its missing beats do not mean "no grid". */
export function gridIsSettled(analysis: any): boolean {
  return !!analysis.beats?.length || readyAnalysisFields(analysis).bpm;
}

export interface BackendTrackInfo {
  id: number;
  source_path: string;
  title: string;
  artist: string;
  tempo: number;
  key: string;
  duration_secs: number;
  has_artwork?: boolean;
  has_analysis?: boolean;
  analysis_pending?: boolean;
}

/**
 * Normalize a selection input into the backend TrackInfo shape.
 * The library exposes UI rows ({ filePath, bpm: "124.0", raw: TrackInfo }),
 * but callers may also pass a raw backend track directly. Prefer `.raw`,
 * fall back to the row's own fields, and fail loud if no playable path exists.
 */
export function normalizeTrackInput(input: any): BackendTrackInfo | null {
  const raw = input?.raw ?? input;
  const rowTempo = Math.round((Number(input?.bpmExact) || 0) * 100);
  const rowKey = input?.raw && input.key !== '—' ? input.key : undefined;
  const sourcePath = raw?.source_path ?? input?.filePath;
  if (!sourcePath) {
    console.error('loading a track: selected track has no source path', input);
    return null;
  }
  return {
    id: raw?.id ?? input?.id,
    source_path: sourcePath,
    title: raw?.title ?? input?.title ?? '',
    artist: raw?.artist ?? input?.artist ?? '',
    tempo: rowTempo || (raw?.tempo ?? 0),
    key: rowKey || (raw?.key ?? input?.key ?? ''),
    duration_secs: raw?.duration_secs ?? 0,
    has_artwork: raw?.has_artwork ?? input?.hasArtwork ?? false,
    has_analysis: raw?.has_analysis,
    analysis_pending: raw?.analysis_pending,
  };
}

export function buildBaseTrack(trackInfo: BackendTrackInfo): PlayerTrack {
  return {
    id: trackInfo.id,
    sourcePath: trackInfo.source_path,
    title: trackInfo.title || 'Unknown',
    artist: trackInfo.artist || '—',
    hasArtwork: trackInfo.has_artwork ?? false,
    bpm: formatBpm(trackInfo.tempo),
    key: trackInfo.key || '—',
    totalSeconds: Math.max(0, Math.round(trackInfo.duration_secs || 0)),
    durationMs: Math.max(0, Math.round((trackInfo.duration_secs || 0) * 1000)),
    beats: [],
    gridAnchorMs: null,
    bands: null,
    bandsDetail: null,
    bandsOverview: null,
    bandsZoom: cachedZoomDetail(trackInfo.id),
  };
}

