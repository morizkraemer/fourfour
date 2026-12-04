import { describe, expect, it } from 'vitest';
import { playlistsWaiting, spaceIsLow } from './stickKeep.ts';

describe('playlistsWaiting', () => {
  const following = [
    { id: 1, trackIds: [3, 4, 5] },
    { id: 2, trackIds: [1, 2, 24] },
  ];

  it('marks only the playlists that hold a track the next sync adds', () => {
    expect([...playlistsWaiting(following, [24], [])]).toEqual([2]);
  });

  it('marks every following playlist when the plan is unknown or adds nothing', () => {
    expect([...playlistsWaiting(following, undefined, [])]).toEqual([1, 2]);
    expect([...playlistsWaiting(following, [], [])]).toEqual([1, 2]);
  });

  it('marks none when only loose tracks are added', () => {
    expect([...playlistsWaiting(following, [9], [9])]).toEqual([]);
  });

  it('marks every following playlist when an added track belongs nowhere it knows', () => {
    expect([...playlistsWaiting(following, [77], [9])]).toEqual([1, 2]);
  });
});

describe('spaceIsLow', () => {
  it('is low under a tenth free', () => {
    expect(spaceIsLow({ total_bytes: 1000, free_bytes: 99 })).toBe(true);
    expect(spaceIsLow({ total_bytes: 1000, free_bytes: 100 })).toBe(false);
  });

  it('is not low when the capacity is unknown', () => {
    expect(spaceIsLow(null)).toBe(false);
    expect(spaceIsLow({ total_bytes: 0, free_bytes: 0 })).toBe(false);
  });
});
