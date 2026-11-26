<script>
  import { Dialog, Button, FilterInput, Icon, Switch } from '$ds';
  import { library } from '../stores/library.svelte.ts';
  import { sticks, stickName, stickSpace } from '../stores/sticks.svelte.ts';
  import { setupAsk, closeStickSetup } from '../stores/stick-asks.svelte.ts';
  import { confirmStickSetup, formatBytes } from '../stores/stick-sync.svelte.ts';
  import { planUsbSync } from '../services/tauri.svelte.ts';
  import { effectivePlaylistIds, setupLayoutFrom, setupOutcome, setupSpace } from '../lib/stickAsks.ts';

  const layout = setupLayoutFrom(window.location.search);

  let picked = $state([]);
  let auto = $state(true);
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
  const freeAfter = $derived(capacity ? Math.max(0, capacity.free_bytes - need.bytes) : 0);
  const addPct = $derived(
    capacity && space ? Math.min(100 - space.usedPct, (need.bytes / capacity.total_bytes) * 100) : 0
  );
  const included = $derived(new Set(effectivePlaylistIds(library.playlists, picked)));
  const pickedCount = $derived(library.playlists.filter((p) => !p.is_folder && included.has(p.id)).length);
  const outcome = $derived(
    setupOutcome(picked.length, need.trackCount, formatBytes(need.bytes), space?.free ?? '', !wontFit, name)
  );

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
    auto = true;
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
    void confirmStickSetup(volumePath, picked, auto, library.playlists);
  }
</script>

<Dialog open={volumePath !== null} title="Set up {name}" variant="wide" onClose={closeStickSetup}>
  {#snippet body()}
    {#if volumePath}
      <div class="ff-stick-setup" class:ff-stick-setup--stack={layout === 'stack'} data-stick-setup data-setup-layout={layout}>
        <p class="ff-stick-setup__lead">This stick is new to fourfour. Pick the playlists to put on it.</p>
        <div class="ff-stick-setup__cols">
          <div class="ff-stick-setup__stick">
            {#if space}
              <section class="ff-stick-setup__block" data-setup-space>
                <h3>Space</h3>
                <span class="ff-stick-setup__bar" class:ff-stick-setup__bar--over={wontFit} aria-hidden="true">
                  <i style:width="{space.usedPct}%"></i><b style:width="{addPct}%"></b>
                </span>
                <span class="ff-stick-setup__nums">{space.free} free of {space.total}</span>
                {#if need.trackCount > 0}
                  <span class="ff-stick-setup__note" class:ff-stick-setup__over={wontFit} data-setup-after>
                    {wontFit ? `${formatBytes(need.bytes)} picked - too much` : `${formatBytes(freeAfter)} free after sync`}
                  </span>
                {/if}
              </section>
            {/if}
            <section class="ff-stick-setup__block" data-setup-foreign={foreignCount}>
              <h3>On it now</h3>
              {#if foreignCount > 0}
                <span class="ff-stick-setup__nums">{foreignCount} {foreignCount === 1 ? 'track' : 'tracks'} from other apps</span>
                <span class="ff-stick-setup__note">{foreignCount === 1 ? 'It stays' : 'They stay'}. fourfour never deletes music it did not put there.</span>
              {:else}
                <span class="ff-stick-setup__nums">No music from other apps</span>
              {/if}
            </section>
            <section class="ff-stick-setup__block ff-stick-setup__auto" data-setup-auto>
              <div class="ff-stick-setup__autotext">
                <span class="ff-stick-setup__nums">Keep updated automatically</span>
                <span class="ff-stick-setup__note">
                  {auto ? 'Syncs when you plug it in and when its playlists change.' : 'Changes wait until you press Sync.'}
                </span>
              </div>
              <Switch on={auto} label="Keep updated automatically" onChange={(on) => (auto = on)} />
            </section>
          </div>
          <div class="ff-stick-setup__pick">
            <div class="ff-stick-setup__pickhead">
              <h3>Playlists</h3>
              <span class="ff-stick-setup__picked" data-setup-picked>{pickedCount > 0 ? `${pickedCount} picked` : 'none picked'}</span>
            </div>
            <FilterInput bind:value={query} placeholder="Find a playlist" />
            <div class="ff-stick-setup__list" role="group" aria-label="Playlists to put on the stick">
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
                  <span class="ff-stick-setup__count">{row.playlist.is_folder ? 'folder' : row.playlist.track_ids.length}</span>
                </span>
              {:else}
                <span class="ff-stick-setup__empty">
                  {query.trim() ? `No playlist called "${query.trim()}"` : 'No playlists yet. Set the stick up now and add some later.'}
                </span>
              {/each}
            </div>
          </div>
        </div>
      </div>
    {/if}
  {/snippet}
  {#snippet actions()}
    <span class="ff-stick-setup__outcome" class:ff-stick-setup__over={outcome.tone === 'blocked'} data-setup-outcome={outcome.tone}>
      <span class="ff-stick-setup__outcometext">{outcome.text}</span>
      <span class="ff-stick-setup__note">Nothing is written until you confirm. Not now leaves the stick untouched.</span>
    </span>
    <Button label="Not now" variant="ghost" title="Leave {name} as it is, read-only in fourfour" onclick={closeStickSetup} />
    <Button label={outcome.action} variant="primary" disabled={wontFit} onclick={confirm} />
  {/snippet}
</Dialog>

<style>
  :global(.ff-dialog:has(.ff-stick-setup)) {
    min-width: 0;
    width: min(720px, calc(100vw - 48px));
    max-height: calc(100vh - 48px);
    padding: 20px 20px 16px;
    gap: 0;
  }
  :global(.ff-dialog:has(.ff-stick-setup--stack)) {
    width: min(460px, calc(100vw - 48px));
  }
  :global(.ff-dialog:has(.ff-stick-setup) .ff-dialog__title) {
    margin-bottom: 2px;
  }
  :global(.ff-dialog:has(.ff-stick-setup) .ff-dialog__body) {
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  :global(.ff-dialog:has(.ff-stick-setup) .ff-dialog__actions) {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--ff-border);
  }
  .ff-stick-setup {
    display: flex;
    flex-direction: column;
    min-height: 0;
    container-type: inline-size;
    font-size: var(--ff-type-caption);
    color: var(--ff-text-mid);
  }
  .ff-stick-setup p,
  .ff-stick-setup h3 {
    margin: 0;
  }
  .ff-stick-setup__lead {
    color: var(--ff-muted);
  }
  .ff-stick-setup__cols {
    display: grid;
    grid-template-columns: 236px minmax(0, 1fr);
    gap: 24px;
    margin-top: 16px;
    min-height: 0;
  }
  .ff-stick-setup__stick {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .ff-stick-setup__block {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px 0;
    border-top: 1px solid var(--ff-border);
  }
  .ff-stick-setup__block:first-child {
    padding-top: 0;
    border-top: 0;
  }
  .ff-stick-setup h3 {
    color: var(--ff-muted);
    font-size: var(--ff-type-label);
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    line-height: 1.4;
  }
  .ff-stick-setup__bar {
    position: relative;
    display: flex;
    height: 4px;
    margin: 6px 0 4px;
    border-radius: 2px;
    background: var(--ff-border-hi);
    overflow: hidden;
  }
  .ff-stick-setup__bar i {
    background: var(--ff-muted);
  }
  .ff-stick-setup__bar b {
    background: var(--ff-text);
  }
  .ff-stick-setup__bar--over b {
    flex: 1;
    background: var(--ff-status-warn);
  }
  .ff-stick-setup__nums {
    color: var(--ff-text);
    font-variant-numeric: tabular-nums;
  }
  .ff-stick-setup__note {
    color: var(--ff-muted);
    line-height: 1.45;
    font-variant-numeric: tabular-nums;
  }
  .ff-stick-setup__over,
  .ff-stick-setup__over .ff-stick-setup__outcometext {
    color: var(--ff-status-warn);
  }
  .ff-stick-setup__auto {
    flex-direction: row;
    align-items: flex-start;
    gap: 12px;
  }
  .ff-stick-setup__autotext {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
    min-width: 0;
  }
  .ff-stick-setup__pick {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    min-height: 0;
  }
  .ff-stick-setup__pickhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 14px;
  }
  .ff-stick-setup__picked {
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
    font-variant-numeric: tabular-nums;
  }
  .ff-stick-setup__list {
    display: flex;
    flex-direction: column;
    height: min(272px, calc(100vh - 330px));
    min-height: 84px;
    overflow-y: auto;
    border: 1px solid var(--ff-border);
    border-radius: var(--ff-radius-lg);
    padding: 4px;
    box-sizing: border-box;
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
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
    margin-right: 8px;
    font-size: var(--ff-type-caption);
    line-height: 1.4;
  }
  .ff-stick-setup__outcometext {
    color: var(--ff-text);
    font-variant-numeric: tabular-nums;
  }
  .ff-stick-setup--stack .ff-stick-setup__cols {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .ff-stick-setup--stack .ff-stick-setup__pick {
    order: -1;
  }
  .ff-stick-setup--stack .ff-stick-setup__list {
    height: min(186px, calc(100vh - 520px));
  }
  :global(.ff-dialog:has(.ff-stick-setup--stack) .ff-dialog__actions) {
    flex-wrap: wrap;
  }
  :global(.ff-dialog:has(.ff-stick-setup--stack) .ff-stick-setup__outcome) {
    flex-basis: 100%;
    margin: 0 0 6px;
  }
  @media (max-width: 640px) {
    :global(.ff-dialog:has(.ff-stick-setup) .ff-dialog__actions) {
      flex-wrap: wrap;
    }
    :global(.ff-dialog:has(.ff-stick-setup) .ff-stick-setup__outcome) {
      flex-basis: 100%;
      margin: 0 0 6px;
    }
  }
  @container (max-width: 520px) {
    .ff-stick-setup__cols {
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
    }
    .ff-stick-setup__pick {
      order: -1;
    }
    .ff-stick-setup__list {
      height: min(186px, calc(100vh - 520px));
    }
  }
</style>
