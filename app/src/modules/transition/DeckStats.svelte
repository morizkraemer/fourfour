<!--
  DeckStats.svelte - The numbers of one deck, right of its waves: one column of four cells with the measures of the hot
  cue block (21px cells, 5px between, 8px around): BPM, key, MASTER and SYNC. BPM and key are dragged up or down.
  The low empty deck B has only MASTER and SYNC, greyed and as high as its CUE and play. (The time is on the zoomed wave.)
-->
<script lang="ts">
  import PlayerTempo from '../PlayerTempo.svelte';
  import { decks, mixer, setMaster, type Deck } from '../../stores/decks.svelte.ts';

  let { deck }: { deck: Deck } = $props();

  let other = $derived(deck.state.id === 'a' ? decks.b : decks.a);
  let track = $derived(deck.state.track);
  let master = $derived(mixer.master === deck.state.id);
  let low = $derived(!track && deck.state.id === 'b');
  let gridless = $derived(!!track && deck.state.sync === 'free');
  let syncTitle = $derived.by(() => {
    if (gridless) return 'Sync is on, but a beat grid is missing: this deck plays at its own tempo';
    if (master && track && !other.state.track) return 'Sync: nothing to follow until the other deck has a track';
    if (master && track) return 'This deck is the Master. Sync it to follow the other deck';
    return "Sync: follow the Master deck's tempo and beat";
  });

  /** SYNC on the Master means it should follow, so the other deck takes the lead. */
  function toggleSync() {
    if (!master) {
      deck.setSync(!deck.state.syncOn);
      return;
    }
    if (!other.state.track) return;
    setMaster(other.state.id);
    if (!deck.state.syncOn) deck.setSync(true);
  }
</script>

<div class="ff-dstats" class:ff-dstats--low={low}>
  {#if !low}
    <PlayerTempo {deck} field="bpm" />
    <PlayerTempo {deck} field="key" />
  {/if}
  <button
    type="button"
    class="ff-dstats__tg"
    aria-label="Master"
    aria-pressed={!!track && master}
    disabled={!track}
    title="Master: the other deck follows this one's tempo"
    onclick={() => setMaster(deck.state.id)}>MASTER</button>
  <button
    type="button"
    class="ff-dstats__tg"
    class:ff-dstats__tg--free={gridless}
    aria-label="Sync"
    aria-pressed={!!track && !master && deck.state.syncOn}
    disabled={!track}
    title={syncTitle}
    onclick={toggleSync}>SYNC</button>
</div>

<style>
  .ff-dstats {
    display: flex;
    flex-direction: column;
    gap: 5px;
    height: 100%;
    min-width: 0;
    padding: 8px;
  }
  /* Whole pixels for both cells in the lower deck B, as for its CUE and play. */
  .ff-dstats--low {
    gap: 4px;
  }
  .ff-dstats :global(.ff-ptempo__field) {
    flex: none;
  }
  .ff-dstats :global(.ff-tfield.ff-tfield--fill) {
    height: 21px;
    border-radius: var(--ff-radius-sm);
  }
  .ff-dstats :global(.ff-tfield.ff-tfield--fill .ff-tfield__value) {
    font-size: 11px;
  }
  /* The number moves aside for the two arrows, so "174.00" and they both fit in 63px. */
  .ff-dstats :global(.ff-tfield.ff-tfield--fill:not(.ff-tfield--disabled) .ff-tfield__value:not(:has(input))) {
    padding-right: 9px;
  }
  .ff-dstats :global(.ff-tfield.ff-tfield--fill .ff-tfield__grip) {
    right: 4px;
  }
  .ff-dstats__tg {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 21px;
    padding: 0;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-sm);
    background: var(--ff-surface);
    color: var(--ff-text-mid);
    font: 600 10px / 1 var(--ff-font-mono);
    letter-spacing: 0.05em;
    cursor: pointer;
  }
  .ff-dstats--low .ff-dstats__tg {
    flex: 1 1 0;
    height: auto;
    min-height: 0;
  }
  .ff-dstats__tg:hover:not(:disabled) {
    border-color: var(--ff-border-hover);
    background: var(--ff-elev);
    color: var(--ff-text);
  }
  .ff-dstats__tg[aria-pressed='true'] {
    border-color: rgba(59, 130, 246, 0.45);
    background: rgba(59, 130, 246, 0.14);
    color: #7db0ff;
  }
  .ff-dstats__tg[aria-pressed='true']:hover {
    border-color: rgba(59, 130, 246, 0.7);
    background: rgba(59, 130, 246, 0.2);
    color: #a5c8ff;
  }
  .ff-dstats__tg:focus-visible {
    outline: 1px solid var(--ff-text-mid);
    outline-offset: -1px;
  }
  .ff-dstats__tg:disabled {
    border-color: var(--ff-border);
    background: transparent;
    color: var(--ff-faint);
    cursor: default;
  }
  .ff-dstats__tg--free {
    opacity: 0.5;
  }
</style>
