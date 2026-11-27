<script>
  import { Dialog, Button, FilterInput, Icon } from '$ds';
  import { library } from '../stores/library.svelte.ts';
  import { sticks, stickName, stickSpace } from '../stores/sticks.svelte.ts';
  import { setupAsk, closeStickSetup } from '../stores/stick-asks.svelte.ts';
  import { confirmStickSetup, formatBytes } from '../stores/stick-sync.svelte.ts';
  import { planUsbSync } from '../services/tauri.svelte.ts';
  import { setupBar, setupSpace, setupTone } from '../lib/stickAsks.ts';

  const SEARCH_FROM = 13;

  let picked = $state([]);
  let foreignCount = $state(0);
  let query = $state('');
  let openedFor = null;

  const volumePath = $derived(setupAsk.volumePath);
  const name = $derived(volumePath ? stickName(volumePath) : '');
  const capacity = $derived(volumePath ? sticks.capacity[volumePath] : null);
  const space = $derived(stickSpace(capacity));
  const sizes = $derived(library.tracks.map((t) => ({ id: t.id, file_size: t.raw?.file_size ?? 0 })));
  const need = $derived(setupSpace(library.playlists, picked, sizes));
  const wontFit = $derived(!!capacity && need.bytes > capacity.free_bytes);
  const tone = $derived(setupTone(picked.length, !wontFit));

  const tree = $derived.by(() => {
    const byParent = new Map();
    for (const p of library.playlists) {
      if (p.name.startsWith('Favorites ')) continue;
      byParent.set(p.parent_id, [...(byParent.get(p.parent_id) ?? []), p]);
    }
    const out = [];
    const walk = (parent, depth, inherited) => {
      for (const p of byParent.get(parent) ?? []) {
        out.push({ playlist: p, depth, inherited });
        if (p.is_folder) walk(p.id, depth + 1, inherited || picked.includes(p.id));
      }
    };
    walk(0, 0, false);
    return out;
  });

  const rows = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tree;
    return tree.filter((r) => r.playlist.name.toLowerCase().includes(q)).map((r) => ({ ...r, depth: 0 }));
  });

  $effect(() => {
    if (!volumePath) {
      openedFor = null;
      return;
    }
    if (openedFor === volumePath) return;
    openedFor = volumePath;
    picked = [...setupAsk.preselected];
    foreignCount = 0;
    query = '';
    const path = volumePath;
    planUsbSync({ volume: path, selection: { kind: 'playlists', playlist_ids: [], track_ids: [], kept: [], excluded: [] } })
      .then((plan) => {
        if (setupAsk.volumePath === path) foreignCount = plan.foreign_kept_count;
      })
      .catch(() => {});
  });

  const bar = $derived(setupBar(capacity?.total_bytes ?? 0, capacity?.free_bytes ?? 0, need.bytes));
  const tracksText = (n) => `${n} ${n === 1 ? 'track' : 'tracks'}`;
  const action = $derived(picked.length === 0 ? 'Set up stick' : `Copy ${tracksText(need.trackCount)}`);
  const adds = $derived(wontFit ? `Won't fit · ${formatBytes(need.bytes)}` : picked.length === 0 ? '' : `+${tracksText(need.trackCount)} · ${formatBytes(need.bytes)}`);

  function rowKey(e, row) {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    toggle(row);
  }

  function toggle(row) {
    if (row.inherited) return;
    const id = row.playlist.id;
    picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
  }

  function confirm() {
    void confirmStickSetup(volumePath, picked, true, library.playlists);
  }
</script>

{#snippet syncGlyph()}
  <svg class="ff-setupv__sync" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" />
  </svg>
{/snippet}

{#snippet spaceBar()}
  <div class="ff-setupv__space" class:ff-setupv__space--over={wontFit} data-setup-outcome={tone}>
    <span class="ff-setupv__bar" aria-hidden="true"><i style:width="{bar.usedPct}%"></i><b style:width="{bar.pickedPct}%"></b></span>
    <span class="ff-setupv__nums">
      <span class="ff-setupv__adds" data-setup-adds>
        {adds}
      </span>
      <span>{space?.free ?? ''} free</span>
    </span>
  </div>
{/snippet}

{#snippet toggleMark(on)}
  <span class="ff-toggle" class:ff-toggle--on={on}><span class="ff-toggle__track"><span class="ff-toggle__knob"></span></span></span>
{/snippet}

<Dialog open={volumePath !== null} title="Set up {name}" variant="wide" onClose={closeStickSetup}>
  {#snippet body()}
    {#if volumePath}
      <div class="ff-stick-setup ff-setupf" data-stick-setup>
        {#if tree.length >= SEARCH_FROM}
          <div class="ff-setupf__find"><FilterInput bind:value={query} placeholder="Find a playlist" /></div>
        {/if}
        <div class="ff-setupf__head ff-setupf__head--title">
          <span>On this stick</span>
          <span class="ff-setupf__keeps" data-setup-follows>{@render syncGlyph()}Keeps up to date</span>
        </div>
        <div class="ff-setupf__list" class:ff-stick-setup__list--long={tree.length >= SEARCH_FROM} role="group" aria-label="Playlists to put on the stick">
          {#each rows as row (row.playlist.id)}
            {@const on = row.inherited || picked.includes(row.playlist.id)}
            <span
              class="ff-setupf__row ff-setupf__cells"
              class:ff-setupf__row--on={on}
              class:ff-setupf__row--inherited={row.inherited}
              role="switch"
              aria-checked={on}
              aria-disabled={row.inherited}
              tabindex="0"
              data-setup-playlist={row.playlist.id}
              data-setup-on={on}
              style:padding-left="{8 + row.depth * 16}px"
              onclick={() => toggle(row)}
              onkeydown={(e) => rowKey(e, row)}
            >
              <span class="ff-setupf__name">
                <span class="ff-stick-setup__name">{row.playlist.name}</span>
                {#if row.playlist.is_folder}<Icon name="folder" size={12} />{/if}
              </span>
              <span class="ff-setupf__count">{#if !row.playlist.is_folder}{row.playlist.track_ids.length}{/if}</span>
              {@render toggleMark(on)}
            </span>
          {:else}
            <span class="ff-stick-setup__empty">{query.trim() ? `No playlist called "${query.trim()}"` : 'No playlists yet.'}</span>
          {/each}
        </div>
        {#if foreignCount > 0}
          <span class="ff-setupf__row ff-setupf__cells ff-setupf__fixed" data-setup-foreign={foreignCount}>
            <span class="ff-setupf__name"><span class="ff-stick-setup__name">Already on stick</span><Icon name="lock" size={12} /></span>
            <span class="ff-setupf__count">{foreignCount}</span>
            {@render toggleMark(true)}
          </span>
        {/if}
        <div class="ff-setupf__foot">{@render spaceBar()}</div>
      </div>
    {/if}
  {/snippet}
  {#snippet actions()}
    <Button label="Not now" variant="ghost" title="Leave {name} as it is, read-only in fourfour" onclick={closeStickSetup} />
    <Button label={action} variant="primary" disabled={wontFit} onclick={confirm} />
  {/snippet}
</Dialog>

<style>
  :global(.ff-dialog:has(.ff-stick-setup)) {
    min-width: 0;
    width: min(420px, calc(100vw - 48px));
    max-height: calc(100vh - 48px);
    padding: 20px 20px 16px;
    gap: 0;
  }
  :global(.ff-dialog:has(.ff-stick-setup) .ff-dialog__title) {
    margin-bottom: 4px;
  }
  :global(.ff-dialog:has(.ff-stick-setup) .ff-dialog__body) {
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  :global(.ff-dialog:has(.ff-stick-setup) .ff-dialog__actions) {
    margin-top: 16px;
  }
  .ff-stick-setup {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
    font-size: var(--ff-type-caption);
    color: var(--ff-text-mid);
  }
  .ff-stick-setup__list--long {
    height: min(288px, calc(100vh - 290px));
  }
  .ff-stick-setup__name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ff-stick-setup__empty {
    margin: auto;
    padding: 16px;
    color: var(--ff-muted);
    text-align: center;
  }
  .ff-setupv__sync {
    flex: none;
    color: var(--ff-status-online);
  }
  :global(.ff-dialog:has(.ff-setupf) .ff-dialog__title) {
    margin-bottom: 16px;
  }
  .ff-setupf {
    gap: 0;
    margin: 0 -8px;
  }
  .ff-setupf__find {
    margin: 0 8px 12px;
  }
  .ff-setupf__cells {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 52px;
    column-gap: 10px;
    align-items: center;
  }
  .ff-setupf__cells > :last-child {
    justify-self: end;
  }
  .ff-setupf__head {
    box-sizing: border-box;
    height: 28px;
    margin: 0 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--ff-border);
    color: var(--ff-muted);
    font-size: var(--ff-type-label);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .ff-setupf__head--title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--ff-text);
    font-size: var(--ff-type-compact);
    font-weight: 500;
    letter-spacing: 0;
    text-transform: none;
  }
  .ff-setupf__keeps {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ff-text-mid);
    font-size: var(--ff-type-caption);
    font-weight: 400;
  }
  .ff-setupf__list {
    display: flex;
    flex-direction: column;
    max-height: min(300px, calc(100vh - 330px));
    min-height: 60px;
    overflow-y: auto;
    padding: 4px 0;
  }
  .ff-setupf__row {
    flex: 0 0 30px;
    height: 30px;
    padding: 0 8px;
    box-sizing: border-box;
    border-radius: var(--ff-radius-sm);
    color: var(--ff-text-mid);
    font-size: var(--ff-type-compact);
    cursor: default;
  }
  .ff-setupf__list .ff-setupf__row:hover {
    background: var(--ff-elev-hi);
  }
  .ff-setupf__row :global(.ff-icon) {
    color: var(--ff-muted);
  }
  .ff-setupf__row--on,
  .ff-setupf__row--on .ff-setupf__count {
    color: var(--ff-text);
  }
  .ff-setupf__row--inherited {
    opacity: 0.55;
  }
  .ff-setupf__name {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .ff-setupf__name .ff-stick-setup__name {
    flex: 0 1 auto;
  }
  .ff-setupf__count {
    color: var(--ff-muted);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .ff-setupf__fixed {
    margin: 0 8px;
    padding: 0;
    height: 38px;
    border-top: 1px solid var(--ff-border);
    border-radius: 0;
    color: var(--ff-muted);
  }
  .ff-setupf__fixed .ff-toggle {
    opacity: 0.35;
  }
  .ff-setupf__foot {
    margin: 12px 8px 0;
  }
  .ff-setupv__space {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .ff-setupv__bar {
    display: flex;
    height: 6px;
    border-radius: 3px;
    background: var(--ff-elev-hi);
    overflow: hidden;
  }
  .ff-setupv__bar i {
    background: var(--ff-muted);
  }
  .ff-setupv__bar b {
    background: var(--ff-accent);
    transition: width var(--ff-motion-fast) var(--ff-easing);
  }
  .ff-setupv__nums {
    display: flex;
    justify-content: space-between;
    color: var(--ff-muted);
    font-variant-numeric: tabular-nums;
  }
  .ff-setupv__adds {
    color: var(--ff-text);
  }
  .ff-setupv__space--over .ff-setupv__bar b {
    background: var(--ff-status-warn);
  }
  .ff-setupv__space--over .ff-setupv__adds {
    color: var(--ff-status-warn);
  }
</style>
