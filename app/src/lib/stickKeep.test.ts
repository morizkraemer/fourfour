import { describe, expect, it } from 'vitest';
import { keepVariantFrom, playlistsWaiting } from './stickKeep.ts';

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
