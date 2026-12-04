export interface FollowingPlaylist {
  id: number;
  trackIds: number[];
}

export function playlistsWaiting(following: FollowingPlaylist[], addedTrackIds: number[] | undefined, looseTrackIds: number[]): Set<number> {
  const everyone = new Set(following.map((p) => p.id));
  if (!addedTrackIds || addedTrackIds.length === 0) return everyone;
  const added = new Set(addedTrackIds);
  const touched = new Set(following.filter((p) => p.trackIds.some((id) => added.has(id))).map((p) => p.id));
  if (touched.size > 0) return touched;
  return addedTrackIds.every((id) => looseTrackIds.includes(id)) ? touched : everyone;
}

const LOW_SPACE_FREE_SHARE = 0.1;

export function spaceIsLow(capacity: { total_bytes: number; free_bytes: number } | null | undefined): boolean {
  return !!capacity && capacity.total_bytes > 0 && capacity.free_bytes / capacity.total_bytes < LOW_SPACE_FREE_SHARE;
}
