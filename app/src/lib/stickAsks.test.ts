import { describe, expect, it } from 'vitest';
import {
  addAskText,
  countdownLabel,
  effectivePlaylistIds,
  isBigSync,
  planSignature,
  setupLayoutFrom,
  setupOutcome,
  setupSpace,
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

describe('setup dialog copy', () => {
  it('says the stick starts empty when nothing is picked', () => {
    const outcome = setupOutcome(0, 0, '0 KB', '41.3 GB', true, 'MK');
    expect(outcome.tone).toBe('idle');
    expect(outcome.action).toBe('Set up stick');
  });

  it('names what is copied and where', () => {
    expect(setupOutcome(2, 14, '630.0 MB', '41.3 GB', true, 'MK')).toEqual({
      tone: 'ready',
      text: 'Copies 14 tracks (630.0 MB) to MK.',
      action: 'Set up and sync',
    });
    expect(setupOutcome(1, 1, '45.0 MB', '41.3 GB', true, 'MK').text).toBe('Copies 1 track (45.0 MB) to MK.');
  });

  it('blocks a pick that does not fit', () => {
    const outcome = setupOutcome(1, 24, '1.1 GB', '600 MB', false, 'MK');
    expect(outcome.tone).toBe('blocked');
    expect(outcome.text).toBe("Won't fit: 24 tracks need 1.1 GB, 600 MB free. Pick fewer playlists.");
  });

  it('uses the split layout unless the flag asks for the stacked one', () => {
    expect(setupLayoutFrom('')).toBe('split');
    expect(setupLayoutFrom('?exp=stick-layout:1')).toBe('split');
    expect(setupLayoutFrom('?exp=stick-setup:b')).toBe('stack');
  });
});
