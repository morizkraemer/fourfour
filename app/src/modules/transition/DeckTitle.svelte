<!--
  DeckTitle.svelte - Who a deck is, at the start of its line: letter, hotswap, title, artist and, on deck B, eject.
  While a track is dragged over the deck it says what a drop does.
-->
<script lang="ts">
  import { Icon, IconToggle } from '$ds';
  import { decks, ejectDeck, mixer, toggleHotswap, type Deck } from '../../stores/decks.svelte.ts';
  import { withKey } from './key-hint.ts';

  let { deck, over = false }: { deck: Deck; over?: boolean } = $props();

  let id = $derived(deck.state.id);
  let letter = $derived(id.toUpperCase());
  let track = $derived(deck.state.track);
  let armed = $derived(mixer.hotswap === id);
  let nothingLoaded = $derived(!decks.a.state.track && !decks.b.state.track);
  let hotswapTitle = $derived.by(() => {
    if (nothingLoaded) return 'Hotswap: load a track first';
    if (armed) return withKey(`Hotswap is on: the next track you pick loads into deck ${letter} and plays in sync`, 'decks.hotswap');
    const text = `Hotswap into deck ${letter}`;
    return mixer.master === id ? text : withKey(text, 'decks.hotswap');
  });
</script>

<div class="ff-dtitle" class:ff-dtitle--empty={!track} class:ff-dtitle--over={over}>
  <span class="ff-dtitle__letter">{letter}</span>
  <IconToggle icon="refresh-cw" on={armed} disabled={nothingLoaded} title={hotswapTitle} onToggle={() => toggleHotswap(id)} />
  <span class="ff-dtitle__name" title={track?.title}>{track ? track.title : over ? 'Release to load' : 'Drop a track'}</span>
  {#if track}
    <span class="ff-dtitle__artist" title={over ? undefined : track.artist}>{over ? 'Release to replace' : track.artist}</span>
    {#if id === 'b'}
      <button type="button" class="ff-dtitle__eject" title="Eject deck {letter}" aria-label="Eject deck {letter}" onclick={() => void ejectDeck(id)}>
        <Icon name="eject" size={12} />
      </button>
    {/if}
  {/if}
</div>

<style>
  .ff-dtitle {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--ff-space-4);
    padding-left: 10px;
    line-height: 18px;
    white-space: nowrap;
    container-type: inline-size;
  }
  .ff-dtitle__letter {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 19px;
    height: 19px;
    margin-right: calc(var(--ff-space-2) * -1);
    border-radius: var(--ff-radius-sm);
    background: var(--ff-elev);
    color: var(--ff-text);
    font: 600 var(--ff-type-small) / 1 var(--ff-font-mono);
    user-select: none;
  }
  .ff-dtitle--over .ff-dtitle__letter {
    background: var(--ff-text);
    color: var(--ff-bg);
  }
  .ff-dtitle__name {
    flex: 0 1 auto;
    min-width: 48px;
    margin-left: var(--ff-space-2);
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--ff-text);
    font-size: var(--ff-type-compact);
    font-weight: 500;
  }
  .ff-dtitle--empty .ff-dtitle__name {
    margin-left: var(--ff-space-4);
    color: var(--ff-muted);
    font-weight: 400;
  }
  .ff-dtitle__artist {
    flex: 0 2 auto;
    min-width: 32px;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
  }
  .ff-dtitle--over .ff-dtitle__artist,
  .ff-dtitle--over .ff-dtitle__name {
    color: var(--ff-text);
  }
  .ff-dtitle--over .ff-dtitle__artist {
    flex-shrink: 0;
  }
  /* Beside the grid tools in a small window there is room for one of them: the title. */
  @container (max-width: 260px) {
    .ff-dtitle:not(.ff-dtitle--over) .ff-dtitle__artist {
      display: none;
    }
  }
  .ff-dtitle__eject {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: none;
    border-radius: var(--ff-radius-sm);
    background: none;
    color: var(--ff-faint);
    cursor: pointer;
  }
  .ff-dtitle__eject:hover {
    background: var(--ff-hover);
    color: var(--ff-text);
  }
</style>
