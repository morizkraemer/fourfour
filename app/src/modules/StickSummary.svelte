<script>
  import { Button, Icon } from '$ds';
  import { library, ejectVolume } from '../stores/library.svelte.ts';
  import { sticks, stickName, stickSpace } from '../stores/sticks.svelte.ts';
  import {
    stickPending,
    statusOfStick,
    syncStick,
    isStickSyncBusy,
    toggleStickProblem,
    answerHeldAsk,
    cancelCountdown,
    undoDirectAdd,
    toggleAutoSync,
  } from '../stores/stick-sync.svelte.ts';
  import { autoSyncOn, directAdds, requestStickSetup, stickCountdown, stickHeld } from '../stores/stick-asks.svelte.ts';
  import { addAskText } from '../lib/stickAsks.ts';
  import { syncAge } from '../lib/stickDrop.ts';
  import { spaceIsLow } from '../lib/stickKeep.ts';
  import StickDot from './StickDot.svelte';

  let { volumePath, foot = false, part = 'all' } = $props();

  const name = $derived(stickName(volumePath));
  const capacity = $derived(sticks.capacity[volumePath]);
  const space = $derived(stickSpace(capacity));
  const low = $derived(spaceIsLow(capacity));
  const status = $derived(statusOfStick(volumePath));
  const pending = $derived(stickPending.byPath[volumePath]);
  const lastSync = $derived(library.activeVolume === volumePath ? library.usbLastSync : null);
  const countdown = $derived(stickCountdown.byPath[volumePath]);
  const canSync = $derived((status.kind === 'pending' || status.kind === 'error') && !countdown);
  const held = $derived(stickHeld.byPath[volumePath]);
  const stickId = $derived(sticks.byPath[volumePath]?.stick_id);
  const auto = $derived(autoSyncOn(stickId));
  const undoable = $derived(countdown?.kind === 'added' && directAdds.has(volumePath));

  const detail = $derived.by(() => {
    if (status.kind === 'pending' && pending?.changes > 0) {
      const parts = [];
      if (pending.adds > 0) parts.push(`${pending.adds} to add`);
      if (pending.removes > 0) parts.push(`${pending.removes} to remove`);
      return parts.join(', ');
    }
    if (status.kind === 'idle' && lastSync) return `synced ${syncAge(lastSync.at)}`;
    return '';
  });
</script>

<div class="ff-sticksum" class:ff-sticksum--foot={foot} class:ff-sticksum--head={part === 'status'} data-stick-summary data-stick-panel-status={part === 'space' ? undefined : status.kind}>
  {#if part !== 'space'}
  <div class="ff-sticksum__line">
    {#if status.tone === 'problem'}
      <button
        type="button"
        class="ff-sticksum__state ff-sticksum__state--problem"
        data-stick-problem-open
        title="See what is going on"
        onclick={(e) => toggleStickProblem(volumePath, e.currentTarget)}
      >
        <StickDot tone="problem" label="" />
        <span class="ff-sticksum__text">{status.label}</span>
        <Icon name="chevron-right" size={12} />
      </button>
    {:else}
      <span class="ff-sticksum__state" role="status">
        <StickDot tone={status.tone} label="" />
        <span class="ff-sticksum__text">{status.label}</span>
        {#if detail}<span class="ff-sticksum__detail">{detail}</span>{/if}
      </span>
    {/if}
    <span class="ff-sticksum__actions">
      {#if status.kind === 'setup'}
        <span data-stick-setup-open><Button label="Set up" size="small" variant="primary" title="Choose what goes on {name}" onclick={() => requestStickSetup(volumePath)} /></span>
      {:else if countdown}
        <span class="ff-sticksum__count" data-stick-countdown>{countdown.secondsLeft}s</span>
        {#if undoable}
          <span data-stick-undo><Button label="Undo" size="small" title="Take it off {name} again" onclick={() => void undoDirectAdd(volumePath)} /></span>
        {:else}
          <span data-stick-cancel><Button label="Cancel" size="small" title="Do not sync now" onclick={() => cancelCountdown(volumePath)} /></span>
        {/if}
      {/if}
      {#if canSync}
        <Button label="Sync now" size="small" variant="primary" disabled={isStickSyncBusy()} title="Write the changes to {name}" onclick={() => void syncStick(volumePath)} />
      {/if}
      <Button icon="eject" iconOnly label="Eject" ariaLabel="Eject {name}" size="small" disabled={status.kind === 'syncing'} title="Eject {name}" onclick={() => void ejectVolume(volumePath)} />
    </span>
  </div>
  {#if held && held.ids.length > 0 && status.kind !== 'setup'}
    <div class="ff-sticksum__ask" data-stick-ask>
      <span class="ff-sticksum__asktext">{addAskText(held.names, name)}</span>
      <span class="ff-sticksum__actions">
        <span data-stick-ask-no><Button label="Not now" size="small" variant="ghost" onclick={() => void answerHeldAsk(volumePath, false)} /></span>
        <span data-stick-ask-yes><Button label="Add" size="small" variant="primary" onclick={() => void answerHeldAsk(volumePath, true)} /></span>
      </span>
    </div>
  {/if}
  {/if}
  {#if space && part !== 'status'}
    <div class="ff-sticksum__space" class:ff-sticksum__space--low={low} data-stick-capacity>
      <span class="ff-sticksum__bar" aria-hidden="true"><i style:width="{space.usedPct}%"></i></span>
      <span class="ff-sticksum__nums">{space.free} free<span class="ff-sticksum__total">{' '}of {space.total}</span></span>
    </div>
  {/if}
  {#if stickId && part !== 'status'}
    <span
      class="ff-checkbox ff-sticksum__auto"
      class:ff-checkbox--on={auto}
      role="checkbox"
      aria-checked={auto}
      tabindex="0"
      data-stick-auto
      onclick={() => toggleAutoSync(volumePath, !auto)}
      onkeydown={(e) => {
        if (e.key === ' ') {
          e.preventDefault();
          toggleAutoSync(volumePath, !auto);
        }
      }}
    >
      <span class="ff-checkbox__box">
        <svg class="ff-checkbox__icon" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <polyline points="2,5.5 4.2,7.5 8,2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
      <span class="ff-checkbox__label">Keep updated automatically</span>
    </span>
  {/if}
</div>

<style>
  .ff-sticksum {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    gap: var(--ff-space-4);
    flex: none;
    padding: var(--ff-space-5) var(--ff-stickview-gutter) var(--ff-space-6);
    border-bottom: 1px solid var(--ff-border);
  }
  .ff-sticksum--foot {
    position: sticky;
    bottom: 0;
    margin-top: auto;
    border-top: 1px solid var(--ff-border);
    border-bottom: none;
    background: var(--ff-sticksum-bg, var(--ff-surface));
  }
  .ff-sticksum--head {
    justify-content: center;
    min-height: 44px;
    padding-top: 0;
    padding-bottom: 0;
  }
  .ff-sticksum__line {
    display: flex;
    align-items: center;
    gap: var(--ff-space-4);
    min-height: 26px;
  }
  .ff-sticksum__state {
    display: flex;
    align-items: center;
    gap: var(--ff-space-4);
    flex: 1;
    min-width: 0;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--ff-text);
    font: inherit;
    font-size: var(--ff-type-body);
    font-weight: 500;
    text-align: left;
    white-space: nowrap;
  }
  .ff-sticksum__state--problem {
    cursor: pointer;
  }
  .ff-sticksum__state--problem:hover .ff-sticksum__text {
    text-decoration: underline;
  }
  .ff-sticksum__text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ff-sticksum__detail {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
    font-weight: 400;
  }
  .ff-sticksum__actions {
    display: flex;
    flex: none;
    gap: var(--ff-space-3);
  }
  .ff-sticksum__count {
    align-self: center;
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
    font-variant-numeric: tabular-nums;
  }
  .ff-sticksum__ask {
    display: flex;
    align-items: center;
    gap: var(--ff-space-4);
    padding: var(--ff-space-3) 0;
  }
  .ff-sticksum__asktext {
    flex: 1;
    min-width: 0;
    font-size: var(--ff-type-body);
  }
  .ff-sticksum__auto {
    align-self: flex-start;
    font-size: var(--ff-type-caption);
  }
  .ff-sticksum__space {
    display: flex;
    align-items: center;
    gap: var(--ff-space-5);
  }
  .ff-sticksum__bar {
    position: relative;
    flex: 1;
    height: 4px;
    border-radius: 2px;
    background: var(--ff-elev-hi);
    overflow: hidden;
  }
  .ff-sticksum__bar i {
    position: absolute;
    inset: 0 auto 0 0;
    background: var(--ff-text-mid);
  }
  .ff-sticksum__nums {
    flex: none;
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .ff-sticksum__space--low .ff-sticksum__bar i {
    background: var(--ff-status-warn);
  }
  .ff-sticksum__space--low .ff-sticksum__nums {
    color: var(--ff-text);
  }
  @container (max-width: 300px) {
    .ff-sticksum__detail,
    .ff-sticksum__total {
      display: none;
    }
  }
</style>
