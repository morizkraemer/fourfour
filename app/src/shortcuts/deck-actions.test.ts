import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/playback.svelte.ts', async () => (await import('../stores/fake-engine.env.ts')).service);
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
import { invoke } from '@tauri-apps/api/core';
import { buildAppActions } from './app-actions.ts';
import { createShortcutRegistry } from './registry.svelte.ts';
import { payload, row, settle } from '../stores/deck-fixtures.env.ts';
import { decks, loadToDeck, mixer, setMaster } from '../stores/decks.svelte.ts';
import { engine } from '../stores/fake-engine.env.ts';
import { library } from '../stores/library.svelte.ts';
import { clearPlayerTrack, player, setExpanded, setTrackMode } from '../stores/player.svelte.ts';

const { a, b } = decks;
const shortcuts = createShortcutRegistry(buildAppActions(), null);

function press(key: string): boolean {
  const code = key === ' ' ? 'Space' : key === 'Escape' ? key : `Key${key.toUpperCase()}`;
  return shortcuts.dispatch({ key, code, preventDefault() {} }, { typing: false });
}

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
    expect(['a', 's', 'k', 'l', 'h', 'f'].map(press)).toEqual([false, false, false, false, false, false]);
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
