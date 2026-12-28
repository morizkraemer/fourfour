<!--
  DeckSide.svelte - Who a deck is and its transport, left of its waves: cover with the deck letter, title and artist,
  then CUE, play and hotswap. An empty deck keeps the same places: a dashed cover slot and greyed buttons.
-->
<script lang="ts">
  import { Icon, IconToggle } from '$ds';
  import { nativeListener } from '$ds/components/nativeListener.js';
  import { artwork } from '../../stores/artwork.svelte.ts';
  import { decks, ejectDeck, mixer, toggleHotswap, type Deck } from '../../stores/decks.svelte.ts';
  import { withKey } from './key-hint.ts';

  let { deck, over = false }: { deck: Deck; over?: boolean } = $props();

  let id = $derived(deck.state.id);
  let letter = $derived(id.toUpperCase());
  let track = $derived(deck.state.track);
  let cover = $derived(track ? artwork.get(track.id, track.hasArtwork) : '');
  let playing = $derived(deck.state.playing);
  let armed = $derived(mixer.hotswap === id);
  let nothingLoaded = $derived(!decks.a.state.track && !decks.b.state.track);
  let hotswapTitle = $derived.by(() => {
    if (nothingLoaded) return 'Hotswap: load a track first';
    if (armed) return withKey(`Hotswap is on: the next track you pick loads into deck ${letter} and plays in sync`, 'decks.hotswap');
    const text = `Hotswap into deck ${letter}`;
    return mixer.master === id ? text : withKey(text, 'decks.hotswap');
  });

  const isPressKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter';

  function onCueKey(e: KeyboardEvent, act: () => Promise<void>) {
    if (!isPressKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) void act();
  }
</script>

<div class="ff-dside" class:ff-dside--empty={!track} class:ff-dside--low={!track && id === 'b'}>
  <div class="ff-dside__art" class:ff-dside__art--slot={!track} class:ff-dside__art--over={over}>
    {#if cover}<img class="ff-dside__cover" src={cover} alt="" />{/if}
    <span class="ff-dside__badge">{letter}</span>
  </div>
  <div class="ff-dside__text">
    <span class="ff-dside__head">
      <span class="ff-dside__title" title={track?.title}>{track ? track.title : over ? 'Release to load' : 'Drop a track'}</span>
      {#if track && id === 'b'}
        <button type="button" class="ff-dside__eject" title="Eject deck {letter}" aria-label="Eject deck {letter}" onclick={() => void ejectDeck(id)}>
          <Icon name="eject" size={12} />
        </button>
      {/if}
    </span>
    {#if track}<span class="ff-dside__artist" title={track.artist}>{track.artist}</span>{/if}
    <span class="ff-dside__go">
      <button
        type="button"
        class="ff-dside__cue"
        title={withKey(`Cue deck ${letter}, hold to preview`, `deck${letter}.cue`)}
        aria-label="Cue deck {letter}"
        disabled={!track}
        {@attach nativeListener('pointerdown', (e: PointerEvent) => e.button === 0 && void deck.cueDown())}
        {@attach nativeListener('pointerup', () => void deck.cueUp())}
        onpointercancel={() => void deck.cueUp()}
        onpointerleave={() => void deck.cueUp()}
        onkeydown={(e) => onCueKey(e, deck.cueDown)}
        onkeyup={(e) => onCueKey(e, deck.cueUp)}><span>CUE</span></button>
      <button
        type="button"
        class="ff-dside__play"
        title={withKey(`${playing ? 'Pause' : 'Play'} deck ${letter}`, `deck${letter}.play`)}
        aria-label="{playing ? 'Pause' : 'Play'} deck {letter}"
        disabled={!track}
        onclick={() => void deck.togglePlay()}>
        {#if playing}
          <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
        {:else}
          <svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor" aria-hidden="true"><polygon points="7,4 7,20 19,12" /></svg>
        {/if}
      </button>
      <IconToggle icon="refresh-cw" on={armed} disabled={nothingLoaded} title={hotswapTitle} onToggle={() => toggleHotswap(id)} />
    </span>
  </div>
</div>

<style>
  .ff-dside {
    display: flex;
    align-items: center;
    gap: var(--ff-space-5);
    height: 100%;
    min-width: 0;
    padding: 0 var(--ff-space-5);
  }
  .ff-dside__art {
    position: relative;
    flex: none;
    width: 88px;
    height: 88px;
    border-radius: var(--ff-radius-md);
    background: var(--ff-elev);
    box-shadow: inset 0 0 0 1px var(--ff-border);
  }
  .ff-dside__cover {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: inherit;
    object-fit: cover;
  }
  .ff-dside__art--slot {
    border: 1px dashed var(--ff-border-hover);
    background: none;
    box-shadow: none;
  }
  .ff-dside--low .ff-dside__art,
  .ff-dside--low .ff-dside__text {
    height: 52px;
  }
  .ff-dside__badge {
    position: absolute;
    left: 4px;
    top: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: var(--ff-radius-sm);
    background: rgba(10, 10, 10, 0.86);
    color: var(--ff-text);
    font: 600 var(--ff-type-small) / 1 var(--ff-font-mono);
  }
  .ff-dside__art--slot .ff-dside__badge {
    left: 3px;
    top: 3px;
    border-color: var(--ff-border-hi);
    background: var(--ff-elev);
    color: var(--ff-text-mid);
  }
  .ff-dside__art--over.ff-dside__art--slot {
    border: 1px solid var(--ff-text);
    background: var(--ff-select);
  }
  .ff-dside__art--over .ff-dside__badge {
    border-color: var(--ff-text);
    background: var(--ff-text);
    color: var(--ff-bg);
  }
  .ff-dside__text {
    flex: 1 1 0;
    min-width: 0;
    height: 88px;
    display: flex;
    flex-direction: column;
  }
  .ff-dside__head {
    display: flex;
    align-items: center;
    gap: var(--ff-space-2);
    min-width: 0;
    margin-top: 1px;
  }
  .ff-dside--low .ff-dside__head {
    margin-top: -1px;
  }
  .ff-dside__title {
    flex: 1 1 0;
    min-width: 0;
    color: var(--ff-text);
    font-size: var(--ff-type-body);
    font-weight: 500;
    line-height: 18px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ff-dside--empty .ff-dside__title {
    color: var(--ff-muted);
    font-size: var(--ff-type-compact);
    font-weight: 400;
  }
  .ff-dside__art--over + .ff-dside__text .ff-dside__title {
    color: var(--ff-text);
  }
  .ff-dside__artist {
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
    line-height: 16px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ff-dside__eject {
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
  .ff-dside__eject:hover {
    background: var(--ff-hover);
    color: var(--ff-text);
  }
  .ff-dside__go {
    display: flex;
    align-items: center;
    gap: var(--ff-space-4);
    margin-top: auto;
  }
  .ff-dside__cue,
  .ff-dside__play {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 50%;
    background: transparent;
    color: #d4d4d4;
    cursor: pointer;
    transition: background-color var(--ff-motion-fast) ease;
  }
  .ff-dside__cue {
    border: 1px solid #f59e0b;
  }
  .ff-dside__cue:hover:not(:disabled) {
    background-color: rgba(245, 158, 11, 0.08);
  }
  .ff-dside__cue span {
    font: 500 8px / 1 var(--ff-font-mono);
  }
  .ff-dside__play {
    border: 1px solid #22c55e;
  }
  .ff-dside__play:hover:not(:disabled) {
    background-color: rgba(34, 197, 94, 0.08);
  }
  .ff-dside__cue:disabled,
  .ff-dside__play:disabled {
    border-color: var(--ff-border-hi);
    color: var(--ff-faint);
    cursor: default;
  }
</style>
