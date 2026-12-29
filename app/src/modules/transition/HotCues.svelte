<!--
  HotCues.svelte - The hot cues of one deck that are set, as cells right of CUE and play, and after them "+", the cell
  that sets the next one at the playhead (gone when all eight are set). Up to four hot cues stand in one column over the
  whole width, with their names if that is two columns wide; "+" is the next cell and, once the four are set, slim
  beside the column. From the fifth on they stand in two, A to D and E to H, each letter in its own place and "+" in
  the place of the next free one. A deck without a hot cue shows no "+": the first one is set with its key or with a
  right-click on the wave.
  Press jumps and plays, right-click renames, recolours or deletes, Alt-click deletes.
-->
<script lang="ts">
  import { CueEditor } from '$ds';
  import { nativeListener } from '$ds/components/nativeListener.js';
  import type { Deck } from '../../stores/decks.svelte.ts';
  import { altKey } from '../../stores/alt-key.svelte.ts';
  import { cuesOf } from '../../stores/cues.svelte.ts';
  import { addHotCueAtPlayhead, deleteCue, deleteHotCue, recolorCue, renameCue, triggerHotCue } from '../../stores/cue-actions.ts';
  import { CUE_PALETTE, cueChip, firstFreeSlot, hotCues, slotLetter, type CueChip } from '../../lib/cues.ts';
  import { padAction, padFace } from '../../lib/padModifier.ts';
  import { deckAction, withKey } from './key-hint.ts';
  import { ADD_PX, CUE_ROWS, WIDE_BLOCK_PX } from './layout.ts';

  let { deck, block }: { deck: Deck; block: number } = $props();

  let track = $derived(deck.state.track);
  let cues = $derived(cuesOf(track?.id));
  let chips = $derived(hotCues(cues).map(cueChip));
  let freeSlot = $derived(firstFreeSlot(cues));
  let split = $derived(chips.length > CUE_ROWS);
  /** A full column of four: "+" has no row left and stands slim beside it. */
  let full = $derived(chips.length === CUE_ROWS);
  /** One column over the width of two has room for the names. */
  let named = $derived(block >= WIDE_BLOCK_PX && !split);

  let editing = $state<{ trackId: number; slot: number; left: number; bottom: number } | null>(null);
  let editingChip = $derived(editing && editing.trackId === track?.id ? (chips.find((chip) => chip.slot === editing?.slot) ?? null) : null);

  const placeOf = (slot: number) => (split ? `${((slot - 1) % CUE_ROWS) + 1} / ${slot > CUE_ROWS ? 2 : 1}` : undefined);
  /** In one column the hot cues keep to it; "+" follows them, or stands at the top of the slim place beside four. */
  const columnOf = (chip: boolean) => (split ? undefined : chip ? '1' : full ? '2' : '1');
  const keyOf = (slot: number) => deckAction(deck.state.id, `deck.master.hot${slot}`, `deck.other.hot${slot}`);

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
    const cell = event.currentTarget as HTMLElement;
    const block = cell.offsetParent as HTMLElement;
    editing =
      editingChip?.slot === chip.slot
        ? null
        : { trackId: track.id, slot: chip.slot, left: cell.offsetLeft, bottom: block.offsetHeight - cell.offsetTop + 4 };
  }
</script>

<div class="ff-hcues" class:ff-hcues--split={split} class:ff-hcues--full={full} style:--add="{ADD_PX}px" role="group" aria-label="Hot cues of deck {deck.state.id.toUpperCase()}">
  {#each chips as chip (chip.key)}
    <button
      type="button"
      class="ff-hcues__cell"
      class:ff-hcues__cell--remove={altKey.held}
      style:--cue-color={chip.color}
      style:grid-area={placeOf(chip.slot)}
      style:grid-column={columnOf(true)}
      title={withKey(`${chip.label}: jump and play, right-click to rename, recolour or delete`, keyOf(chip.slot))}
      aria-label="Hot cue {chip.label}"
      data-pad={chip.letter}
      {@attach nativeListener('pointerdown', (e: PointerEvent) => e.button === 0 && press(chip, e.altKey))}
      {@attach nativeListener('click', (e: MouseEvent) => e.detail === 0 && press(chip, e.altKey))}
      {@attach nativeListener('contextmenu', (e: MouseEvent) => openEditor(e, chip))}><b>{padFace(chip.letter, true, altKey.held)}</b><span class="ff-hcues__time">{chip.time}</span>{#if named && chip.name}<span class="ff-hcues__name">{chip.name}</span>{/if}</button>
  {/each}
  {#if freeSlot !== null && chips.length}
    <button
      type="button"
      class="ff-hcues__add"
      style:grid-area={placeOf(freeSlot)}
      style:grid-column={columnOf(false)}
      style:grid-row={full ? '1' : undefined}
      title={withKey(`Hot cue ${slotLetter(freeSlot)}: set it at the playhead`, deckAction(deck.state.id, 'cues.hot.add', 'deck.other.hot.add'))}
      aria-label="Add hot cue"
      data-next-pad={slotLetter(freeSlot)}
      disabled={!track}
      onclick={() => addHotCueAtPlayhead(null, deck)}>+</button>
  {/if}
  {#if editing && editingChip && track}
    <div class="ff-hcues__editor" style:left="{editing.left}px" style:bottom="{editing.bottom}px">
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
  .ff-hcues {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: repeat(4, 21px);
    align-content: start;
    gap: 5px;
  }
  .ff-hcues--split {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .ff-hcues--full {
    grid-template-columns: minmax(0, 1fr) var(--add);
  }
  .ff-hcues__cell {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    height: 21px;
    padding: 0 var(--ff-space-2) 0 3px;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-sm);
    background: var(--ff-surface);
    color: var(--ff-text-mid);
    font: var(--ff-type-label) / 1 var(--ff-font-mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: pointer;
  }
  .ff-hcues__cell:hover {
    border-color: var(--ff-border-hover);
    background: var(--ff-elev);
    color: var(--ff-text);
  }
  .ff-hcues__cell:focus-visible {
    outline: 1px solid var(--ff-text-mid);
    outline-offset: -1px;
  }
  .ff-hcues__cell b {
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
  .ff-hcues__cell--remove {
    opacity: 0.7;
  }
  .ff-hcues__time {
    flex: none;
  }
  .ff-hcues__name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--ff-muted);
    font: var(--ff-type-small) / 1.3 var(--ff-font);
    text-align: left;
  }
  /* The next cell: the same box, drawn as a place still to fill. */
  .ff-hcues__add {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    height: 21px;
    padding: 0 0 1px;
    border: 1px dashed var(--ff-border-hover);
    border-radius: var(--ff-radius-sm);
    background: transparent;
    color: var(--ff-text-mid);
    font: 500 14px / 1 var(--ff-font);
    cursor: pointer;
  }
  .ff-hcues__add:hover:not(:disabled) {
    border-style: solid;
    background: var(--ff-elev);
    color: var(--ff-text);
  }
  .ff-hcues__add:disabled {
    border-color: var(--ff-border);
    color: var(--ff-faint);
    cursor: default;
  }
  .ff-hcues__add:focus-visible {
    outline: 1px solid var(--ff-text-mid);
    outline-offset: -1px;
  }
  .ff-hcues__editor {
    position: absolute;
    z-index: 30;
    width: 264px;
  }
</style>
