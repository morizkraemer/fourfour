<script>
  import { Dialog, Button } from '$ds';
  import { library } from '../stores/library.svelte.ts';
  import { sticks, stickName, stickSpace } from '../stores/sticks.svelte.ts';
  import { setupAsk, closeStickSetup } from '../stores/stick-asks.svelte.ts';
  import { confirmStickSetup } from '../stores/stick-sync.svelte.ts';
  import { planUsbSync } from '../services/tauri.svelte.ts';
  import { setupSpace } from '../lib/stickAsks.ts';
  import { formatBytes } from '../stores/stick-sync.svelte.ts';

  let picked = $state([]);
  let auto = $state(true);
  let foreignCount = $state(0);
  let openedFor = null;

  const volumePath = $derived(setupAsk.volumePath);
  const name = $derived(volumePath ? stickName(volumePath) : '');
  const capacity = $derived(volumePath ? sticks.capacity[volumePath] : null);
  const space = $derived(stickSpace(capacity));
  const need = $derived(setupSpace(library.playlists, picked, library.tracks));
  const wontFit = $derived(!!capacity && need.bytes > capacity.free_bytes);

  const rows = $derived.by(() => {
    const byParent = new Map();
    for (const p of library.playlists) {
      if (p.name.startsWith('Favorites ')) continue;
      byParent.set(p.parent_id, [...(byParent.get(p.parent_id) ?? []), p]);
    }
    const out = [];
    const walk = (parent, depth) => {
      for (const p of byParent.get(parent) ?? []) {
        out.push({ playlist: p, depth });
        if (p.is_folder) walk(p.id, depth + 1);
      }
    };
    walk(0, 0);
    return out;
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
    const path = volumePath;
    planUsbSync({ volume: path, selection: { kind: 'playlists', playlist_ids: [], track_ids: [], kept: [], excluded: [] } })
      .then((plan) => {
        if (setupAsk.volumePath === path) foreignCount = plan.foreign_kept_count;
      })
      .catch(() => {});
  });

  function toggle(id) {
    picked = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
  }

  function tracksIn(playlist) {
    return playlist.is_folder ? '' : String(playlist.track_ids.length);
  }

  function confirm() {
    void confirmStickSetup(volumePath, picked, auto, library.playlists);
  }
</script>

<Dialog open={volumePath !== null} title="Set up {name}" onClose={closeStickSetup}>
  {#snippet body()}
    {#if volumePath}
      <div class="ff-stick-setup" data-stick-setup>
        <p class="ff-stick-setup__lead">
          fourfour has not put music on this stick yet. Nothing is written until you confirm.
        </p>
        {#if space}
          <p class="ff-stick-setup__space" data-setup-space>
            <span>{space.free} free of {space.total}</span>
            {#if need.trackCount > 0}
              <span class:ff-stick-setup__over={wontFit}>
                · {need.trackCount} {need.trackCount === 1 ? 'track' : 'tracks'}, {formatBytes(need.bytes)}{wontFit ? ' - won\'t fit' : ''}
              </span>
            {/if}
          </p>
        {/if}
        {#if foreignCount > 0}
          <p class="ff-stick-setup__foreign" data-setup-foreign>
            This stick also holds {foreignCount} {foreignCount === 1 ? 'track' : 'tracks'} from other apps. They are kept, never deleted.
          </p>
        {/if}
        <div class="ff-stick-setup__label">Playlists to put on it</div>
        <div class="ff-stick-setup__list" role="group" aria-label="Playlists to put on the stick">
          {#each rows as { playlist, depth } (playlist.id)}
            <span
              class="ff-checkbox ff-stick-setup__row"
              class:ff-checkbox--on={picked.includes(playlist.id)}
              role="checkbox"
              aria-checked={picked.includes(playlist.id)}
              tabindex="0"
              data-setup-playlist={playlist.id}
              style:padding-left="{depth * 16}px"
              onclick={() => toggle(playlist.id)}
              onkeydown={(e) => {
                if (e.key === ' ') {
                  e.preventDefault();
                  toggle(playlist.id);
                }
              }}
            >
              <span class="ff-checkbox__box">
                <svg class="ff-checkbox__icon" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                  <polyline points="2,5.5 4.2,7.5 8,2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              <span class="ff-checkbox__label ff-stick-setup__name">{playlist.name}</span>
              <span class="ff-stick-setup__count">{tracksIn(playlist)}</span>
            </span>
          {/each}
        </div>
        <span
          class="ff-checkbox"
          class:ff-checkbox--on={auto}
          role="checkbox"
          aria-checked={auto}
          tabindex="0"
          data-setup-auto
          onclick={() => (auto = !auto)}
          onkeydown={(e) => {
            if (e.key === ' ') {
              e.preventDefault();
              auto = !auto;
            }
          }}
        >
          <span class="ff-checkbox__box">
            <svg class="ff-checkbox__icon" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <polyline points="2,5.5 4.2,7.5 8,2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
          <span class="ff-checkbox__label">Keep this stick updated automatically</span>
        </span>
      </div>
    {/if}
  {/snippet}
  {#snippet actions()}
    <Button label="Not now" variant="ghost" onclick={closeStickSetup} />
    <Button
      label={picked.length > 0 ? 'Set up and sync' : 'Set up'}
      variant="primary"
      disabled={wontFit}
      onclick={confirm}
    />
  {/snippet}
</Dialog>

<style>
  .ff-stick-setup {
    display: flex;
    flex-direction: column;
    gap: var(--ff-space-4);
    min-width: 340px;
  }
  .ff-stick-setup p {
    margin: 0;
  }
  .ff-stick-setup__lead {
    color: var(--ff-text-mid);
  }
  .ff-stick-setup__space {
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
    font-variant-numeric: tabular-nums;
  }
  .ff-stick-setup__over {
    color: var(--ff-status-warn);
  }
  .ff-stick-setup__foreign {
    padding: var(--ff-space-4) var(--ff-space-5);
    border-radius: var(--ff-radius-sm, 4px);
    background: var(--ff-elev-hi);
    font-size: var(--ff-type-caption);
  }
  .ff-stick-setup__label {
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .ff-stick-setup__list {
    display: flex;
    flex-direction: column;
    gap: var(--ff-space-2);
    max-height: 220px;
    overflow-y: auto;
  }
  .ff-stick-setup__row {
    display: flex;
    align-items: center;
    width: 100%;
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
    font-size: var(--ff-type-caption);
    font-variant-numeric: tabular-nums;
  }
</style>
