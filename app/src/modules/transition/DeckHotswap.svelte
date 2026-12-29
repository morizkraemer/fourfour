<!--
  DeckHotswap.svelte - The hotswap button of a deck, at the right end of its line before the tools (white while it is on).
-->
<script lang="ts">
  import { IconToggle } from '$ds';
  import { decks, mixer, toggleHotswap, type Deck } from '../../stores/decks.svelte.ts';
  import { withKey } from './key-hint.ts';

  let { deck }: { deck: Deck } = $props();

  let id = $derived(deck.state.id);
  let letter = $derived(id.toUpperCase());
  let armed = $derived(mixer.hotswap === id);
  let nothingLoaded = $derived(!decks.a.state.track && !decks.b.state.track);
  let title = $derived.by(() => {
    if (nothingLoaded) return 'Hotswap: load a track first';
    if (armed) return withKey(`Hotswap is on: the next track you pick loads into deck ${letter} and plays in sync`, 'decks.hotswap');
    const text = `Hotswap into deck ${letter}`;
    return mixer.master === id ? text : withKey(text, 'decks.hotswap');
  });
</script>

<span class="ff-dswap"><IconToggle icon="refresh-cw" on={armed} disabled={nothingLoaded} {title} onToggle={() => toggleHotswap(id)} /></span>

<style>
  .ff-dswap {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: 0 var(--ff-space-2) 0 var(--ff-space-4);
  }
</style>
