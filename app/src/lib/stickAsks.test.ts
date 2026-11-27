import { describe, expect, it } from 'vitest';
import {
  addAskText,
  countdownLabel,
  effectivePlaylistIds,
  isBigSync,
  planSignature,
  setupCopy,
  setupOutcome,
  setupSpace,
  setupVariantFrom,
  setupLayoutFrom,
  setupBar,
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
  it('says nothing is picked and how much is free', () => {
    expect(setupOutcome(0, 0, '0 KB', '41.3 GB', true)).toEqual({
      tone: 'idle',
      text: 'Nothing picked. 41.3 GB free.',
      action: 'Set up stick',
    });
  });

  it('names what is copied and the space it takes', () => {
    expect(setupOutcome(2, 14, '630.0 MB', '41.3 GB', true)).toEqual({
      tone: 'ready',
      text: 'Copies 14 tracks (630.0 MB). 41.3 GB free.',
      action: 'Set up and sync',
    });
    expect(setupOutcome(1, 1, '45.0 MB', '41.3 GB', true).text).toBe('Copies 1 track (45.0 MB). 41.3 GB free.');
  });

  it('blocks a pick that does not fit', () => {
    const outcome = setupOutcome(1, 24, '1.1 GB', '600 MB', false);
    expect(outcome.tone).toBe('blocked');
    expect(outcome.text).toBe("Won't fit: 1.1 GB picked, 600 MB free.");
  });
});

describe('setupCopy', () => {
  const ready = setupOutcome(2, 14, '630.0 MB', '11.2 GB', true);
  const copy = (flag: string, base = ready) => setupCopy(setupVariantFrom(`?exp=stick-setup:${flag}`), 'MK', 4, base, 14, '630.0 MB', '11.2 GB');

  it('reads the version from the flag and falls back to the plain dialog', () => {
    expect(setupVariantFrom('?exp=stick-setup:a')).toBe('link');
    expect(setupVariantFrom('?exp=stick-setup:b')).toBe('export');
    expect(setupVariantFrom('?exp=stick-setup:c')).toBe('steps');
    expect(setupVariantFrom('?exp=stick-setup:z')).toBeNull();
    expect(setupVariantFrom('')).toBeNull();
    expect(copy('z')).toMatchObject({ title: 'Set up MK', lead: 'Pick the playlists to put on this stick.', foreign: 'The 4 tracks already on it stay.', outcome: ready });
  });

  it('names the button after what each version promises', () => {
    expect(copy('a').outcome).toEqual({ tone: 'ready', text: 'Copies 14 tracks (630.0 MB) now. 11.2 GB free.', action: 'Link and copy' });
    expect(copy('b').outcome).toEqual({ tone: 'ready', text: 'Exports 14 tracks (630.0 MB). 11.2 GB free.', action: 'Export and keep updated' });
    expect(copy('c').outcome).toEqual({ tone: 'ready', text: 'fourfour copies them: 14 tracks, 630.0 MB of 11.2 GB free.', action: 'Copy to stick' });
    expect(copy('c').nextStep).toBe('Change a playlist later: the stick updates when you plug it in.');
  });

  it('keeps the will-not-fit text and the empty start in every version', () => {
    const blocked = setupOutcome(1, 24, '1.1 GB', '600 MB', false);
    const idle = setupOutcome(0, 0, '0 KB', '11.2 GB', true);
    for (const flag of ['a', 'b', 'c']) {
      expect(copy(flag, blocked).outcome).toMatchObject({ tone: 'blocked', text: blocked.text, action: copy(flag).outcome.action });
      expect(copy(flag, idle).outcome).toMatchObject({ tone: 'idle', action: 'Set up stick' });
    }
  });
});

describe('setup layouts', () => {
  it('reads the layout from the flag and leaves the copy versions alone', () => {
    expect(setupLayoutFrom('?exp=stick-setup:d')).toBe('panes');
    expect(setupLayoutFrom('?exp=stick-setup:e')).toBe('hero');
    expect(setupLayoutFrom('?exp=stick-setup:f')).toBe('switches');
    expect(setupLayoutFrom('?exp=stick-setup:g')).toBe('glyph');
    expect(setupLayoutFrom('?exp=stick-setup:h')).toBe('heading');
    expect(setupLayoutFrom('?exp=stick-setup:i')).toBe('counts');
    expect(setupLayoutFrom('?exp=stick-setup:a')).toBeNull();
    expect(setupVariantFrom('?exp=stick-setup:d')).toBeNull();
    expect(setupLayoutFrom('')).toBeNull();
  });

  it('splits the space bar into used, picked and free', () => {
    expect(setupBar(100, 40, 0)).toEqual({ usedPct: 60, pickedPct: 0 });
    expect(setupBar(100, 40, 10)).toEqual({ usedPct: 60, pickedPct: 10 });
    expect(setupBar(1000, 400, 1)).toEqual({ usedPct: 60, pickedPct: 1.5 });
    expect(setupBar(100, 40, 70)).toEqual({ usedPct: 60, pickedPct: 40 });
    expect(setupBar(0, 0, 5)).toEqual({ usedPct: 0, pickedPct: 0 });
  });
});
