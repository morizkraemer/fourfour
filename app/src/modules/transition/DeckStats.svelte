<!--
  DeckStats.svelte - The numbers of one deck, each with the toggle that governs it beside it:
  time and MASTER, BPM and SYNC, key and MT. MT is the small one of the three: only its word, red while it is on.
  The low empty deck B has no room for the key row.
-->
<script lang="ts">
  import { ToggleBox } from '$ds';
  import PlayerTempo from '../PlayerTempo.svelte';
  import TextToggle from '../TextToggle.svelte';
  import { decks, mixer, setMaster, type Deck } from '../../stores/decks.svelte.ts';
  import { formatClock } from '../../lib/waveSeek.ts';

  let { deck }: { deck: Deck } = $props();

  let other = $derived(deck.state.id === 'a' ? decks.b : decks.a);
  let track = $derived(deck.state.track);
  let master = $derived(mixer.master === deck.state.id);
  let low = $derived(!track && deck.state.id === 'b');
  let positionMs = $derived(track ? deck.state.progress * track.totalSeconds * 1000 : 0);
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
  <div class="ff-dstats__row">
    <span class="ff-dstats__time">
      {#if track}
        <span class="ff-dstats__cur">{formatClock(positionMs)}<span class="ff-dstats__tenth">.{Math.floor(positionMs / 100) % 10}</span></span>
        <span class="ff-dstats__total">{formatClock(track.totalSeconds * 1000)}</span>
      {:else}
        <span class="ff-dstats__cur ff-dstats__cur--none">--:--</span>
      {/if}
    </span>
    <ToggleBox
      label="MASTER"
      on={!!track && master}
      disabled={!track}
      title="Master: the other deck follows this one's tempo"
      onToggle={() => setMaster(deck.state.id)} />
  </div>
  <div class="ff-dstats__row">
    <PlayerTempo {deck} field="bpm" />
    <span class="ff-dstats__sync" class:ff-dstats__sync--free={gridless}>
      <ToggleBox label="SYNC" on={!!track && !master && deck.state.syncOn} disabled={!track} title={syncTitle} onToggle={toggleSync} />
    </span>
  </div>
  {#if !low}
    <div class="ff-dstats__row">
      <PlayerTempo {deck} field="key" />
      <span class="ff-dstats__mt">
        <TextToggle
          label="MT"
          tone="red"
          on={!!track && deck.state.tempo.keyLock}
          disabled={!track}
          title="Master Tempo: keep the key when the tempo changes"
          onToggle={() => deck.setKeyLock(!deck.state.tempo.keyLock)} />
      </span>
    </div>
  {/if}
</div>

<style>
  .ff-dstats {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: var(--ff-space-4);
    height: 100%;
    min-width: 0;
    padding: 0 var(--ff-space-5);
  }
  .ff-dstats--low {
    gap: var(--ff-space-3);
  }
  .ff-dstats__row {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--ff-space-3);
    height: 24px;
  }
  .ff-dstats__time {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: var(--ff-space-3);
    padding-left: 1px;
    font-family: var(--ff-font-mono);
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
  }
  .ff-dstats__cur {
    color: var(--ff-text);
    font-size: 17px;
  }
  .ff-dstats__cur--none {
    color: var(--ff-faint);
  }
  .ff-dstats__tenth,
  .ff-dstats__total {
    color: var(--ff-muted);
    font-size: var(--ff-type-num);
  }
  /* As wide as MASTER and SYNC above it, so the key field ends where the BPM field does. */
  .ff-dstats__mt {
    flex: none;
    display: inline-flex;
    justify-content: center;
    width: 52px;
  }
  .ff-dstats__sync {
    display: inline-flex;
    flex: none;
  }
  .ff-dstats__sync--free {
    opacity: 0.5;
  }
</style>
