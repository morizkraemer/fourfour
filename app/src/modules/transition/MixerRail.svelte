<!--
  MixerRail.svelte - The mixer at the window edge: each deck's filter knob level with its deck, the filter swap between
  them, the crossfader from A (top) to B (bottom), and the arrow back to the small player above it. While deck B is empty
  the rail is lower: knobs, swap and crossfader are spread evenly and end on one line.
-->
<script lang="ts">
  import { Crossfader, FilterKnob, Icon } from '$ds';
  import { crossfaderLock, decks, mixer, setCrossfader, swapFilters } from '../../stores/decks.svelte.ts';
  import { toggleExpanded } from '../../stores/player.svelte.ts';
  import { withKey } from './key-hint.ts';

  /** What the crossfader's column needs besides its slot: the arrow, the letters and air at both ends. */
  const FADER_ENDS_PX = 92;
  const KNOB_H = 50;
  const LOW_TOP_PX = 18;
  const LOW_BOTTOM_PX = 20;
  /** The arrow above the crossfader and the two letters with their gaps. */
  const LOW_FADER_ENDS_PX = 28 + 32;

  let { rowA, rowB }: { rowA: number; rowB: number } = $props();

  let aLoaded = $derived(decks.a.state.track !== null);
  let bLoaded = $derived(decks.b.state.track !== null);
  /** Halfway between the lower edge of knob A and the upper edge of knob B. */
  let faderLength = $derived(rowA + rowB - (bLoaded ? FADER_ENDS_PX : LOW_FADER_ENDS_PX + LOW_BOTTOM_PX));
  let swapAt = $derived(Math.round(((rowA + KNOB_H) / 2 + rowA + (rowB - KNOB_H) / 2) / 2));
</script>

<div class="ff-mixer" class:ff-mixer--low={!bLoaded} role="group" aria-label="Mixer" style:--low-top="{LOW_TOP_PX}px" style:--low-bottom="{LOW_BOTTOM_PX}px">
  <div class="ff-mixer__knobs">
    <div class="ff-mixer__half" style:height={bLoaded ? `${rowA}px` : undefined}>
      <FilterKnob label="Filter deck A" value={decks.a.state.filter} disabled={!aLoaded} onChange={decks.a.setFilter} />
    </div>
    <div class="ff-mixer__half" style:height={bLoaded ? `${rowB}px` : undefined}>
      <FilterKnob label="Filter deck B" value={decks.b.state.filter} disabled={!bLoaded} onChange={decks.b.setFilter} />
    </div>
    <button
      type="button"
      class="ff-mixer__swap"
      style:top="{swapAt}px"
      disabled={!aLoaded || !bLoaded}
      title={withKey("Swap filters: A takes B's setting and B takes A's", 'mixer.filterSwap')}
      aria-label="Swap filters"
      onclick={swapFilters}><Icon name="arrow-up-down" size={12} /></button>
  </div>
  <div class="ff-mixer__fader">
    <button type="button" class="ff-mixer__small" title={withKey('Small player', 'view.player')} aria-label="Small player" onclick={toggleExpanded}>
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
    </button>
    <Crossfader value={mixer.crossfader} lockedAt={crossfaderLock()} length={faderLength} onChange={setCrossfader} />
  </div>
</div>

<style>
  .ff-mixer {
    display: flex;
    width: 100%;
    height: 100%;
  }
  .ff-mixer__knobs {
    position: relative;
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
  }
  .ff-mixer__half {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    padding-left: var(--ff-space-2);
  }
  .ff-mixer__swap {
    position: absolute;
    left: calc(50% + 2px);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 20px;
    margin: -10px 0 0 -13px;
    padding: 0;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-md);
    background: var(--ff-surface);
    color: var(--ff-text-mid);
    cursor: pointer;
  }
  .ff-mixer__swap:hover {
    border-color: var(--ff-border-hover);
    background: var(--ff-elev);
    color: var(--ff-text);
  }
  .ff-mixer__swap:disabled {
    border-color: var(--ff-border);
    background: transparent;
    color: var(--ff-faint);
    cursor: default;
  }
  .ff-mixer__fader {
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    padding-right: var(--ff-space-2);
  }
  .ff-mixer--low .ff-mixer__knobs {
    justify-content: space-between;
    padding: var(--low-top) 0 var(--low-bottom);
  }
  .ff-mixer--low .ff-mixer__swap {
    position: static;
    order: 1;
    align-self: center;
    margin: 0 0 0 var(--ff-space-2);
  }
  .ff-mixer--low .ff-mixer__half:last-of-type {
    order: 2;
  }
  .ff-mixer--low .ff-mixer__fader {
    align-items: flex-end;
    padding-bottom: var(--low-bottom);
  }
  .ff-mixer__small {
    position: absolute;
    left: 50%;
    top: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    margin-left: -12px;
    padding: 0;
    border: none;
    border-radius: var(--ff-radius-sm);
    background: none;
    color: var(--ff-text-mid);
    cursor: pointer;
  }
  .ff-mixer__small:hover {
    background: var(--ff-hover);
    color: var(--ff-text);
  }
</style>
