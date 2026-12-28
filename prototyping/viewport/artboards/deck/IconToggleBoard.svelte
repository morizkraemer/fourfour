<script>
  import { IconToggle } from '../../design-system/svelte.js';
  import StateBoard from './StateBoard.svelte';

  const STATES = [
    { name: 'Off' },
    { name: 'Hover', state: 'hover' },
    { name: 'Armed', on: true },
    { name: 'No track', disabled: true },
  ];

  let armed = $state('B');
</script>

<StateBoard states={STATES} zoom={2.5}>
  {#snippet control(s)}
    <IconToggle icon="refresh-cw" title="Hotswap" on={s.on} state={s.state} disabled={s.disabled} />
  {/snippet}
  <div data-live="hotswap" style="display:flex;gap:var(--ff-space-4)">
    {#each ['A', 'B'] as id (id)}
      <IconToggle icon="refresh-cw" title="Hotswap into deck {id} (H)" on={armed === id} onToggle={() => (armed = armed === id ? null : id)} />
    {/each}
  </div>
</StateBoard>
