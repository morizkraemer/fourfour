<!--
  DeckTools.svelte - The tools at the end of a deck's title line: the memory cues are one stepper with the triangle that
  marks them on the whole track, then MT and Q as plain words (MT red, Q blue while on) and the Grid button. (Hot cues are set beside CUE and play.)
-->
<script lang="ts">
  import './tool-row.css';
  import TextToggle from '../TextToggle.svelte';
  import type { Deck } from '../../stores/decks.svelte.ts';
  import { altKey } from '../../stores/alt-key.svelte.ts';
  import { cuesOf } from '../../stores/cues.svelte.ts';
  import { quantize, quantizeMs, setQuantize } from '../../stores/quantize.svelte.ts';
  import { addMemoryCueAtPlayhead, deleteCue, fireMemoryCue } from '../../stores/cue-actions.ts';
  import { cueKey, formatCueTime, memoryCues } from '../../lib/cues.ts';
  import { memoryCueAt, memoryCueStep } from '../../lib/memoryStep.ts';
  import { deckAction, withKey } from './key-hint.ts';

  let { deck }: { deck: Deck } = $props();

  let letter = $derived(deck.state.id.toUpperCase());
  let track = $derived(deck.state.track);
  let cues = $derived(cuesOf(track?.id));

  let memory = $derived(memoryCues(cues));
  let memoryTimes = $derived(memory.map((cue) => quantizeMs(track?.beats ?? [], cue.timeMs)));
  let positionMs = $derived(deck.state.progress * (track?.durationMs ?? 0));
  let at = $derived(memoryCueAt(memoryTimes, positionMs));
  let previous = $derived(memoryCueStep(memoryTimes, positionMs, -1));
  let next = $derived(memoryCueStep(memoryTimes, positionMs, 1));
  let current = $derived(memory[at] ?? null);
  let memoryTitle = $derived.by(() => {
    if (!memory.length) return 'No memory cues';
    if (!current) return `Before the first memory cue, ${formatCueTime(memory[0].timeMs)} (click jumps to it)`;
    const what = [`Memory cue ${at + 1} of ${memory.length}: ${formatCueTime(current.timeMs)}`, current.name].filter(Boolean).join(' ');
    return `${what} (click jumps to it, Alt-click removes it)`;
  });

  function fire(index: number | null) {
    if (index !== null && memory[index]) void fireMemoryCue(memory[index], deck);
  }

  function pressMemory(alt: boolean) {
    if (alt && current && track) deleteCue(track.id, cueKey(current));
    else if (!alt) fire(Math.max(at, 0));
  }
</script>

<div class="ff-tl" role="group" aria-label="Cues of deck {letter}" data-cue-tools>
  <div class="ff-tl__box" class:ff-tl__box--off={!track} role="group" aria-label="Memory cues">
    <button type="button" class="ff-tl__c" title="Previous memory cue" aria-label="Previous memory cue" disabled={previous === null} onclick={() => fire(previous)}>‹</button>
    <button
      type="button"
      class="ff-dtools__at"
      class:ff-dtools__at--remove={altKey.held && current}
      title={memoryTitle}
      data-memory-at={at + 1}
      data-memory-count={memory.length}
      disabled={!memory.length}
      onclick={(e) => pressMemory(e.altKey)}><svg viewBox="0 0 8 6" width="8" height="6" aria-hidden="true"><path d={deck.state.id === 'a' ? 'M4 0L8 6H0z' : 'M0 0H8L4 6z'} /></svg><b>{memory.length ? `${current ? at + 1 : '-'}/${memory.length}` : '0'}</b></button>
    <button type="button" class="ff-tl__c" title="Next memory cue" aria-label="Next memory cue" disabled={next === null} onclick={() => fire(next)}>›</button>
    <button
      type="button"
      class="ff-tl__c"
      title={withKey('Memory cue: mark the playhead with a red triangle', deckAction(deck.state.id, 'cues.memory.add', 'deck.other.memory.add'))}
      aria-label="Add memory cue"
      disabled={!track}
      onclick={() => addMemoryCueAtPlayhead(deck)}>+</button>
  </div>
  <span class="ff-tl__end">
    <span class="ff-dtools__words">
    <TextToggle
      label="MT"
      tone="red"
      on={!!track && deck.state.tempo.keyLock}
      disabled={!track}
      title="Master Tempo: keep the key when the tempo changes"
      onToggle={() => deck.setKeyLock(!deck.state.tempo.keyLock)} />
    <TextToggle
      label="Q"
      on={!!track && quantize.on}
      disabled={!track}
      title="Quantize, for both decks: hot cues and CUE snap to the beat grid (hold Alt while dragging a cue to place it freely)"
      onToggle={() => setQuantize(!quantize.on)} />
    </span>
    <div class="ff-tl__box" class:ff-tl__box--off={!track}>
      <button type="button" class="ff-tl__c ff-tl__c--grid" title="Grid of deck {letter}" disabled={!track} onclick={() => (deck.state.gridOpen = true)}>Grid</button>
    </div>
  </span>
</div>

<style>
  .ff-dtools__words {
    display: inline-flex;
    align-items: center;
    gap: 1px;
  }
  /* Wide enough for "10/12": "+" stays where it is whatever the count. */
  .ff-dtools__at {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    width: 44px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--ff-text);
    cursor: pointer;
  }
  .ff-dtools__at:hover:not(:disabled) {
    background: var(--ff-elev-hi);
  }
  .ff-dtools__at svg {
    flex: none;
    fill: #f87171;
  }
  .ff-dtools__at b {
    font: 500 var(--ff-type-label) / 1 var(--ff-font-mono);
    font-variant-numeric: tabular-nums;
  }
  .ff-dtools__at--remove {
    text-decoration: line-through;
  }
  .ff-dtools__at:disabled {
    color: var(--ff-faint);
    cursor: default;
  }
  .ff-dtools__at:disabled svg {
    fill: var(--ff-faint);
  }
</style>
