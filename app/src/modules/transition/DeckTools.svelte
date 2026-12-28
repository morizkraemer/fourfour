<!--
  DeckTools.svelte - The tools at the end of a deck's title line: "+" sets the next hot cue at the playhead, the memory
  cues are one stepper with the triangle that marks them on the whole track, then quantize and the Grid button.
-->
<script lang="ts">
  import './tool-row.css';
  import { ToggleBox } from '$ds';
  import { mixer, type Deck } from '../../stores/decks.svelte.ts';
  import { altKey } from '../../stores/alt-key.svelte.ts';
  import { cuesOf } from '../../stores/cues.svelte.ts';
  import { quantize, quantizeMs, setQuantize } from '../../stores/quantize.svelte.ts';
  import { addHotCueAtPlayhead, addMemoryCueAtPlayhead, deleteCue, fireMemoryCue } from '../../stores/cue-actions.ts';
  import { cueKey, firstFreeSlot, formatCueTime, memoryCues, slotLetter } from '../../lib/cues.ts';
  import { memoryCueAt, memoryCueStep } from '../../lib/memoryStep.ts';
  import { withKey } from './key-hint.ts';

  let { deck }: { deck: Deck } = $props();

  let letter = $derived(deck.state.id.toUpperCase());
  let track = $derived(deck.state.track);
  let cues = $derived(cuesOf(track?.id));
  let freeSlot = $derived(firstFreeSlot(cues));

  /** The cue keys act on the Master deck, so only its buttons name them. */
  const masterKey = (text: string, actionId: string) => (mixer.master === deck.state.id ? withKey(text, actionId) : text);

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
  <button
    type="button"
    class="ff-dtools__add"
    title={freeSlot === null ? 'All eight hot cues are set' : masterKey(`Hot cue ${slotLetter(freeSlot)}: set it at the playhead`, 'cues.hot.add')}
    aria-label="Add hot cue"
    disabled={!track || freeSlot === null}
    onclick={() => addHotCueAtPlayhead(null, deck)}>+</button>
  <div class="ff-tl__box ff-dtools__mem" class:ff-tl__box--off={!track} role="group" aria-label="Memory cues">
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
      title={masterKey('Memory cue: mark the playhead with a red triangle', 'cues.memory.add')}
      aria-label="Add memory cue"
      disabled={!track}
      onclick={() => addMemoryCueAtPlayhead(deck)}>+</button>
  </div>
  <span class="ff-tl__end">
    <ToggleBox
      small
      label="Q"
      on={!!track && quantize.on}
      disabled={!track}
      title="Quantize, for both decks: hot cues and CUE snap to the beat grid (hold Alt while dragging a cue to place it freely)"
      onToggle={() => setQuantize(!quantize.on)} />
    <div class="ff-tl__box" class:ff-tl__box--off={!track}>
      <button type="button" class="ff-tl__c ff-tl__c--grid" title="Grid of deck {letter}" disabled={!track} onclick={() => (deck.state.gridOpen = true)}>Grid</button>
    </div>
  </span>
</div>

<style>
  .ff-dtools__add {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 18px;
    padding: 0 0 1px;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-sm);
    background: var(--ff-surface);
    color: var(--ff-text-mid);
    font: 500 13px / 1 var(--ff-font);
    cursor: pointer;
  }
  .ff-dtools__add:hover:not(:disabled) {
    border-color: var(--ff-border-hover);
    background: var(--ff-elev);
    color: var(--ff-text);
  }
  .ff-dtools__add:disabled {
    border-color: var(--ff-border);
    background: transparent;
    color: var(--ff-faint);
    cursor: default;
  }
  .ff-dtools__mem {
    margin-left: var(--ff-space-1);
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
