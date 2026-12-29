<!--
  DeckGridTools.svelte - The grid tools of one deck, in place of its cue tools at the end of its line while they are open.
  First the main one: "Set 1 at playhead" puts the grid's 1 (the first beat of a bar) where the playhead is. Around it the
  two small corrections, each a pair of arrows with its name between them: Nudge moves the whole grid a hair, Beat moves
  the 1 to the beat before or after. `nudgeMs` turns a click into the nudge step (one pixel of the lane, one sample with Alt).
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
  <button
    type="button"
    class="ff-dgrid__set"
    title="Put the grid's 1 at the playhead: the beat grid moves so that the first beat of a bar is exactly where the playhead stands"
    aria-label="Set downbeat to playhead"
    disabled={!hasBeats}
    onclick={() => deck.setDownbeatAtPlayhead()}>Set <b>1</b><span class="ff-dgrid__more">at playhead</span></button>
  <div class="ff-tl__box ff-dgrid__pair" class:ff-tl__box--off={!hasBeats} role="group" aria-label="Nudge the grid">
    <button type="button" class="ff-tl__c" title="Nudge the grid earlier by one pixel (Alt: 1 sample)" aria-label="Nudge grid earlier"
      disabled={!hasBeats} onclick={(e) => deck.nudgeLeft(nudgeMs(e.altKey))}>‹</button>
    <span class="ff-dgrid__what" title="Nudge: move the whole grid a little earlier or later">Nudge</span>
    <button type="button" class="ff-tl__c" title="Nudge the grid later by one pixel (Alt: 1 sample)" aria-label="Nudge grid later"
      disabled={!hasBeats} onclick={(e) => deck.nudgeRight(nudgeMs(e.altKey))}>›</button>
  </div>
  <div class="ff-tl__box ff-dgrid__pair" class:ff-tl__box--off={!hasBeats} role="group" aria-label="Move the 1 by a beat">
    <button type="button" class="ff-tl__c" title="Move the 1 one beat earlier" aria-label="Shift grid one beat earlier"
      disabled={!hasBeats} onclick={() => deck.shiftByBeat(-1)}>‹</button>
    <span class="ff-dgrid__what" title="Beat: move the 1 to the beat before or after">Beat</span>
    <button type="button" class="ff-tl__c" title="Move the 1 one beat later" aria-label="Shift grid one beat later"
      disabled={!hasBeats} onclick={() => deck.shiftByBeat(1)}>›</button>
  </div>
  <span class="ff-tl__label ff-dgrid__label"><span class="ff-dgrid__more">Track&nbsp;</span>BPM</span>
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
  /* The main action of the row: brighter than the boxes around it, with the 1 drawn as the grid's own marker. */
  .ff-dgrid__set {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 18px;
    padding: 0 var(--ff-space-4) 1px;
    border: 1px solid var(--ff-text-mid);
    border-radius: var(--ff-radius-sm);
    background: var(--ff-elev-hi);
    color: var(--ff-text);
    font: 600 var(--ff-type-small) / 1 var(--ff-font);
    white-space: nowrap;
    cursor: pointer;
  }
  .ff-dgrid__set b {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 12px;
    height: 12px;
    margin-top: 1px;
    border-radius: var(--ff-radius-xs);
    background: var(--ff-text);
    color: var(--ff-bg);
    font: 700 var(--ff-type-label-sm) / 1 var(--ff-font-mono);
  }
  .ff-dgrid__set:hover:not(:disabled) {
    border-color: var(--ff-text);
    background: #303030;
  }
  .ff-dgrid__set:active:not(:disabled) {
    background: var(--ff-select);
  }
  .ff-dgrid__set:focus-visible {
    outline: 1px solid var(--ff-text);
    outline-offset: 1px;
  }
  .ff-dgrid__set:disabled {
    border-color: var(--ff-border);
    background: transparent;
    color: var(--ff-faint);
    cursor: default;
  }
  .ff-dgrid__set:disabled b {
    background: var(--ff-faint);
  }
  /* A pair of arrows with what they move between them. */
  .ff-dgrid__pair > * + * {
    border-left: none;
  }
  .ff-dgrid__what {
    display: inline-flex;
    align-items: center;
    padding: 0 1px 1px;
    color: var(--ff-muted);
    font: 500 var(--ff-type-label) / 1 var(--ff-font);
    user-select: none;
  }
  .ff-dgrid__label {
    margin-left: var(--ff-space-4);
  }
  /* In a narrow window the row keeps every tool and drops the words that the tooltips also say. */
  @container deck-line (max-width: 860px) {
    .ff-dgrid__more {
      display: none;
    }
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
