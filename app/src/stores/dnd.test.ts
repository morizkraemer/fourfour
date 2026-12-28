import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dnd, endDrag, startTrackDrag, updateTrackDropTarget } from './dnd.svelte.ts';

function stubDocument(body: { top: number; rowCount: number } | null, sourceId: string | null = 'All Tracks') {
  const el = {
    getAttribute: (name: string) =>
      name === 'data-source-id' ? sourceId : name === 'data-row-count' ? String(body?.rowCount ?? 0) : null,
    getBoundingClientRect: () => ({ top: body?.top ?? 0 }),
  };
  vi.stubGlobal('document', {
    elementFromPoint: () => (body === null ? null : { closest: (sel: string) => (sel === '[data-track-drop-body]' ? el : null) }),
  });
}

beforeEach(() => {
  startTrackDrag([1, 2], '2 tracks', null, 'All Tracks', 0, 0);
});

afterEach(() => {
  endDrag();
  vi.unstubAllGlobals();
});

describe('updateTrackDropTarget', () => {
  it('picks the lowest row whose midpoint is below the pointer', () => {
    stubDocument({ top: 0, rowCount: 100 });
    updateTrackDropTarget(10, 150);
    expect(dnd.dropRowIndex).toBe(5);
  });
  it('follows the body position when the list is scrolled', () => {
    stubDocument({ top: -280, rowCount: 100 });
    updateTrackDropTarget(10, 0);
    expect(dnd.dropRowIndex).toBe(10);
  });
  it('lands before the first row when the pointer is above everything', () => {
    stubDocument({ top: 50, rowCount: 100 });
    updateTrackDropTarget(10, 0);
    expect(dnd.dropRowIndex).toBe(0);
  });
  it('appends after the last row when the pointer is below all rows', () => {
    stubDocument({ top: 0, rowCount: 6 });
    updateTrackDropTarget(10, 1000);
    expect(dnd.dropRowIndex).toBe(6);
  });
  it('uses the row midpoint as the boundary', () => {
    stubDocument({ top: 0, rowCount: 10 });
    updateTrackDropTarget(10, 13);
    expect(dnd.dropRowIndex).toBe(0);
    updateTrackDropTarget(10, 14);
    expect(dnd.dropRowIndex).toBe(1);
  });
  it('drops at index 0 on an empty body and records the panel', () => {
    stubDocument({ top: 0, rowCount: 0 }, 'Warmup');
    updateTrackDropTarget(10, 10);
    expect(dnd.dropRowIndex).toBe(0);
    expect(dnd.dropPanelSourceId).toBe('Warmup');
  });
  it('clears targets when nothing is under the pointer', () => {
    stubDocument({ top: 0, rowCount: 1 });
    updateTrackDropTarget(10, 5);
    stubDocument(null);
    updateTrackDropTarget(10, 5);
    expect(dnd.dropRowIndex).toBeNull();
    expect(dnd.dropPanelSourceId).toBeNull();
  });
  it('clears targets when the body has no source id', () => {
    stubDocument({ top: 0, rowCount: 1 }, null);
    updateTrackDropTarget(10, 5);
    expect(dnd.dropPanelSourceId).toBeNull();
    expect(dnd.dropRowIndex).toBeNull();
  });
  it('ignores pointer moves when no track drag is active', () => {
    endDrag();
    stubDocument({ top: 0, rowCount: 1 });
    updateTrackDropTarget(10, 5);
    expect(dnd.dropRowIndex).toBeNull();
    expect(dnd.dropPanelSourceId).toBeNull();
  });
});

describe('drag session', () => {
  it('startTrackDrag records the payload and endDrag resets it', () => {
    expect(dnd.kind).toBe('tracks');
    expect(dnd.trackIds).toEqual([1, 2]);
    expect(dnd.ghostCount).toBe(2);
    endDrag();
    expect(dnd.kind).toBeNull();
    expect(dnd.trackIds).toEqual([]);
    expect(dnd.dropRowIndex).toBeNull();
  });
});

describe('new playlist drop target', () => {
  it('flags the + button and clears other drop targets', () => {
    dnd.dropRowIndex = 3;
    dnd.dropPlaylistId = 7;
    vi.stubGlobal('document', {
      elementFromPoint: () => ({ closest: (sel: string) => (sel === '[data-new-playlist-drop]' ? {} : null) }),
    });
    updateTrackDropTarget(5, 5);
    expect(dnd.dropNewPlaylist).toBe(true);
    expect(dnd.dropRowIndex).toBeNull();
    expect(dnd.dropPlaylistId).toBeNull();
    expect(dnd.dropPanelSourceId).toBeNull();
  });
  it('clears the flag when the pointer leaves the button', () => {
    dnd.dropNewPlaylist = true;
    stubDocument({ top: 0, rowCount: 10 });
    updateTrackDropTarget(5, 5);
    expect(dnd.dropNewPlaylist).toBe(false);
  });
  it('is cleared when the drag ends', () => {
    dnd.dropNewPlaylist = true;
    endDrag();
    expect(dnd.dropNewPlaylist).toBe(false);
  });
});

describe('sidebar playlist drop target', () => {
  function stubSidebarRow(id: number | null) {
    vi.stubGlobal('document', {
      elementFromPoint: () => ({
        closest: (sel: string) =>
          sel === '[data-drop-track-playlist-id]' && id !== null
            ? { getAttribute: () => String(id) }
            : null,
      }),
    });
  }
  it('targets a playlist row by hit-test, top level or inside a folder', () => {
    stubSidebarRow(7);
    updateTrackDropTarget(5, 5);
    expect(dnd.dropPlaylistId).toBe(7);
    stubSidebarRow(12);
    updateTrackDropTarget(5, 30);
    expect(dnd.dropPlaylistId).toBe(12);
    expect(dnd.dropRowIndex).toBeNull();
  });
  it('clears when the pointer leaves the row', () => {
    stubSidebarRow(7);
    updateTrackDropTarget(5, 5);
    stubSidebarRow(null);
    updateTrackDropTarget(500, 5);
    expect(dnd.dropPlaylistId).toBeNull();
  });
});

describe('player drop target', () => {
  it('flags the player and clears other targets', () => {
    vi.stubGlobal('document', {
      elementFromPoint: () => ({ closest: (sel: string) => (sel === '[data-drop-player]' ? {} : null) }),
    });
    dnd.dropRowIndex = 3;
    updateTrackDropTarget(10, 10);
    expect(dnd.dropPlayer).toBe(true);
    expect(dnd.dropRowIndex).toBeNull();
    expect(dnd.dropRibbon).toBe(false);
  });
  it('clears when the pointer leaves the player', () => {
    stubDocument(null);
    dnd.dropPlayer = true;
    updateTrackDropTarget(10, 10);
    expect(dnd.dropPlayer).toBe(false);
  });
});

describe('deck drop target', () => {
  /** A deck inside the big player, which itself is a player drop zone. */
  function stubDeck(deck: 'a' | 'b' | null) {
    const zones: Record<string, unknown> = {
      '[data-drop-player]': {},
      '[data-drop-deck]': deck && { getAttribute: (name: string) => (name === 'data-drop-deck' ? deck : null) },
    };
    vi.stubGlobal('document', { elementFromPoint: () => ({ closest: (sel: string) => zones[sel] ?? null }) });
  }

  it('names the deck under the pointer instead of the player around it', () => {
    dnd.dropRowIndex = 3;
    stubDeck('b');
    updateTrackDropTarget(10, 10);
    expect(dnd).toMatchObject({ dropDeck: 'b', dropPlayer: false, dropRowIndex: null });
    stubDeck('a');
    updateTrackDropTarget(10, 10);
    expect(dnd.dropDeck).toBe('a');
  });
  it('is the player beside the decks', () => {
    stubDeck('b');
    updateTrackDropTarget(10, 10);
    stubDeck(null);
    updateTrackDropTarget(10, 10);
    expect(dnd).toMatchObject({ dropDeck: null, dropPlayer: true });
  });
  it('clears when the pointer leaves and when the drag ends', () => {
    stubDeck('b');
    updateTrackDropTarget(10, 10);
    stubDocument(null);
    updateTrackDropTarget(10, 10);
    expect(dnd.dropDeck).toBeNull();
    stubDeck('b');
    updateTrackDropTarget(10, 10);
    endDrag();
    expect(dnd.dropDeck).toBeNull();
  });
  it('takes tracks only', () => {
    endDrag();
    stubDeck('b');
    updateTrackDropTarget(10, 10);
    expect(dnd.dropDeck).toBeNull();
  });
});

describe('new playlist drop targets', () => {
  function stubHit(selector: string) {
    vi.stubGlobal('document', {
      elementFromPoint: () => ({ closest: (sel: string) => (sel === selector ? {} : null) }),
    });
  }

  it('lights the new-playlist target for any element marked data-new-playlist-drop (sidebar +, empty space, picker card)', () => {
    stubHit('[data-new-playlist-drop]');
    updateTrackDropTarget(5, 5);
    expect(dnd.dropNewPlaylist).toBe(true);
    expect(dnd.dropPanelSourceId).toBeNull();
  });
});
