/**
 * memoryStep.ts - Stepping through memory cues with one pair of arrows: which cue the playhead is at, and which one
 * the arrows go to. Times are where the cues fire, ascending.
 */

/** A cue fires at a rounded position, so the playhead may rest a little before it. */
const ON_CUE_MS = 5;
/** Further into a cue than this, "previous" returns to its start, as on a media player. */
const RESTART_AFTER_MS = 2000;

/** The last cue at or before the playhead, -1 before the first. */
export function memoryCueAt(times: number[], positionMs: number): number {
  return times.findLastIndex((time) => time <= positionMs + ON_CUE_MS);
}

/** The cue one step away, null when there is none in that direction. */
export function memoryCueStep(times: number[], positionMs: number, direction: 1 | -1): number | null {
  const at = memoryCueAt(times, positionMs);
  if (direction === 1) return at + 1 < times.length ? at + 1 : null;
  if (at < 0) return null;
  if (positionMs - times[at] > RESTART_AFTER_MS) return at;
  return at > 0 ? at - 1 : null;
}
