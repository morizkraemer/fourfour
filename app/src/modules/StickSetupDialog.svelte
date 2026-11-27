<script>
  import { Dialog, Button, FilterInput, Icon } from '$ds';
  import { library } from '../stores/library.svelte.ts';
  import { sticks, stickName, stickSpace } from '../stores/sticks.svelte.ts';
  import { setupAsk, closeStickSetup } from '../stores/stick-asks.svelte.ts';
  import { confirmStickSetup, formatBytes } from '../stores/stick-sync.svelte.ts';
  import { planUsbSync } from '../services/tauri.svelte.ts';
  import { effectivePlaylistIds, setupCopy, setupOutcome, setupSpace, setupVariantFrom } from '../lib/stickAsks.ts';

  const VARIANT = typeof location === 'undefined' ? null : setupVariantFrom(location.search);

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
  const included = $derived(new Set(effectivePlaylistIds(library.playlists, picked)));
  const copy = $derived(
    setupCopy(
      VARIANT,
      name,
      foreignCount,
      setupOutcome(picked.length, need.trackCount, formatBytes(need.bytes), space?.free ?? '', !wontFit),
      need.trackCount,
      formatBytes(need.bytes),
      space?.free ?? ''
    )
  );
  const outcome = $derived(copy.outcome);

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

  function toggle(row) {
    if (row.inherited) return;
    const id = row.playlist.id;
    picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
  }

  function confirm() {
    void confirmStickSetup(volumePath, picked, true, library.playlists);
  }
</script>

<Dialog open={volumePath !== null} title={copy.title} variant="wide" onClose={closeStickSetup}>
  {#snippet body()}
    {#if volumePath}
      <div class="ff-stick-setup" data-stick-setup data-setup-variant={VARIANT}>
        {#snippet foreign()}
          {#if foreignCount > 0}
            <span class="ff-stick-setup__foreign" data-setup-foreign={foreignCount}>{copy.foreign}</span>
          {/if}
        {/snippet}
        {#if copy.pickStep}
          <span class="ff-stick-setup__step" data-step="1">{copy.pickStep}</span>
        {:else}
          <p class="ff-stick-setup__lead" data-setup-lead>
            {copy.lead}
            {@render foreign()}
          </p>
        {/if}
        {#if tree.length >= SEARCH_FROM}
          <FilterInput bind:value={query} placeholder="Find a playlist" />
        {/if}
        <div class="ff-stick-setup__list" class:ff-stick-setup__list--long={tree.length >= SEARCH_FROM} role="group" aria-label="Playlists to put on the stick">
          {#each rows as row (row.playlist.id)}
            {@const on = included.has(row.playlist.id) && (row.inherited || picked.includes(row.playlist.id))}
            <span
              class="ff-checkbox ff-stick-setup__row"
              class:ff-checkbox--on={on}
              class:ff-stick-setup__row--inherited={row.inherited}
              role="checkbox"
              aria-checked={on}
              aria-disabled={row.inherited}
              tabindex="0"
              data-setup-playlist={row.playlist.id}
              style:padding-left="{8 + row.depth * 18}px"
              onclick={() => toggle(row)}
              onkeydown={(e) => {
                if (e.key === ' ') {
                  e.preventDefault();
                  toggle(row);
                }
              }}
            >
              <span class="ff-checkbox__box">
                <svg class="ff-checkbox__icon" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <polyline points="2,5.5 4.2,7.5 8,2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              {#if row.playlist.is_folder}<Icon name="folder" size={12} />{/if}
              <span class="ff-checkbox__label ff-stick-setup__name">{row.playlist.name}</span>
              {#if !row.playlist.is_folder}<span class="ff-stick-setup__count">{row.playlist.track_ids.length}</span>{/if}
            </span>
          {:else}
            <span class="ff-stick-setup__empty">
              {query.trim() ? `No playlist called "${query.trim()}"` : 'No playlists yet.'}
            </span>
          {/each}
        </div>
        <span
          class="ff-stick-setup__outcome"
          class:ff-stick-setup__step={!!copy.nextStep}
          class:ff-stick-setup__outcome--blocked={outcome.tone === 'blocked'}
          data-step={copy.nextStep ? 2 : undefined}
          data-setup-outcome={outcome.tone}
        >
          {outcome.text}
        </span>
        {#if copy.nextStep}
          <span class="ff-stick-setup__step" data-step="3">
            <span>{copy.nextStep} {@render foreign()}</span>
          </span>
        {/if}
      </div>
    {/if}
  {/snippet}
  {#snippet actions()}
    <Button label="Not now" variant="ghost" title="Leave {name} as it is, read-only in fourfour" onclick={closeStickSetup} />
    <Button label={outcome.action} variant="primary" disabled={wontFit} onclick={confirm} />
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
  .ff-stick-setup__lead {
    margin: 0;
    line-height: 1.45;
  }
  .ff-stick-setup__step {
    display: flex;
    align-items: baseline;
    gap: 8px;
    color: var(--ff-text);
    line-height: 1.4;
  }
  .ff-stick-setup__step::before {
    content: attr(data-step);
    flex: 0 0 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--ff-elev-hi);
    color: var(--ff-text-mid);
    font-size: 11px;
    line-height: 18px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .ff-stick-setup__foreign {
    color: var(--ff-muted);
  }
  .ff-stick-setup[data-setup-variant] .ff-stick-setup__foreign {
    display: block;
    margin-top: 4px;
  }
  .ff-stick-setup__list {
    display: flex;
    flex-direction: column;
    max-height: min(288px, calc(100vh - 290px));
    min-height: 84px;
    overflow-y: auto;
    border: 1px solid var(--ff-border);
    border-radius: var(--ff-radius-lg);
    padding: 4px;
    box-sizing: border-box;
  }
  .ff-stick-setup__list--long {
    height: min(288px, calc(100vh - 290px));
  }
  .ff-stick-setup__row {
    display: flex;
    align-items: center;
    flex: 0 0 28px;
    gap: 8px;
    width: 100%;
    padding-right: 8px;
    box-sizing: border-box;
    border-radius: var(--ff-radius-sm);
    cursor: default;
  }
  .ff-stick-setup__row:hover {
    background: var(--ff-elev-hi);
  }
  .ff-stick-setup__row--inherited {
    opacity: 0.55;
  }
  .ff-stick-setup__name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ff-stick-setup__count {
    margin-left: auto;
    color: var(--ff-muted);
    font-variant-numeric: tabular-nums;
  }
  .ff-stick-setup__empty {
    margin: auto;
    padding: 16px;
    color: var(--ff-muted);
    text-align: center;
  }
  .ff-stick-setup__outcome {
    color: var(--ff-text);
    line-height: 1.4;
    font-variant-numeric: tabular-nums;
  }
  .ff-stick-setup__outcome--blocked {
    color: var(--ff-status-warn);
  }
</style>
