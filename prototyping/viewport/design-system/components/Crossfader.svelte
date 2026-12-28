<script>
  /*
    The crossfader, vertical beside the stacked decks: A at the top (-1), both in the centre (0), B at the bottom (1).
    Drag the cap or anywhere on the slot: the cap moves with the pointer and never jumps to it, so a click cannot cut
    the mix. Double-click centres, Shift is fine, arrow keys move it the way they point. A drag leaves the keyboard
    focus where it was.
    It is as tall as its container, or `length` px of slot.
  */
  import './crossfader.css';
  import { verticalDrag } from '../utils/vertical-drag.js';

  const CAP_H = 16;
  const TICKS = [0, 0.25, 0.5, 0.75, 1];
  const FINE = 0.2;
  const KEY_STEP = 0.1;
  const KEY_STEP_FINE = 0.02;
  const KEY_STEP_PAGE = 0.5;

  /**
   * `lockedAt` (-1 or 1): the other deck is empty, the cap rests at that end and the far end is dimmed.
   * `state` is a still picture of a pointer state, for artboards.
   * @type {{ value?: number, disabled?: boolean, lockedAt?: number | null, onChange?: (value: number) => void, length?: number, state?: 'rest' | 'hover' | 'drag' }}
   */
  let { value = 0, disabled = false, lockedAt = undefined, onChange = undefined, length = undefined, state: still = 'rest' } = $props();

  let el = $state(null);
  let measured = $state(0);
  let dragging = $state(false);
  let stopDrag = null;

  let locked = $derived(lockedAt !== undefined && lockedAt !== null);
  let inert = $derived(disabled || locked);
  let v = $derived(Math.max(-1, Math.min(1, (locked ? Number(lockedAt) : Number(value)) || 0)));
  let travel = $derived(Math.max(1, (length ?? measured) - CAP_H));

  const at = (frac) => Math.round(CAP_H / 2 + frac * travel);
  const clamp = (n) => Math.max(-1, Math.min(1, Math.round(n * 1000) / 1000));

  let valueText = $derived(v <= -1 ? 'A only' : v >= 1 ? 'B only' : v === 0 ? 'Both' : `${Math.round(Math.abs(v) * 100)}% towards ${v < 0 ? 'A' : 'B'}`);

  function change(next) {
    if (next !== v) onChange?.(next);
  }

  function onpointerdown(e) {
    if (inert || e.button !== 0) return;
    let raw = v;
    stopDrag?.();
    stopDrag = verticalDrag(el, e, {
      onStart: () => (dragging = true),
      onMove: (dy, ev) => {
        raw += ((dy * 2) / travel) * (ev.shiftKey ? FINE : 1);
        change(clamp(raw));
      },
      onEnd: () => (dragging = false),
    });
  }

  $effect(() => {
    if (inert) stopDrag?.();
  });

  function onkeydown(e) {
    if (inert || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = e.shiftKey ? KEY_STEP_FINE : KEY_STEP;
    let next;
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = v - step;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = v + step;
    else if (e.key === 'PageUp') next = v - KEY_STEP_PAGE;
    else if (e.key === 'PageDown') next = v + KEY_STEP_PAGE;
    else if (e.key === 'Home') next = -1;
    else if (e.key === 'End') next = 1;
    else return;
    e.preventDefault();
    e.stopPropagation();
    change(clamp(next));
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  bind:this={el}
  class="ff-xfade"
  class:ff-xfade--fill={length === undefined}
  class:ff-xfade--hover={still === 'hover'}
  class:ff-xfade--drag={dragging || still === 'drag'}
  class:ff-xfade--inert={inert}
  class:ff-xfade--disabled={disabled && !locked}
  class:ff-xfade--no-a={locked && v > 0}
  class:ff-xfade--no-b={locked && v < 0}
  role="slider"
  tabindex={inert ? -1 : 0}
  aria-label="Crossfader"
  aria-orientation="vertical"
  aria-valuemin={-100}
  aria-valuemax={100}
  aria-valuenow={Math.round(v * 100)}
  aria-valuetext={valueText}
  aria-disabled={inert}
  title={inert ? undefined : 'Crossfader: double-click for the centre'}
  {onpointerdown}
  onmousedown={(e) => e.preventDefault()}
  ondblclick={() => !inert && change(0)}
  {onkeydown}>
  <span class="ff-xfade__end" class:ff-xfade__end--lit={v < 0.98}>A</span>
  <div class="ff-xfade__body" style:height={length === undefined ? undefined : `${length}px`} bind:clientHeight={measured}>
    {#each TICKS as t (t)}
      <span class="ff-xfade__tick" class:ff-xfade__tick--mid={t === 0.5} class:ff-xfade__tick--a={t < 0.5} class:ff-xfade__tick--b={t > 0.5} style:top="{at(t)}px"></span>
    {/each}
    <span class="ff-xfade__slot"></span>
    <span class="ff-xfade__cap" style:top="{at((v + 1) / 2)}px"></span>
  </div>
  <span class="ff-xfade__end" class:ff-xfade__end--lit={v > -0.98}>B</span>
</div>
