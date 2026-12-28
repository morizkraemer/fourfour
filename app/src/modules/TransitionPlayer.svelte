<!--
  TransitionPlayer.svelte - The big player: deck A on top, deck B under it (lower and grey while it is empty), the mixer
  at the right edge. Each deck is a row of who it is and its transport, its waves, and its numbers.
-->
<script lang="ts">
  import DeckSide from './transition/DeckSide.svelte';
  import DeckWaves from './transition/DeckWaves.svelte';
  import DeckStats from './transition/DeckStats.svelte';
  import MixerRail from './transition/MixerRail.svelte';
  import { ROW_A, rowB } from './transition/layout.ts';
  import { decks, type DeckId } from '../stores/decks.svelte.ts';
  import { dnd } from '../stores/dnd.svelte.ts';
  import { registerWaveZoom } from '../stores/wave-zoom.ts';

  const DEFAULT_VISIBLE_MS = 5000;

  /** The span of both zoom lanes in wall-clock milliseconds. */
  let visibleMs = $state(DEFAULT_VISIBLE_MS);
  let waves = $state<Partial<Record<DeckId, DeckWaves>>>({});
  let heightB = $derived(rowB(decks.b.state.track !== null));

  $effect(() => {
    if (waves.a) return registerWaveZoom(waves.a);
  });

  const dropsOn = (id: DeckId) => dnd.kind === 'tracks' && dnd.dropDeck === id;
</script>

<div class="ff-tp" role="group" aria-label="Big player" style:grid-template-rows="{ROW_A}px {heightB}px">
  {#each [decks.a, decks.b] as deck (deck.state.id)}
    {@const id = deck.state.id}
    {@const over = dropsOn(id)}
    <div class="ff-tp__deck ff-tp__deck--{id}" class:ff-tp__deck--over={over} role="group" aria-label="Deck {id.toUpperCase()}" data-drop-deck={id}>
      <DeckSide {deck} {over} />
      <DeckWaves bind:this={waves[id]} {deck} {visibleMs} onVisibleMsChange={(ms) => (visibleMs = ms)} />
      <DeckStats {deck} />
    </div>
  {/each}
  <div class="ff-tp__rail"><MixerRail rowA={ROW_A} rowB={heightB} /></div>
</div>

<style>
  .ff-tp {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 112px;
    width: 100%;
    background: var(--ff-bg);
  }
  .ff-tp__deck {
    position: relative;
    grid-column: 1;
    display: grid;
    grid-template-columns: 288px minmax(0, 1fr) 196px;
    min-width: 0;
    min-height: 0;
  }
  .ff-tp__deck--a {
    border-bottom: 1px solid var(--ff-border-hi);
  }
  .ff-tp__deck--over {
    background: var(--ff-hover);
  }
  .ff-tp__deck--over::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 11;
    border: 1px solid var(--ff-text);
    pointer-events: none;
  }
  .ff-tp__rail {
    grid-column: 2;
    grid-row: 1 / 3;
    border-left: 1px solid var(--ff-border);
  }
</style>
