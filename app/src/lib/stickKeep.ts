export type KeepVariant = 'sections' | 'switch' | 'menu';

const VARIANT_BY_FLAG: Record<string, KeepVariant> = { a: 'sections', b: 'switch', c: 'menu' };

export function keepVariantFrom(search: string): KeepVariant | null {
  const [name, value] = (new URLSearchParams(search).get('exp') ?? '').split(':');
  return name === 'stick-keep' ? (VARIANT_BY_FLAG[value] ?? null) : null;
}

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
