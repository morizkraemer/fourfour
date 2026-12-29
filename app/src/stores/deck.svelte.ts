/**
 * deck.svelte.ts - One deck of the player: its track, transport, CUE button, tempo, filter and beat-grid edits.
 * `decks.svelte.ts` makes the two decks and holds the rules between them.
 */

import { getAnalysisData, peekAnalysisData, setBeatGrid } from '../services/tauri.svelte.ts';
import {
  deckPause,
  deckPlay,
  deckSeek,
  deckSetGrid,
  deckSetPosition,
  deckSetSync,
  deckStop,
  mixerSetFilter,
  type Align,
  type SyncState,
} from '../services/playback.svelte.ts';
import { commandErrorKind, commandErrorPath, type ErrorKind } from '../services/command-error.ts';
import { library, libraryTrackById, requestBackgroundAnalysis } from './library.svelte.ts';
import { cuesOf, flushCueEdits, loadCuesFromPayload, onCueSaveError } from './cues.svelte.ts';
import { fileStateOf, noteBlockedLoad } from './file-status.svelte.ts';
import { quantize, quantizeMs } from './quantize.svelte.ts';
import { deckTempo, forgetReportedSync, reportSync, reportedSync } from './tempo.svelte.ts';
import {
  crossfaderLock,
  deckById,
  decksHolding,
  mixer,
  otherDeckId,
  registerDeck,
  type Deck,
  type DeckId,
  type DeckLoadOptions,
  type DeckReport,
  type DeckState,
} from './deck-registry.svelte.ts';
import { glideCrossfader, setMaster } from './mixer.svelte.ts';
import { ensureTransport } from './transport.svelte.ts';
import {
  applyAnalysisToTrack,
  beatsFromAnalysis,
  buildBaseTrack,
  gridIsSettled,
  normalizeTrackInput,
  synthesizeBeats,
  type BackendTrackInfo,
  type PlayerTrack,
} from './player-track.ts';
import { afterNextPaint, cachedZoomDetail, loadZoomDetail } from './zoom-detail.ts';
import { PlayheadClock } from '../../../prototyping/viewport/design-system/playhead-clock.js';
import { tick } from 'svelte';
import { shownStartMs } from '../lib/alignedStart.ts';
import { createCommandSequence } from '../lib/commandSequence.ts';
import { followRatio } from '../lib/followTempo.ts';
import type { Persister } from '../lib/persister.ts';
import { clampPercent, percentFromRatio, ratioFromPercent } from '../lib/tempo.ts';
import { savedCuePointMs } from '../lib/cues.ts';
import { firstBarMs } from '../lib/firstBar.ts';
import { isUnplayable } from '../lib/fileHealth.ts';
import { failureText, playbackFailureText } from '../lib/userErrors.ts';
import {
  cuePress,
  cueRelease,
  cueTap,
  initialCueButton,
  playWhileCueHeld,
  type CueButtonState,
  type CueCommand,
  type CueTransport,
} from '../lib/cueButton.ts';
import {
  BEAT_NUDGE_MS,
  beatIntervalMs,
  createGridPersister,
  shiftBeats,
  shiftBeatsByBeat,
  shiftToPlaceDownbeatAt,
  shiftedAnchorMs,
  type BeatMarker,
  type EditedGrid,
} from '../lib/beatGrid.ts';

// The engine keeps reporting the old position for a few frames while a seek lands. Ticks that carry a command number
// say so themselves; for ticks without one, the playhead holds the target until a report arrives near it or this long.
const SEEK_SETTLE_MS = 350;
const SEEK_TIMEOUT_MS = 800;

let loads = 0;

/** Counts every load and eject on either deck, so something waiting can tell that it was overtaken. */
export const loadCount = (): number => loads;

function showSaveError(message: string) {
  const deck = deckById(mixer.master);
  if (deck) deck.state.error = message;
  library.statusMessage = message;
}

onCueSaveError(showSaveError);

const gridPersister = createGridPersister<EditedGrid>(setBeatGrid, (err) => {
  console.error('saving the beat grid failed:', err);
  showSaveError(failureText("Couldn't save the beat grid.", err));
});

/** Write a pending grid edit now (before another track loads). */
export const flushBeatGridEdits = (): Promise<void> => gridPersister.flush();

export const dropBeatGridEdits = (trackId: number) => gridPersister.drop(trackId);

type EditSaver = Pick<Persister<unknown>, 'flush' | 'isUnsaved'>;
const gridSavers: EditSaver[] = [gridPersister];

/** Another store saves edits that change a track's grid (its BPM): they are written whenever the grid edits are. */
export const alsoSavesGrids = (saver: EditSaver) => gridSavers.push(saver);

/** Write every waiting edit of a grid, a BPM or cues now. */
export async function flushTrackEdits(): Promise<void> {
  await Promise.all([...gridSavers.map((saver) => saver.flush()), flushCueEdits()]);
}

/** Whether the stored grid of a track misses edits; an analysis read now would miss them too. */
export const gridUnsaved = (trackId: number): boolean => gridSavers.some((saver) => saver.isUnsaved(trackId));

/**
 * Show the stored grid of a loaded track (after its grid was re-spaced in the library). With `unlessChangedFrom`, a
 * grid edited since that one was shown is kept: it is newer than what was stored.
 */
export async function refreshLoadedBeatGrid(trackId: number, unlessChangedFrom?: BeatMarker[]): Promise<void> {
  const fresh = await getAnalysisData(trackId, true);
  if (!fresh || !gridIsSettled(fresh)) return;
  const holding = decksHolding(trackId);
  const beats = fresh.beats?.length
    ? beatsFromAnalysis(fresh)
    : synthesizeBeats(Number(fresh.bpm) || 0, holding[0]?.state.track?.durationMs ?? 0);
  for (const { state } of holding) {
    if (!state.track || (unlessChangedFrom && state.track.beats !== unlessChangedFrom)) continue;
    state.track = { ...state.track, beats, gridAnchorMs: fresh.grid_anchor_ms ?? null };
  }
}

/** Whether a track has its analysis; `otherwise` for one the library does not know. */
function isAnalyzed(trackId: number, otherwise: boolean): boolean {
  const row = libraryTrackById(trackId);
  return row ? row.analyzed && !row.analysisPending : otherwise;
}

const saysAnalyzed = (info: BackendTrackInfo) => (info.has_analysis ?? info.tempo > 0) && !info.analysis_pending;

/** The analysis of a track about to load: at once when cached, null when it has none yet. */
export async function analysisForLoad(info: BackendTrackInfo): Promise<any | null> {
  if (gridUnsaved(info.id)) await flushTrackEdits();
  const cached = peekAnalysisData(info.id);
  if (cached) return cached;
  if (!isAnalyzed(info.id, saysAnalyzed(info))) return null;
  try {
    return (await getAnalysisData(info.id)) ?? null;
  } catch (err) {
    console.warn(`analysis for track ${info.id} unavailable:`, err);
    return null;
  }
}

/** The track as deck `id` shows it. When the other deck holds it too, that grid counts: it may have edits not saved yet. */
export function trackForDeck(id: DeckId, info: BackendTrackInfo, analysis: any | null): PlayerTrack {
  const base = buildBaseTrack(info);
  const track = analysis ? applyAnalysisToTrack(base, analysis) : base;
  const shown = deckById(otherDeckId(id))?.state.track;
  return shown?.id === track.id && shown.beats.length ? withGridOf(shown, track) : track;
}

const withGridOf = (source: PlayerTrack, track: PlayerTrack): PlayerTrack => ({
  ...track,
  beats: source.beats,
  gridAnchorMs: source.gridAnchorMs,
  bpm: source.bpm,
});

export function createDeck(id: DeckId): Deck {
  const tempo = deckTempo(id);
  const clock = new PlayheadClock();
  const sequence = createCommandSequence();

  let loaded = $state.raw<PlayerTrack | null>(null);
  let syncOn = $state(true);
  let filter = $state(0);
  let loadGeneration = 0;
  let newestCommand = 0;
  /** The grid the engine plays by; during a re-analysis that is still the old one. */
  let engineBeats: BeatMarker[] = [];
  /** The shown grid while an analysis has not settled it yet; it stays away from the engine. */
  let unsettledBeats: BeatMarker[] | null = null;
  /** Counts changes of the grid or BPM that did not come from reading an analysis here. */
  let gridEdits = 0;
  let multiplier: number | null = null;
  let cueButton = initialCueButton();
  let cueButtonTrackId: number | null = null;
  /** Loaded without a finished grid and not used since: once that is there the playhead goes to its first bar. */
  let waitsForFirstBar = false;
  let clockSeq: number | undefined;
  /**
   * Where a paused playhead rests. A seek between two milliseconds may be reported back rounded; while paused at the
   * point the user picked, that point stays the playhead (and what grid Set uses). Playing, or any other position,
   * ends it.
   */
  let exactRestMs: number | null = null;
  let pausePending = false;
  let seekTargetMs: number | null = null;
  let seekTargetAt = 0;

  const other = () => deckById(otherDeckId(id));

  const firstBar = ({ bandsOverview, bands, beats, durationMs }: PlayerTrack): number | null =>
    firstBarMs({ bands: bands ?? bandsOverview, beats, durationMs });

  const automaticCue = (ms = 0): CueButtonState => ({ ...initialCueButton(ms), automatic: true });

  const gridBpm = (track: PlayerTrack | null | undefined): number | null => {
    const interval = beatIntervalMs(track?.beats ?? []);
    return interval && interval > 0 ? 60_000 / interval : null;
  };

  /** Sync as the engine will report it, for the time before its next tick (none come while nothing plays). */
  function expectedSync(): { sync: SyncState; baseRatio: number } {
    const ownRatio = ratioFromPercent(tempo.state.percent);
    if (!syncOn || mixer.master === id) return { sync: 'off', baseRatio: ownRatio };
    const master = other();
    const [masterBpm, ownBpm] = [gridBpm(master?.state.track), gridBpm(loaded)];
    if (!master || masterBpm === null || ownBpm === null) {
      multiplier = null;
      return { sync: 'free', baseRatio: ownRatio };
    }
    const follow = followRatio(masterBpm, ratioFromPercent(master.state.tempo.percent), ownBpm, multiplier);
    multiplier = follow.multiplier;
    return { sync: 'locked', baseRatio: follow.ratio };
  }

  /** Whether sync applies at all is decided here; a tick on its way may not know yet. */
  function currentSync() {
    const expected = expectedSync();
    const report = reportedSync(id);
    if (!report || (expected.sync === 'off') !== (report.sync === 'off')) return expected;
    return report;
  }

  const state: DeckState = $state({
    id,
    playing: false,
    progress: 0,
    loading: false,
    zoomDetailLoadingId: null,
    error: null,
    gridOpen: false,
    trackBpmMode: false,
    trackKeyMode: false,
    get track() {
      return loaded;
    },
    set track(next: PlayerTrack | null) {
      if (next?.beats !== loaded?.beats || next?.bpm !== loaded?.bpm) gridEdits += 1;
      show(next);
    },
    get sync() {
      return currentSync().sync;
    },
    get syncOn() {
      return syncOn;
    },
    get baseRatio() {
      return currentSync().baseRatio;
    },
    get liveRatio() {
      return tempo.state.liveRatio;
    },
    get phaseErrorMs() {
      return reportedSync(id)?.phaseErrorMs ?? 0;
    },
    get filter() {
      return filter;
    },
    get tempo() {
      return tempo.state;
    },
  });

  /** Shows `next` in place of the loaded track; a changed grid goes to the engine unless it is only half analysed. */
  function show(next: PlayerTrack | null, gridSettled = next?.beats !== unsettledBeats) {
    loaded = next;
    unsettledBeats = next && !gridSettled ? next.beats : null;
    if (!next || !gridSettled || next.beats === engineBeats) return;
    engineBeats = next.beats;
    forgetReportedSync();
    sendGrid();
    cueUpFirstBar();
  }

  /** An automatic cue point follows the first bar of the grid; a deck still waiting for that bar goes there, once. */
  function cueUpFirstBar() {
    const barMs = loaded && firstBar(loaded);
    if (barMs === null) return;
    if (cueButton.automatic) cueButton = { ...cueButton, cuePointMs: barMs };
    if (waitsForFirstBar && !state.playing) placePlayhead(barMs);
    waitsForFirstBar = false;
  }

  /** Also for a track that has not played yet: the other deck may follow it already. */
  function sendGrid() {
    deckSetGrid(id, engineBeats).catch((err) => console.error('sending the beat grid failed:', err));
  }

  function showAnalysis(base: PlayerTrack, analysis: any, onLoad: boolean) {
    const track = applyAnalysisToTrack(base, analysis);
    show(onLoad && base.beats.length ? withGridOf(base, track) : track, gridIsSettled(analysis));
    takeCues(base.id, analysis);
  }

  function takeCues(trackId: number, analysis: any) {
    loadCuesFromPayload(trackId, analysis.cue_points);
    if (cueButtonTrackId === trackId) return;
    cueButtonTrackId = trackId;
    const savedMs = savedCuePointMs(cuesOf(trackId));
    if (savedMs !== null && cueButton.automatic) cueButton = initialCueButton(savedMs);
  }

  // ── Transport ────────────────────────────────────────────────────────────

  /**
   * Sends one transport command. From here on ticks from before it are ignored; the answer is null when a later command
   * was given meanwhile, which then owns the deck's state.
   */
  async function send<T>(request: () => Promise<T>, seqOf: (answer: T) => number): Promise<T | null> {
    const command = ++newestCommand;
    pausePending = false;
    seekTargetMs = null;
    exactRestMs = null;
    sequence.sent();
    try {
      const answer = await request();
      sequence.answered(seqOf(answer));
      return command === newestCommand ? answer : null;
    } catch (err) {
      sequence.failed();
      if (command === newestCommand) throw err;
      console.warn('an overtaken playback command failed:', err);
      return null;
    }
  }

  const itself = (seq: number) => seq;

  function reportFailure(err: unknown) {
    fail(String(err), commandErrorPath(err), commandErrorKind(err));
  }

  function fail(message: string, path?: string | null, kind?: ErrorKind | null) {
    console.error('playback error:', message);
    const text = playbackFailureText(message, path ?? loaded?.sourcePath, kind);
    state.error = text;
    library.statusMessage = text;
    state.playing = false;
    pausePending = false;
    seekTargetMs = null;
  }

  function placePlayhead(ms: number) {
    const durationMs = loaded?.durationMs ?? 0;
    state.progress = durationMs > 0 ? Math.max(0, Math.min(1, ms / durationMs)) : 0;
    clock.stop(ms);
  }

  /** In step with the other deck when that one plays and sync is on, whichever of the two follows. */
  function startAlign(): Align {
    const follower = mixer.master === id ? other() : deckById(id);
    return other()?.state.playing && follower?.state.syncOn ? 'beat' : 'none';
  }

  /** A track that starts at its first bar goes bar on bar with a deck that plays, with quantize or sync on. */
  const firstBarAlign = (): Align => (other()?.state.playing && (quantize.on || startAlign() !== 'none') ? 'bar' : 'none');

  /** Where a start from `ms` is shown right away: already in step with the deck it is lined up with. */
  function shownStart(ms: number, align: Align): number {
    const running = other();
    const { track: runningTrack, playing, baseRatio } = running?.state ?? {};
    const ratio = state.baseRatio;
    return shownStartMs({
      ms,
      align,
      beats: engineBeats,
      ratio,
      stretched: tempo.state.keyShift !== 0 || (tempo.state.keyLock && Math.abs(ratio - 1) > 1e-4),
      running: running && runningTrack && playing
        ? { beats: runningTrack.beats, positionMs: running.currentPositionMs(), ratio: baseRatio ?? 1 }
        : null,
    });
  }

  /**
   * False when the engine refused. The grid goes along on every start: the engine loses it with its track, e.g. when
   * the output device changes.
   */
  async function startAt(ms: number, opts: { align?: Align; fresh?: boolean } = {}): Promise<boolean> {
    const generation = loadGeneration;
    await ensureTransport();
    const track = loaded;
    if (!track || generation !== loadGeneration) return true;
    const { align = startAlign(), fresh = false } = opts;
    waitsForFirstBar = false;
    state.error = null;
    placePlayhead(shownStart(ms, align));
    if (align !== 'none' && !state.playing) {
      // The waves show a playhead that is placed at rest as it is, but ease one that moves while it plays.
      await tick();
      if (generation !== loadGeneration) return true;
    }
    state.playing = true;
    try {
      await send(
        () => deckPlay(id, track.sourcePath, ms, { durationMs: track.durationMs, align, grid: engineBeats, fresh }),
        itself,
      );
      return true;
    } catch (err) {
      if (generation === loadGeneration) placePlayhead(ms);
      reportFailure(err);
      return false;
    }
  }

  async function stopEngine() {
    try {
      await send(() => deckStop(id), itself);
    } catch (err) {
      console.error('playback stop failed:', err);
    }
  }

  /** False when another command took over before the deck stood still. */
  async function halt(): Promise<boolean> {
    if (!state.playing && !pausePending) return true;
    const generation = loadGeneration;
    let overtaken = false;
    try {
      const pausing = send(() => deckPause(id), (answer) => answer.seq);
      pausePending = true;
      const stopped = await pausing;
      overtaken = stopped === null;
      // The playhead, Set and the next play all use exactly the position the engine stopped at.
      if (stopped && loaded?.durationMs && Number.isFinite(stopped.position_ms)) placePlayhead(stopped.position_ms);
    } catch (err) {
      console.error('playback pause failed:', err);
    }
    if (overtaken || generation !== loadGeneration) return false;
    state.playing = false;
    pausePending = false;
    return true;
  }

  async function pause() {
    await halt();
  }

  async function moveTo(ms: number) {
    try {
      await send(() => deckSetPosition(id, ms), itself);
    } catch (err) {
      console.error('moving the playhead failed:', err);
    }
  }

  const playheadMs = () => Math.round(state.progress * (loaded?.durationMs ?? 0));

  async function play() {
    if (loaded) await startAt(playheadMs());
  }

  async function togglePlay() {
    if (!loaded) return;
    if (cueButton.previewing && state.playing) {
      cueButton = playWhileCueHeld(cueButton);
      return;
    }
    if (state.playing || pausePending) await pause();
    else await play();
  }

  async function playFromStart() {
    if (!loaded) return;
    prioritizeIfUnanalyzed(loaded.id, loaded.bpm !== '—');
    await startAt(0);
  }

  /** Where the playhead is right now: while playing, the transport clock (reports only arrive every 50 ms). */
  function currentPositionMs(): number {
    if (!loaded) return 0;
    return state.playing ? clock.positionAt(performance.now()) : state.progress * loaded.durationMs;
  }

  async function seekToProgress(target: number) {
    if (!loaded) return;
    const exactMs = Math.max(0, Math.min(1, target)) * loaded.durationMs;
    const ms = Math.round(exactMs);
    waitsForFirstBar = false;
    placePlayhead(exactMs);
    if (!state.playing) {
      const generation = loadGeneration;
      await ensureTransport();
      if (generation !== loadGeneration) return;
      const moving = moveTo(ms);
      exactRestMs = exactMs;
      await moving;
      return;
    }
    try {
      const seeking = send(() => deckSeek(id, ms, startAlign()), itself);
      seekTargetMs = ms;
      seekTargetAt = performance.now();
      await seeking;
    } catch (err) {
      reportFailure(err);
    }
  }

  async function seekToMs(ms: number) {
    if (loaded?.durationMs) await seekToProgress(ms / loaded.durationMs);
  }

  /** Jump to `ms` and play: a seek while playing, one play command from `ms` while paused. */
  async function seekToMsAndPlay(ms: number) {
    if (!loaded?.durationMs) return;
    if (state.playing) await seekToMs(ms);
    else await startAt(ms);
  }

  // ── CUE button ───────────────────────────────────────────────────────────

  function cueTransport(): CueTransport {
    const positionMs = currentPositionMs();
    return { playing: state.playing, positionMs: state.playing ? positionMs : quantizeMs(loaded?.beats ?? [], positionMs) };
  }

  async function runCueCommand(command: CueCommand) {
    if (command.kind === 'none') return;
    if (command.kind === 'play-from') {
      if (!(await startAt(command.ms))) cueButton = { ...cueButton, previewing: false };
      return;
    }
    if (!(await halt())) return;
    placePlayhead(command.ms);
    await moveTo(command.ms);
  }

  /** CUE pressed (CDJ): playing returns to the cue point and pauses; paused sets the cue point here and plays while held. */
  async function cueDown() {
    if (!loaded) return;
    waitsForFirstBar = false;
    const step = cuePress(cueButton, cueTransport());
    cueButton = step.state;
    await runCueCommand(step.command);
  }

  /** CUE released: a preview goes back to the cue point and pauses. */
  async function cueUp() {
    if (!loaded) return;
    const step = cueRelease(cueButton);
    cueButton = step.state;
    await runCueCommand(step.command);
  }

  /** CUE as a single key press (a key has no hold): playing returns to the cue point, paused sets it at the playhead. */
  async function cueTapPress() {
    if (!loaded) return;
    waitsForFirstBar = false;
    const step = cueTap(cueButton, cueTransport());
    cueButton = step.state;
    await runCueCommand(step.command);
  }

  // ── What the engine reports ──────────────────────────────────────────────

  function restingAt(playing: boolean, reportedMs: number): number {
    if (!playing && exactRestMs !== null && Math.abs(reportedMs - exactRestMs) <= 0.5) return exactRestMs;
    exactRestMs = null;
    return reportedMs;
  }

  /** For ticks without a command number: true while they still show the position from before a seek. */
  function seekUnsettled(report: DeckReport): boolean {
    if (report.seq !== undefined || seekTargetMs === null) return false;
    const landed = Math.abs(report.position_ms - seekTargetMs) < SEEK_SETTLE_MS;
    if (!landed && performance.now() - seekTargetAt <= SEEK_TIMEOUT_MS) return true;
    seekTargetMs = null;
    return false;
  }

  function accepts(report: DeckReport): boolean {
    return report.seq === undefined ? !pausePending : sequence.accepts(report.seq);
  }

  function receive(report: DeckReport) {
    if (!accepts(report)) return;
    if (report.seq !== undefined) sequence.seen(report.seq);
    if (!loaded) return;
    if (report.loaded === false) {
      // The engine let go of the track (another output device) or never had it: the playhead here stays.
      if (state.playing) placePlayhead(currentPositionMs());
      state.playing = false;
      return;
    }
    const durationMs = report.duration_ms || loaded.durationMs;
    if (durationMs > 0 && !seekUnsettled(report)) showPosition(report, durationMs);
    if (report.base_ratio !== undefined) {
      reportSync(id, { sync: report.sync ?? 'off', baseRatio: report.base_ratio, phaseErrorMs: report.phase_error_ms ?? 0 });
    }
    state.playing = report.playing;
  }

  function showPosition(report: DeckReport, durationMs: number) {
    const positionMs = restingAt(report.playing, report.position_ms);
    state.progress = Math.max(0, Math.min(1, positionMs / durationMs));
    tempo.state.liveRatio = report.tempo_ratio ?? 1;
    // The first report after a command is where the deck is now, however near the old place: no smoothing across it.
    if (!report.playing || report.seq !== clockSeq) clock.stop(positionMs);
    clockSeq = report.seq;
    if (report.playing) clock.report(positionMs, performance.now(), tempo.state.liveRatio);
  }

  // ── Loading ──────────────────────────────────────────────────────────────

  function prioritizeIfUnanalyzed(trackId: number, otherwise: boolean) {
    if (!isAnalyzed(trackId, otherwise)) requestBackgroundAnalysis(trackId);
  }

  /** The zoom series is requested once the overview has painted, so its (large) answer does not queue ahead of the strip. */
  function loadZoomDetailAfterPaint(trackId: number, generation: number) {
    const cached = cachedZoomDetail(trackId) !== null;
    state.zoomDetailLoadingId = cached ? null : trackId;
    if (cached) return;
    afterNextPaint(() => {
      if (generation === loadGeneration) void loadZoomDetail(trackId);
    });
  }

  /** The stored analysis; read again when the grid was edited meanwhile, so an edit is not replaced by what was before it. */
  async function readAnalysis(trackId: number, generation: number): Promise<any> {
    for (;;) {
      const before = gridEdits;
      const analysis = await getAnalysisData(trackId);
      if (before === gridEdits || generation !== loadGeneration) return analysis;
      if (gridUnsaved(trackId)) await flushTrackEdits();
    }
  }

  async function enrich(generation: number, base: PlayerTrack, onLoad: boolean) {
    try {
      const analysis = await readAnalysis(base.id, generation);
      if (generation !== loadGeneration || loaded?.id !== base.id) return;
      showAnalysis(loaded, analysis, onLoad);
      performance.mark('ff:player-ready');
    } catch (err) {
      if (generation !== loadGeneration) return;
      console.warn(`player analysis for track ${base.id} unavailable:`, err);
    } finally {
      if (generation === loadGeneration) state.loading = false;
    }
  }

  function endTrackModes() {
    state.trackBpmMode = false;
    state.trackKeyMode = false;
  }

  function clear() {
    loadGeneration += 1;
    loads += 1;
    cueButton = automaticCue();
    cueButtonTrackId = null;
    waitsForFirstBar = false;
    engineBeats = [];
    multiplier = null;
    forgetReportedSync();
    show(null);
    endTrackModes();
    Object.assign(state, { playing: false, progress: 0, loading: false, zoomDetailLoadingId: null, error: null, gridOpen: false });
  }

  async function load(input: unknown, opts: DeckLoadOptions = {}) {
    const { play: startsPlaying = false, keepMixer = false } = opts;
    const requested = input as { id?: number; raw?: { id?: number } } | null;
    const requestedId = requested?.raw?.id ?? requested?.id;
    if (requestedId != null && isUnplayable(fileStateOf(requestedId))) {
      noteBlockedLoad(requestedId);
      return;
    }
    const generation = ++loadGeneration;
    loads += 1;
    const editsStored = flushTrackEdits();

    const info = normalizeTrackInput(input);
    if (!info) {
      await eject();
      return;
    }
    if (gridUnsaved(info.id)) {
      await editsStored;
      if (generation !== loadGeneration) return;
    }

    let analysis = peekAnalysisData(info.id) ?? null;
    if (startsPlaying && !analysis && (opts.atMs === undefined || (opts.align ?? startAlign()) !== 'none')) {
      // The first bar and an aligned start need the grid. Until it is read the deck goes on with what it has.
      analysis = await analysisForLoad(info);
      if (generation !== loadGeneration) return;
    }

    if (!loaded) takeEmptyDeck();
    // Stopping this deck hands Master to one that plays; doing it first latches the tempo that one has now.
    else if (!startsPlaying && other()?.state.playing) setMaster(otherDeckId(id));
    const track = trackForDeck(id, info, analysis);
    const barMs = firstBar(track);
    const atMs = opts.atMs ?? barMs ?? 0;
    const align = opts.align ?? (opts.atMs === undefined && barMs !== null ? firstBarAlign() : startAlign());
    waitsForFirstBar = opts.atMs === undefined && (barMs === null || (!!analysis && !gridIsSettled(analysis)));
    cueButton = automaticCue(barMs ?? 0);
    cueButtonTrackId = null;
    multiplier = null;
    engineBeats = track.beats;
    unsettledBeats = null;
    loaded = track;
    if (analysis) takeCues(track.id, analysis);
    if (!keepMixer) {
      tempo.forgetTrack();
      if (filter !== 0) setFilter(0);
    }
    forgetReportedSync();
    state.error = null;
    state.playing = false;
    state.loading = !analysis;
    placePlayhead(startsPlaying ? shownStart(atMs, align) : atMs);
    loadZoomDetailAfterPaint(track.id, generation);
    if (analysis) performance.mark('ff:player-ready');

    if (startsPlaying) void startAt(atMs, { align, fresh: !keepMixer });
    else {
      void stopEngine();
      if (engineBeats.length) sendGrid();
    }
    prioritizeIfUnanalyzed(track.id, saysAnalyzed(info));
    if (!analysis) void enrich(generation, track, true);
  }

  /** A deck that was empty may be silenced by the crossfader's lock, and one that is alone leads. */
  function takeEmptyDeck() {
    if (crossfaderLock() === (id === 'a' ? 1 : -1)) glideCrossfader(0);
    if (!other()?.state.track) setMaster(id);
  }

  async function eject() {
    if (mixer.master === id && other()?.state.track) setMaster(otherDeckId(id));
    void flushTrackEdits();
    clear();
    tempo.forgetTrack();
    const stopped = stopEngine();
    if (filter !== 0) setFilter(0);
    glideCrossfader(crossfaderLock() ?? mixer.crossfader);
    if (mixer.master === 'b' && !deckById('b')?.state.track) setMaster('a');
    await stopped;
  }

  function refreshAnalysis() {
    if (!loaded) return;
    state.loading = true;
    void enrich(loadGeneration, loaded, false);
  }

  // ── Tempo, sync, filter ──────────────────────────────────────────────────

  function latchTempo(ratio: number, tellEngine: boolean) {
    if (tellEngine) tempo.setPercent((ratio - 1) * 100);
    else tempo.state.percent = (ratio - 1) * 100;
  }

  /** On a locked follower this is the shared tempo: the Master moves by the same factor, so the pair stays locked. */
  function setTempoPercent(percent: number) {
    const master = other();
    if (state.sync !== 'locked' || !master) {
      tempo.setPercent(percent);
      return;
    }
    const scale = ratioFromPercent(clampPercent(percent)) / state.baseRatio;
    deckTempo(master.state.id).setPercent(percentFromRatio(ratioFromPercent(master.state.tempo.percent) * scale));
  }

  function setSync(on: boolean) {
    if (!on && state.sync === 'locked') latchTempo(state.baseRatio, true);
    syncOn = on;
    forgetReportedSync();
    deckSetSync(id, on).catch((err) => console.error('switching sync failed:', err));
  }

  function setFilter(value: number) {
    filter = Math.max(-1, Math.min(1, value));
    mixerSetFilter(id, filter).catch((err) => console.error('setting the filter failed:', err));
  }

  // ── Beat-grid editing ────────────────────────────────────────────────────
  // An edit replaces the beats (the loaded track is a raw object, so the change only reaches the waveform as a new
  // object) on every deck that holds the track, and schedules saving the grid.

  function editGrid(edit: (track: PlayerTrack) => EditedGrid | null) {
    if (!loaded) return;
    const grid = edit(loaded);
    if (!grid) return;
    for (const { state: holder } of decksHolding(loaded.id)) {
      if (holder.track) holder.track = { ...holder.track, beats: grid.beats, gridAnchorMs: grid.anchorMs };
    }
    gridPersister.schedule(loaded.id, grid);
  }

  /** Shift every beat marker by deltaMs (negative = earlier/left). */
  function shift(deltaMs: number) {
    editGrid(({ beats, gridAnchorMs }) =>
      beats.length && deltaMs
        ? { beats: shiftBeats(beats, deltaMs), anchorMs: shiftedAnchorMs(beats, gridAnchorMs, deltaMs) }
        : null,
    );
  }

  function shiftByBeat(direction: 1 | -1) {
    editGrid(({ beats, gridAnchorMs }) =>
      beats.length < 2
        ? null
        : {
            beats: shiftBeatsByBeat(beats, direction),
            anchorMs: shiftedAnchorMs(beats, gridAnchorMs, direction * (beatIntervalMs(beats) ?? 0)),
          },
    );
  }

  /** Snap the grid so the nearest downbeat lands on the current playhead. */
  function setDownbeatAtPlayhead() {
    editGrid(({ beats, gridAnchorMs, durationMs }) => {
      if (!durationMs) return null;
      const position = currentPositionMs();
      const delta = shiftToPlaceDownbeatAt(beats, position);
      if (!delta) return null;
      const placedDownbeat = beats.some((beat) => beat.bar_position === 1);
      return {
        beats: shiftBeats(beats, delta),
        anchorMs: placedDownbeat ? position : shiftedAnchorMs(beats, gridAnchorMs, delta),
      };
    });
  }

  const deck: Deck = {
    state,
    load,
    eject,
    togglePlay,
    play,
    playFromStart,
    pause,
    cueDown,
    cueUp,
    cueTap: cueTapPress,
    seekToProgress,
    seekToMs,
    seekToMsAndPlay,
    currentPositionMs,
    shownBpm: () => (loaded ? Number(loaded.bpm) * state.baseRatio : NaN),
    setTempoPercent,
    setKeyShift: tempo.setKeyShift,
    setKeyLock: tempo.setKeyLock,
    setSync,
    setFilter,
    shift,
    nudgeLeft: (ms = BEAT_NUDGE_MS) => shift(-ms),
    nudgeRight: (ms = BEAT_NUDGE_MS) => shift(ms),
    shiftByBeat,
    setDownbeatAtPlayhead,
    flushEdits: flushTrackEdits,
    latchTempo,
    showFilter: (value) => (filter = value),
    refreshAnalysis,
    accepts,
    receive,
    fail,
  };
  registerDeck(deck);
  return deck;
}
