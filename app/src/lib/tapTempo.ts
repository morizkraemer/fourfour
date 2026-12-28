const TAP_RESET_MS = 2000;
const TAPS_NEEDED = 4;
/** Further than this from where playing on would have taken it, a track has jumped. Less moves the BPM no more than an uneven tap. */
const JUMP_MS = 60;

export interface TapTempo {
  tap(): number | null;
  reset(): void;
}

/** Tap along to the beat: from the fourth tap on, the BPM of the average interval; a pause of 2 s starts over. */
export function createTapTempo(now: () => number = () => performance.now()): TapTempo {
  let taps: number[] = [];
  return {
    tap() {
      const at = now();
      if (taps.length > 0 && at - taps[taps.length - 1] > TAP_RESET_MS) taps = [];
      taps.push(at);
      if (taps.length < TAPS_NEEDED) return null;
      const averageMs = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
      return Math.round((60000 / averageMs) * 100) / 100;
    },
    reset() {
      taps = [];
    },
  };
}

/**
 * Tap along to a playing track, timed on the track itself, which may run faster or slower than its BPM (`ratio`).
 * A jump between two taps (a seek, a cue) starts over.
 */
export function createTrackTapTempo(
  positionMs: () => number,
  ratio: () => number,
  now: () => number = () => performance.now(),
): TapTempo {
  let last: { position: number; at: number } | null = null;
  const taps = createTapTempo(() => last?.position ?? 0);
  return {
    tap() {
      const tapped = { position: positionMs(), at: now() };
      if (last) {
        const playedOnTo = last.position + (tapped.at - last.at) * ratio();
        if (Math.abs(tapped.position - playedOnTo) > JUMP_MS) taps.reset();
      }
      last = tapped;
      return taps.tap();
    },
    reset() {
      last = null;
      taps.reset();
    },
  };
}
