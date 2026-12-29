<!--
  DeckSide.svelte - Left of a deck's waves: round CUE over round play, then the block of its hot cues and the "+" that
  sets the next one. The block is as wide as the deck with more hot cues needs it (`columns`), without any only the slim
  "+" is left. 8px around and 5px between: a button is as high as two hot cues and their gap. On an empty deck everything is greyed; on the low
  empty deck B the two buttons take the whole width. Play is filled green while the deck plays.
-->
<script lang="ts">
  import { nativeListener } from '$ds/components/nativeListener.js';
  import HotCues from './HotCues.svelte';
  import type { Deck } from '../../stores/decks.svelte.ts';
  import { deckAction, withKey } from './key-hint.ts';
  import type { CueColumns } from './layout.ts';

  let { deck, columns }: { deck: Deck; columns: CueColumns } = $props();

  let id = $derived(deck.state.id);
  let letter = $derived(id.toUpperCase());
  let track = $derived(deck.state.track);
  let playing = $derived(deck.state.playing);
  /** The empty deck B is low and has no place for hot cues; an empty deck A keeps its places, greyed. */
  let low = $derived(!track && id === 'b');

  const isPressKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter';

  function onCueKey(e: KeyboardEvent, act: () => Promise<void>) {
    if (!isPressKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) void act();
  }
</script>

<div class="ff-dside" class:ff-dside--empty={!track} class:ff-dside--low={low}>
  <div class="ff-dside__go">
    <button
      type="button"
      class="ff-dside__cue"
      title={withKey(`Cue deck ${letter}, hold to preview`, `deck${letter}.cue`, deckAction(id, 'cues.cue', 'deck.other.cue'))}
      aria-label="Cue deck {letter}"
      disabled={!track}
      {@attach nativeListener('pointerdown', (e: PointerEvent) => e.button === 0 && void deck.cueDown())}
      {@attach nativeListener('pointerup', () => void deck.cueUp())}
      onpointercancel={() => void deck.cueUp()}
      onpointerleave={() => void deck.cueUp()}
      onkeydown={(e) => onCueKey(e, deck.cueDown)}
      onkeyup={(e) => onCueKey(e, deck.cueUp)}>CUE</button>
    <button
      type="button"
      class="ff-dside__play"
      class:ff-dside__play--on={playing}
      title={withKey(`${playing ? 'Pause' : 'Play'} deck ${letter}`, `deck${letter}.play`, deckAction(id, 'playback.toggle', 'deck.other.play'))}
      aria-label="{playing ? 'Pause' : 'Play'} deck {letter}"
      disabled={!track}
      onclick={() => void deck.togglePlay()}>
      {#if playing}
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
      {:else}
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><polygon points="7,4 7,20 19,12" /></svg>
      {/if}
    </button>
  </div>
  {#if !low}<HotCues {deck} {columns} />{/if}
</div>

<style>
  .ff-dside {
    display: flex;
    align-items: stretch;
    gap: 8px;
    height: 100%;
    min-width: 0;
    padding: 8px;
  }
  .ff-dside__go {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 5px;
    width: 47px;
  }
  .ff-dside--low .ff-dside__go {
    flex: 1 1 0;
  }
  /* Whole pixels for both buttons in the lower deck B. */
  .ff-dside--low .ff-dside__go {
    gap: 4px;
  }
  .ff-dside__cue,
  .ff-dside__play {
    flex: 1 1 0;
    min-height: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border-radius: 999px;
    background: transparent;
    color: #d4d4d4;
    font: 600 var(--ff-type-label) / 1 var(--ff-font-mono);
    letter-spacing: 0.04em;
    cursor: pointer;
    transition: background-color var(--ff-motion-fast) ease;
  }
  .ff-dside__cue {
    border: 1px solid #f59e0b;
  }
  .ff-dside__cue:hover:not(:disabled) {
    background-color: rgba(245, 158, 11, 0.08);
  }
  .ff-dside__play {
    border: 1px solid #22c55e;
  }
  .ff-dside__play:hover:not(:disabled) {
    background-color: rgba(34, 197, 94, 0.08);
  }
  .ff-dside__play--on,
  .ff-dside__play--on:hover:not(:disabled) {
    border-color: #34d06c;
    background-color: rgba(34, 197, 94, 0.26);
    color: #d9fbe5;
  }
  .ff-dside__play--on:hover:not(:disabled) {
    background-color: rgba(34, 197, 94, 0.34);
  }
  .ff-dside__cue:disabled,
  .ff-dside__play:disabled {
    border-color: var(--ff-border-hi);
    color: var(--ff-faint);
    cursor: default;
  }
</style>
