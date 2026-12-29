<!--
  TransitionPlayer.svelte - The big player: deck A on top, deck B under it (lower and grey while it is empty), the mixer
  at the right edge. Each deck is a row of its transport and hot cues, its waves with the title line, and the column of its numbers.
-->
<script lang="ts">
  import DeckSide from './transition/DeckSide.svelte';
  import DeckWaves from './transition/DeckWaves.svelte';
  import DeckStats from './transition/DeckStats.svelte';
  import MixerRail from './transition/MixerRail.svelte';
  import { ROW_A, STATS_PX, ZOOM_DEFAULT_MS, cueBlockWidth, rowB, shownBlock, sideWidth, type ShownBlock } from './transition/layout.ts';
  import { hotCues } from '../lib/cues.ts';
  import { cuesOf } from '../stores/cues.svelte.ts';
  import { decks, mixer, type DeckId } from '../stores/decks.svelte.ts';
  import { dnd } from '../stores/dnd.svelte.ts';
  import { registerWaveZoom } from '../stores/wave-zoom.ts';

  /** The span of each deck's zoom lane in wall-clock milliseconds: every deck has its own zoom. */
  let visibleMs = $state<Record<DeckId, number>>({ a: ZOOM_DEFAULT_MS, b: ZOOM_DEFAULT_MS });
  let waves = $state<Partial<Record<DeckId, DeckWaves>>>({});
  let heightB = $derived(rowB(decks.b.state.track !== null));
  /** An empty deck's lane continues the other deck's wave, so it shows and changes that deck's zoom. */
  const zoomOf = (id: DeckId): DeckId => (decks[id].state.track ? id : id === 'a' ? 'b' : 'a');

  let neededBlock = $derived(cueBlockWidth(Math.max(...[decks.a, decks.b].map(({ state }) => hotCues(cuesOf(state.track?.id)).length))));
  let shown: ShownBlock | null = null;
  /** The waves of both decks start behind a hot cue block of this width (see `shownBlock`). */
  let block = $derived.by(() => {
    const hold = mixer.hotswap !== null || decks.a.state.loading || decks.b.state.loading;
    const tracks = `${decks.a.state.track?.id ?? ''}/${decks.b.state.track?.id ?? ''}`;
    return (shown = shownBlock(shown, neededBlock, tracks, hold)).width;
  });

  /** The zoom keys and commands act on the Master deck. */
  $effect(() => {
    const master = waves[mixer.master];
    if (master) return registerWaveZoom(master);
  });

  const dropsOn = (id: DeckId) => dnd.kind === 'tracks' && dnd.dropDeck === id;
</script>

<div class="ff-tp" role="group" aria-label="Big player" style:grid-template-rows="{ROW_A}px {heightB}px" style:--side="{sideWidth(block)}px" style:--stats="{STATS_PX}px">
  {#each [decks.a, decks.b] as deck (deck.state.id)}
    {@const id = deck.state.id}
    {@const over = dropsOn(id)}
    <div class="ff-tp__deck ff-tp__deck--{id}" class:ff-tp__deck--over={over} role="group" aria-label="Deck {id.toUpperCase()}" data-drop-deck={id}>
      <DeckSide {deck} {block} />
      <DeckWaves bind:this={waves[id]} {deck} {over} visibleMs={visibleMs[zoomOf(id)]} onVisibleMsChange={(ms) => (visibleMs[zoomOf(id)] = ms)} />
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
    grid-template-columns: var(--side) minmax(0, 1fr) var(--stats);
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
