import { describe, expect, it } from 'vitest';
import { keepVariantFrom, playlistsWaiting, spaceIsLow, stickLayoutFrom } from './stickKeep.ts';

describe('keepVariantFrom', () => {
  it('reads the three concepts from the exp flag', () => {
    expect(keepVariantFrom('?exp=stick-keep:a')).toBe('sections');
    expect(keepVariantFrom('?exp=stick-keep:b')).toBe('switch');
    expect(keepVariantFrom('?exp=stick-keep:c')).toBe('menu');
  });

  it('is off without the flag, for another experiment and for an unknown letter', () => {
    expect(keepVariantFrom('')).toBeNull();
    expect(keepVariantFrom('?exp=threaded-scroll')).toBeNull();
    expect(keepVariantFrom('?exp=stick-keep:z')).toBeNull();
  });
});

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

describe('stickLayoutFrom', () => {
  it('reads the two layouts from the exp flag', () => {
    expect(stickLayoutFrom('?exp=stick-layout:1')).toBe(1);
    expect(stickLayoutFrom('?exp=stick-layout:2')).toBe(2);
  });

  it('defaults to layout 2 without the flag or with another value', () => {
    expect(stickLayoutFrom('')).toBe(2);
    expect(stickLayoutFrom('?exp=stick-layout:3')).toBe(2);
  });

  it('keeps the round 4 list behind stick-layout:0 and the stick-keep flags', () => {
    expect(stickLayoutFrom('?exp=stick-layout:0')).toBeNull();
    expect(stickLayoutFrom('?exp=stick-keep:a')).toBeNull();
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
