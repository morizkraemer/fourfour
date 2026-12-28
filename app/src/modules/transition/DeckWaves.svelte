<!--
  DeckWaves.svelte - The waves of one deck: tool row, the whole track, and the running zoom lane with the playhead in its
  centre. Deck B is mirrored, so the two lanes touch. Both lanes show the same span of wall-clock time (`visibleMs`) at
  their deck's tempo, so they scroll at one speed and locked beats line up. An empty deck's lane continues the other
  deck's grid.
-->
<script lang="ts">
  import { WaveformView } from '$ds';
  import DeckTools from './DeckTools.svelte';
  import DeckGridTools from './DeckGridTools.svelte';
  import { decks, type Deck } from '../../stores/decks.svelte.ts';
  import { cuesOf } from '../../stores/cues.svelte.ts';
  import { moveHotCue } from '../../stores/cue-actions.ts';
  import { isTrackAnalyzing } from '../../stores/library.svelte.ts';
  import { progressiveDetail } from '../../stores/progressive-detail.svelte.ts';
  import { quantize } from '../../stores/quantize.svelte.ts';
  import { waveSliderProps } from '../../stores/wave-seek.ts';
  import { loadZoomDetail } from '../../stores/zoom-detail.ts';
  import { cueMarkers } from '../../lib/cues.ts';
  import { gridNudgeMs } from '../../lib/beatGrid.ts';
  import { nearestGridStepMs } from '../../lib/quantize.ts';
  import { getWaveformWindow } from '../../services/tauri.svelte.ts';
  import { windowFromBytes } from '../../services/waveform-bands.ts';

  let { deck, visibleMs, onVisibleMsChange }: { deck: Deck; visibleMs: number; onVisibleMsChange: (ms: number) => void } = $props();

  let id = $derived(deck.state.id);
  let other = $derived(id === 'a' ? decks.b : decks.a);
  let track = $derived(deck.state.track);
  let lane: ReturnType<typeof WaveformView> | undefined = $state();

  export const zoomIn = () => lane?.zoomIn();
  export const zoomOut = () => lane?.zoomOut();
  export const resetZoom = () => lane?.resetZoom();

  /** Whose time the lane runs on. */
  let source = $derived(track ? deck : other);
  let durationMs = $derived(source.state.track?.durationMs ?? 0);
  let beats = $derived(source.state.track?.beats ?? []);
  let rate = $derived(source.state.baseRatio);
  let progress = $derived(source.state.progress);

  let trackId = $derived(track?.id ?? null);
  let analyzing = $derived(trackId !== null && isTrackAnalyzing(trackId));
  let emptyLabel = $derived(!track || (deck.state.loading && !analyzing) ? null : analyzing ? 'Analyzing' : 'Not analysed yet');
  let markers = $derived(cueMarkers(cuesOf(trackId), track?.durationMs ?? 0));
  let cueSnap = $derived(quantize.on ? (ms: number) => nearestGridStepMs(track?.beats ?? [], ms, quantize.division) : null);
  let windowTrackId = $derived(track?.bandsZoom ? track.id : null);
  let windowSource = $derived.by(() => {
    const from = windowTrackId;
    if (from === null) return null;
    return async (startMs: number, endMs: number, columns: number) => windowFromBytes(await getWaveformWindow(from, startMs, endMs, columns));
  });
  let viewport = $derived.by(() => {
    if (!durationMs) return null;
    const half = (visibleMs * rate) / durationMs / 2;
    return { startFrac: progress - half, endFrac: progress + half };
  });

  $effect(() => {
    if (trackId !== null) void loadZoomDetail(trackId);
  });

  const seek = (to: number) => void deck.seekToProgress(to);
  const moveCue = (key: string, ms: number) => {
    if (trackId !== null) moveHotCue(trackId, key, ms);
  };
  const nudgeMs = (fine: boolean) => gridNudgeMs(lane?.msPerPixel() ?? 0, fine, lane?.msPerSample());
</script>

{#snippet tools()}
  <div class="ff-dwaves__tools">
    {#if track && deck.state.gridOpen}<DeckGridTools {deck} {nudgeMs} />{:else}<DeckTools {deck} />{/if}
  </div>
{/snippet}

{#snippet overview()}
  <div class="ff-dwaves__overview" data-wave="overview">
    {#if track}
      <WaveformView
        mode="compact"
        bands={track.bands}
        bandsOverview={track.bandsOverview}
        {beats}
        cues={markers}
        {durationMs}
        trackKey={trackId}
        {analyzing}
        {progress}
        {rate}
        playing={deck.state.playing}
        timeLabels={false}
        {viewport}
        onSeek={seek} />
    {/if}
  </div>
{/snippet}

{#snippet zoom()}
  <div class="ff-dwaves__zoom" data-wave="zoom">
    <WaveformView
      bind:this={lane}
      mode="expanded"
      overview={false}
      bands={track?.bands ?? null}
      bandsDetail={track?.bandsDetail ?? null}
      bandsOverview={track?.bandsOverview ?? null}
      bandsZoom={track?.bandsZoom ?? null}
      detailPending={!progressiveDetail.on && track !== null && deck.state.zoomDetailLoadingId === track.id}
      {windowSource}
      {beats}
      cues={markers}
      bpm={Number(track?.bpm) || 0}
      {durationMs}
      trackKey={trackId ?? 'empty'}
      {analyzing}
      {emptyLabel}
      {progress}
      {rate}
      playing={source.state.playing}
      {visibleMs}
      {onVisibleMsChange}
      onSeek={track ? seek : undefined}
      onCueMove={moveCue}
      {cueSnap} />
  </div>
{/snippet}

<div class="ff-dwaves ff-dwaves--{id}">
  {#if id === 'a'}{@render tools()}{/if}
  <div class="ff-dwaves__view" {...waveSliderProps(deck)} aria-label={track ? `Playback position, deck ${id.toUpperCase()}` : undefined}>
    {#if id === 'a'}
      {@render overview()}
      {@render zoom()}
    {:else}
      {@render zoom()}
      {@render overview()}
    {/if}
  </div>
  {#if id === 'b' && track}{@render tools()}{/if}
</div>

<style>
  .ff-dwaves {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    border-left: 1px solid var(--ff-border);
    border-right: 1px solid var(--ff-border);
  }
  .ff-dwaves__tools {
    flex: none;
    height: 23px;
  }
  .ff-dwaves__view {
    position: relative;
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    outline: none;
  }
  .ff-dwaves__view:focus-visible::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 10;
    border: 2px solid var(--ff-accent);
    pointer-events: none;
  }
  .ff-dwaves__overview {
    flex: none;
    height: 16px;
    background: var(--ff-wave-bg);
  }
  .ff-dwaves__zoom {
    position: relative;
    flex: 1 1 0;
    min-height: 0;
  }
  .ff-dwaves--a .ff-dwaves__tools,
  .ff-dwaves--a .ff-dwaves__overview {
    border-bottom: 1px solid var(--ff-border);
  }
  .ff-dwaves--b .ff-dwaves__tools,
  .ff-dwaves--b .ff-dwaves__overview {
    border-top: 1px solid var(--ff-border);
  }
</style>
