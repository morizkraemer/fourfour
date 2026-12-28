/**
 * dnd.svelte.ts — Shared drag-and-drop session state (tracks, columns, playlists).
 */

import { ROW_HEIGHT } from '../lib/rowWindow.ts';
import type { DeckId } from './deck-registry.svelte.ts';

export type DragKind = 'tracks' | 'column' | 'playlist' | null;
export type StickSurface = 'row' | 'strip' | 'board';

/** The stick drop target under the pointer, if any, skipping the stick a drag started from. */
export function stickTargetAt(clientX: number, clientY: number, except: string | null = null) {
  const el = document.elementFromPoint(clientX, clientY)?.closest('[data-drop-stick-path]');
  const path = el?.getAttribute('data-drop-stick-path') ?? null;
  if (!el || !path || path === except) return { path: null, surface: null };
  return { path, surface: (el.getAttribute('data-drop-surface') as StickSurface | null) ?? 'row' };
}

export const dnd = $state({
  kind: null as DragKind,
  /** Track IDs being dragged */
  trackIds: [] as number[],
  /** Playlist the drag started from (null = library / all tracks) */
  sourcePlaylistId: null as number | null,
  /** Sidebar source id of the list panel the drag started in */
  dragOriginSourceId: null as string | null,
  ghostLabel: '',
  ghostCount: 1,
  pointerX: 0,
  pointerY: 0,
  /** Row insert index in the hovered table body */
  dropRowIndex: null as number | null,
  /** Sidebar source id of the list panel receiving a track drop */
  dropPanelSourceId: null as string | null,
  /** Pointer is over the sidebar "+" (new playlist) button */
  dropNewPlaylist: false,
  /** Sidebar playlist receiving a drop */
  dropPlaylistId: null as number | null,
  dropLibrary: false,
  dropFolderId: null as number | null,
  /** Organize-drawer playlist card receiving a drop */
  dropCardPlaylistId: null as number | null,
  /** Organize-drawer stick card (volume path) receiving a drop */
  dropStickPath: null as string | null,
  /** Which kind of stick target is hovered: a sidebar row, the put strip or the docked board */
  dropStickSurface: null as StickSurface | null,
  /** Playlists in a playlist drag */
  playlistDragIds: [] as number[],
  /** Stick the dragged playlist row came from, null when from the library */
  playlistDragFromStick: null as string | null,
  /** Pointer is over the collapsed organize ribbon */
  dropRibbon: false,
  /** Pointer is over the player */
  dropPlayer: false,
  /** Deck under the pointer; only the big player marks its decks */
  dropDeck: null as DeckId | null,
  /** Column key being dragged or hovered for reorder */
  columnDragKey: null as string | null,
  columnDropKey: null as string | null,
  /** Playlist row reorder in sidebar */
  playlistDragId: null as number | null,
  playlistDropId: null as number | null,
});

export function startTrackDrag(
  trackIds: number[],
  label: string,
  sourcePlaylistId: number | null,
  originSourceId: string,
  x: number,
  y: number
) {
  dnd.kind = 'tracks';
  dnd.trackIds = trackIds;
  dnd.sourcePlaylistId = sourcePlaylistId;
  dnd.dragOriginSourceId = originSourceId;
  dnd.ghostLabel = label;
  dnd.ghostCount = trackIds.length;
  dnd.pointerX = x;
  dnd.pointerY = y;
  dnd.dropRowIndex = null;
  dnd.dropPanelSourceId = null;
  dnd.dropPlaylistId = null;
  dnd.dropLibrary = false;
  dnd.dropCardPlaylistId = null;
  dnd.dropStickPath = null;
  dnd.dropRibbon = false;
  dnd.dropPlayer = false;
  dnd.dropDeck = null;
  dnd.dropNewPlaylist = false;
}

/** Hit-test track list panels under the pointer. */
export function updateTrackDropTarget(clientX: number, clientY: number) {
  if (dnd.kind !== 'tracks') return;

  const hit = document.elementFromPoint(clientX, clientY);
  dnd.dropLibrary = !!hit?.closest('[data-drop-library]');
  const playlistCard = hit?.closest('[data-drop-playlist-id]');
  const stickCard = hit?.closest('[data-drop-stick-path]');
  dnd.dropDeck = (hit?.closest('[data-drop-deck]')?.getAttribute('data-drop-deck') as DeckId | undefined) ?? null;
  dnd.dropPlayer = !dnd.dropDeck && !!hit?.closest('[data-drop-player]');
  if (dnd.dropPlayer || dnd.dropDeck) {
    dnd.dropRibbon = false;
    dnd.dropCardPlaylistId = null;
    dnd.dropStickPath = null;
    dnd.dropNewPlaylist = false;
    dnd.dropPanelSourceId = null;
    dnd.dropRowIndex = null;
    dnd.dropPlaylistId = null;
    return;
  }
  dnd.dropRibbon = !!hit?.closest('[data-drop-ribbon]');
  if (dnd.dropRibbon) {
    dnd.dropCardPlaylistId = null;
    dnd.dropStickPath = null;
    dnd.dropNewPlaylist = false;
    dnd.dropPanelSourceId = null;
    dnd.dropRowIndex = null;
    dnd.dropPlaylistId = null;
    return;
  }
  dnd.dropCardPlaylistId = playlistCard ? Number(playlistCard.getAttribute('data-drop-playlist-id')) : null;
  dnd.dropStickPath = stickCard ? stickCard.getAttribute('data-drop-stick-path') : null;
  dnd.dropStickSurface = stickCard ? ((stickCard.getAttribute('data-drop-surface') as StickSurface | null) ?? 'row') : null;
  if (playlistCard || stickCard) {
    dnd.dropNewPlaylist = false;
    dnd.dropPanelSourceId = null;
    dnd.dropRowIndex = null;
    dnd.dropPlaylistId = null;
    return;
  }
  dnd.dropNewPlaylist = !!hit?.closest('[data-new-playlist-drop]');
  if (dnd.dropNewPlaylist) {
    dnd.dropPanelSourceId = null;
    dnd.dropRowIndex = null;
    dnd.dropPlaylistId = null;
    return;
  }
  const sidebarPlaylist = hit?.closest('[data-drop-track-playlist-id]');
  dnd.dropPlaylistId = sidebarPlaylist ? Number(sidebarPlaylist.getAttribute('data-drop-track-playlist-id')) : null;
  if (sidebarPlaylist) {
    dnd.dropPanelSourceId = null;
    dnd.dropRowIndex = null;
    return;
  }
  if (!hit) {
    dnd.dropPanelSourceId = null;
    dnd.dropRowIndex = null;
    return;
  }

  const body = hit.closest('[data-track-drop-body]');
  if (!body) {
    dnd.dropPanelSourceId = null;
    dnd.dropRowIndex = null;
    return;
  }

  const sourceId = body.getAttribute('data-source-id');
  if (!sourceId) {
    dnd.dropPanelSourceId = null;
    dnd.dropRowIndex = null;
    return;
  }

  dnd.dropPanelSourceId = sourceId;
  dnd.dropPlaylistId = null;

  const rowCount = Number(body.getAttribute('data-row-count')) || 0;
  const bodyTop = body.getBoundingClientRect().top;
  const before = Math.floor((clientY - bodyTop - ROW_HEIGHT / 2) / ROW_HEIGHT) + 1;
  dnd.dropRowIndex = Math.min(Math.max(before, 0), rowCount);
}

export function startColumnDrag(key: string, x: number, y: number) {
  dnd.kind = 'column';
  dnd.columnDragKey = key;
  dnd.columnDropKey = null;
  dnd.pointerX = x;
  dnd.pointerY = y;
}

export function startPlaylistDrag(playlistId: number) {
  dnd.kind = 'playlist';
  dnd.playlistDragId = playlistId;
  dnd.playlistDropId = null;
}

export function updatePointer(x: number, y: number) {
  dnd.pointerX = x;
  dnd.pointerY = y;
}

export function endDrag() {
  dnd.kind = null;
  dnd.trackIds = [];
  dnd.sourcePlaylistId = null;
  dnd.dragOriginSourceId = null;
  dnd.ghostLabel = '';
  dnd.ghostCount = 1;
  dnd.dropRowIndex = null;
  dnd.dropPanelSourceId = null;
  dnd.dropPlaylistId = null;
  dnd.dropLibrary = false;
  dnd.dropFolderId = null;
  dnd.dropCardPlaylistId = null;
  dnd.dropStickPath = null;
  dnd.dropStickSurface = null;
  dnd.playlistDragIds = [];
  dnd.playlistDragFromStick = null;
  dnd.dropRibbon = false;
  dnd.dropPlayer = false;
  dnd.dropDeck = null;
  dnd.dropNewPlaylist = false;
  dnd.columnDragKey = null;
  dnd.columnDropKey = null;
  dnd.playlistDragId = null;
  dnd.playlistDropId = null;
}
