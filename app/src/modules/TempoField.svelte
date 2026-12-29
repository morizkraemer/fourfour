<!--
  TempoField.svelte — one value of the player's tempo bar: − value + with a fixed width.

  Click the value to type over it (Enter or blur commits, Esc cancels). Drag it up or down to change
  it; the pointer is locked while dragging so the drag runs past the screen edge. Alt-click or
  double-click resets it. Alt makes − / + and drags fine, Shift makes drags coarse.
  With `onEdit`, a right-click or Shift+Enter opens the editor of the stored value behind it.
  `fill` is the 24 px one of the big player: as wide as its row, greyed instead of faded without a value. There it has no
  - / + (`stepper` off): two small arrows at its edge say that it is dragged, Shift makes drags and arrow keys fine
  (`fine="shift"`), and with `onPick` a click opens a picker instead of the typing (Enter still types).
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Icon } from '$ds';
  import { nativeListener } from '$ds/components/nativeListener.js';
  import { tierOf, type Tier } from '../lib/tempo.ts';

  const DRAG_THRESHOLD_PX = 3;

  let {
    label,
    text,
    width = undefined,
    pxPerUnit,
    color = undefined,
    disabled = false,
    stepper = true,
    fill = false,
    fine = 'alt',
    valueEl = $bindable(),
    hint = '',
    editText = text,
    editSignal = 0,
    onStep,
    onSet,
    onReset,
    onEdit,
    onPick,
  }: {
    label: string;
    text: string;
    width?: string;
    pxPerUnit: number;
    color?: string;
    disabled?: boolean;
    stepper?: boolean;
    fill?: boolean;
    fine?: 'alt' | 'shift';
    valueEl?: HTMLElement;
    hint?: string;
    editText?: string;
    editSignal?: number;
    onStep: (units: number, tier: Tier, fromButton: boolean) => void;
    onSet: (typed: string) => boolean;
    onReset?: () => void;
    onEdit?: () => void;
    onPick?: () => void;
  } = $props();

  type Keys = { altKey: boolean; shiftKey: boolean };
  /** How big a step is: Alt fine and Shift coarse, or with `fine="shift"` Shift (and Alt) fine. */
  const tier = (keys: Keys): Tier => (fine === 'shift' ? (keys.shiftKey || keys.altKey ? 'fine' : 'normal') : tierOf(keys));
  let bare = $derived(!stepper);
  let how = $derived.by(() => {
    const drag = fine === 'shift' ? 'Drag up or down to change, with Shift in finer steps' : 'Drag to change';
    const click = onPick ? 'click to pick' : 'click to type';
    return `${drag}, ${click}${onReset ? ', double-click or Alt-click to reset' : ''}`;
  });

  let editing = $state(false);
  let draft = $state('');
  let invalid = $state(false);
  let dragging = $state(false);
  let inputEl: HTMLInputElement | undefined = $state();

  $effect(() => {
    if (editing && inputEl) {
      inputEl.focus();
      inputEl.select();
    }
  });

  let seenEditSignal = untrack(() => editSignal);
  $effect(() => {
    if (editSignal === seenEditSignal) return;
    seenEditSignal = editSignal;
    if (!disabled) startEditing();
  });

  function startEditing() {
    draft = editText;
    invalid = false;
    editing = true;
  }

  function finishEditing(commit: boolean) {
    if (!editing) return;
    if (commit && draft.trim() !== '' && !onSet(draft)) {
      invalid = true;
      return;
    }
    editing = false;
  }

  function onInputKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      finishEditing(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finishEditing(false);
    }
  }

  function onInputBlur() {
    if (!editing) return;
    if (draft.trim() !== '') onSet(draft);
    editing = false;
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || disabled || editing) return;
    event.preventDefault();
    if (event.altKey) {
      onReset?.();
      return;
    }
    let lastY = event.clientY;
    let travelled = 0;
    let accumulated = 0;
    let locked = false;

    function onMove(move: PointerEvent) {
      const movement = move.movementY || move.clientY - lastY;
      lastY = move.clientY;
      travelled += Math.abs(movement);
      if (!dragging) {
        if (travelled < DRAG_THRESHOLD_PX) return;
        dragging = true;
        document.body.classList.add('ff-tempo-dragging');
        if (!locked) {
          locked = true;
          try {
            void Promise.resolve(valueEl?.requestPointerLock()).catch(() => {});
          } catch {}
        }
      }
      accumulated -= movement;
      const units = Math.trunc(accumulated / pxPerUnit);
      if (units !== 0) {
        onStep(units, tier(move), false);
        accumulated -= units * pxPerUnit;
      }
    }

    function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('ff-tempo-dragging');
      if (locked && document.pointerLockElement === valueEl) document.exitPointerLock();
      if (dragging) dragging = false;
      else if (onPick) onPick();
      else startEditing();
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (editing || disabled) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey && onEdit) onEdit();
      else startEditing();
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      onStep(event.key === 'ArrowUp' ? 1 : -1, tier(event), true);
    }
  }

  function onContextMenu(event: MouseEvent) {
    if (!onEdit || editing) return;
    event.preventDefault();
    if (!disabled) onEdit();
  }

  function onDoubleClick() {
    if (disabled) return;
    editing = false;
    onReset?.();
  }
</script>

<div class="ff-tfield" class:ff-tfield--bare={!stepper} class:ff-tfield--fill={fill} class:ff-tfield--disabled={disabled} class:ff-tfield--editing={editing} role="group" aria-label={label}>
  {#if stepper}
    <button
      type="button"
      class="ff-tfield__btn"
      title={`Lower ${label}`}
      aria-label={`Lower ${label}`}
      {disabled}
      onclick={(event) => onStep(-1, tier(event), true)}><Icon name="minus" size={11} /></button>
  {/if}
  <div
    class="ff-tfield__value"
    class:ff-tfield__value--dragging={dragging}
    style:width={width}
    bind:this={valueEl}
    role="spinbutton"
    tabindex={disabled ? -1 : 0}
    aria-label={label}
    aria-valuetext={text}
    title={disabled ? undefined : [bare ? how : onReset ? 'Click to type, drag to change, double-click or Alt-click to reset' : 'Click to type, drag to change', hint].filter(Boolean).join('. ')}
    onpointerdown={onPointerDown}
    onkeydown={onKeyDown}
    oncontextmenu={onContextMenu}
    ondblclick={onDoubleClick}>
    {#if editing}
      <input
        bind:this={inputEl}
        bind:value={draft}
        class="ff-tfield__input"
        class:ff-tfield__input--invalid={invalid}
        type="text"
        spellcheck="false"
        autocomplete="off"
        aria-label={label}
        style:color={color}
        {@attach nativeListener('keydown', onInputKeyDown)}
        oninput={() => (invalid = false)}
        onblur={onInputBlur} />
    {:else}
      <span class="ff-tfield__text" style:color={color}>{text}</span>
      {#if bare && fill && !disabled}
        <svg class="ff-tfield__grip" viewBox="0 0 7 12" width="7" height="12" aria-hidden="true"><path d="M1 4.5L3.5 2L6 4.5M1 7.5L3.5 10L6 7.5" /></svg>
      {/if}
    {/if}
  </div>
  {#if stepper}
    <button
      type="button"
      class="ff-tfield__btn"
      title={`Raise ${label}`}
      aria-label={`Raise ${label}`}
      {disabled}
      onclick={(event) => onStep(1, tier(event), true)}><Icon name="plus" size={11} /></button>
  {/if}
</div>

<style>
  .ff-tfield {
    display: inline-flex;
    align-items: stretch;
    flex: none;
    height: 22px;
    box-sizing: border-box;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-sm);
    background: var(--ff-bg);
    overflow: hidden;
    user-select: none;
  }
  .ff-tfield--editing {
    border-color: var(--ff-accent);
  }
  .ff-tfield--disabled {
    opacity: 0.45;
  }
  .ff-tfield__btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--ff-muted);
    cursor: pointer;
  }
  .ff-tfield__btn:hover:not(:disabled) {
    background: var(--ff-hover);
    color: var(--ff-text);
  }
  .ff-tfield__btn:active:not(:disabled) {
    background: var(--ff-select);
  }
  .ff-tfield__value {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    border-left: 1px solid var(--ff-border);
    border-right: 1px solid var(--ff-border);
    font-family: var(--ff-font-mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: var(--ff-text);
    cursor: ns-resize;
    outline: none;
  }
  .ff-tfield--bare .ff-tfield__value {
    border: none;
  }
  .ff-tfield--fill {
    flex: 1 1 0;
    min-width: 0;
    height: 24px;
    border-radius: var(--ff-radius-md);
  }
  .ff-tfield--fill .ff-tfield__btn {
    flex: none;
    width: 24px;
    color: var(--ff-text-mid);
  }
  .ff-tfield--fill .ff-tfield__value {
    flex: 1 1 0;
    min-width: 0;
    font-size: var(--ff-type-compact);
  }
  /* Without - and +: the arrows at the edge say "drag me", stronger under the pointer. */
  .ff-tfield--bare.ff-tfield--fill .ff-tfield__value {
    position: relative;
  }
  .ff-tfield--bare.ff-tfield--fill:not(.ff-tfield--disabled):hover {
    border-color: var(--ff-border-hover);
  }
  .ff-tfield__grip {
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    fill: none;
    stroke: var(--ff-faint);
    stroke-width: 1.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    pointer-events: none;
  }
  .ff-tfield__value:hover .ff-tfield__grip,
  .ff-tfield__value:focus-visible .ff-tfield__grip,
  .ff-tfield__value--dragging .ff-tfield__grip {
    stroke: var(--ff-text);
  }
  .ff-tfield__value:hover,
  .ff-tfield__value:focus-visible {
    background: var(--ff-hover);
  }
  .ff-tfield__value--dragging {
    background: var(--ff-select);
  }
  .ff-tfield--fill.ff-tfield--disabled {
    border-color: var(--ff-border);
    opacity: 1;
  }
  .ff-tfield--fill.ff-tfield--disabled .ff-tfield__btn,
  .ff-tfield--fill.ff-tfield--disabled .ff-tfield__value {
    background: transparent;
    color: var(--ff-faint);
    cursor: default;
  }
  .ff-tfield__text {
    white-space: nowrap;
  }
  .ff-tfield__input {
    width: 100%;
    height: 100%;
    min-width: 0;
    padding: 0;
    box-sizing: border-box;
    border: none;
    background: var(--ff-elev);
    caret-color: var(--ff-accent);
    font: inherit;
    text-align: center;
    color: var(--ff-text);
    outline: none;
  }
  .ff-tfield__input::selection {
    background: color-mix(in srgb, var(--ff-accent) 22%, transparent);
    color: inherit;
  }
  .ff-tfield--editing:has(.ff-tfield__input--invalid) {
    border-color: var(--ff-danger);
  }
  :global(body.ff-tempo-dragging),
  :global(body.ff-tempo-dragging *) {
    cursor: ns-resize !important;
    user-select: none !important;
  }
</style>
