import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('../stores/fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { appScopes, buildAppActions } from './app-actions.ts';
import { createShortcutRegistry } from './registry.svelte.ts';
import { payload, row, settle } from '../stores/deck-fixtures.env.ts';
import { clearAllCues } from '../stores/cue-actions.ts';
import { cuesOf } from '../stores/cues.svelte.ts';
import { decks, loadToDeck, mixer, setMaster } from '../stores/decks.svelte.ts';
import { selection } from '../stores/selection.svelte.ts';
import { engine } from '../stores/fake-engine.env.ts';
import { library } from '../stores/library.svelte.ts';
import { clearPlayerTrack, player, setExpanded, setTrackMode } from '../stores/player.svelte.ts';

const { a, b } = decks;
const shortcuts = createShortcutRegistry(buildAppActions(), null, appScopes);

function press(key: string, mods: { shiftKey?: boolean; altKey?: boolean } = {}): boolean {
  const code = key === ' ' ? 'Space' : key === 'Escape' ? key : /\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`;
  return shortcuts.dispatch({ key, code, ...mods, preventDefault() {} }, { typing: false });
}

const SHIFT = { shiftKey: true };
const hotSlots = (trackId: number) => cuesOf(trackId).map((cue) => cue.slot).filter((slot) => slot > 0).sort();

const sent = () => engine.calls().map(([command, deck]) => `${command} ${deck}`);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { activeElement: null });
  library.tracks = [row(1), row(2)];
  vi.mocked(invoke).mockImplementation(async (command: string): Promise<any> => (command === 'get_analysis_data' ? payload() : undefined));
  clearPlayerTrack();
  setExpanded(true);
  await loadToDeck('a', row(1));
  await loadToDeck('b', row(2));
  await settle();
  clearAllCues(a);
  clearAllCues(b);
  engine.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the two-deck keys', () => {
  it('play and cue deck A with S and A, deck B with L and K', async () => {
    press('s');
    press('l');
    await settle();
    expect(sent()).toEqual(['deckPlay a', 'deckPlay b']);
    engine.clear();
    press('a');
    await settle();
    expect(sent()).toEqual(['deckPause a', 'deckSetPosition a']);
    engine.clear();
    press('k');
    await settle();
    expect(sent()).toEqual(['deckPause b', 'deckSetPosition b']);
  });

  it('arm hotswap with H and swap the filters with F', () => {
    press('h');
    expect(mixer.hotswap).toBe('b');
    a.setFilter(0.3);
    press('f');
    expect([a.state.filter, b.state.filter]).toEqual([0, 0.3]);
  });

  it('do nothing in the small player', () => {
    setExpanded(false);
    expect(['a', 's', 'k', 'l', 'h', 'f'].map((key) => press(key))).toEqual([false, false, false, false, false, false]);
    expect(engine.calls()).toEqual([]);
  });

  it('leave Space and C to the Master deck', async () => {
    setMaster('b');
    engine.clear();
    press(' ');
    await settle();
    press('c');
    await settle();
    expect(sent()).toEqual(['deckPlay b', 'deckPause b', 'deckSetPosition b']);
  });
});

describe('plain key for the Master deck, Shift for the other one', () => {
  it('Space and Shift+Space play, C and Shift+C cue', async () => {
    press(' ');
    press(' ', SHIFT);
    await settle();
    expect(sent()).toEqual(['deckPlay a', 'deckPlay b']);
    engine.clear();
    press('c', SHIFT);
    await settle();
    expect(sent()).toEqual(['deckPause b', 'deckSetPosition b']);
    setMaster('b');
    engine.clear();
    press(' ', SHIFT);
    await settle();
    expect(sent()).toEqual(['deckPause a']);
  });

  it('digits set hot cues on the Master, with Shift on the other deck; Alt deletes them', () => {
    press('1');
    press('3');
    press('2', SHIFT);
    expect(hotSlots(1)).toEqual([1, 3]);
    expect(hotSlots(2)).toEqual([2]);
    press('3', { altKey: true });
    press('2', { altKey: true, shiftKey: true });
    expect(hotSlots(1)).toEqual([1]);
    expect(hotSlots(2)).toEqual([]);
  });

  it('N and Shift+N add a hot cue in the next free pad, M and Shift+M a memory cue', () => {
    press('n');
    press('n');
    press('n', SHIFT);
    press('m', SHIFT);
    expect(hotSlots(1)).toEqual([1, 2]);
    expect(cuesOf(2).map((cue) => cue.slot).sort()).toEqual([0, 1]);
    expect(press('c', SHIFT)).toBe(true);
  });

  it('digits stay favourites and Shift+digit the hot cue of the Master beside the small player', () => {
    setExpanded(false);
    selection.ids = new Set([1]);
    expect(press('2', SHIFT)).toBe(true);
    expect(hotSlots(1)).toContain(2);
    expect(hotSlots(2)).toEqual([]);
    expect(press(' ', SHIFT)).toBe(false);
    expect(press('m', SHIFT)).toBe(false);
    expect(shortcuts.byId('favorites.toggle1') && shortcuts.available(shortcuts.byId('favorites.toggle1')!)).toBe(true);
    setExpanded(true);
    expect(shortcuts.available(shortcuts.byId('favorites.toggle1')!)).toBe(false);
    selection.ids = new Set();
  });
});

describe('Esc in the big player', () => {
  it('closes open grid rows first, then a BPM popup on either deck, then the player', () => {
    b.state.gridOpen = true;
    setTrackMode('bpm', true);
    b.state.trackKeyMode = true;
    press('Escape');
    expect(b.state.gridOpen).toBe(false);
    expect([a.state.trackBpmMode, b.state.trackKeyMode, player.expanded]).toEqual([true, true, true]);
    press('Escape');
    expect([a.state.trackBpmMode, b.state.trackKeyMode, player.expanded]).toEqual([false, false, true]);
    press('Escape');
    expect(player.expanded).toBe(false);
  });
});
