<!--
  DeckTools.svelte - The cue row of one deck: the hot cues that are set as chips, then "+"; the memory cues as one
  stepper; quantize and the Grid button at the right. Right-click a chip to rename, recolour or delete it, Alt-click
  deletes. In a narrow window the chips keep only their letter.
-->
<script lang="ts">
  import './tool-row.css';
  import { CueEditor, ToggleBox } from '$ds';
  import { nativeListener } from '$ds/components/nativeListener.js';
  import { mixer, type Deck } from '../../stores/decks.svelte.ts';
  import { altKey } from '../../stores/alt-key.svelte.ts';
  import { cuesOf } from '../../stores/cues.svelte.ts';
  import { quantize, quantizeMs, setQuantize } from '../../stores/quantize.svelte.ts';
  import {
    addHotCueAtPlayhead,
    addMemoryCueAtPlayhead,
    deleteCue,
    deleteHotCue,
    fireMemoryCue,
    recolorCue,
    renameCue,
    triggerHotCue,
  } from '../../stores/cue-actions.ts';
  import { CUE_PALETTE, cueChip, cueKey, firstFreeSlot, formatCueTime, hotCues, memoryCues, type CueChip } from '../../lib/cues.ts';
  import { memoryCueAt, memoryCueStep } from '../../lib/memoryStep.ts';
  import { padAction, padFace } from '../../lib/padModifier.ts';
  import { withKey } from './key-hint.ts';

  const EDITOR_WIDTH_PX = 264;
  /** Everything in the row but the chips, and a chip around its time. */
  const REST_PX = 262;
  const CHIP_PX = 32;
  const TIME_CHAR_PX = 6.1;

  let { deck }: { deck: Deck } = $props();

  let letter = $derived(deck.state.id.toUpperCase());
  let track = $derived(deck.state.track);
  let cues = $derived(cuesOf(track?.id));
  let chips = $derived(hotCues(cues).map(cueChip));
  let slotsFull = $derived(firstFreeSlot(cues) === null);

  /** The cue keys act on the Master deck, so only its buttons name them. */
  const masterKey = (text: string, actionId: string) => (mixer.master === deck.state.id ? withKey(text, actionId) : text);

  let rowWidth = $state(0);
  let tight = $derived(rowWidth > 0 && rowWidth < REST_PX + chips.reduce((sum, chip) => sum + CHIP_PX + chip.time.length * TIME_CHAR_PX, 0));

  // ── Hot cues ─────────────────────────────────────────────────────────────

  let editing = $state<{ trackId: number; slot: number; left: number } | null>(null);
  let editingChip = $derived(editing && editing.trackId === track?.id ? (chips.find((chip) => chip.slot === editing?.slot) ?? null) : null);

  function press(chip: CueChip, alt: boolean) {
    if (padAction(alt, true) !== 'delete') {
      void triggerHotCue(chip.slot, deck);
      return;
    }
    if (editing?.slot === chip.slot) editing = null;
    deleteHotCue(chip.slot, deck);
  }

  function openEditor(event: MouseEvent, chip: CueChip) {
    event.preventDefault();
    if (!track) return;
    const left = Math.max(0, Math.min((event.currentTarget as HTMLElement).offsetLeft, rowWidth - EDITOR_WIDTH_PX));
    editing = editingChip?.slot === chip.slot ? null : { trackId: track.id, slot: chip.slot, left };
  }

  // ── Memory cues ──────────────────────────────────────────────────────────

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

<div class="ff-dtools">
  <div class="ff-tl" role="group" aria-label="Cues of deck {letter}" data-cue-tools bind:clientWidth={rowWidth}>
    {#if chips.length}
      <div class="ff-dtools__chips" class:ff-dtools__chips--tight={tight} role="group" aria-label="Hot cues">
        {#each chips as chip (chip.key)}
          <button
            type="button"
            class="ff-tl__chip"
            class:ff-tl__chip--remove={altKey.held}
            style:--cue-color={chip.color}
            title="{chip.label}: jump and play (right-click to rename, recolour or delete)"
            aria-label="Hot cue {chip.label}"
            data-pad={chip.letter}
            {@attach nativeListener('pointerdown', (e: PointerEvent) => e.button === 0 && press(chip, e.altKey))}
            {@attach nativeListener('click', (e: MouseEvent) => e.detail === 0 && press(chip, e.altKey))}
            {@attach nativeListener('contextmenu', (e: MouseEvent) => openEditor(e, chip))}><b>{padFace(chip.letter, true, altKey.held)}</b><span>{chip.time}</span></button>
        {/each}
      </div>
    {/if}
    <button
      type="button"
      class="ff-tl__chip ff-tl__chip--add"
      title={slotsFull ? 'All eight hot cues are set' : masterKey('Set the next hot cue at the playhead', 'cues.hot.add')}
      aria-label="Add hot cue"
      disabled={!track || slotsFull}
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
        onclick={(e) => pressMemory(e.altKey)}><i></i>MEM<b>{memory.length ? `${current ? at + 1 : '-'}/${memory.length}` : '0'}</b></button>
      <button type="button" class="ff-tl__c" title="Next memory cue" aria-label="Next memory cue" disabled={next === null} onclick={() => fire(next)}>›</button>
      <button
        type="button"
        class="ff-tl__c"
        title={masterKey('Set a memory cue at the playhead', 'cues.memory.add')}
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
        <button type="button" class="ff-tl__c ff-tl__c--wide" title="Grid of deck {letter}" disabled={!track} onclick={() => (deck.state.gridOpen = true)}>Grid</button>
      </div>
    </span>
  </div>
  {#if editing && editingChip && track}
    <div class="ff-dtools__editor" style:left="{editing.left}px" style:width="{EDITOR_WIDTH_PX}px">
      <CueEditor
        chip={editingChip}
        palette={[...CUE_PALETTE]}
        onRename={(name: string) => editingChip && track && renameCue(track.id, editingChip.key, name)}
        onRecolor={(color: string) => editingChip && track && recolorCue(track.id, editingChip.key, color)}
        onDelete={() => {
          if (editingChip && track) deleteCue(track.id, editingChip.key);
          editing = null;
        }}
        onClose={() => (editing = null)} />
    </div>
  {/if}
</div>

<style>
  .ff-dtools {
    position: relative;
    height: 100%;
  }
  .ff-dtools__chips {
    display: flex;
    align-items: center;
    gap: var(--ff-space-2);
    min-width: 0;
    overflow: hidden;
  }
  .ff-tl__chip {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 18px;
    padding: 0 6px 0 1px;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-sm);
    background: var(--ff-surface);
    color: var(--ff-text-mid);
    font: var(--ff-type-label) / 1 var(--ff-font-mono);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .ff-tl__chip:hover:not(:disabled) {
    border-color: var(--ff-border-hover);
    background: var(--ff-elev);
    color: var(--ff-text);
  }
  .ff-tl__chip b {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    border-radius: var(--ff-radius-xs);
    background: var(--cue-color);
    color: #0a0a0a;
    font-size: var(--ff-type-label-sm);
    font-weight: 700;
  }
  .ff-tl__chip--remove {
    opacity: 0.7;
  }
  .ff-dtools__chips--tight .ff-tl__chip {
    padding-right: 1px;
  }
  .ff-dtools__chips--tight .ff-tl__chip span {
    display: none;
  }
  .ff-tl__chip--add {
    justify-content: center;
    width: 20px;
    padding: 0 0 1px;
    font: 500 13px / 1 var(--ff-font);
  }
  .ff-tl__chip--add:disabled {
    border-color: var(--ff-border);
    background: transparent;
    color: var(--ff-faint);
    cursor: default;
  }
  .ff-dtools__mem {
    margin-left: var(--ff-space-4);
  }
  .ff-dtools__at {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 var(--ff-space-3);
    border: none;
    background: transparent;
    color: var(--ff-muted);
    font: 600 var(--ff-type-label-sm) / 1 var(--ff-font-mono);
    letter-spacing: 0.06em;
    cursor: pointer;
  }
  .ff-dtools__at:hover:not(:disabled) {
    background: var(--ff-elev-hi);
  }
  .ff-dtools__at i {
    width: 6px;
    height: 6px;
    border-radius: 1px;
    background: #f87171;
  }
  .ff-dtools__at b {
    color: var(--ff-text);
    font-size: var(--ff-type-label);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0;
  }
  .ff-dtools__at--remove {
    text-decoration: line-through;
  }
  .ff-dtools__at:disabled {
    cursor: default;
  }
  .ff-dtools__at:disabled,
  .ff-dtools__at:disabled b {
    color: var(--ff-faint);
  }
  .ff-dtools__at:disabled i {
    background: var(--ff-faint);
  }
  .ff-dtools__editor {
    position: absolute;
    bottom: calc(100% + 6px);
    z-index: 30;
  }
</style>
