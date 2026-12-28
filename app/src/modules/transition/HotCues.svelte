<!--
  HotCues.svelte - The hot cues of one deck that are set, as cells right of CUE and play. Up to four stand in one column
  over the whole width, with their names if that is two columns wide; more stand in two, A to D and E to H, each letter
  in its own place. Press jumps and plays, right-click renames, recolours or deletes, Alt-click deletes.
-->
<script lang="ts">
  import { CueEditor } from '$ds';
  import { nativeListener } from '$ds/components/nativeListener.js';
  import type { Deck } from '../../stores/decks.svelte.ts';
  import { altKey } from '../../stores/alt-key.svelte.ts';
  import { cuesOf } from '../../stores/cues.svelte.ts';
  import { deleteCue, deleteHotCue, recolorCue, renameCue, triggerHotCue } from '../../stores/cue-actions.ts';
  import { CUE_PALETTE, cueChip, hotCues, type CueChip } from '../../lib/cues.ts';
  import { padAction, padFace } from '../../lib/padModifier.ts';
  import { CUE_ROWS, cueColumns, type CueColumns } from './layout.ts';

  let { deck, columns }: { deck: Deck; columns: CueColumns } = $props();

  let track = $derived(deck.state.track);
  let chips = $derived(hotCues(cuesOf(track?.id)).map(cueChip));
  let split = $derived(cueColumns(chips.length) === 2);
  /** One column over the width of two has room for the names. */
  let named = $derived(columns === 2 && !split);

  let editing = $state<{ trackId: number; slot: number; left: number; bottom: number } | null>(null);
  let editingChip = $derived(editing && editing.trackId === track?.id ? (chips.find((chip) => chip.slot === editing?.slot) ?? null) : null);

  const placeOf = (chip: CueChip) => (split ? `${((chip.slot - 1) % CUE_ROWS) + 1} / ${chip.slot > CUE_ROWS ? 2 : 1}` : undefined);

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

<div class="ff-hcues" class:ff-hcues--split={split} role="group" aria-label="Hot cues of deck {deck.state.id.toUpperCase()}">
  {#each chips as chip (chip.key)}
    <button
      type="button"
      class="ff-hcues__cell"
      class:ff-hcues__cell--remove={altKey.held}
      style:--cue-color={chip.color}
      style:grid-area={placeOf(chip)}
      title="{chip.label}: jump and play (right-click to rename, recolour or delete)"
      aria-label="Hot cue {chip.label}"
      data-pad={chip.letter}
      {@attach nativeListener('pointerdown', (e: PointerEvent) => e.button === 0 && press(chip, e.altKey))}
      {@attach nativeListener('click', (e: MouseEvent) => e.detail === 0 && press(chip, e.altKey))}
      {@attach nativeListener('contextmenu', (e: MouseEvent) => openEditor(e, chip))}><b>{padFace(chip.letter, true, altKey.held)}</b><span class="ff-hcues__time">{chip.time}</span>{#if named && chip.name}<span class="ff-hcues__name">{chip.name}</span>{/if}</button>
  {:else}
    <span class="ff-hcues__none">No hotcues</span>
  {/each}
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
  .ff-hcues__none {
    align-self: center;
    padding-left: 4px;
    color: var(--ff-faint);
    font-size: var(--ff-type-small);
    white-space: nowrap;
    user-select: none;
  }
  .ff-hcues__editor {
    position: absolute;
    z-index: 30;
    width: 264px;
  }
</style>
