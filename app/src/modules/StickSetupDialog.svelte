<script>
  import { Dialog, Button, FilterInput, Icon } from '$ds';
  import { library } from '../stores/library.svelte.ts';
  import { sticks, stickName, stickSpace } from '../stores/sticks.svelte.ts';
  import { setupAsk, closeStickSetup } from '../stores/stick-asks.svelte.ts';
  import { confirmStickSetup, formatBytes } from '../stores/stick-sync.svelte.ts';
  import { planUsbSync } from '../services/tauri.svelte.ts';
  import { effectivePlaylistIds, setupCopy, setupOutcome, setupSpace, setupVariantFrom, setupLayoutFrom, setupBar } from '../lib/stickAsks.ts';

  const VARIANT = typeof location === 'undefined' ? null : setupVariantFrom(location.search);

  const LAYOUT = typeof location === 'undefined' ? null : setupLayoutFrom(location.search);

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

  const bar = $derived(setupBar(capacity?.total_bytes ?? 0, capacity?.free_bytes ?? 0, need.bytes));
  const onStickRows = $derived(tree.filter((r) => picked.includes(r.playlist.id)));
  const FOLLOW = LAYOUT === 'glyph' || LAYOUT === 'heading' || LAYOUT === 'counts';
  const tracksText = (n) => `${n} ${n === 1 ? 'track' : 'tracks'}`;
  const action = $derived(!LAYOUT || picked.length === 0 ? outcome.action : FOLLOW ? `Copy ${tracksText(need.trackCount)}` : 'Put on stick');
  const adds = $derived(
    wontFit
      ? `Won't fit · ${formatBytes(need.bytes)}`
      : picked.length === 0
        ? ''
        : LAYOUT === 'counts'
          ? `+${formatBytes(need.bytes)}`
          : `+${tracksText(need.trackCount)} · ${formatBytes(need.bytes)}`
  );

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
  <div class="ff-setupv__space" class:ff-setupv__space--over={wontFit} data-setup-outcome={outcome.tone}>
    <span class="ff-setupv__bar" aria-hidden="true"><i style:width="{bar.usedPct}%"></i><b style:width="{bar.pickedPct}%"></b></span>
    <span class="ff-setupv__nums">
      <span class="ff-setupv__adds" data-setup-adds>
        {adds}
      </span>
      <span>{space?.free ?? ''} free</span>
    </span>
  </div>
{/snippet}

{#snippet followLabel()}
  <span class="ff-setupv__label" data-setup-follows>{@render syncGlyph()}Synced at every plug-in</span>
{/snippet}

{#snippet foreignGroup()}
  {#if foreignCount > 0}
    <span class="ff-setupv__label ff-setupv__label--quiet"><Icon name="lock" size={11} />Already on stick</span>
    <span class="ff-setupv__srow ff-setupv__srow--quiet" data-setup-foreign={foreignCount}>
      <span class="ff-stick-setup__name">{foreignCount} {foreignCount === 1 ? 'track' : 'tracks'}</span>
      <span class="ff-stick-setup__count">stays</span>
    </span>
  {/if}
{/snippet}

{#snippet onStick(removable)}
  {@render followLabel()}
  {#each onStickRows as row (row.playlist.id)}
    <span class="ff-setupv__srow" data-setup-on-stick={row.playlist.id}>
      <Icon name={row.playlist.is_folder ? 'folder' : 'list'} size={12} />
      <span class="ff-stick-setup__name">{row.playlist.name}</span>
      {#if !row.playlist.is_folder}<span class="ff-stick-setup__count">+{row.playlist.track_ids.length}</span>{/if}
      {#if removable}
        <button class="ff-setupv__remove" type="button" aria-label="Take {row.playlist.name} off" onclick={() => toggle(row)}><Icon name="x" size={12} /></button>
      {/if}
    </span>
  {:else}
    <span class="ff-setupv__srow ff-setupv__srow--empty">No playlists yet</span>
  {/each}
  {@render foreignGroup()}
{/snippet}

{#snippet pickList(kind)}
  {#if tree.length >= SEARCH_FROM}
    <FilterInput bind:value={query} placeholder="Find a playlist" />
  {/if}
  <div class="ff-stick-setup__list ff-setupv__list" class:ff-stick-setup__list--long={tree.length >= SEARCH_FROM} role="group" aria-label="Playlists to put on the stick">
    {#each kind === 'add' ? rows.filter((r) => !r.inherited && !picked.includes(r.playlist.id)) : rows as row (row.playlist.id)}
      {@const on = row.inherited || picked.includes(row.playlist.id)}
      <span
        class="ff-stick-setup__row"
        class:ff-checkbox={kind === 'check'}
        class:ff-checkbox--on={kind === 'check' && on}
        class:ff-stick-setup__row--inherited={row.inherited}
        role="checkbox"
        aria-checked={on}
        aria-disabled={row.inherited}
        tabindex="0"
        data-setup-playlist={row.playlist.id}
        data-setup-on={on}
        style:padding-left="{8 + row.depth * 18}px"
        onclick={() => toggle(row)}
        onkeydown={(e) => rowKey(e, row)}
      >
        {#if kind === 'check'}
          <span class="ff-checkbox__box">
            <svg class="ff-checkbox__icon" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <polyline points="2,5.5 4.2,7.5 8,2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
        {/if}
        {#if row.playlist.is_folder}<Icon name="folder" size={12} />{/if}
        <span class="ff-checkbox__label ff-stick-setup__name">{row.playlist.name}</span>
        {#if !row.playlist.is_folder}<span class="ff-stick-setup__count">{row.playlist.track_ids.length}</span>{/if}
        {#if kind === 'switch'}
          <span class="ff-setupv__switch" class:ff-setupv__switch--on={on}>
            {@render syncGlyph()}
            <span class="ff-toggle" class:ff-toggle--on={on}><span class="ff-toggle__track"><span class="ff-toggle__knob"></span></span></span>
          </span>
        {:else if kind === 'add'}
          <Icon name="plus" size={12} />
        {/if}
      </span>
    {:else}
      <span class="ff-stick-setup__empty">
        {query.trim() ? `No playlist called "${query.trim()}"` : kind === 'add' && tree.length > 0 ? 'Everything is on the stick.' : 'No playlists yet.'}
      </span>
    {/each}
  </div>
{/snippet}

{#snippet toggleMark(on)}
  <span class="ff-toggle" class:ff-toggle--on={on}><span class="ff-toggle__track"><span class="ff-toggle__knob"></span></span></span>
{/snippet}

{#snippet follow()}
  <div class="ff-stick-setup ff-setupf" data-stick-setup data-setup-layout={LAYOUT}>
    {#if tree.length >= SEARCH_FROM}
      <div class="ff-setupf__find"><FilterInput bind:value={query} placeholder="Find a playlist" /></div>
    {/if}
    {#if LAYOUT === 'heading'}
      <div class="ff-setupf__head ff-setupf__head--title">
        <span>On this stick</span>
        <span class="ff-setupf__keeps" data-setup-follows>{@render syncGlyph()}Keeps up to date</span>
      </div>
    {:else}
      <div class="ff-setupf__head ff-setupf__cells">
        <span>Playlist</span>
        <span>{LAYOUT === 'counts' ? '' : 'Tracks'}</span>
        <span>On stick</span>
      </div>
    {/if}
    <div class="ff-setupf__list" class:ff-stick-setup__list--long={tree.length >= SEARCH_FROM} role="group" aria-label="Playlists to put on the stick">
      {#each rows as row (row.playlist.id)}
        {@const on = row.inherited || picked.includes(row.playlist.id)}
        {@const count = row.playlist.track_ids.length}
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
            {#if on && LAYOUT === 'glyph'}{@render syncGlyph()}{/if}
          </span>
          <span class="ff-setupf__count">{#if !row.playlist.is_folder}{on && LAYOUT === 'counts' ? tracksText(count) : count}{/if}</span>
          {@render toggleMark(on)}
        </span>
      {:else}
        <span class="ff-stick-setup__empty">{query.trim() ? `No playlist called "${query.trim()}"` : 'No playlists yet.'}</span>
      {/each}
    </div>
    {#if foreignCount > 0}
      <span class="ff-setupf__row ff-setupf__cells ff-setupf__fixed" data-setup-foreign={foreignCount}>
        <span class="ff-setupf__name"><span class="ff-stick-setup__name">Already on stick</span><Icon name="lock" size={12} /></span>
        <span class="ff-setupf__count">{LAYOUT === 'counts' ? tracksText(foreignCount) : foreignCount}</span>
        {@render toggleMark(true)}
      </span>
    {/if}
    {#if LAYOUT === 'counts'}
      <span class="ff-setupf__row ff-setupf__cells ff-setupf__total" data-setup-total>
        <span class="ff-setupf__name"><span class="ff-stick-setup__name">{name}</span><Icon name="usb" size={12} /></span>
        <span class="ff-setupf__count">{tracksText(foreignCount + need.trackCount)}</span>
        <span></span>
      </span>
    {/if}
    <div class="ff-setupf__foot">{@render spaceBar()}</div>
  </div>
{/snippet}

{#snippet visual()}
  <div class="ff-stick-setup ff-setupv ff-setupv--{LAYOUT}" data-stick-setup data-setup-layout={LAYOUT}>
    {#if LAYOUT === 'panes'}
      <div class="ff-setupv__panes">
        <section class="ff-setupv__pane">
          <span class="ff-setupv__head"><Icon name="disc" size={13} />Library</span>
          {@render pickList('check')}
        </section>
        <span class="ff-setupv__link" aria-hidden="true"><Icon name="chevron-right" size={14} /></span>
        <section class="ff-setupv__pane ff-setupv__stick" data-setup-stick>
          <span class="ff-setupv__head"><Icon name="usb" size={13} />{name}</span>
          <div class="ff-setupv__contents">{@render onStick(false)}</div>
          {@render spaceBar()}
        </section>
      </div>
    {:else if LAYOUT === 'hero'}
      <section class="ff-setupv__stick ff-setupv__stick--hero" data-setup-stick>
        <span class="ff-setupv__head ff-setupv__head--hero"><Icon name="usb" size={18} />{name}</span>
        {@render spaceBar()}
        <div class="ff-setupv__contents">{@render onStick(true)}</div>
      </section>
      <span class="ff-setupv__head"><Icon name="plus" size={13} />Add from library</span>
      {@render pickList('add')}
    {:else}
      <div class="ff-setupv__cols">
        <span class="ff-setupv__head"><Icon name="disc" size={13} />Library</span>
        <span class="ff-setupv__head"><Icon name="usb" size={13} />{name}</span>
      </div>
      {@render pickList('switch')}
      <div class="ff-setupv__contents ff-setupv__contents--flat">
        <span class="ff-setupv__srow" class:ff-setupv__srow--quiet={picked.length === 0} data-setup-follows-row>
          {@render syncGlyph()}
          <span class="ff-stick-setup__name">{picked.length === 0 ? 'No playlists yet' : `${picked.length} ${picked.length === 1 ? 'playlist' : 'playlists'}`}</span>
          <span class="ff-stick-setup__count" data-setup-follows>synced at every plug-in</span>
        </span>
        {#if foreignCount > 0}
          <span class="ff-setupv__srow ff-setupv__srow--quiet" data-setup-foreign={foreignCount}>
            <Icon name="lock" size={12} />
            <span class="ff-stick-setup__name">{foreignCount} {foreignCount === 1 ? 'track' : 'tracks'} already on stick</span>
            <span class="ff-stick-setup__count">stays</span>
          </span>
        {/if}
      </div>
      {@render spaceBar()}
    {/if}
  </div>
{/snippet}

<Dialog open={volumePath !== null} title={FOLLOW ? `Set up ${name}` : LAYOUT ? 'Set up stick' : copy.title} variant="wide" onClose={closeStickSetup}>
  {#snippet body()}
    {#if volumePath && FOLLOW}
      {@render follow()}
    {:else if volumePath && LAYOUT}
      {@render visual()}
    {:else if volumePath}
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
  :global(.ff-dialog:has(.ff-setupv--panes)) {
    width: min(660px, calc(100vw - 48px));
  }
  :global(.ff-dialog:has(.ff-setupv) .ff-dialog__title) {
    margin-bottom: 12px;
  }
  .ff-setupv__panes {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 28px minmax(0, 1fr);
    align-items: stretch;
    min-height: 0;
  }
  .ff-setupv__pane {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    min-height: 0;
  }
  .ff-setupv__head {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ff-text);
    font-size: var(--ff-type-compact);
    font-weight: 500;
  }
  .ff-setupv__head--hero {
    font-size: var(--ff-type-h2);
    gap: 8px;
  }
  .ff-setupv__link {
    align-self: center;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    margin: 0 auto;
    border-radius: 50%;
    background: var(--ff-elev-hi);
    color: var(--ff-text-mid);
  }
  .ff-setupv__stick {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ff-setupv__stick--hero {
    gap: 10px;
    padding: 14px;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-lg);
    background: var(--ff-surface);
  }
  .ff-setupv__contents {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px;
    border: 1px solid var(--ff-border);
    border-radius: var(--ff-radius-lg);
    background: var(--ff-surface);
    box-sizing: border-box;
  }
  .ff-setupv__stick--hero .ff-setupv__contents,
  .ff-setupv__contents--flat {
    flex: none;
    padding: 0;
    border: 0;
    background: none;
  }
  .ff-setupv__contents--flat .ff-setupv__srow {
    padding: 0 12px;
  }
  .ff-setupv__srow--quiet .ff-setupv__sync {
    color: var(--ff-muted);
  }
  .ff-setupv__stick--hero .ff-setupv__contents {
    max-height: 200px;
  }
  .ff-setupv__label {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px 4px;
    color: var(--ff-text-mid);
    font-size: var(--ff-type-label);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .ff-setupv__label--quiet {
    margin-top: 6px;
    color: var(--ff-muted);
  }
  .ff-setupv__sync {
    flex: none;
    color: var(--ff-status-online);
  }
  .ff-setupv__srow {
    display: flex;
    align-items: center;
    flex: 0 0 28px;
    gap: 8px;
    padding: 0 8px;
    color: var(--ff-text);
    font-size: var(--ff-type-compact);
    box-sizing: border-box;
  }
  .ff-setupv__srow--quiet,
  .ff-setupv__srow--quiet :global(.ff-stick-setup__name) {
    color: var(--ff-muted);
  }
  .ff-setupv__srow--empty {
    margin: 0 4px;
    justify-content: center;
    border: 1px dashed var(--ff-border-hi);
    border-radius: var(--ff-radius-sm);
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
  }
  .ff-setupv__remove {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    margin-right: -4px;
    padding: 0;
    border: 0;
    border-radius: var(--ff-radius-sm);
    background: none;
    color: var(--ff-muted);
    cursor: default;
  }
  .ff-setupv__remove:hover {
    background: var(--ff-elev-hi);
    color: var(--ff-text);
  }
  .ff-setupv__list {
    background: var(--ff-bg);
  }
  .ff-setupv--panes .ff-setupv__list,
  .ff-setupv--panes .ff-setupv__contents {
    height: min(288px, calc(100vh - 290px));
    max-height: none;
  }
  .ff-setupv--hero .ff-setupv__list {
    max-height: min(176px, calc(100vh - 420px));
  }
  .ff-setupv__list :global(.ff-icon:last-child) {
    color: var(--ff-muted);
  }
  .ff-setupv__cols {
    display: flex;
    justify-content: space-between;
    padding: 0 12px 0 0;
  }
  .ff-setupv__switch {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: 12px;
  }
  .ff-setupv__switch .ff-setupv__sync {
    visibility: hidden;
  }
  .ff-setupv__switch--on .ff-setupv__sync {
    visibility: visible;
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
  .ff-setupf__total {
    margin: 0 8px;
    padding: 0;
    height: 38px;
    border-top: 1px solid var(--ff-border);
    border-radius: 0;
    color: var(--ff-text);
    font-weight: 500;
  }
  .ff-setupf__total .ff-setupf__count {
    color: var(--ff-text);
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
