<script>
  /*
    Filter knob of a deck, 270 degrees of travel. 12 o'clock is off (a detent, marked by the tick in the gap of the
    ring), left takes the mids out, right is high-pass (the bass goes first); the lit arc runs from the detent to the pointer.
    Drag up or down, Shift for fine, double-click or Mod+click for off, arrow keys when focused. A drag leaves the
    keyboard focus where it was, so the arrow keys keep moving through the track list.
  */
  import './filter-knob.css';
  import { filterLabel, filterSide, snapFilter, stepFilter } from '../utils/filter.js';
  import { verticalDrag } from '../utils/vertical-drag.js';

  const uid = $props.id();

  const VALUE_PER_PX = 0.01;
  const FINE = 0.2;
  const KEY_STEP = 0.05;
  const KEY_STEP_FINE = 0.01;
  const KEY_STEP_PAGE = 0.2;

  /**
   * `onReset` replaces `onChange(0)` for a reset. `state` is a still picture of a pointer state, for artboards.
   * @type {{ value?: number, disabled?: boolean, label?: string, onChange?: (value: number) => void, onReset?: () => void, state?: 'rest' | 'hover' | 'drag' }}
   */
  let { value = 0, disabled = false, label = 'Filter', onChange = undefined, onReset = undefined, state: still = 'rest' } = $props();

  const C = 24;
  const R = 21;
  const SWEEP = 135;
  const GAP = 9;

  function point(deg, r) {
    const a = (deg * Math.PI) / 180;
    return [C + r * Math.sin(a), C - r * Math.cos(a)];
  }

  function arc(from, to) {
    const [x1, y1] = point(from, R);
    const [x2, y2] = point(to, R);
    return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${R} ${R} 0 0 ${to > from ? 1 : 0} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }

  const TRACK_MID = arc(-SWEEP, -GAP);
  const TRACK_HP = arc(GAP, SWEEP);

  let el = $state(null);
  let dragging = $state(false);
  let stopDrag = null;

  let v = $derived(Math.max(-1, Math.min(1, Number(value) || 0)));
  let deg = $derived(v * SWEEP);
  let side = $derived(filterSide(v));
  let tip = $derived(point(deg, 13.5));
  let tail = $derived(point(deg, 5.5));
  let held = $derived(dragging || still === 'drag');

  function change(next) {
    if (next !== v) onChange?.(next);
  }

  function reset() {
    if (onReset) onReset();
    else change(0);
  }

  function onpointerdown(e) {
    if (disabled || e.button !== 0) return;
    if (e.metaKey || e.ctrlKey) {
      reset();
      return;
    }
    let raw = v;
    stopDrag?.();
    stopDrag = verticalDrag(el, e, {
      onStart: () => (dragging = true),
      onMove: (dy, ev) => {
        raw = Math.max(-1, Math.min(1, raw - dy * VALUE_PER_PX * (ev.shiftKey ? FINE : 1)));
        change(snapFilter(raw));
      },
      onEnd: () => (dragging = false),
    });
  }

  $effect(() => {
    if (disabled) stopDrag?.();
  });

  function onkeydown(e) {
    if (disabled || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = e.shiftKey ? KEY_STEP_FINE : KEY_STEP;
    let next;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = stepFilter(v, step);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = stepFilter(v, -step);
    else if (e.key === 'PageUp') next = stepFilter(v, KEY_STEP_PAGE);
    else if (e.key === 'PageDown') next = stepFilter(v, -KEY_STEP_PAGE);
    else if (e.key === 'Home') next = -1;
    else if (e.key === 'End') next = 1;
    else return;
    e.preventDefault();
    e.stopPropagation();
    change(next);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  bind:this={el}
  class="ff-knob"
  class:ff-knob--on={side !== 0}
  class:ff-knob--hover={still === 'hover'}
  class:ff-knob--drag={held}
  class:ff-knob--disabled={disabled}
  role="slider"
  tabindex={disabled ? -1 : 0}
  aria-label={label}
  aria-valuemin={-100}
  aria-valuemax={100}
  aria-valuenow={Math.round(v * 100)}
  aria-valuetext={filterLabel(v)}
  aria-disabled={disabled}
  title={disabled || held ? undefined : `${label}: left takes the mids out, right the bass. Drag up or down, Shift for fine, double-click for off`}
  {onpointerdown}
  onmousedown={(e) => e.preventDefault()}
  ondblclick={() => !disabled && reset()}
  {onkeydown}>
  <svg class="ff-knob__svg" viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="{uid}-skirt" x1="0" y1="0" x2="0" y2="1"><stop class="ff-knob__skirt-hi" offset="0" /><stop class="ff-knob__skirt-mid" offset="0.5" /><stop class="ff-knob__skirt-lo" offset="1" /></linearGradient>
      <linearGradient id="{uid}-top" x1="0" y1="0" x2="0" y2="1"><stop class="ff-knob__top-hi" offset="0" /><stop class="ff-knob__top-lo" offset="1" /></linearGradient>
      <linearGradient id="{uid}-rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.34" /><stop offset="0.45" stop-color="#fff" stop-opacity="0.04" /><stop offset="1" stop-color="#fff" stop-opacity="0" /></linearGradient>
    </defs>
    <path class="ff-knob__track" d={TRACK_MID} />
    <path class="ff-knob__track" d={TRACK_HP} />
    {#if Math.abs(deg) > GAP}<path class="ff-knob__fill" d={arc(side * GAP, deg)} />{/if}
    <line class="ff-knob__detent" x1={C} y1="1.2" x2={C} y2="5.2" />
    <circle class="ff-knob__shadow" cx={C} cy="25.6" r="16.4" />
    <circle class="ff-knob__skirt" cx={C} cy={C} r="16" fill="url(#{uid}-skirt)" />
    <circle class="ff-knob__rim" cx={C} cy={C} r="15.4" stroke="url(#{uid}-rim)" />
    <circle class="ff-knob__top" cx={C} cy={C} r="12.2" fill="url(#{uid}-top)" />
    <line class="ff-knob__pointer" x1={tail[0]} y1={tail[1]} x2={tip[0]} y2={tip[1]} />
  </svg>
  <span class="ff-knob__ends"><span class:ff-knob__end--lit={side < 0}>MID</span><span class:ff-knob__end--lit={side > 0}>HP</span></span>
  {#if held}<span class="ff-knob__readout">{filterLabel(v)}</span>{/if}
</div>
