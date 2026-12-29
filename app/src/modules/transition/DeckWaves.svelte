<!--
  DeckWaves.svelte - The waves of one deck: its line (who it is and its tools), the whole track, and the running zoom lane
  with the playhead in its centre. Deck B is mirrored, so the two lanes touch. A lane shows `visibleMs` of wall-clock time
  at its deck's tempo; each deck has its own zoom (wheel or pinch over its lane, or the two small buttons at its left edge).
  The deck's time and length lie over the lane's top right corner; a right-click on the lane sets a cue where it points.
  An empty deck's lane continues the other deck's grid at that deck's zoom.
-->
<script lang="ts">
  import { ContextMenu, Icon, WaveformView } from '$ds';
  import { nativeListener } from '$ds/components/nativeListener.js';
  import DeckTitle from './DeckTitle.svelte';
  import DeckTools from './DeckTools.svelte';
  import DeckGridTools from './DeckGridTools.svelte';
  import { decks, type Deck } from '../../stores/decks.svelte.ts';
  import { cuesOf } from '../../stores/cues.svelte.ts';
  import { addHotCueAt, addMemoryCueAt, moveHotCue } from '../../stores/cue-actions.ts';
  import { isTrackAnalyzing } from '../../stores/library.svelte.ts';
  import { progressiveDetail } from '../../stores/progressive-detail.svelte.ts';
  import { quantize } from '../../stores/quantize.svelte.ts';
  import { waveSliderProps } from '../../stores/wave-seek.ts';
  import { loadZoomDetail } from '../../stores/zoom-detail.ts';
  import { cueMarkers, firstFreeSlot, slotLetter } from '../../lib/cues.ts';
  import { formatClock } from '../../lib/waveSeek.ts';
  import { shortcuts } from '../../shortcuts/index.ts';
  import { formatBinding } from '../../shortcuts/keybinding.ts';
  import { deckAction } from './key-hint.ts';
  import { gridNudgeMs } from '../../lib/beatGrid.ts';
  import { nearestGridStepMs } from '../../lib/quantize.ts';
  import { getWaveformWindow } from '../../services/tauri.svelte.ts';
  import { windowFromBytes } from '../../services/waveform-bands.ts';
  import { ZOOM_MAX_MS, ZOOM_MIN_MS } from './layout.ts';

  let { deck, over = false, visibleMs, onVisibleMsChange }: { deck: Deck; over?: boolean; visibleMs: number; onVisibleMsChange: (ms: number) => void } =
    $props();

  let id = $derived(deck.state.id);
  let other = $derived(id === 'a' ? decks.b : decks.a);
  let track = $derived(deck.state.track);
  /** The empty deck B is low: no tools, no whole track. */
  let low = $derived(!track && id === 'b');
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
  let memoryMarkers = $derived(markers.filter((marker) => !marker.padded));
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
  /** The time on the zoomed wave, as text: it changes ten times a second at most and never touches the wave itself. */
  let clock = $derived.by(() => {
    if (!track) return null;
    const lengthMs = track.durationMs || track.totalSeconds * 1000;
    const ms = deck.state.progress * lengthMs;
    return { now: formatClock(ms), tenth: Math.floor(ms / 100) % 10, total: formatClock(lengthMs) };
  });

  /** A hot cue flag at the top of the zoom lane: 12px wide and high, with 4px to grab it by. */
  const FLAG_PX = 12;
  const FLAG_GRAB_PX = 4;

  let menu = $state({ open: false, x: 0, y: 0, ms: 0 });
  let freeSlot = $derived(firstFreeSlot(cuesOf(trackId)));
  let menuItems = $derived.by(() => {
    const slot = freeSlot;
    const key = slot === null ? null : shortcuts.bindingOf(deckAction(id, `deck.master.hot${slot}`, `deck.other.hot${slot}`));
    return [
      {
        label: slot === null ? 'All hotcues are set' : `Set hotcue ${slotLetter(slot)} here`,
        shortcut: key ? formatBinding(key) : undefined,
        disabled: slot === null,
        onClick: (): void => {
          addHotCueAt(menu.ms, slot, deck);
        },
      },
      { label: 'Set memory cue here', onClick: (): void => addMemoryCueAt(menu.ms, deck) },
    ];
  });

  /** Right-click on the zoomed wave: set a cue where the pointer is. A hot cue flag and the zoom buttons are left alone. */
  function openMenu(event: MouseEvent) {
    const target = event.target as Element;
    if (!track || !durationMs || target.closest('.ff-dwaves__zooms')) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (rect.width <= 0) return;
    const x = event.clientX - rect.left;
    const spanMs = visibleMs * rate;
    const startMs = deck.currentPositionMs() - spanMs / 2;
    const onFlag =
      event.clientY - rect.top <= FLAG_PX + FLAG_GRAB_PX &&
      markers.some((marker) => {
        if (!marker.padded) return false;
        const flagX = ((marker.position * durationMs - startMs) / spanMs) * rect.width;
        return x >= flagX - FLAG_GRAB_PX && x <= flagX + FLAG_PX + FLAG_GRAB_PX;
      });
    if (onFlag) return;
    event.preventDefault();
    menu = { open: true, x: event.clientX, y: event.clientY, ms: Math.max(0, Math.min(durationMs, startMs + (x / rect.width) * spanMs)) };
  }

  const nudgeMs = (fine: boolean) => gridNudgeMs(lane?.msPerPixel() ?? 0, fine, lane?.msPerSample());
</script>

{#snippet line()}
  <div class="ff-dwaves__line">
    <DeckTitle {deck} {over} />
    {#if low}{:else if track && deck.state.gridOpen}<DeckGridTools {deck} {nudgeMs} />{:else}<DeckTools {deck} />{/if}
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
      {#each memoryMarkers as marker (marker.key)}<i class="ff-dwaves__memory" style:left="{marker.position * 100}%"></i>{/each}
    {/if}
  </div>
{/snippet}

{#snippet zoom()}
  <div class="ff-dwaves__zoom" data-wave="zoom" {@attach nativeListener('contextmenu', openMenu)}>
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
    {#if track}
      <div class="ff-dwaves__zooms" role="group" aria-label="Zoom of deck {id.toUpperCase()}">
        <button type="button" title="Zoom in" aria-label="Zoom in" disabled={visibleMs <= ZOOM_MIN_MS} onclick={zoomIn}><Icon name="plus" size={9} /></button>
        <button type="button" title="Zoom out" aria-label="Zoom out" disabled={visibleMs >= ZOOM_MAX_MS} onclick={zoomOut}><Icon name="minus" size={9} /></button>
      </div>
    {/if}
    {#if clock}
      <div class="ff-dwaves__time" data-deck-time><b>{clock.now}<small>.{clock.tenth}</small></b><span>/ {clock.total}</span></div>
    {/if}
  </div>
{/snippet}

<div class="ff-dwaves ff-dwaves--{id}" class:ff-dwaves--replace={over && track} class:ff-dwaves--load={over && !track}>
  {#if id === 'a'}{@render line()}{/if}
  <div class="ff-dwaves__view" {...waveSliderProps(deck)} aria-label={track ? `Playback position, deck ${id.toUpperCase()}` : undefined}>
    {#if id === 'a'}
      {@render overview()}
      {@render zoom()}
    {:else}
      {@render zoom()}
      {#if !low}{@render overview()}{/if}
    {/if}
  </div>
  {#if id === 'b'}{@render line()}{/if}
</div>
{#if menu.open}<ContextMenu open x={menu.x} y={menu.y} items={menuItems} onClose={() => (menu = { ...menu, open: false })} />{/if}

<style>
  .ff-dwaves {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    border-left: 1px solid var(--ff-border);
    border-right: 1px solid var(--ff-border);
  }
  .ff-dwaves__line {
    flex: none;
    display: flex;
    align-items: center;
    height: 23px;
    min-width: 0;
    container: deck-line / inline-size;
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
  .ff-dwaves--replace .ff-dwaves__view {
    opacity: 0.45;
  }
  .ff-dwaves--load .ff-dwaves__view::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 3;
    background: var(--ff-hover);
    pointer-events: none;
  }
  .ff-dwaves__overview {
    position: relative;
    flex: none;
    height: 16px;
    background: var(--ff-wave-bg);
  }
  /* Memory cues on the whole track: the triangle of their stepper, at the edge towards the zoom lane. */
  .ff-dwaves__memory {
    position: absolute;
    bottom: 0;
    z-index: 2;
    margin-left: -4px;
    border: 4px solid transparent;
    border-top: none;
    border-bottom: 6px solid #f87171;
    filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.9));
    pointer-events: none;
  }
  .ff-dwaves--b .ff-dwaves__memory {
    top: 0;
    bottom: auto;
    border-top: 6px solid #f87171;
    border-bottom: none;
  }
  .ff-dwaves__zoom {
    position: relative;
    flex: 1 1 0;
    min-height: 0;
  }
  /* Zoom in over zoom out at the left edge, in the middle of the lane's height: clear of the cue flags and far from the playhead. */
  .ff-dwaves__zooms {
    position: absolute;
    left: 4px;
    top: 50%;
    z-index: 4;
    display: flex;
    flex-direction: column;
    gap: 2px;
    transform: translateY(-50%);
    opacity: 0.7;
    transition: opacity var(--ff-motion-fast) ease;
  }
  .ff-dwaves__zoom:hover .ff-dwaves__zooms,
  .ff-dwaves__zooms:focus-within {
    opacity: 1;
  }
  .ff-dwaves__zooms button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 15px;
    padding: 0;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-sm);
    background: rgba(10, 10, 10, 0.78);
    color: var(--ff-text-mid);
    cursor: pointer;
  }
  .ff-dwaves__zooms button:hover:not(:disabled) {
    border-color: var(--ff-border-hover);
    background: var(--ff-elev-hi);
    color: var(--ff-text);
  }
  .ff-dwaves__zooms button:focus-visible {
    outline: 1px solid var(--ff-text-mid);
    outline-offset: 0;
  }
  .ff-dwaves__zooms button:disabled {
    color: var(--ff-faint);
    cursor: default;
  }
  /* Time and length at the top right of the lane, on its own layer: what runs under it is dimmed, clicks go through. */
  .ff-dwaves__time {
    position: absolute;
    top: 0;
    right: 0;
    z-index: 4;
    display: flex;
    align-items: baseline;
    gap: 5px;
    padding: 3px 6px 4px;
    border-bottom-left-radius: var(--ff-radius-sm);
    background: rgba(10, 10, 10, 0.84);
    color: var(--ff-muted);
    font-family: var(--ff-font-mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
    pointer-events: none;
    user-select: none;
    will-change: transform;
    contain: layout paint;
  }
  .ff-dwaves__time b {
    color: var(--ff-text);
    font-size: 12px;
    font-weight: 400;
  }
  .ff-dwaves__time small {
    color: var(--ff-muted);
    font-size: 10px;
  }
  .ff-dwaves--a .ff-dwaves__line,
  .ff-dwaves--a .ff-dwaves__overview {
    border-bottom: 1px solid var(--ff-border);
  }
  .ff-dwaves--b .ff-dwaves__line,
  .ff-dwaves--b .ff-dwaves__overview {
    border-top: 1px solid var(--ff-border);
  }
</style>
