<!--
  PlayedKeyPopup.svelte - The picker of the key a deck plays in (the big player's key field, on a click).

  It lists the twelve keys the track can be shifted to, six semitones up to five down around its own key, each in its
  colour. A pick shifts the pitch by the nearest way there; the stored key of the track stays what it is (a right-click
  on the field edits that one).
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { keyColor } from '$ds';
  import Popover from './Popover.svelte';
  import { camelotOfKey, formatShift, keyCells, shiftedKey } from '../lib/tempo.ts';

  let {
    anchor,
    analysedKey,
    keyNow,
    shifted,
    onPick,
    onReset,
    onClose,
  }: {
    anchor: HTMLElement | undefined;
    analysedKey: string;
    keyNow: string;
    /** Whether the deck plays in another key than the track's own. */
    shifted: boolean;
    onPick: (key: string) => void;
    onReset: () => void;
    onClose: () => void;
  } = $props();

  const UP = 6;
  const DOWN = 5;
  const names = new Map([...keyCells(true), ...keyCells(false)].map((cell) => [cell.camelot, cell.name]));

  let options = $derived(
    Array.from({ length: UP + DOWN + 1 }, (_, i) => UP - i).map((semitones) => {
      const key = shiftedKey(analysedKey, semitones) ?? '';
      const camelot = camelotOfKey(key) ?? '';
      return { semitones, key, other: key === camelot ? (names.get(camelot) ?? '') : camelot };
    }),
  );

  let list: HTMLElement | undefined = $state();

  $effect(() => {
    untrack(() => (list?.querySelector<HTMLElement>('[aria-checked="true"]') ?? list?.querySelector<HTMLElement>('button'))?.focus());
  });

  function onListKeyDown(event: KeyboardEvent) {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step) return;
    const buttons = [...(list?.querySelectorAll<HTMLElement>('button') ?? [])];
    const from = buttons.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    event.stopPropagation();
    buttons[Math.max(0, Math.min(buttons.length - 1, from + step))]?.focus();
  }
</script>

<Popover {anchor} preferAbove width={172} dense title="Played key" label="Played key" {onClose}>
  {#snippet heading()}
    <span class="ff-popover__name">Played key</span>
    <button type="button" class="ff-popover__link" disabled={!shifted} onclick={onReset}>Reset</button>
  {/snippet}
  <div class="ff-pkey" role="radiogroup" tabindex="-1" aria-label="Played key" bind:this={list} onkeydown={onListKeyDown}>
    {#each options as option (option.semitones)}
      <button
        type="button"
        role="radio"
        class="ff-pkey__row"
        class:ff-pkey__row--on={option.key === keyNow}
        style:--kc={keyColor(option.key)}
        aria-checked={option.key === keyNow}
        aria-label="{option.key}, {option.semitones === 0 ? 'the key of the track' : formatShift(option.semitones)}"
        data-key={option.key}
        onclick={() => onPick(option.key)}>
        <b>{option.key}</b>
        <span class="ff-pkey__other">{option.other}</span>
        <span class="ff-pkey__st">{option.semitones === 0 ? 'track' : formatShift(option.semitones).replace('−', '-').replace(' st', '')}</span>
      </button>
    {/each}
  </div>
</Popover>

<style>
  .ff-pkey {
    display: flex;
    flex-direction: column;
    margin: 0 calc(-1 * var(--ff-space-2));
    outline: none;
  }
  .ff-pkey__row {
    display: flex;
    align-items: center;
    gap: var(--ff-space-4);
    height: 18px;
    padding: 0 var(--ff-space-3);
    border: none;
    border-radius: var(--ff-radius-sm);
    background: none;
    text-align: left;
    cursor: pointer;
    outline: none;
  }
  .ff-pkey__row b {
    width: 30px;
    font: 600 var(--ff-type-caption) var(--ff-font-mono);
    color: var(--kc);
  }
  .ff-pkey__other {
    flex: 1 1 0;
    font: var(--ff-type-caption) var(--ff-font);
    color: var(--ff-text-mid);
  }
  .ff-pkey__st {
    font: var(--ff-type-label) var(--ff-font-mono);
    font-variant-numeric: tabular-nums;
    color: var(--ff-muted);
  }
  .ff-pkey__row:hover,
  .ff-pkey__row:focus-visible {
    background: var(--ff-hover);
  }
  .ff-pkey__row--on,
  .ff-pkey__row--on:hover,
  .ff-pkey__row--on:focus-visible {
    background: color-mix(in srgb, var(--kc) 18%, transparent);
  }
  .ff-pkey__row--on .ff-pkey__other {
    color: var(--ff-text);
  }
</style>
