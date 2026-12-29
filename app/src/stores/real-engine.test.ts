/**
 * The deck stores on the real engine. It needs the Rust test binary, which plays into a fake device at real speed
 * (`pioneer-test-ui/src/app_bridge.rs`):
 *
 *   cargo test -p pioneer-test-ui --bin pioneer-test-ui --no-run     # prints the path of the binary
 *   FF_ENGINE_BIN=<that path> npx vitest run src/stores/real-engine.test.ts
 *
 * Deck A's tracks click on the left and deck B's on the right, so what is heard can be compared with what is shown.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const bridge = vi.hoisted(() => {
  (globalThis as any).window = { __TAURI_INTERNALS__: {} };
  const listeners = new Map<string, Set<(event: { payload: any }) => void>>();
  return {
    call: (async () => undefined) as (command: string, args?: any) => Promise<any>,
    listeners,
    emit: (event: string, payload: any) => listeners.get(event)?.forEach((listener) => listener({ payload })),
  };
});

vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string, args?: any) => bridge.call(command, args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, listener: (event: { payload: any }) => void) => {
    const listening = bridge.listeners.get(event) ?? new Set();
    bridge.listeners.set(event, listening.add(listener));
    return () => listening.delete(listener);
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

import type { BeatMarker } from '../lib/beatGrid.ts';
import { setPlaybackOutputDevice, type DeckId, type PlaybackTick } from '../services/playback.svelte.ts';
import { invalidateAnalysisCache } from '../services/tauri.svelte.ts';
import { payload, row } from './deck-fixtures.env.ts';
import { decks, ejectDeck, hotswapPick, loadToDeck, mixer, setCrossfader, setMaster, toggleHotswap } from './decks.svelte.ts';
import { library } from './library.svelte.ts';
import { clearPlayerTrack, loadPlayerTrack, queuePlayAfterLoad, setExpanded } from './player.svelte.ts';

import { shownApart, showWave, stubPage } from './shown-wave.svelte.ts';

const BINARY = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env.FF_ENGINE_BIN;
const { a, b } = decks;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Track {
  path: string;
  beats: BeatMarker[];
  durationMs: number;
}
interface Heard {
  a: number;
  b: number;
  offsetsMs: number[];
}

let engine: ChildProcess;
let ticks: PlaybackTick[] = [];
const tracks: Record<number, Track & { bpm: number }> = {};
const analysed = new Set<number>();

async function makeTrack(id: number, deck: DeckId, bpm: number, firstMs: number, seconds: number, isAnalysed = true) {
  tracks[id] = { ...(await bridge.call('bridge_track', { deck, bpm, firstMs, seconds })), bpm };
  if (isAnalysed) analysed.add(id);
}

function libraryRow(id: number) {
  const { path, bpm, durationMs } = tracks[id];
  const made = row(id, bpm, analysed.has(id));
  return { ...made, filePath: path, raw: { ...made.raw, source_path: path, duration_secs: durationMs / 1000 } };
}

const heard = (ms: number): Promise<Heard> => bridge.call('bridge_heard', { ms });
/** The part of the last `ms` where both decks click: how far apart they are. */
async function apartMs(ms: number) {
  const { offsetsMs } = await heard(ms);
  expect(offsetsMs.length, 'both decks click').toBeGreaterThan(1);
  return offsetsMs.map((offset) => Math.round(offset * 100) / 100);
}
const worst = (values: number[]) => Math.max(...values.map(Math.abs));

/** Reads something every 10 ms for a while. */
async function watch<T>(ms: number, read: () => T): Promise<T[]> {
  const seen: T[] = [];
  for (const until = performance.now() + ms; performance.now() < until; await wait(10)) seen.push(read());
  return seen;
}
const shown = () => `${a.shownBpm().toFixed(2)} ${b.shownBpm().toFixed(2)}`;
const distinct = <T>(values: T[]) => [...new Set(values)];

async function playOnA(id: number, atMs = 0) {
  queuePlayAfterLoad();
  await loadPlayerTrack(library.tracks.find((track) => track.id === id));
  await wait(150);
  if (atMs) await a.seekToMs(atMs);
}

describe.skipIf(!BINARY)('the deck stores on the real engine', () => {
  beforeAll(async () => {
    engine = spawn(BINARY!, ['--exact', 'playback::app_bridge::serve_the_engine_to_the_app', '--ignored', '--nocapture'], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: any) => void }>();
    let calls = 0;
    const send = (command: string, args: any = {}) =>
      new Promise((resolve, reject) => {
        waiting.set(++calls, { resolve, reject });
        engine.stdin!.write(`${JSON.stringify({ id: calls, command, args })}\n`);
      });
    bridge.call = async (command, args) => {
      if (command === 'get_analysis_data') {
        const { bpm, beats, durationMs } = tracks[args.trackId];
        if (!analysed.has(args.trackId)) throw new Error('not analysed');
        return payload(bpm, { beats, duration_ms: durationMs });
      }
      return /^(deck|mixer|bridge|playback)_/.test(command) ? send(command, args) : undefined;
    };
    await new Promise<void>((ready) => {
      createInterface({ input: engine.stdout! }).on('line', (line) => {
        const at = line.indexOf('@{');
        if (at < 0) return;
        const said = JSON.parse(line.slice(at + 1));
        if (said.ready) ready();
        else if (said.event) {
          if (said.event === 'playback-tick') ticks.push(said.payload);
          bridge.emit(said.event, said.payload);
        } else {
          const call = waiting.get(said.id)!;
          waiting.delete(said.id);
          if ('error' in said) call.reject(said.error);
          else call.resolve(said.ok);
        }
      });
    });
    await makeTrack(1, 'a', 120, 130, 90);
    await makeTrack(2, 'b', 126, 350, 90);
    await makeTrack(3, 'b', 72, 200, 90);
    await makeTrack(4, 'b', 123, 500, 60, false);
    await makeTrack(5, 'a', 122.7, 90, 90);
    await makeTrack(6, 'b', 126, 40, 12);
    await makeTrack(7, 'b', 128, 40, 20);
    tracks[7].path += '.gone';
    await makeTrack(8, 'b', 124, 350, 90);
    await makeTrack(9, 'b', 124, 40, 90);
  }, 60_000);

  afterAll(() => {
    engine?.stdin!.end();
  });

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    if (!tracks[1]) return;
    library.tracks = Object.keys(tracks).map((id) => libraryRow(Number(id))) as any;
    setExpanded(true);
    await ejectDeck('b');
    clearPlayerTrack();
    setMaster('a');
    for (const deck of [a, b]) if (!deck.state.syncOn) deck.setSync(true);
    await wait(250);
    ticks = [];
  });

  afterEach(() => vi.restoreAllMocks());

  it('one deck: the shown position runs on, holds in pause and never falls back after a jump', async () => {
    await playOnA(1);
    const running = await watch(1_000, () => a.state.progress);
    expect(running.every((at, i) => i === 0 || at >= running[i - 1])).toBe(true);
    expect((running.at(-1)! - running[0]) * 90_000).toBeGreaterThan(850);

    void a.seekToMs(40_000);
    const after = await watch(600, () => a.state.progress * 90_000);
    expect(Math.min(...after)).toBeGreaterThanOrEqual(39_999);
    expect(Math.max(...after)).toBeLessThan(40_800);

    await a.pause();
    const rest = a.state.progress;
    expect(distinct(await watch(500, () => `${a.state.playing} ${a.state.progress}`))).toEqual([`false ${rest}`]);
    await a.play();
    await wait(200);
    expect(a.state.progress).toBeGreaterThan(rest);
    expect((a.state.progress - rest) * 90_000).toBeLessThan(400);
    expect(ticks.every((tick) => !tick.decks!.b.loaded && tick.master === 'a')).toBe(true);
  });

  it('a second deck starts on the beat, at the tempo of the first, and shows the same BPM without flicker', async () => {
    await playOnA(1, 20_000);
    await loadToDeck('b', library.tracks[1], { play: true, atMs: 10_000 });
    const bpm = await watch(4_000, shown);
    expect(distinct(bpm)).toEqual(['120.00 120.00']);
    expect(b.state).toMatchObject({ playing: true, sync: 'locked' });
    expect(mixer).toMatchObject({ master: 'a', crossfader: 0 });
    expect(Math.abs(b.state.phaseErrorMs)).toBeLessThan(0.5);
    expect(worst(await apartMs(3_500))).toBeLessThan(2);
  });

  it('a tempo typed on the follower moves the pair, and nothing jumps when the lead changes or sync ends', async () => {
    await playOnA(1, 20_000);
    await loadToDeck('b', library.tracks[1], { play: true, atMs: 10_000 });
    await wait(500);
    b.setTempoPercent(-2);
    const pair = (126 * 0.98).toFixed(2);
    expect(distinct(await watch(800, shown))).toEqual([`${pair} ${pair}`]);

    setMaster('b');
    expect(distinct(await watch(800, shown))).toEqual([`${pair} ${pair}`]);
    expect([a.state.sync, b.state.sync, mixer.master]).toEqual(['locked', 'off', 'b']);

    a.setSync(false);
    expect(distinct(await watch(800, shown))).toEqual([`${pair} ${pair}`]);
    expect(a.state.sync).toBe('off');
    a.setTempoPercent(0);
    await wait(700);
    expect(shown()).toBe(`120.00 ${pair}`);

    a.setSync(true);
    await wait(2_500);
    expect(shown()).toBe(`${pair} ${pair}`);
    await wait(1_500);
    expect(worst(await apartMs(1_500))).toBeLessThan(2);
  });

  it('a grid nudge on the follower is heard by just that much', async () => {
    await playOnA(1, 20_000);
    await loadToDeck('b', library.tracks[1], { play: true, atMs: 10_000 });
    await wait(1_000);
    b.nudgeRight(20);
    await wait(3_500);
    // Its marks went 20 ms later, so its audio comes that much earlier, at the tempo of the pair.
    for (const offset of await apartMs(2_000)) expect(offset).toBeCloseTo((-20 * 126) / 120, 0);
    b.shiftByBeat(1);
    await wait(1_500);
    for (const offset of await apartMs(1_000)) expect(offset).toBeCloseTo((-20 * 126) / 120, 0);
  });

  it('hotswap lands bar on bar, also at half time, and keeps the fader and the filter', async () => {
    await playOnA(1, 20_000);
    toggleHotswap();
    await hotswapPick(library.tracks[1]);
    await wait(300);
    setCrossfader(0.4);
    b.setFilter(0.02);
    for (const id of [3, 2]) {
      await hotswapPick(library.tracks[id - 1]);
      await wait(2_600);
      expect(b.state).toMatchObject({ track: { id }, playing: true, sync: 'locked', filter: 0.02 });
      expect(mixer).toMatchObject({ hotswap: 'b', crossfader: 0.4, master: 'a' });
      expect(worst(await apartMs(2_000))).toBeLessThan(2.5);
    }
    const intoBar = (deck: typeof a, id: number) => {
      const at = deck.currentPositionMs();
      const last = tracks[id].beats.filter((beat) => beat.time_ms <= at && beat.bar_position === 1).at(-1)!;
      return ((at - last.time_ms) * tracks[id].bpm) / 60_000;
    };
    expect(Math.abs(intoBar(a, 1) - intoBar(b, 2))).toBeLessThan(0.05);
    toggleHotswap();
  });

  it('shows a hotswapped track on the grid from the first frame on, as it is heard', async () => {
    stubPage();
    const waves = { a: showWave(a), b: showWave(b) };
    await playOnA(1, 20_000);
    await wait(1_500);
    toggleHotswap();
    for (const id of [8, 2, 8, 2]) {
      await hotswapPick(library.tracks[id - 1]);
      const grids = { a: tracks[1].beats, b: tracks[id].beats };
      const shownMs = await watch(1_000, () => shownApart(waves, grids) * 500);
      expect(worst(shownMs), shownMs.map(Math.round).join(' ')).toBeLessThan(25);
      await wait(1_137);
      expect(worst(await apartMs(2_000))).toBeLessThan(2);
    }
    toggleHotswap();
    waves.a.close();
    waves.b.close();
  });

  it('starts a loaded track at its first bar on the bar of the playing deck, right at the start of the file too', async () => {
    stubPage();
    const waves = { a: showWave(a), b: showWave(b) };
    const grids = { a: tracks[1].beats, b: tracks[9].beats };
    await playOnA(1, 20_000);
    await wait(500);
    for (const earlyMs of [10, 60, 140, 600]) {
      await loadToDeck('b', library.tracks[8]);
      await wait(50);
      expect(b.currentPositionMs()).toBeCloseTo(grids.b[0].time_ms);
      const now = a.currentPositionMs();
      const bar = grids.a.find((beat) => beat.bar_position === 1 && beat.time_ms > now + 700)!;
      await wait(bar.time_ms - now - earlyMs);
      await loadToDeck('b', library.tracks[8], { play: true });
      const shownMs = await watch(1_000, () => shownApart(waves, grids) * 500);
      expect(worst(shownMs), shownMs.map(Math.round).join(' ')).toBeLessThan(25);
      await wait(1_137);
      expect(worst(await apartMs(2_000))).toBeLessThan(2);
    }
    waves.a.close();
    waves.b.close();
  });

  it('the end of the Master hands over at the tempo being played', async () => {
    await playOnA(1);
    await loadToDeck('b', library.tracks[5], { play: true, atMs: 8_000 });
    await wait(300);
    setMaster('b');
    b.setTempoPercent(0);
    await wait(4_600);
    expect(b.state).toMatchObject({ playing: false, progress: 1, track: { id: 6 } });
    expect(a.state).toMatchObject({ playing: true, sync: 'off' });
    expect(mixer.master).toBe('a');
    expect(a.shownBpm().toFixed(2)).toBe('126.00');
    expect(distinct(await watch(500, () => a.shownBpm().toFixed(2)))).toEqual(['126.00']);
  });

  it('eject lets deck A play on at its tempo and closes the fader', async () => {
    await playOnA(1, 20_000);
    await loadToDeck('b', library.tracks[1], { play: true, atMs: 10_000 });
    await wait(300);
    setMaster('b');
    b.setTempoPercent(0);
    await wait(700);
    await ejectDeck('b');
    await wait(900);
    expect(mixer).toMatchObject({ master: 'a', crossfader: -1 });
    expect(b.state).toMatchObject({ track: null, playing: false });
    expect(a.state).toMatchObject({ playing: true });
    expect(a.shownBpm().toFixed(2)).toBe('126.00');
    const now = await heard(600);
    expect(now.a).toBeGreaterThan(0.1);
    expect(now.b).toBe(0);
  });

  it('a track without analysis starts at zero and locks when its grid arrives, without a jump', async () => {
    await playOnA(1, 20_000);
    toggleHotswap();
    await hotswapPick(library.tracks[3]);
    await wait(700);
    expect(b.state).toMatchObject({ playing: true, sync: 'free', baseRatio: 1 });
    expect(b.currentPositionMs()).toBeLessThan(1_000);
    analysed.add(4);
    library.tracks = library.tracks.map((track) => (track.id === 4 ? libraryRow(4) : track)) as any;
    invalidateAnalysisCache(4);
    const before = b.currentPositionMs();
    b.refreshAnalysis();
    await wait(200);
    expect(b.currentPositionMs() - before).toBeLessThan(400);
    await wait(2_800);
    expect(b.state.sync).toBe('locked');
    expect(shown()).toBe('120.00 120.00');
    await wait(2_000);
    expect(worst(await apartMs(1_500))).toBeLessThan(2);
    toggleHotswap();
  });

  it('another output device stops both decks where they are, and they start again in sync', async () => {
    await playOnA(1, 20_000);
    await loadToDeck('b', library.tracks[1], { play: true, atMs: 10_000 });
    await wait(700);
    await setPlaybackOutputDevice(null);
    await wait(200);
    expect([a.state.playing, b.state.playing]).toEqual([false, false]);
    expect(a.currentPositionMs()).toBeGreaterThan(20_500);
    expect(b.currentPositionMs()).toBeGreaterThan(10_250);
    await a.togglePlay();
    await b.togglePlay();
    await wait(2_500);
    expect(shown()).toBe('120.00 120.00');
    expect(worst(await apartMs(2_000))).toBeLessThan(2);

    await bridge.call('bridge_lose_the_device');
    await wait(200);
    expect([a.state.playing, b.state.playing]).toEqual([false, false]);
    await a.togglePlay();
    await wait(300);
    expect(a.state).toMatchObject({ playing: true, error: null });
  });

  it('a file that is gone fails on its deck only', async () => {
    await playOnA(1, 20_000);
    await loadToDeck('b', library.tracks[6], { play: true });
    await wait(400);
    expect(b.state.playing).toBe(false);
    expect(b.state.error).toBeTruthy();
    expect(a.state).toMatchObject({ playing: true, error: null });
    expect(mixer.master).toBe('a');
  });

  it('a deck loaded beside a paused Master, or one never played, shows what it plays', async () => {
    await loadToDeck('a', library.tracks[0]);
    await loadToDeck('b', library.tracks[1]);
    await wait(200);
    expect(shown()).toBe('120.00 120.00');
    await b.play();
    const bpm = distinct(await watch(700, shown));
    expect(bpm).toEqual(['120.00 120.00']);
    await a.play();
    await wait(2_500);
    expect(worst(await apartMs(2_000))).toBeLessThan(2);
  });

  it('BPMs that are not whole numbers show alike too', async () => {
    await playOnA(5, 20_000);
    await loadToDeck('b', library.tracks[1], { play: true, atMs: 10_000 });
    expect(distinct(await watch(3_000, shown))).toEqual(['122.70 122.70']);
  });
}, 60_000);
