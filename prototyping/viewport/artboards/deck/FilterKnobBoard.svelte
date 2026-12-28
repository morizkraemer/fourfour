<script>
  import { FilterKnob, filterLabel } from '../../design-system/svelte.js';
  import StateBoard from './StateBoard.svelte';

  const STATES = [
    { name: 'Off', value: 0 },
    { name: 'Low-pass', value: -0.6 },
    { name: 'High-pass', value: 0.45 },
    { name: 'Hover', value: 0, state: 'hover' },
    { name: 'Dragging', value: 0.8, state: 'drag' },
    { name: 'No track', value: 0, disabled: true },
  ];

  let a = $state(-0.35);
  let b = $state(0);
</script>

<StateBoard states={STATES} zoom={4} cell={210} big="260px">
  {#snippet control(s)}
    <FilterKnob value={s.value} state={s.state} disabled={s.disabled} />
  {/snippet}
  <div data-live="knobs" style="display:flex;gap:var(--ff-space-8);padding-top:var(--ff-space-7)">
    <FilterKnob label="Filter deck A" value={a} onChange={(v) => (a = v)} />
    <FilterKnob label="Filter deck B" value={b} onChange={(v) => (b = v)} onReset={() => (b = 0)} />
  </div>
  <span style="font:var(--ff-type-num) var(--ff-font-mono);color:var(--ff-text-mid)">A {filterLabel(a)} / B {filterLabel(b)}</span>
</StateBoard>
