import { describe, expect, it } from 'vitest';
import { createTapTempo, createTrackTapTempo } from './tapTempo.ts';

function tapper(times: number[]) {
  let clock = 0;
  const tempo = createTapTempo(() => clock);
  return times.map((t) => {
    clock = t;
    return tempo.tap();
  });
}

describe('createTapTempo', () => {
  it('gives nothing before the fourth tap, then the BPM of the average interval', () => {
    expect(tapper([0, 500, 1000, 1500, 2000])).toEqual([null, null, null, 120, 120]);
  });

  it('averages uneven taps', () => {
    expect(tapper([0, 480, 1000, 1520])[3]).toBe(118.42);
  });

  it('starts over after 2 s without a tap', () => {
    expect(tapper([0, 500, 1000, 1500, 4000, 4400, 4800, 5200])).toEqual([null, null, null, 120, null, null, null, 150]);
  });
});

describe('createTrackTapTempo', () => {
  /** Each tap: the time on the clock and where the track is then. */
  function tapAlong(taps: Array<[at: number, position: number]>, ratio = 1) {
    let current = taps[0];
    const tempo = createTrackTapTempo(() => current[1], () => ratio, () => current[0]);
    return taps.map((tap) => {
      current = tap;
      return tempo.tap();
    });
  }

  it('gives the BPM of the track, not the one it is played at', () => {
    expect(tapAlong([[0, 10_000], [400, 10_500], [800, 11_000], [1200, 11_500]], 1.25)).toEqual([null, null, null, 120]);
  });

  it('starts over when the track jumped ahead by less than the pause that ends a series', () => {
    const taps: Array<[number, number]> = [[0, 10_000], [500, 10_500], [1000, 12_000], [1500, 12_500], [2000, 13_000], [2500, 13_500]];
    expect(tapAlong(taps)).toEqual([null, null, null, null, null, 120]);
  });

  it('starts over when the track jumped back', () => {
    const taps: Array<[number, number]> = [[0, 10_000], [500, 10_500], [1000, 11_000], [1500, 9_000], [2000, 9_500], [2500, 10_000], [3000, 10_500]];
    expect(tapAlong(taps)).toEqual([null, null, null, null, null, null, 120]);
  });

  it('starts over after a jump to the next beat', () => {
    const taps: Array<[number, number]> = [[0, 10_000], [500, 10_500], [1000, 11_100], [1500, 11_600], [2000, 12_100], [2500, 12_600]];
    expect(tapAlong(taps)).toEqual([null, null, null, null, null, 120]);
  });

  it('goes on when the position is only a little off', () => {
    expect(tapAlong([[0, 0], [500, 525], [1000, 975], [1500, 1500]])[3]).toBe(120);
  });
});
