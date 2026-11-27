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

export interface SetupOutcome {
  tone: 'idle' | 'ready' | 'blocked';
  text: string;
  action: string;
}

export function setupOutcome(pickedCount: number, trackCount: number, size: string, free: string, fits: boolean): SetupOutcome {
  const tracks = `${trackCount} ${trackCount === 1 ? 'track' : 'tracks'}`;
  if (pickedCount === 0) return { tone: 'idle', text: `Nothing picked. ${free} free.`, action: 'Set up stick' };
  if (!fits) return { tone: 'blocked', text: `Won't fit: ${size} picked, ${free} free.`, action: 'Set up and sync' };
  return { tone: 'ready', text: `Copies ${tracks} (${size}). ${free} free.`, action: 'Set up and sync' };
}

export type SetupVariant = 'link' | 'export' | 'steps';

const SETUP_VARIANT_BY_FLAG: Record<string, SetupVariant> = { a: 'link', b: 'export', c: 'steps' };

export function setupVariantFrom(search: string): SetupVariant | null {
  const [name, value] = (new URLSearchParams(search).get('exp') ?? '').split(':');
  return name === 'stick-setup' ? (SETUP_VARIANT_BY_FLAG[value] ?? null) : null;
}

export interface SetupCopy {
  title: string;
  lead: string;
  pickStep: string;
  nextStep: string;
  foreign: string;
  outcome: SetupOutcome;
}

export function setupCopy(variant: SetupVariant | null, name: string, foreignCount: number, base: SetupOutcome, trackCount: number, size: string, free: string): SetupCopy {
  const tracks = `${trackCount} ${trackCount === 1 ? 'track' : 'tracks'}`;
  const already = `The ${foreignCount} ${foreignCount === 1 ? 'track' : 'tracks'} already on it`;
  const stay = `${already} ${foreignCount === 1 ? 'stays' : 'stay'}.`;
  const ready = (text: string, action: string): SetupOutcome => (base.tone === 'idle' ? base : { ...base, action, text: base.tone === 'ready' ? text : base.text });
  if (variant === 'link')
    return {
      title: `Link playlists to ${name}`,
      lead: 'Pick playlists once. fourfour copies them to this stick, then keeps it matching those playlists every time you plug it in.',
      pickStep: '',
      nextStep: '',
      foreign: `${already} ${foreignCount === 1 ? 'is' : 'are'} never touched.`,
      outcome: ready(`Copies ${tracks} (${size}) now. ${free} free.`, 'Link and copy'),
    };
  if (variant === 'export')
    return {
      title: `Export to ${name}`,
      lead: 'Like Export in Rekordbox, but only once. Change these playlists later and the stick updates when you plug it in.',
      pickStep: '',
      nextStep: '',
      foreign: stay,
      outcome: ready(`Exports ${tracks} (${size}). ${free} free.`, 'Export and keep updated'),
    };
  if (variant === 'steps')
    return {
      title: `Set up ${name}`,
      lead: '',
      pickStep: 'Pick the playlists for this stick.',
      nextStep: 'Change a playlist later: the stick updates when you plug it in.',
      foreign: stay,
      outcome:
        base.tone === 'idle'
          ? { ...base, text: `fourfour copies them to the stick. ${free} free.` }
          : ready(`fourfour copies them: ${tracks}, ${size} of ${free} free.`, 'Copy to stick'),
    };
  return { title: `Set up ${name}`, lead: 'Pick the playlists to put on this stick.', pickStep: '', nextStep: '', foreign: stay, outcome: base };
}

export type SetupLayout = 'panes' | 'hero' | 'switches' | 'glyph' | 'heading' | 'counts';

const SETUP_LAYOUT_BY_FLAG: Record<string, SetupLayout> = { d: 'panes', e: 'hero', f: 'switches', g: 'glyph', h: 'heading', i: 'counts' };

export function setupLayoutFrom(search: string): SetupLayout | null {
  const [name, value] = (new URLSearchParams(search).get('exp') ?? '').split(':');
  return name === 'stick-setup' ? (SETUP_LAYOUT_BY_FLAG[value] ?? null) : null;
}

const MIN_PICKED_PCT = 1.5;

export function setupBar(totalBytes: number, freeBytes: number, pickedBytes: number): { usedPct: number; pickedPct: number } {
  if (totalBytes <= 0) return { usedPct: 0, pickedPct: 0 };
  const usedPct = Math.min(100, Math.max(0, ((totalBytes - freeBytes) / totalBytes) * 100));
  const room = 100 - usedPct;
  if (pickedBytes <= 0) return { usedPct, pickedPct: 0 };
  if (pickedBytes > freeBytes) return { usedPct, pickedPct: room };
  return { usedPct, pickedPct: Math.min(room, Math.max(MIN_PICKED_PCT, (pickedBytes / totalBytes) * 100)) };
}
