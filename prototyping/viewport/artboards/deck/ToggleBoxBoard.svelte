<script>
  import { ToggleBox } from '../../design-system/svelte.js';
  import StateBoard from './StateBoard.svelte';

  const STATES = [
    { name: 'Off' },
    { name: 'Off, hover', state: 'hover' },
    { name: 'On', on: true },
    { name: 'On, hover', on: true, state: 'hover' },
    { name: 'No track', disabled: true },
  ];

  let on = $state({ MASTER: true, SYNC: false, MT: true, Q: true });
</script>

<StateBoard states={STATES} zoom={2.5}>
  {#snippet control(s)}
    <ToggleBox label="SYNC" on={s.on} state={s.state} disabled={s.disabled} />
  {/snippet}
  <div data-live="toggles" style="display:flex;align-items:center;gap:var(--ff-space-3)">
    {#each ['MASTER', 'SYNC', 'MT'] as label (label)}
      <ToggleBox {label} on={on[label]} onToggle={() => (on[label] = !on[label])} />
    {/each}
    <ToggleBox small label="Q" title="Quantize" on={on.Q} onToggle={() => (on.Q = !on.Q)} />
    <ToggleBox small label="Q" />
    <ToggleBox small label="Q" disabled />
  </div>
</StateBoard>
