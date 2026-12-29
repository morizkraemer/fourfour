/**
 * playback.svelte.ts - Tauri playback transport (CoreAudio / cpal backend).
 * The `playback*` functions mean deck A; the `deck*` / `mixer*` ones drive the two-deck player.
 */

import { invoke, type ErrorKind } from './command-error.ts';
import { listen } from '@tauri-apps/api/event';
import { getIsTauri } from './tauri.svelte.ts';
import {
  playbackSettings,
  useMockPlayback,
} from '../stores/playback-settings.svelte.ts';

export interface PlaybackAudioConfig {
  sample_rate: number;
  buffer_frames: number;
}

export interface AudioOutputDevice {
  name: string;
  is_default: boolean;
}

export type DeckId = 'a' | 'b';
/** How a start or seek lines up with the other deck while that one plays. */
export type Align = 'none' | 'beat' | 'bar';
/** off: sync flag off or this deck is Master; free: sync on but a grid is missing. */
export type SyncState = 'off' | 'locked' | 'free';

export interface GridBeat {
  time_ms: number;
  bar_position: number;
}

export interface DeckTick {
  /** The tick shows the state after this deck's command `seq`; drop it when a later one was sent. */
  seq: number;
  loaded: boolean;
  /** Heard position in source time, fractional; before an aligned start sounds, the place in step with the running deck. */
  position_ms: number;
  duration_ms: number;
  playing: boolean;
  tempo_ratio: number;
  /** Ratio without the phase correction; for the BPM display and the wave scale. */
  base_ratio: number;
  sync: SyncState;
  phase_error_ms: number;
}

/** The top-level fields are deck A and the master bus. Without `decks` the tick is deck A alone. */
export interface PlaybackTick {
  position_ms: number;
  duration_ms: number;
  playing: boolean;
  level_left?: number;
  level_right?: number;
  tempo_ratio?: number;
  decks?: { a: DeckTick; b: DeckTick };
  master?: DeckId;
}

export interface PlaybackErrorEvent {
  kind?: ErrorKind;
  message: string;
  path?: string | null;
  deck?: DeckId | null;
}

interface MockDeck {
  seq: number;
  path: string | null;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  /** The deck's own tempo; a locked follower plays at `mockBaseRatio` instead. */
  tempo: number;
  syncOn: boolean;
  /** `null` = no grid. */
  bpm: number | null;
  /** Half, same or double time against the Master; `null` = not chosen yet. */
  multiplier: number | null;
}

const MOCK_DEFAULT_DURATION_MS = 240_000;
const MOCK_TICK_MS = 50;

function mockDeck(): MockDeck {
  return {
    seq: 0,
    path: null,
    playing: false,
    positionMs: 0,
    durationMs: 0,
    tempo: 1,
    syncOn: true,
    bpm: null,
    multiplier: null,
  };
}

const mockDecks: Record<DeckId, MockDeck> = { a: mockDeck(), b: mockDeck() };
const mockMixer = { master: 'a' as DeckId, crossfader: -1, filter: { a: 0, b: 0 } };
let mockLevelLeft = 0;
let mockLevelRight = 0;
let mockLevelPhase = 0;
let mockTimer: ReturnType<typeof setInterval> | null = null;
const mockListeners = new Set<(tick: PlaybackTick) => void>();

const MOCK_LEVEL_DECAY = 0.82;
const MOCK_LEVEL_ATTACK = 0.35;

const otherDeck = (id: DeckId): DeckId => (id === 'a' ? 'b' : 'a');
const clampKnob = (value: number) => Math.min(1, Math.max(-1, value));
const mockAnyPlaying = () => mockDecks.a.playing || mockDecks.b.playing;

/** Tempo of the first beat interval, with the engine's rule for what counts as a grid. */
function firstIntervalBpm(beats: GridBeat[]): number | null {
  const times = beats.map((beat) => beat.time_ms).filter(Number.isFinite).sort((x, y) => x - y);
  const second = times.find((time) => time > times[0]);
  return second === undefined ? null : 60_000 / (second - times[0]);
}

/** The 0.5 / 1 / 2 that brings `ratio` nearest to 1; `current` stays until another is over 5 % better. */
function pickMultiplier(ratio: number, current: number | null): number {
  const distance = (m: number) => Math.abs(Math.log(ratio * m));
  const best = [1, 0.5, 2].reduce((x, y) => (distance(y) < distance(x) ? y : x));
  if (current !== null && distance(current) - distance(best) <= Math.log(1.05)) return current;
  return best;
}

function mockSyncState(id: DeckId): SyncState {
  const deck = mockDecks[id];
  const master = mockDecks[mockMixer.master];
  if (id === mockMixer.master || !deck.syncOn) return 'off';
  return deck.bpm !== null && master.bpm !== null ? 'locked' : 'free';
}

function mockBaseRatio(id: DeckId): number {
  const deck = mockDecks[id];
  const master = mockDecks[mockMixer.master];
  if (mockSyncState(id) !== 'locked' || deck.bpm === null || master.bpm === null) {
    deck.multiplier = null;
    return deck.tempo;
  }
  const ratio = (master.bpm * master.tempo) / deck.bpm;
  deck.multiplier = pickMultiplier(ratio, deck.multiplier);
  return ratio * deck.multiplier;
}

/** The new Master keeps the tempo it is playing at. */
function mockSetMaster(id: DeckId) {
  mockDecks[id].tempo = mockBaseRatio(id);
  mockMixer.master = id;
}

function mockHandOverFrom(id: DeckId) {
  if (mockMixer.master === id && mockDecks[otherDeck(id)].playing) mockSetMaster(otherDeck(id));
}

function mockDeckTick(id: DeckId): DeckTick {
  const deck = mockDecks[id];
  const ratio = mockBaseRatio(id);
  return {
    seq: deck.seq,
    loaded: deck.path !== null,
    position_ms: deck.positionMs,
    duration_ms: deck.durationMs,
    playing: deck.playing,
    tempo_ratio: ratio,
    base_ratio: ratio,
    sync: mockSyncState(id),
    phase_error_ms: 0,
  };
}

function updateMockLevels() {
  if (!mockAnyPlaying()) {
    mockLevelLeft *= MOCK_LEVEL_DECAY;
    mockLevelRight *= MOCK_LEVEL_DECAY;
    if (mockLevelLeft < 0.01) mockLevelLeft = 0;
    if (mockLevelRight < 0.01) mockLevelRight = 0;
    return;
  }
  mockLevelPhase += 0.22;
  const base = 0.38 + 0.28 * Math.sin(mockLevelPhase);
  const targetL = Math.min(1, base + 0.12 * Math.sin(mockLevelPhase * 2.1));
  const targetR = Math.min(1, base * 0.92 + 0.1 * Math.cos(mockLevelPhase * 1.6));
  mockLevelLeft = Math.min(1, mockLevelLeft * MOCK_LEVEL_DECAY + targetL * MOCK_LEVEL_ATTACK);
  mockLevelRight = Math.min(1, mockLevelRight * MOCK_LEVEL_DECAY + targetR * MOCK_LEVEL_ATTACK);
}

function emitMock() {
  updateMockLevels();
  const decks = { a: mockDeckTick('a'), b: mockDeckTick('b') };
  const tick: PlaybackTick = {
    position_ms: decks.a.position_ms,
    duration_ms: decks.a.duration_ms,
    playing: decks.a.playing,
    level_left: mockLevelLeft,
    level_right: mockLevelRight,
    tempo_ratio: decks.a.tempo_ratio,
    decks,
    master: mockMixer.master,
  };
  mockListeners.forEach((fn) => fn(tick));
}

function advanceMockDecks() {
  const ratios = { a: mockBaseRatio('a'), b: mockBaseRatio('b') };
  const ended: DeckId[] = [];
  for (const id of ['a', 'b'] as const) {
    const deck = mockDecks[id];
    if (!deck.playing || deck.durationMs <= 0) continue;
    deck.positionMs = Math.min(deck.durationMs, deck.positionMs + MOCK_TICK_MS * ratios[id]);
    if (deck.positionMs >= deck.durationMs) {
      deck.playing = false;
      ended.push(id);
    }
  }
  ended.forEach(mockHandOverFrom);
}

function startMockTimer() {
  if (mockTimer) return;
  mockTimer = setInterval(() => {
    if (!(['a', 'b'] as const).some((id) => mockDecks[id].playing && mockDecks[id].durationMs > 0)) return;
    advanceMockDecks();
    emitMock();
  }, MOCK_TICK_MS);
}

function stopMockDeck(id: DeckId) {
  const deck = mockDecks[id];
  mockHandOverFrom(id);
  Object.assign(deck, mockDeck(), { seq: deck.seq + 1, syncOn: deck.syncOn });
  if (!mockAnyPlaying()) {
    mockLevelLeft = 0;
    mockLevelRight = 0;
    mockLevelPhase = 0;
    if (mockTimer) clearInterval(mockTimer);
    mockTimer = null;
  }
  emitMock();
}

/** What the mock engine was last told, for tests. */
export function mockMixerState(): {
  master: DeckId;
  crossfader: number;
  filter: { a: number; b: number };
  sync: { a: boolean; b: boolean };
} {
  return {
    master: mockMixer.master,
    crossfader: mockMixer.crossfader,
    filter: { ...mockMixer.filter },
    sync: { a: mockDecks.a.syncOn, b: mockDecks.b.syncOn },
  };
}

function useMock(): boolean {
  return useMockPlayback();
}

/** Apply persisted sample rate / buffer size to the native output device. */
export async function syncPlaybackAudioConfig(): Promise<PlaybackAudioConfig | null> {
  if (!getIsTauri() || useMock()) return null;
  await setPlaybackOutputDevice(playbackSettings.outputDevice);
  const config = await invoke<PlaybackAudioConfig>('playback_configure', {
    sampleRate: playbackSettings.sampleRate,
    bufferFrames: playbackSettings.bufferFrames,
  });
  return config;
}

export async function getPlaybackAudioConfig(): Promise<PlaybackAudioConfig | null> {
  if (!getIsTauri()) return null;
  return invoke<PlaybackAudioConfig>('playback_get_config');
}

export async function listPlaybackOutputDevices(): Promise<AudioOutputDevice[]> {
  if (!getIsTauri()) return [];
  return invoke<AudioOutputDevice[]>('playback_list_output_devices');
}

export async function getPlaybackOutputDevice(): Promise<string | null> {
  if (!getIsTauri()) return null;
  return invoke<string | null>('playback_get_output_device');
}

export async function setPlaybackOutputDevice(name: string | null): Promise<void> {
  if (!getIsTauri()) return;
  await invoke('playback_set_output_device', { name });
}

export async function playbackPlay(
  path: string,
  positionMs = 0,
  durationMs?: number,
): Promise<void> {
  if (useMock()) {
    await deckPlay('a', path, positionMs, { durationMs });
    return;
  }
  await invoke('playback_play', {
    path,
    positionMs,
    durationMs: durationMs && durationMs > 0 ? durationMs : null,
  });
}

/** Pause; resolves to the position (ms) playback stopped at and will resume from. */
export async function playbackPause(): Promise<number> {
  if (useMock()) {
    return (await deckPause('a')).position_ms;
  }
  return await invoke<number>('playback_pause');
}

export async function playbackResume(): Promise<void> {
  if (useMock()) {
    mockDecks.a.seq += 1;
    mockDecks.a.playing = true;
    startMockTimer();
    emitMock();
    return;
  }
  await invoke('playback_resume');
}

/** The engine starts a paused deck here; the mock leaves it paused, `deckSeek` does not. */
export async function playbackSeek(positionMs: number): Promise<void> {
  if (useMock()) {
    await deckSetPosition('a', positionMs);
    return;
  }
  await invoke('playback_seek', { positionMs });
}

/** Update transport position without starting playback (e.g. CUE button release). */
export async function playbackSetPosition(positionMs: number): Promise<void> {
  if (useMock()) {
    await deckSetPosition('a', positionMs);
    return;
  }
  await invoke('playback_set_position', { positionMs });
}

export async function playbackStop(): Promise<void> {
  if (useMock()) {
    stopMockDeck('a');
    return;
  }
  await invoke('playback_stop');
}

/** Playback speed as a ratio of the track's own tempo (1.0 = untouched). */
export async function playbackSetTempo(ratio: number): Promise<void> {
  if (useMock()) {
    mockDecks.a.tempo = ratio;
    return;
  }
  await invoke('playback_set_tempo', { ratio });
}

/** Pitch shift in semitones, independent of tempo while key lock is on. */
export async function playbackSetKeyShift(semitones: number): Promise<void> {
  if (useMock()) return;
  await invoke('playback_set_key_shift', { semitones });
}

/** Key lock (Master Tempo): on keeps the pitch when the tempo changes. */
export async function playbackSetKeyLock(on: boolean): Promise<void> {
  if (useMock()) return;
  await invoke('playback_set_key_lock', { on });
}

/**
 * Start or restart a deck; resolves to the command's sequence number, like every transport command
 * below. Without `grid` the deck keeps its grid only for the track it already holds. `fresh`
 * resets its tempo and key shift.
 */
export async function deckPlay(
  deck: DeckId,
  path: string,
  positionMs: number,
  opts: { durationMs?: number; align?: Align; grid?: GridBeat[] | null; fresh?: boolean } = {},
): Promise<number> {
  const { durationMs, align = 'none', grid = null, fresh = false } = opts;
  if (useMock()) {
    const state = mockDecks[deck];
    if (grid) state.bpm = firstIntervalBpm(grid);
    else if (path !== state.path) state.bpm = null;
    if (fresh) state.tempo = 1;
    state.path = path;
    state.durationMs = durationMs && durationMs > 0 ? durationMs : MOCK_DEFAULT_DURATION_MS;
    state.positionMs = positionMs;
    state.playing = true;
    state.seq += 1;
    startMockTimer();
    emitMock();
    return state.seq;
  }
  return invoke<number>('deck_play', {
    deck,
    path,
    positionMs,
    // The backend takes whole milliseconds here.
    durationMs: durationMs && durationMs > 0 ? Math.round(durationMs) : null,
    align,
    grid,
    fresh,
  });
}

/** Resolves to the position the deck stopped at and will resume from. */
export async function deckPause(deck: DeckId): Promise<{ position_ms: number; seq: number }> {
  if (useMock()) {
    const state = mockDecks[deck];
    state.playing = false;
    state.seq += 1;
    emitMock();
    return { position_ms: state.positionMs, seq: state.seq };
  }
  return invoke<{ position_ms: number; seq: number }>('deck_pause', { deck });
}

/** Jumps and plays, also from pause. `deckSetPosition` moves a paused deck without starting it. */
export async function deckSeek(deck: DeckId, positionMs: number, align: Align = 'none'): Promise<number> {
  if (useMock()) {
    const state = mockDecks[deck];
    state.seq += 1;
    if (state.path !== null) {
      state.positionMs = positionMs;
      state.playing = true;
      startMockTimer();
    }
    emitMock();
    return state.seq;
  }
  return invoke<number>('deck_seek', { deck, positionMs, align });
}

export async function deckSetPosition(deck: DeckId, positionMs: number): Promise<number> {
  if (useMock()) {
    const state = mockDecks[deck];
    state.positionMs = positionMs;
    state.seq += 1;
    emitMock();
    return state.seq;
  }
  return invoke<number>('deck_set_position', { deck, positionMs });
}

/** Unloads the deck. Key lock, the sync flag and the mixer stay. */
export async function deckStop(deck: DeckId): Promise<number> {
  if (useMock()) {
    stopMockDeck(deck);
    return mockDecks[deck].seq;
  }
  return invoke<number>('deck_stop', { deck });
}

/** An empty list means the track has no grid. */
export async function deckSetGrid(deck: DeckId, beats: GridBeat[]): Promise<void> {
  if (useMock()) {
    mockDecks[deck].bpm = firstIntervalBpm(beats);
    return;
  }
  await invoke('deck_set_grid', { deck, beats });
}

/** The deck's own tempo (1.0 = untouched). A locked follower stores it and keeps following. */
export async function deckSetTempo(deck: DeckId, ratio: number): Promise<void> {
  if (useMock()) {
    mockDecks[deck].tempo = ratio;
    return;
  }
  await invoke('deck_set_tempo', { deck, ratio });
}

export async function deckSetKeyShift(deck: DeckId, semitones: number): Promise<void> {
  if (useMock()) return;
  await invoke('deck_set_key_shift', { deck, semitones });
}

export async function deckSetKeyLock(deck: DeckId, on: boolean): Promise<void> {
  if (useMock()) return;
  await invoke('deck_set_key_lock', { deck, on });
}

/** Turning it off keeps the tempo the deck is playing at. */
export async function deckSetSync(deck: DeckId, on: boolean): Promise<void> {
  if (useMock()) {
    const state = mockDecks[deck];
    if (!on) state.tempo = mockBaseRatio(deck);
    state.syncOn = on;
    return;
  }
  await invoke('deck_set_sync', { deck, on });
}

export async function mixerSetMaster(deck: DeckId): Promise<void> {
  if (useMock()) {
    mockSetMaster(deck);
    return;
  }
  await invoke('mixer_set_master', { deck });
}

/** -1 = deck A only, 0 = both full, 1 = deck B only. */
export async function mixerSetCrossfader(value: number, rampMs?: number): Promise<void> {
  if (useMock()) {
    mockMixer.crossfader = clampKnob(value);
    return;
  }
  await invoke('mixer_set_crossfader', { value, rampMs: rampMs ?? null });
}

/** Below 0 the mids go, above 0 high-pass, 0 off. */
export async function mixerSetFilter(deck: DeckId, value: number): Promise<void> {
  if (useMock()) {
    mockMixer.filter[deck] = clampKnob(value);
    return;
  }
  await invoke('mixer_set_filter', { deck, value });
}

export async function mixerSwapFilters(): Promise<void> {
  if (useMock()) {
    mockMixer.filter = { a: mockMixer.filter.b, b: mockMixer.filter.a };
    return;
  }
  await invoke('mixer_swap_filters');
}

export async function subscribePlaybackTick(
  handler: (tick: PlaybackTick) => void,
): Promise<() => void> {
  if (useMock()) {
    mockListeners.add(handler);
    return () => mockListeners.delete(handler);
  }
  const unlisten = await listen<PlaybackTick>('playback-tick', (event) => {
    handler(event.payload);
  });
  return unlisten;
}

export async function subscribePlaybackError(
  handler: (error: PlaybackErrorEvent) => void,
): Promise<() => void> {
  if (useMock()) return () => {};
  const unlisten = await listen<PlaybackErrorEvent>('playback-error', (event) => {
    handler(event.payload);
  });
  return unlisten;
}
