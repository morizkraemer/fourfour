import { describe, expect, it } from 'vitest';
import {
  addAskText,
  countdownLabel,
  effectivePlaylistIds,
  isBigSync,
  planSignature,
  setupBar,
  setupSpace,
  setupTone,
  unconfirmedPlaylistIds,
  type PlaylistNode,
} from './stickAsks.ts';

const list = (id: number, parent_id = 0, track_ids: number[] = []): PlaylistNode => ({ id, name: `P${id}`, parent_id, is_folder: false, track_ids });
const folder = (id: number, parent_id = 0): PlaylistNode => ({ id, name: `F${id}`, parent_id, is_folder: true, track_ids: [] });

describe('effectivePlaylistIds', () => {
  const tree = [folder(1), list(2, 1), folder(3, 1), list(4, 3), list(5)];

  it('takes everything under a chosen folder and the folders above a chosen playlist', () => {
    expect(effectivePlaylistIds(tree, [1])).toEqual([1, 2, 3, 4]);
    expect(effectivePlaylistIds(tree, [4])).toEqual([1, 3, 4]);
    expect(effectivePlaylistIds(tree, [5])).toEqual([5]);
    expect(effectivePlaylistIds(tree, [])).toEqual([]);
  });
});

describe('unconfirmedPlaylistIds', () => {
  it('lists a playlist that appeared in a chosen folder, never folders', () => {
    const tree = [folder(1), list(2, 1), list(6, 1), folder(7, 1)];
    expect(unconfirmedPlaylistIds(tree, [1], [1, 2])).toEqual([6]);
    expect(unconfirmedPlaylistIds(tree, [1], [1, 2, 6, 7])).toEqual([]);
  });

  it('is empty for playlists chosen directly', () => {
    expect(unconfirmedPlaylistIds([list(2), list(3)], [2], [2])).toEqual([]);
  });
});

describe('isBigSync', () => {
  it('trips above 50 tracks or 1 GB', () => {
    expect(isBigSync(50, 999_000_000)).toBe(false);
    expect(isBigSync(51, 0)).toBe(true);
    expect(isBigSync(3, 1_000_000_001)).toBe(true);
  });
});

describe('texts', () => {
  it('asks per playlist and counts the rest', () => {
    expect(addAskText(['Late'], 'MK stick')).toBe("Add 'Late' to MK stick?");
    expect(addAskText(['Late', 'B', 'C'], 'MK stick')).toBe("Add 'Late' and 2 more to MK stick?");
    expect(countdownLabel('big', 128)).toBe('Syncing 128 tracks');
    expect(countdownLabel('added', 1)).toBe('Waiting to sync');
  });
});

describe('planSignature', () => {
  it('ignores order and changes with the plan', () => {
    const a = planSignature({ add: [{ track_id: 2 }, { track_id: 1 }], remove: [], skipped: [], fits: true });
    const b = planSignature({ add: [{ track_id: 1 }, { track_id: 2 }], remove: [], skipped: [], fits: true });
    expect(a).toBe(b);
    expect(planSignature({ add: [], remove: [{ track_id: 1 }], skipped: [], fits: true })).not.toBe(a);
  });
});

describe('setupSpace', () => {
  it('counts each track once across the chosen playlists', () => {
    const tree = [list(1, 0, [1, 2]), list(2, 0, [2, 3]), list(3, 0, [9])];
    const tracks = [1, 2, 3, 9].map((id) => ({ id, file_size: 10 }));
    expect(setupSpace(tree, [1, 2], tracks)).toEqual({ trackCount: 3, bytes: 30 });
  });
});

describe('setupTone', () => {
  it('is idle with nothing picked, ready when it fits and blocked when it does not', () => {
    expect(setupTone(0, true)).toBe('idle');
    expect(setupTone(2, true)).toBe('ready');
    expect(setupTone(1, false)).toBe('blocked');
  });
});

describe('setupBar', () => {
  it('splits the space bar into used, picked and free', () => {
    expect(setupBar(100, 40, 0)).toEqual({ usedPct: 60, pickedPct: 0 });
    expect(setupBar(100, 40, 10)).toEqual({ usedPct: 60, pickedPct: 10 });
    expect(setupBar(1000, 400, 1)).toEqual({ usedPct: 60, pickedPct: 1.5 });
    expect(setupBar(100, 40, 70)).toEqual({ usedPct: 60, pickedPct: 40 });
    expect(setupBar(0, 0, 5)).toEqual({ usedPct: 0, pickedPct: 0 });
  });
});
