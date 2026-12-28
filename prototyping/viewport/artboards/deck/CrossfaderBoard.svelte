<script>
  import { Crossfader } from '../../design-system/svelte.js';
  import StateBoard from './StateBoard.svelte';

  const STATES = [
    { name: 'All A', value: -1 },
    { name: 'Centre', value: 0 },
    { name: 'All B', value: 1 },
    { name: 'Hover', value: 0, state: 'hover' },
    { name: 'Dragging', value: -0.35, state: 'drag' },
    { name: 'Deck B empty', value: -1, lockedAt: -1 },
    { name: 'Deck A empty', value: 1, lockedAt: 1 },
    { name: 'Disabled', value: -1, disabled: true },
  ];

  let value = $state(-0.35);
</script>

<StateBoard states={STATES} zoom={3} cell={110}>
  {#snippet control(s)}
    <Crossfader length={139} value={s.value} state={s.state} lockedAt={s.lockedAt} disabled={s.disabled} />
  {/snippet}
  <div data-live="fader" style="height:180px"><Crossfader {value} onChange={(v) => (value = v)} /></div>
  <span style="font:var(--ff-type-num) var(--ff-font-mono);color:var(--ff-text-mid)">{value.toFixed(3)} (as tall as its container)</span>
</StateBoard>
