export interface PlaylistNode {
  id: number;
  name: string;
  parent_id: number;
  is_folder: boolean;
  track_ids: number[];
}

export const BIG_SYNC_TRACKS = 50;
export const BIG_SYNC_BYTES = 1_000_000_000;
export const COUNTDOWN_SECONDS = 5;

export function effectivePlaylistIds(playlists: readonly PlaylistNode[], chosen: readonly number[]): number[] {
  const parentOf = new Map(playlists.map((p) => [p.id, p.parent_id]));
  const included = new Set<number>();
  for (const playlist of playlists) {
    const chain = [playlist.id];
    for (let up = playlist.parent_id; up !== 0 && chain.length <= playlists.length; up = parentOf.get(up) ?? 0) chain.push(up);
    if (chain.some((id) => chosen.includes(id))) chain.forEach((id) => included.add(id));
  }
  return playlists.filter((p) => included.has(p.id)).map((p) => p.id);
}

export function unconfirmedPlaylistIds(
  playlists: readonly PlaylistNode[],
  chosen: readonly number[],
  acknowledged: readonly number[]
): number[] {
  const known = new Set(acknowledged);
  const folders = new Set(playlists.filter((p) => p.is_folder).map((p) => p.id));
  return effectivePlaylistIds(playlists, chosen).filter((id) => !known.has(id) && !folders.has(id));
}

export function isBigSync(addedTracks: number, bytesToAdd: number): boolean {
  return addedTracks > BIG_SYNC_TRACKS || bytesToAdd > BIG_SYNC_BYTES;
}

export function addAskText(names: readonly string[], stickName: string): string {
  if (names.length === 0) return '';
  const rest = names.length - 1;
  const first = `'${names[0]}'`;
  return `Add ${rest > 0 ? `${first} and ${rest} more` : first} to ${stickName}?`;
}

export function countdownLabel(kind: 'added' | 'big', tracks: number): string {
  if (kind === 'added') return 'Waiting to sync';
  return `Syncing ${tracks} ${tracks === 1 ? 'track' : 'tracks'}`;
}

export function planSignature(plan: { add: readonly { track_id: number | null }[]; remove: readonly { track_id: number | null }[]; skipped: readonly { track_id: number | null }[]; fits: boolean | null }): string {
  const ids = (list: readonly { track_id: number | null }[]) => list.map((t) => t.track_id ?? -1).sort((a, b) => a - b).join(',');
  return `${ids(plan.add)}|${ids(plan.remove)}|${ids(plan.skipped)}|${plan.fits}`;
}

export function setupSpace(
  playlists: readonly PlaylistNode[],
  chosen: readonly number[],
  tracks: readonly { id: number; file_size: number }[]
): { trackCount: number; bytes: number } {
  const wanted = new Set<number>();
  const effective = new Set(effectivePlaylistIds(playlists, chosen));
  for (const playlist of playlists) if (effective.has(playlist.id)) playlist.track_ids.forEach((id) => wanted.add(id));
  const bytes = tracks.reduce((sum, t) => sum + (wanted.has(t.id) ? t.file_size : 0), 0);
  return { trackCount: wanted.size, bytes };
}

export type SetupLayout = 'split' | 'stack';

export function setupLayoutFrom(search: string): SetupLayout {
  const [name, value] = (new URLSearchParams(search).get('exp') ?? '').split(':');
  return name === 'stick-setup' && value === 'b' ? 'stack' : 'split';
}

export interface SetupOutcome {
  tone: 'idle' | 'ready' | 'blocked';
  text: string;
  action: string;
}

export function setupOutcome(pickedCount: number, trackCount: number, size: string, free: string, fits: boolean, stickName: string): SetupOutcome {
  const tracks = `${trackCount} ${trackCount === 1 ? 'track' : 'tracks'}`;
  if (pickedCount === 0) return { tone: 'idle', text: 'Nothing picked. The stick starts empty, add playlists any time.', action: 'Set up stick' };
  if (!fits) return { tone: 'blocked', text: `Won't fit: ${tracks} need ${size}, ${free} free. Pick fewer playlists.`, action: 'Set up and sync' };
  return { tone: 'ready', text: `Copies ${tracks} (${size}) to ${stickName}.`, action: 'Set up and sync' };
}
