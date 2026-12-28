import { beatIntervalMs, type BeatMarker } from './beatGrid.ts';

export interface LandingBands {
  low: ArrayLike<number>;
  mid: ArrayLike<number>;
  high: ArrayLike<number>;
}

export interface Landing {
  ms: number;
  /** `ms` is on the grid, so the start can be lined up with the other deck. */
  aligned: boolean;
}

const SEARCH_FROM = 0.2;
const SEARCH_TO = 0.7;
const FALLBACK_AT = 0.35;
const STRETCH_BEATS = 8 * 4;
const LOUD_ENOUGH = 0.8;
/** The low end counts most, so a kick beats a pad of the same height. */
const WEIGHTS = { low: 0.6, mid: 0.3, high: 0.1 };

/** `sums[i]` is the energy of all columns before `i`. */
function energySums(bands: LandingBands): Float64Array {
  const sums = new Float64Array(bands.low.length + 1);
  for (let i = 0; i < bands.low.length; i++) {
    sums[i + 1] = sums[i] + WEIGHTS.low * bands.low[i] + WEIGHTS.mid * bands.mid[i] + WEIGHTS.high * bands.high[i];
  }
  return sums;
}

function nearestTo(ms: number, beats: BeatMarker[]): number {
  return beats.reduce((best, beat) => (Math.abs(beat.time_ms - ms) < Math.abs(best - ms) ? beat.time_ms : best), beats[0].time_ms);
}

/**
 * Where a hotswapped track starts: the first bar 1 between 20 % and 70 % of the track whose next 8 bars are nearly as
 * loud as the loudest 8 bars in there. Without a waveform or such a bar, the bar 1 (else beat) nearest 35 %.
 */
export function landingMs(input: { bands: LandingBands | null; beats: BeatMarker[]; durationMs: number }): Landing {
  const { bands, beats, durationMs } = input;
  const fallbackMs = durationMs * FALLBACK_AT;
  const interval = beatIntervalMs(beats);
  if (interval === null || !(interval > 0)) return { ms: fallbackMs, aligned: false };

  const barStarts = beats.filter((beat) => beat.bar_position === 1);
  const fallback = { ms: nearestTo(fallbackMs, barStarts.length ? barStarts : beats), aligned: true };
  const columns = bands?.low.length ?? 0;
  if (!bands || !columns || !(durationMs > 0)) return fallback;

  const searchEnd = durationMs * SEARCH_TO;
  const stretchMs = interval * STRETCH_BEATS;
  const inRange = barStarts.map((beat) => beat.time_ms).filter((ms) => ms >= durationMs * SEARCH_FROM && ms < searchEnd);
  // A stretch that runs past the range would be judged by what comes after it, such as a loud outro.
  const whole = inRange.filter((ms) => ms + stretchMs <= searchEnd);
  const candidates = whole.length ? whole : inRange;
  if (!candidates.length) return fallback;

  const sums = energySums(bands);
  const column = (ms: number) => Math.min(columns, Math.max(0, Math.round((ms / durationMs) * columns)));
  const loudness = candidates.map((ms) => {
    const from = Math.min(columns - 1, column(ms));
    const to = Math.max(from + 1, column(Math.min(ms + stretchMs, searchEnd)));
    return (sums[to] - sums[from]) / (to - from);
  });
  const loudest = Math.max(...loudness);
  return { ms: candidates[loudness.findIndex((value) => value >= loudest * LOUD_ENOUGH)], aligned: true };
}
