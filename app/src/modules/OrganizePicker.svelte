<script>
  import { DestinationCard, Icon } from '$ds';
  import {
    library,
    isFavoritePlaylistName,
    tracksForSidebarSource,
  } from '../stores/library.svelte.ts';
  import { artwork } from '../stores/artwork.svelte.ts';
  import { trackIdsWithCover } from '../lib/coverTracks.ts';
  import { dnd } from '../stores/dnd.svelte.ts';
  import { ui, dockOrganizeTarget } from '../stores/ui.svelte.ts';
  import { createPlaylistAndOpen } from '../stores/new-playlist.svelte.ts';
  import { dropFlash, cardKey } from '../stores/organize-drop.svelte.ts';
  import { sticks, stickAllTrackIds, stickPlaylistIds, capacityLabel } from '../stores/sticks.svelte.ts';

  const MAX_RECENT_NARROW = 4;
  const MAX_RECENT_WIDE = 8;
  const WIDE_PICKER_PX = 820;

  let query = $state('');
  let pickerWidth = $state(0);

  let maxRecent = $derived(pickerWidth >= WIDE_PICKER_PX ? MAX_RECENT_WIDE : MAX_RECENT_NARROW);

  let eligiblePlaylists = $derived(library.playlists.filter((p) => !p.is_folder && !isFavoritePlaylistName(p.name)));

  let recentPlaylists = $derived.by(() => {
    const recent = ui.organize.recentPlaylistIds
      .map((id) => eligiblePlaylists.find((p) => p.id === id))
      .filter(Boolean);
    return (recent.length > 0 ? recent : eligiblePlaylists).slice(0, maxRecent);
  });

  let needle = $derived(query.trim().toLowerCase());

  let visiblePlaylists = $derived(
    needle ? eligiblePlaylists.filter((p) => p.name.toLowerCase().includes(needle)) : recentPlaylists
  );

  let visibleSticks = $derived(
    needle
      ? library.volumes.filter((v) => volumeLabel(v).toLowerCase().includes(needle))
      : library.volumes
  );

  function volumeLabel(path) {
    return path.replace(/\\/g, '/').split('/').pop() || path;
  }

  const COVERS_PER_CARD = 4;

  function coverIdsFor(playlist) {
    return trackIdsWithCover(tracksForSidebarSource(playlist.name), COVERS_PER_CARD);
  }

  function coversFor(playlist) {
    return coverIdsFor(playlist)
      .map((id) => artwork.get(id, true))
      .filter(Boolean);
  }

  $effect(() => artwork.keep('organize-picker', () => visiblePlaylists.flatMap(coverIdsFor)));

  function stickMeta(path) {
    const playlistCount = stickPlaylistIds(path).length;
    return [
      `All tracks · ${stickAllTrackIds(path).length}`,
      playlistCount > 0 ? `${playlistCount} ${playlistCount === 1 ? 'playlist' : 'playlists'}` : null,
      capacityLabel(sticks.capacity[path]),
    ]
      .filter(Boolean)
      .join(' · ');
  }

  function trackCountLabel(count) {
    return `${count} ${count === 1 ? 'track' : 'tracks'}`;
  }

  function flashFor(target) {
    return dropFlash.key === cardKey(target) ? dropFlash.text : '';
  }

  function isDropTarget(active) {
    return dnd.kind === 'tracks' && active;
  }

  function pickPlaylist(pl) {
    dockOrganizeTarget({ kind: 'playlist', id: pl.name, label: pl.name, playlistId: pl.id });
  }

  function pickVolume(path) {
    dockOrganizeTarget({ kind: 'usb', id: path, label: volumeLabel(path) });
  }
</script>

<div class="ff-picker" bind:clientWidth={pickerWidth}>
  <div class="ff-picker__content">
    <label class="ff-picker__search">
      <Icon name="search" size={13} />
      <input
        type="search"
        placeholder="Find playlist or stick…"
        bind:value={query}
        autocomplete="off"
        spellcheck={false}
      />
    </label>

    <div class="ff-picker__sections">
      <section class="ff-picker__section">
        <div class="ff-picker__label">{needle ? 'PLAYLISTS' : 'RECENT'}</div>
        <div class="ff-picker__cards">
          {#if !needle}
            <DestinationCard
              variant="new"
              name="New playlist"
              meta="⌘⇧N"
              dropActive={isDropTarget(dnd.dropNewPlaylist)}
              data-new-playlist-drop
              onclick={() => void createPlaylistAndOpen()}
            />
          {/if}
          {#each visiblePlaylists as pl (pl.id)}
            {@const target = { kind: 'playlist', playlistId: pl.id }}
            <DestinationCard
              name={pl.name}
              meta={trackCountLabel(pl.track_ids.length)}
              covers={coversFor(pl)}
              dropActive={isDropTarget(dnd.dropCardPlaylistId === pl.id)}
              flash={flashFor(target)}
              data-drop-playlist-id={pl.id}
              onclick={() => pickPlaylist(pl)}
            />
          {/each}
        </div>
        {#if needle && visiblePlaylists.length === 0}
          <div class="ff-picker__none">No playlists match</div>
        {/if}
      </section>

      <section class="ff-picker__section">
        <div class="ff-picker__label">STICKS</div>
        <div class="ff-picker__sticks">
          {#each visibleSticks as vol (vol)}
            {@const target = { kind: 'stick', volumePath: vol }}
            <DestinationCard
              variant="stick"
              name={volumeLabel(vol)}
              meta={stickMeta(vol)}
              dropActive={(dnd.kind === 'tracks' || dnd.kind === 'playlist') && dnd.dropStickPath === vol}
              flash={flashFor(target)}
              data-drop-stick-path={vol}
              onclick={() => pickVolume(vol)}
            />
          {/each}
          {#if visibleSticks.length === 0}
            {#if needle}
              <div class="ff-picker__none">No sticks match</div>
            {:else}
              <DestinationCard
                variant="empty"
                icon="usb"
                name="Plug in a USB stick"
                meta="It shows up here. Drag tracks onto it, or onto any card."
                data-empty-sticks
              />
            {/if}
          {/if}
        </div>
      </section>
    </div>
  </div>
</div>

<style>
  .ff-picker {
    align-self: stretch;
    width: 100%;
    padding: var(--ff-space-5);
    overflow-y: auto;
  }

  .ff-picker__content {
    display: flex;
    flex-direction: column;
    gap: var(--ff-space-6);
  }

  .ff-picker__search {
    display: flex;
    align-items: center;
    gap: var(--ff-space-4);
    width: 100%;
    max-width: 520px;
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--ff-border-hi);
    border-radius: var(--ff-radius-md);
    background: var(--ff-bg);
    color: var(--ff-faint);
  }

  .ff-picker__search input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: none;
    color: var(--ff-text);
    font-family: var(--ff-font);
    font-size: var(--ff-type-row);
    appearance: none;
  }

  .ff-picker__search input::placeholder {
    color: var(--ff-faint);
  }

  .ff-picker__search input::-webkit-search-cancel-button {
    display: none;
  }

  .ff-picker__sections {
    display: flex;
    flex-direction: column;
    gap: var(--ff-space-8);
  }

  .ff-picker__section {
    display: flex;
    flex-direction: column;
    gap: var(--ff-space-5);
    min-width: 0;
  }

  .ff-picker__label {
    font-family: var(--ff-font-mono);
    font-size: var(--ff-type-label-sm);
    letter-spacing: 0.06em;
    color: var(--ff-faint);
  }

  .ff-picker__cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    justify-content: start;
    gap: var(--ff-space-5);
  }

  .ff-picker__sticks :global(.ff-dcard--stick .ff-status-dot) {
    display: none;
  }
  .ff-picker__sticks {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    justify-content: start;
    gap: var(--ff-space-5);
  }

  .ff-picker__sticks > :global([data-empty-sticks]) {
    grid-column: 1 / -1;
    max-width: 520px;
    min-height: 120px;
  }

  .ff-picker__sticks > :global([data-empty-sticks] .ff-dcard__meta) {
    max-width: 44ch;
  }

  .ff-picker__none {
    font-size: var(--ff-type-caption);
    color: var(--ff-faint);
  }
</style>
