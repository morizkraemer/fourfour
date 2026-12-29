import type { Align } from '../services/playback.svelte.ts';
import type { BeatMarker } from './beatGrid.ts';
import { followRatio } from './followTempo.ts';

/** How far ahead of the running deck the engine plans a start, without and with its stretcher (`plan_stream`). */
const LEAD_MS = 10;
const STRETCHED_LEAD_MS = 50;
const BEATS_PER_BAR = 4;
/** Just enough that a bar 1 met exactly is not taken for the end of a bar. */
const HAIR = 1e-6;

export interface AlignedStart {
  /** The place asked for; with `bar` a bar 1. */
  ms: number;
  align: Align;
  beats: BeatMarker[];
  ratio: number;
  /** The stretcher plays it: its tempo or key is changed with key lock on. */
  stretched: boolean;
  /** The deck that plays, null when none does. */
  running: { beats: BeatMarker[]; positionMs: number; ratio: number } | null;
}

/** The beat that starts the interval used for `ms`; the first and the last interval run on past the grid. */
function segmentAt(beats: BeatMarker[], ms: number): number {
  let low = 0;
  let high = beats.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (beats[mid].time_ms <= ms) low = mid;
    else high = mid - 1;
  }
  return low;
}

const intervalMs = (beats: BeatMarker[], segment: number) => beats[segment + 1].time_ms - beats[segment].time_ms;

function beatAt(beats: BeatMarker[], ms: number): number {
  const segment = segmentAt(beats, ms);
  return segment + (ms - beats[segment].time_ms) / intervalMs(beats, segment);
}

function timeAt(beats: BeatMarker[], beat: number): number {
  const segment = Math.min(beats.length - 2, Math.max(0, Math.floor(beat)));
  return beats[segment].time_ms + (beat - segment) * intervalMs(beats, segment);
}

const wrap = (x: number, period: number) => ((x % period) + period) % period;

/**
 * Where a deck is shown from the moment its start is asked for: in step with the running deck, on the way to the place
 * the engine will start it at. The rule is the engine's (`StartRule` in `sync.rs`); its ticks take over from here.
 */
export function shownStartMs({ ms, align, beats, ratio, stretched, running }: AlignedStart): number {
  if (align === 'none' || !running || beats.length < 2 || running.beats.length < 2) return ms;
  const leadMs = stretched ? STRETCHED_LEAD_MS : LEAD_MS;
  const runningMs = running.positionMs + leadMs * running.ratio;
  const bpm = 60_000 / intervalMs(beats, segmentAt(beats, ms));
  const runningSegment = segmentAt(running.beats, runningMs);
  const runningBpm = 60_000 / intervalMs(running.beats, runningSegment);
  const { multiplier } = followRatio(runningBpm, running.ratio, bpm * ratio);

  const runningBeat = beatAt(running.beats, runningMs);
  const perBeat = Math.min(multiplier, 1);
  let period = perBeat;
  let from = beatAt(beats, ms);
  let early = period / 2;
  let place = multiplier * runningBeat;
  if (align === 'bar') {
    period = BEATS_PER_BAR * perBeat;
    from = Math.round(from);
    early = HAIR;
    const intoBar = running.beats[runningSegment].bar_position - 1 + (runningBeat - runningSegment);
    place = from + multiplier * wrap(intoBar, BEATS_PER_BAR);
  }
  const beat = from + wrap(place - from + early, period) - early;
  const startMs = timeAt(beats, beat);
  return Math.max(0, (startMs < 0 ? timeAt(beats, beat + period) : startMs) - leadMs * ratio);
}
