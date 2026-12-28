<!--
  DeckGridTools.svelte - The grid tools of one deck, in place of its cue tools at the end of its line while they are open.
  `nudgeMs` turns a click into the nudge step (one pixel of the lane, one sample with Alt).
  TRACK BPM is the stored BPM, not the one being played: typed (Enter or leaving the field sets it, Esc takes the typing
  back), halved, doubled or tapped along; the grid is re-spaced from its anchor. Everything is set at once and saved shortly after.
-->
<script lang="ts">
  import './tool-row.css';
  import { nativeListener } from '$ds/components/nativeListener.js';
  import type { Deck } from '../../stores/decks.svelte.ts';
  import { isTrackAnalyzing } from '../../stores/library.svelte.ts';
  import { commitTrackBpm, doubleTrackBpm, halveTrackBpm, resetTrackFieldToAnalyzed } from '../../stores/track-edits.svelte.ts';
  import { createTapTempo, createTrackTapTempo } from '../../lib/tapTempo.ts';
  import { doubleBpm, halveBpm, parseBpmEntry } from '../../lib/tempo.ts';

  let { deck, nudgeMs }: { deck: Deck; nudgeMs: (fine: boolean) => number } = $props();

  let letter = $derived(deck.state.id.toUpperCase());
  let track = $derived(deck.state.track);
  let hasBeats = $derived((track?.beats.length ?? 0) > 1);
  let analyzing = $derived(!!track && isTrackAnalyzing(track.id));
  let bpm = $derived(Number(track?.bpm));
  let hasBpm = $derived(bpm > 0);
  /** Also for a track whose analysis found no BPM: this is where it gets one. */
  let takesBpm = $derived(hasBpm || (!!track?.bands && !analyzing));

  let typing = $state<{ trackId: number; text: string; invalid: boolean } | null>(null);

  function type(text: string) {
    if (track) typing = { trackId: track.id, text, invalid: false };
  }

  /** False when what was typed is no BPM a track can have. */
  function setTyped(): boolean {
    if (!typing || typing.trackId !== track?.id) return true;
    const typed = parseBpmEntry(typing.text);
    return typed !== null && (typed === bpm || commitTrackBpm(typing.trackId, typed));
  }

  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    const input = event.currentTarget as HTMLInputElement;
    if (event.key === 'Enter') {
      if (setTyped()) {
        typing = null;
        input.blur();
      } else if (typing) typing.invalid = true;
    } else if (event.key === 'Escape') {
      typing = null;
      input.blur();
    }
  }

  function onBlur() {
    setTyped();
    typing = null;
  }

  /** While the deck plays, taps are timed on the track itself: it may be playing faster or slower than its BPM. */
  const trackTaps = createTrackTapTempo(
    () => deck.currentPositionMs(),
    () => deck.state.liveRatio,
  );
  const clockTaps = createTapTempo();
  let taps = clockTaps;
  let tappedTrackId: number | null = null;

  function tap() {
    // A disabled button still gets pointerdown.
    if (!track || !takesBpm) return;
    const timed = deck.state.playing ? trackTaps : clockTaps;
    if (tappedTrackId !== track.id || taps !== timed) timed.reset();
    tappedTrackId = track.id;
    taps = timed;
    const tapped = taps.tap();
    if (tapped !== null) commitTrackBpm(track.id, tapped);
  }
</script>

<div class="ff-tl" role="group" aria-label="Grid of deck {letter}" data-grid-tools>
  <span class="ff-tl__label">Grid</span>
  <div class="ff-tl__box" class:ff-tl__box--off={!hasBeats} role="group" aria-label="Beat grid">
    <button type="button" class="ff-tl__c" title="Shift grid one beat earlier" aria-label="Shift grid one beat earlier"
      disabled={!hasBeats} onclick={() => deck.shiftByBeat(-1)}>«</button>
    <button type="button" class="ff-tl__c" title="Nudge grid earlier by one pixel (Alt: 1 sample)" aria-label="Nudge grid earlier"
      disabled={!hasBeats} onclick={(e) => deck.nudgeLeft(nudgeMs(e.altKey))}>‹</button>
    <button type="button" class="ff-tl__c ff-tl__c--wide" title="Set the first beat of a bar to the playhead" aria-label="Set downbeat to playhead"
      disabled={!hasBeats} onclick={() => deck.setDownbeatAtPlayhead()}>Set 1</button>
    <button type="button" class="ff-tl__c" title="Nudge grid later by one pixel (Alt: 1 sample)" aria-label="Nudge grid later"
      disabled={!hasBeats} onclick={(e) => deck.nudgeRight(nudgeMs(e.altKey))}>›</button>
    <button type="button" class="ff-tl__c" title="Shift grid one beat later" aria-label="Shift grid one beat later"
      disabled={!hasBeats} onclick={() => deck.shiftByBeat(1)}>»</button>
  </div>
  <span class="ff-tl__label ff-dgrid__label">Track BPM</span>
  <input
    class="ff-dgrid__bpm"
    class:ff-dgrid__bpm--invalid={typing?.invalid}
    type="text"
    inputmode="decimal"
    spellcheck="false"
    autocomplete="off"
    title="Type the track's BPM"
    aria-label="Track BPM of deck {letter}"
    aria-invalid={typing?.invalid ? 'true' : undefined}
    disabled={!takesBpm}
    value={typing && typing.trackId === track?.id ? typing.text : hasBpm ? bpm.toFixed(2) : ''}
    onfocus={(e) => e.currentTarget.select()}
    oninput={(e) => type(e.currentTarget.value)}
    onblur={onBlur}
    {@attach nativeListener('keydown', onKeyDown)} />
  <div class="ff-tl__box" class:ff-tl__box--off={!hasBpm}>
    <button type="button" class="ff-tl__c ff-dgrid__scale" title="Halve the track BPM" aria-label="Halve track BPM"
      disabled={!hasBpm || halveBpm(bpm) === null} onclick={() => track && halveTrackBpm(track.id)}>/2</button>
    <button type="button" class="ff-tl__c ff-dgrid__scale" title="Double the track BPM" aria-label="Double track BPM"
      disabled={!hasBpm || doubleBpm(bpm) === null} onclick={() => track && doubleTrackBpm(track.id)}>x2</button>
  </div>
  <div class="ff-tl__box" class:ff-tl__box--off={!takesBpm}>
    <button type="button" class="ff-tl__c ff-tl__c--wide" title="Tap the beat four times or more" disabled={!takesBpm}
      {@attach nativeListener('pointerdown', (e: PointerEvent) => e.button === 0 && tap())}
      {@attach nativeListener('click', (e: MouseEvent) => e.detail === 0 && tap())}>Tap</button>
  </div>
  <span class="ff-tl__end">
    <div class="ff-tl__box" class:ff-tl__box--off={!takesBpm || analyzing}>
      <button type="button" class="ff-tl__c ff-tl__c--wide" title="Back to the analyzed grid and BPM" disabled={!takesBpm || analyzing}
        onclick={() => track && void resetTrackFieldToAnalyzed(track.id, 'bpm')}>Reset</button>
    </div>
    <div class="ff-tl__box ff-tl__box--done">
      <button type="button" class="ff-tl__c ff-tl__c--grid" title="Close the grid tools (Esc)" onclick={() => (deck.state.gridOpen = false)}>Done</button>
    </div>
  </span>
</div>

<style>
  .ff-dgrid__label {
    margin-left: var(--ff-space-5);
  }
  .ff-dgrid__bpm {
    flex: none;
    width: 62px;
    height: 18px;
    padding: 0 var(--ff-space-2);
    box-sizing: border-box;
    border: 1px solid var(--ff-text-mid);
    border-radius: var(--ff-radius-sm);
    background: var(--ff-bg);
    color: var(--ff-text);
    font: var(--ff-type-num) var(--ff-font-mono);
    font-variant-numeric: tabular-nums;
    outline: none;
  }
  .ff-dgrid__bpm:focus {
    border-color: var(--ff-accent);
  }
  .ff-dgrid__bpm--invalid,
  .ff-dgrid__bpm--invalid:focus {
    border-color: var(--ff-danger);
  }
  .ff-dgrid__bpm:disabled {
    border-color: var(--ff-border);
  }
  .ff-dgrid__bpm::selection {
    background: color-mix(in srgb, var(--ff-accent) 22%, transparent);
    color: inherit;
  }
  .ff-dgrid__scale {
    width: 26px;
    font: 600 var(--ff-type-label) var(--ff-font-mono);
  }
</style>
