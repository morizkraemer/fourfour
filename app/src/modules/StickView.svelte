<script>
  import { ContextMenu, DragGhost, Icon } from '$ds';
  import '$ds/components/checkbox.css';
  import { nativeListener } from '$ds/components/nativeListener.js';
  import { addTracksToPlaylist, library, libraryTrackById, loadState } from '../stores/library.svelte.ts';
  import { ui } from '../stores/ui.svelte.ts';
  import { dnd, endDrag, startTrackDrag, stickTargetAt, updatePointer, updateTrackDropTarget } from '../stores/dnd.svelte.ts';
  import { importStickTracks } from '../services/tauri.svelte.ts';
  import { stickImportNotice } from '../lib/stickImport.ts';
  import { dropFlash, cardKey, dropPlaylistsOnStick, hoveredStickDropLabel } from '../stores/organize-drop.svelte.ts';
  import {
    stickName,
    stickAllTrackIds,
    stickPlaylistIds,
    stickPlaylistTrackIds,
    removePlaylistFromStick,
    removeTracksFromStickAll,
    setStickPlaylistTracks,
    keepUpdatedSupported,
    keptAsIsSince,
    setKeepUpdated,
    stickNeedsSetup,
  } from '../stores/sticks.svelte.ts';
  import { playStickTrack } from '../stores/player.svelte.ts';
  import { formatBytes, statusOfStick, stickPending } from '../stores/stick-sync.svelte.ts';
  import { shortDate } from '../lib/stickDrop.ts';
  import { moveTracks, sameOrder, withoutTracks } from '../lib/stickEdits.ts';
  import { buildStickPlaylistMenuItems, buildStickTrackMenuItems } from '../menus/context-menus.ts';
  import { playlistsWaiting } from '../lib/stickKeep.ts';
  import StickSummary from './StickSummary.svelte';
  import { goToSource, jumpToTrack } from '../shortcuts/navigation.ts';

  let { volumePath, embedded = false } = $props();

  const DRAG_START_PX = 5;
  const KEPT_NOTICE = 'This playlist now stays as it is on the stick. Your library did not change. Choose Resume updates to follow it again.';

  let openRow = $state(null);
  let suppressClick = false;
  let selected = $state(new Set());
  let anchorId = null;
  let menu = $state({ open: false, x: 0, y: 0, items: [] });
  let notice = $state('');
  let reorder = $state(null);
  let tracksEl = $state(null);

  $effect(() => {
    volumePath;
    openRow = null;
  });

  $effect(() => {
    openRow;
    selected = new Set();
    anchorId = null;
    notice = '';
  });

  const name = $derived(stickName(volumePath));
  const allIds = $derived(stickAllTrackIds(volumePath));
  const playlists = $derived(
    stickPlaylistIds(volumePath).map((id) => library.playlists.find((p) => p.id === id)).filter(Boolean)
  );
  const onlyOnStick = $derived.by(() => {
    const names = new Set(library.playlists.map((p) => p.name));
    return library.activeVolume === volumePath ? library.usbPlaylists.filter((p) => !names.has(p.name)) : [];
  });
  const status = $derived(statusOfStick(volumePath));
  const needsSetup = $derived(stickNeedsSetup(volumePath));
  const canSwitch = $derived(keepUpdatedSupported(volumePath));
  const rowsCanWait = $derived(status.kind !== 'idle' && status.kind !== 'ask' && status.kind !== 'setup');
  const split = $derived(!embedded);
  const activeRow = $derived(
    openRow ?? (split ? (playlists[0] ? { kind: 'playlist', id: playlists[0].id } : { kind: 'all' }) : null)
  );
  const following = $derived(playlists.filter((p) => !keptAsIsSince(volumePath, p.id)));
  const waiting = $derived(
    playlistsWaiting(
      following.map((p) => ({ id: p.id, trackIds: p.track_ids })),
      stickPending.byPath[volumePath]?.addedTrackIds,
      allIds
    )
  );
  const panelIsThisStick = $derived(
    ui.organize.expanded && ui.organize.target?.kind === 'usb' && ui.organize.target.id === volumePath
  );
  const stripShown = $derived(
    !embedded &&
      !panelIsThisStick &&
      ((dnd.kind === 'playlist' && dnd.playlistDragFromStick !== volumePath) ||
        (dnd.kind === 'tracks' && dnd.dragOriginSourceId !== volumePath))
  );
  const stripHot = $derived(stripShown && dnd.dropStickPath === volumePath && dnd.dropStickSurface === 'strip');
  const flash = $derived(!embedded && dropFlash.key === cardKey({ kind: 'stick', volumePath }) ? dropFlash.text : '');

  function tracksOnStick(playlist) {
    return stickPlaylistTrackIds(volumePath, playlist.id, playlist.track_ids);
  }

  function sizeOf(trackIds) {
    let bytes = 0;
    for (const id of trackIds) bytes += libraryTrackById(id)?.raw?.file_size ?? 0;
    return bytes > 0 ? formatBytes(bytes) : '-';
  }

  function rowWaits(playlistId) {
    return canSwitch && rowsCanWait && !keptAsIsSince(volumePath, playlistId) && waiting.has(playlistId);
  }

  function keep(playlistId, on) {
    notice = '';
    void setKeepUpdated(volumePath, playlistId, on);
  }

  const opened = $derived.by(() => {
    if (!activeRow) return null;
    if (activeRow.kind === 'all') {
      return { kind: 'all', name: 'All tracks', trackIds: allIds, count: allIds.length };
    }
    if (activeRow.kind === 'playlist') {
      const playlist = playlists.find((p) => p.id === activeRow.id);
      if (!playlist) return null;
      const trackIds = tracksOnStick(playlist);
      return { kind: 'playlist', id: playlist.id, name: playlist.name, trackIds, count: trackIds.length };
    }
    const foreign = onlyOnStick.find((p) => p.id === activeRow.id);
    return foreign ? { kind: 'foreign', id: foreign.id, name: foreign.name, trackIds: foreign.track_ids ?? [], count: foreign.track_count } : null;
  });
  const openedKeptSince = $derived(opened?.kind === 'playlist' ? keptAsIsSince(volumePath, opened.id) : null);
  const openedTracks = $derived.by(() => {
    if (!opened) return [];
    if (opened.kind !== 'foreign') return opened.trackIds.map(libraryTrackById).filter(Boolean);
    const byId = new Map(library.usbTracks.map((t) => [t.id, t]));
    return opened.trackIds
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((t) => ({ id: -t.id, title: t.title, artist: t.artist, bpm: t.bpm, key: t.key, usbPath: t.filePath }));
  });
  const dragOut = $derived(dnd.kind === 'tracks' && dnd.dragOriginSourceId === volumePath);
  const canReorder = $derived(opened?.kind === 'playlist' && canSwitch);
  const movingIds = $derived(reorder ? selected : null);

  function open(row) {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    openRow = row;
  }

  function swallowNextClick() {
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
  }

  function onRowPointerDown(e, playlistId) {
    if (e.button !== 0 || e.target.closest('button, label')) return;
    let moved = false;
    function onMove(ev) {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 6) {
        moved = true;
        dnd.kind = 'playlist';
        dnd.playlistDragIds = [playlistId];
        dnd.playlistDragFromStick = volumePath;
      }
      if (!moved) return;
      updatePointer(ev.clientX, ev.clientY);
      const target = stickTargetAt(ev.clientX, ev.clientY, volumePath);
      dnd.dropStickPath = target.path;
      dnd.dropStickSurface = target.surface;
    }
    async function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved) return;
      swallowNextClick();
      const target = dnd.dropStickPath;
      endDrag();
      if (target) await dropPlaylistsOnStick(target, [playlistId], true);
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function openPlaylistMenu(e, playlist) {
    e.preventDefault();
    menu = {
      open: true,
      x: e.clientX,
      y: e.clientY,
      items: buildStickPlaylistMenuItems({
        onOpen: () => (openRow = { kind: 'playlist', id: playlist.id }),
        onShowInLibrary: () => void goToSource(playlist.name),
        onTakeOff: () => void removePlaylistFromStick(volumePath, playlist.id),
        move: canSwitch
          ? keptAsIsSince(volumePath, playlist.id)
            ? { label: 'Resume updates', onClick: () => keep(playlist.id, true) }
            : { label: 'Pause updates', onClick: () => keep(playlist.id, false) }
          : undefined,
      }),
    };
  }

  function selectTrack(e, track) {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const ids = openedTracks.map((t) => t.id);
    if (e.shiftKey && anchorId !== null && ids.includes(anchorId)) {
      const [from, to] = [ids.indexOf(anchorId), ids.indexOf(track.id)].sort((a, b) => a - b);
      selected = new Set(ids.slice(from, to + 1));
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(selected);
      if (!next.delete(track.id)) next.add(track.id);
      selected = next;
    } else {
      selected = new Set([track.id]);
    }
    anchorId = track.id;
  }

  function selectedInOrder() {
    return openedTracks.map((t) => t.id).filter((id) => selected.has(id));
  }

  async function changePlaylistTracks(next) {
    if (opened?.kind !== 'playlist' || sameOrder(next, opened.trackIds)) return;
    const wasFollowing = !openedKeptSince;
    await setStickPlaylistTracks(volumePath, opened.id, next);
    if (wasFollowing) notice = KEPT_NOTICE;
  }

  async function removeTracks(ids) {
    if (!opened || ids.length === 0) return;
    if (opened.kind === 'all') await removeTracksFromStickAll(volumePath, ids);
    else await changePlaylistTracks(withoutTracks(opened.trackIds, ids));
    selected = new Set();
  }

  function openTrackMenu(e, track) {
    if (!opened || opened.kind === 'foreign') return;
    e.preventDefault();
    if (!selected.has(track.id)) {
      selected = new Set([track.id]);
      anchorId = track.id;
    }
    const ids = selectedInOrder();
    menu = {
      open: true,
      x: e.clientX,
      y: e.clientY,
      items: buildStickTrackMenuItems({
        scope: opened.kind,
        count: ids.length,
        canEditPlaylist: canSwitch,
        onRemove: () => void removeTracks(ids),
        onShowInLibrary: () => void jumpToTrack(ids[0]),
      }),
    };
  }

  function dropSlotAt(clientY) {
    const rows = [...(tracksEl?.querySelectorAll('[data-stick-track]') ?? [])];
    let index = rows.length;
    for (let i = 0; i < rows.length; i++) {
      const rect = rows[i].getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        index = i;
        break;
      }
    }
    const last = rows[rows.length - 1];
    const top = index < rows.length ? rows[index].offsetTop : last ? last.offsetTop + last.offsetHeight : 0;
    return { index, top };
  }

  function leftTheList(ev) {
    const rect = tracksEl?.getBoundingClientRect();
    return !rect || ev.clientX < rect.left || ev.clientX > rect.right || ev.clientY < rect.top || ev.clientY > rect.bottom;
  }

  async function dropOutside(playlistId, onLibrary) {
    if (!opened || (playlistId === null && !onLibrary)) return;
    const rows = openedTracks.filter((t) => selected.has(t.id));
    if (rows.length === 0) return;
    const playlist = playlistId === null ? null : library.playlists.find((p) => p.id === playlistId);
    if (opened.kind === 'foreign') {
      const report = await importStickTracks(volumePath, rows.map((t) => t.usbPath), playlist?.id ?? null);
      if (report.imported > 0) await loadState();
      notice = stickImportNotice(report, playlist?.name ?? null);
      return;
    }
    if (!playlist) {
      notice = rows.length === 1 ? 'Already in your library.' : 'All of these are already in your library.';
      return;
    }
    const added = await addTracksToPlaylist(playlist.id, rows.map((t) => t.id));
    notice = added > 0 ? `Added ${added === 1 ? '1 track' : `${added} tracks`} to ${playlist.name}.` : `Already in ${playlist.name}.`;
  }

  function onTrackPointerDown(e, track) {
    if (e.button !== 0 || !opened) return;
    let dragging = false;
    let outside = false;
    function onMove(ev) {
      if (!dragging) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) <= DRAG_START_PX) return;
        dragging = true;
        if (!selected.has(track.id)) {
          selected = new Set([track.id]);
          anchorId = track.id;
        }
      }
      if (!outside && leftTheList(ev)) {
        outside = true;
        reorder = null;
        const ids = selectedInOrder();
        const label = ids.length === 1 ? `${track.artist} - ${track.title}` : `${ids.length} tracks`;
        startTrackDrag(ids, label, null, volumePath, ev.clientX, ev.clientY);
      }
      if (outside) {
        updatePointer(ev.clientX, ev.clientY);
        updateTrackDropTarget(ev.clientX, ev.clientY);
        return;
      }
      if (canReorder) reorder = { ...dropSlotAt(ev.clientY), x: ev.clientX, y: ev.clientY };
    }
    async function onUp() {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!dragging) return;
      swallowNextClick();
      if (outside) {
        const playlistId = dnd.dropPlaylistId ?? dnd.dropCardPlaylistId;
        const onLibrary = dnd.dropLibrary;
        endDrag();
        await dropOutside(playlistId, onLibrary);
        return;
      }
      const slot = reorder;
      reorder = null;
      if (!slot || !opened) return;
      const beforeId = openedTracks[slot.index]?.id;
      const before = beforeId === undefined ? opened.trackIds.length : opened.trackIds.indexOf(beforeId);
      await changePlaylistTracks(moveTracks(opened.trackIds, selectedInOrder(), before));
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }
</script>

{#snippet pauseGlyph()}
  <svg width="9" height="9" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
    <rect x="1.5" y="1" width="2.6" height="8" rx="0.6" /><rect x="5.9" y="1" width="2.6" height="8" rx="0.6" />
  </svg>
{/snippet}

{#snippet flatNote(playlistId)}
  {@const since = keptAsIsSince(volumePath, playlistId)}
  {#if since}
    <span class="ff-stickview__fnote" data-row-note title="Paused: stays as it was on {shortDate(since)}. Sync does not change it. Right-click to resume.">
      <span class="ff-stickview__fmark">{@render pauseGlyph()}</span><span class="ff-stickview__fnote-text">paused · {shortDate(since)}</span>
    </span>
  {:else if rowWaits(playlistId)}
    <span class="ff-stickview__fnote ff-stickview__fnote--waits" data-row-note title="Changed in your library. The next sync writes it.">
      <span class="ff-stickview__fmark"><i></i></span><span class="ff-stickview__fnote-text">{status.kind === 'syncing' ? 'updating' : 'waiting to sync'}</span>
    </span>
  {/if}
{/snippet}

{#snippet flatList()}
  <div class="ff-stickview__list ff-stickview__flat" data-stick-list>
    <div class="ff-stickview__th ff-stickview__frow">
      <span>Playlist</span>
      <span class="ff-stickview__c-tracks">Tracks</span>
      <span class="ff-stickview__c-size">Size</span>
      <span></span>
    </div>
    {#each playlists as pl (pl.id)}
      {@const trackIds = tracksOnStick(pl)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="ff-stickview__frow"
        class:ff-stickview__frow--current={split && opened?.kind === 'playlist' && opened.id === pl.id}
        role="button"
        tabindex="0"
        data-stick-row="playlist"
        data-playlist-id={pl.id}
        onpointerdown={(e) => onRowPointerDown(e, pl.id)}
        onclick={() => open({ kind: 'playlist', id: pl.id })}
        onkeydown={(e) => e.key === 'Enter' && open({ kind: 'playlist', id: pl.id })}
        oncontextmenu={(e) => openPlaylistMenu(e, pl)}
      >
        <span class="ff-stickview__fname"><span class="ff-stickview__t">{pl.name}</span>{@render flatNote(pl.id)}</span>
        <span class="ff-stickview__num ff-stickview__c-tracks">{trackIds.length}</span>
        <span class="ff-stickview__num ff-stickview__c-size">{sizeOf(trackIds)}</span>
        <button
          type="button"
          class="ff-stickview__x"
          aria-label="Take {pl.name} off this stick"
          title="Take off this stick"
          {@attach nativeListener('click', (e) => {
            e.stopPropagation();
            void removePlaylistFromStick(volumePath, pl.id);
          })}
        >
          <Icon name="x" size={12} />
        </button>
      </div>
    {/each}
    {#each onlyOnStick as pl (pl.id)}
      <button
        type="button"
        class="ff-stickview__frow"
        class:ff-stickview__frow--current={split && opened?.kind === 'foreign' && opened.id === pl.id}
        data-stick-row="foreign"
        title="Made elsewhere. Sync never removes it."
        onclick={() => open({ kind: 'foreign', id: pl.id })}
      >
        <span class="ff-stickview__fname">
          <span class="ff-stickview__t">{pl.name}</span>
          <span class="ff-stickview__fnote" data-row-note><span class="ff-stickview__fnote-text">made elsewhere</span></span>
        </span>
        <span class="ff-stickview__num ff-stickview__c-tracks">{pl.track_count}</span>
        <span class="ff-stickview__num ff-stickview__c-size">-</span>
        <span></span>
      </button>
    {/each}
    {#if allIds.length > 0 || playlists.length === 0}
      <button
        type="button"
        class="ff-stickview__frow"
        class:ff-stickview__frow--current={split && opened?.kind === 'all'}
        data-stick-row="all"
        title="Tracks dropped on the stick outside any playlist. Always written."
        onclick={() => open({ kind: 'all' })}
      >
        <span class="ff-stickview__fname"><span class="ff-stickview__t">Single tracks</span></span>
        <span class="ff-stickview__num ff-stickview__c-tracks">{allIds.length}</span>
        <span class="ff-stickview__num ff-stickview__c-size">{sizeOf(allIds)}</span>
        <span></span>
      </button>
    {/if}
    {#if playlists.length === 0}
      <p class="ff-stickview__hint">
        {needsSetup ? 'Set this stick up first, then choose the playlists to put on it.' : embedded ? 'Drag a playlist here to put it on the stick.' : 'Drag a playlist from the sidebar to put it on this stick.'}
      </p>
    {/if}
  </div>
{/snippet}

{#snippet dropStrip()}
  {#if stripShown}
    <div
      class="ff-stickview__strip"
      class:ff-stickview__strip--hot={stripHot}
      data-put-strip
      data-drop-stick-path={volumePath}
      data-drop-surface="strip"
    >
      <Icon name="plus" size={13} />
      <span>{stripHot ? hoveredStickDropLabel() : `Put on ${name}`}</span>
    </div>
  {/if}
  {#if flash}
    <div class="ff-stickview__flash" role="status" data-stick-flash>{flash}</div>
  {/if}
{/snippet}

{#snippet openedPane()}
    <header class="ff-stickview__plhead" data-stick-playlist-header>
      <div class="ff-stickview__plmain">
        {#if !split}
          <button type="button" class="ff-stickview__crumb" onclick={() => (openRow = null)}>
            {#if embedded}<Icon name="chevron-left" size={12} />On this stick{:else}{name}{/if}
          </button>
          <span class="ff-stickview__sep">/</span>
        {/if}
        <span class="ff-stickview__plname">{opened.name}</span>
        <span class="ff-stickview__plmeta" data-keep-note>
          {opened.count} {opened.count === 1 ? 'track' : 'tracks'}{opened.kind === 'foreign' ? '' : ` · ${sizeOf(opened.trackIds)}`}{openedKeptSince ? ` · paused, as of ${shortDate(openedKeptSince)}` : ''}
        </span>
      </div>
      {#if opened.kind === 'playlist' && canSwitch && openedKeptSince}
        <button type="button" class="ff-stickview__syncbtn" data-resume-updates title="Follow your library again on the next sync" onclick={() => keep(opened.id, true)}>Resume updates</button>
      {/if}
    </header>
    {#if notice}
      <div class="ff-stickview__notice" role="status" data-stick-notice>
        <span>{notice}</span>
        <button type="button" class="ff-stickview__x ff-stickview__x--shown" aria-label="Dismiss" onclick={() => (notice = '')}>
          <Icon name="x" size={12} />
        </button>
      </div>
    {/if}
    {#if opened.kind === 'foreign'}
      <p class="ff-stickview__hint" data-stick-foreign-note>
        Made elsewhere. Sync never removes it. Drag tracks onto All Tracks or a playlist to bring them into your library.
      </p>
    {/if}
    {#if opened.kind === 'foreign' && openedTracks.length === 0}
      <p class="ff-stickview__hint">No tracks to show.</p>
    {:else}
      <div class="ff-stickview__tracks" class:ff-stickview__tracks--reordering={reorder} data-stick-tracks bind:this={tracksEl}>
        <div class="ff-stickview__th ff-stickview__trow">
          <span>#</span><span>Title</span><span>Artist</span><span>BPM</span><span>Key</span>
        </div>
        {#each openedTracks as track, i (track.id)}
          <div
            class="ff-stickview__trow ff-stickview__track"
            class:ff-stickview__track--selected={selected.has(track.id)}
            class:ff-stickview__track--moving={movingIds?.has(track.id)}
            role="option"
            tabindex="0"
            data-stick-track={track.id}
            aria-selected={selected.has(track.id)}
            onpointerdown={(e) => onTrackPointerDown(e, track)}
            onclick={(e) => selectTrack(e, track)}
            ondblclick={() => void playStickTrack(volumePath, track)}
            onkeydown={(e) => e.key === 'Enter' && void playStickTrack(volumePath, track)}
            oncontextmenu={(e) => openTrackMenu(e, track)}
          >
            <span class="ff-stickview__num ff-stickview__idx">{String(i + 1).padStart(2, '0')}</span>
            <span class="ff-stickview__t">{track.title}</span>
            <span class="ff-stickview__mid">{track.artist}</span>
            <span class="ff-stickview__num">{track.bpm}</span>
            <span class="ff-stickview__num">{track.key}</span>
          </div>
        {/each}
        {#if reorder}
          <div class="ff-stickview__dropline" data-stick-dropline style:top="{reorder.top}px"></div>
        {/if}
        {#if opened.trackIds.length === 0}
          <p class="ff-stickview__hint">No tracks yet.</p>
        {:else if opened.kind !== 'foreign'}
          <p class="ff-stickview__foot" data-stick-edit-hint>
            {#if opened.kind === 'all'}
              Removing a track here takes it off the stick on the next sync. It stays in your library.
            {:else if canReorder}
              Reorder or remove tracks here to change what the next sync writes. Your library stays as it is.
            {/if}
          </p>
        {/if}
      </div>
    {/if}
{/snippet}

<section class="ff-stickview" class:ff-stickview--embedded={embedded} data-stick-view={volumePath} aria-label={name}>
  {#if split}
    {@render dropStrip()}
    <div class="ff-stickview__split">
      <div class="ff-stickview__side">
        <StickSummary {volumePath} part="status" />
        {@render flatList()}
        <StickSummary {volumePath} part="space" foot />
      </div>
      <div class="ff-stickview__main">
        {#if opened}{@render openedPane()}{/if}
      </div>
    </div>
  {:else if opened}
    {@render openedPane()}
  {:else}
    {@render dropStrip()}
    {#if embedded}<StickSummary {volumePath} part="status" />{/if}
    {@render flatList()}
    {#if embedded}<StickSummary {volumePath} part="space" foot />{/if}
  {/if}
</section>

<DragGhost visible={dragOut} label={dnd.ghostLabel} count={dnd.ghostCount} x={dnd.pointerX} y={dnd.pointerY} />

{#if reorder}
  <div class="ff-stickview__ghost" data-stick-reorder-ghost style:left="{reorder.x + 14}px" style:top="{reorder.y + 14}px">
    Move {selected.size === 1 ? '1 track' : `${selected.size} tracks`}
  </div>
{/if}

{#if menu.open}
  <ContextMenu open x={menu.x} y={menu.y} items={menu.items} onClose={() => (menu = { ...menu, open: false })} />
{/if}

<style>
  .ff-stickview {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    height: 100%;
    min-height: 0;
    overflow: auto;
    color: var(--ff-text-mid);
    font-size: var(--ff-type-row);
    --ff-stickview-gutter: var(--ff-space-8);
  }
  .ff-stickview--embedded {
    --ff-stickview-gutter: var(--ff-space-6);
  }
  .ff-stickview__strip {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--ff-space-4);
    margin: var(--ff-space-4) var(--ff-stickview-gutter) 0;
    height: 40px;
    border: 1px dashed var(--ff-border-hi);
    border-radius: 6px;
    color: var(--ff-text-mid);
  }
  .ff-stickview__strip--hot {
    border: 1px solid rgba(255, 255, 255, 0.4);
    background: var(--ff-hover);
    color: var(--ff-text);
    font-weight: 500;
  }
  .ff-stickview__flash {
    margin: var(--ff-space-4) var(--ff-stickview-gutter) 0;
    color: var(--ff-text);
  }
  .ff-stickview__list {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    padding: 0 0 var(--ff-space-8);
  }
  .ff-stickview__split {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .ff-stickview__side {
    display: flex;
    flex-direction: column;
    flex: none;
    width: 340px;
    min-height: 0;
    overflow: auto;
    border-right: 1px solid var(--ff-border);
    --ff-stickview-gutter: var(--ff-space-6);
    --ff-sticksum-bg: var(--ff-bg);
  }
  .ff-stickview__side .ff-stickview__frow {
    height: 28px;
  }
  .ff-stickview__side .ff-stickview__th,
  .ff-stickview__side .ff-stickview__th:hover {
    height: 32px;
  }
  .ff-stickview__main {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    overflow: auto;
  }
  .ff-stickview__frow {
    display: grid;
    grid-template-columns: minmax(220px, 380px) 64px 88px 28px;
    align-items: center;
    gap: var(--ff-space-5);
    flex: none;
    height: 34px;
    padding: 0 var(--ff-stickview-gutter);
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .ff-stickview__frow:hover {
    background: var(--ff-hover);
  }
  .ff-stickview__frow--current,
  .ff-stickview__frow--current:hover {
    background: var(--ff-select);
  }
  .ff-stickview__frow:hover .ff-stickview__x {
    opacity: 1;
  }
  .ff-stickview__fname {
    display: flex;
    align-items: baseline;
    gap: var(--ff-space-5);
    min-width: 0;
  }
  .ff-stickview__fname .ff-stickview__t {
    flex: 0 1 auto;
  }
  .ff-stickview__fnote {
    display: inline-flex;
    align-items: baseline;
    gap: var(--ff-space-3);
    flex: none;
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
    white-space: nowrap;
  }
  .ff-stickview__fnote--waits {
    color: var(--ff-text);
  }
  .ff-stickview__fmark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 9px;
    align-self: center;
  }
  .ff-stickview__fmark i {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ff-status-warn);
  }
  @container (max-width: 640px) {
    .ff-stickview__frow {
      grid-template-columns: minmax(0, 1fr) 40px 22px;
      gap: var(--ff-space-4);
    }
    .ff-stickview__frow .ff-stickview__c-tracks {
      text-align: right;
    }
  }
  @container (max-width: 330px) {
    .ff-stickview__fnote-text {
      display: none;
    }
  }
  .ff-stickview__th,
  .ff-stickview__th:hover {
    height: 28px;
    background: transparent;
    cursor: default;
    color: var(--ff-faint);
    font-family: var(--ff-font-mono);
    font-size: var(--ff-type-label-sm);
    font-weight: 500;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    border-bottom: 1px solid var(--ff-border);
  }
  .ff-stickview__th > span {
    overflow: hidden;
    white-space: nowrap;
  }
  .ff-stickview__t {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ff-text);
    font-size: var(--ff-type-body);
  }
  .ff-stickview__num {
    font-family: var(--ff-font-mono);
    font-size: var(--ff-type-num);
  }
  
  .ff-stickview__hint {
    color: var(--ff-muted);
  }
  .ff-stickview--embedded .ff-stickview__plmain {
    flex-basis: 100%;
  }
  .ff-stickview--embedded .ff-stickview__plhead {
    padding-top: var(--ff-space-4);
    padding-bottom: var(--ff-space-4);
  }
  .ff-stickview__hint {
    margin: var(--ff-space-5) var(--ff-stickview-gutter);
  }
  .ff-stickview__foot {
    margin: var(--ff-space-6) var(--ff-stickview-gutter) 0;
    color: var(--ff-faint);
    font-size: var(--ff-type-small);
  }
  .ff-stickview__x {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 22px;
    height: 22px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--ff-muted);
    cursor: pointer;
    opacity: 0;
  }
  
  .ff-stickview__x:focus-visible,
  .ff-stickview__x--shown {
    opacity: 1;
  }
  .ff-stickview__x:hover {
    background: var(--ff-hover);
    color: var(--ff-text);
  }
  .ff-stickview__plhead {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ff-space-3) var(--ff-space-6);
    min-height: 44px;
    padding: var(--ff-space-3) var(--ff-stickview-gutter);
    border-bottom: 1px solid var(--ff-border);
  }
  .ff-stickview__plmain {
    display: flex;
    align-items: baseline;
    gap: var(--ff-space-3);
    min-width: 0;
    flex: 1;
    white-space: nowrap;
  }
  .ff-stickview__crumb {
    display: inline-flex;
    align-items: center;
    gap: var(--ff-space-2);
    border: none;
    background: transparent;
    padding: 0;
    color: var(--ff-text-mid);
    font: inherit;
    cursor: pointer;
  }
  .ff-stickview__crumb:hover {
    color: var(--ff-text);
    text-decoration: underline;
  }
  .ff-stickview__sep {
    color: var(--ff-faint);
  }
  .ff-stickview__plname {
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--ff-text);
    font-size: var(--ff-type-body);
    font-weight: 500;
  }
  .ff-stickview__plmeta {
    flex: none;
    color: var(--ff-muted);
    font-size: var(--ff-type-caption);
  }
  .ff-stickview__syncbtn {
    height: 20px;
    padding: 0 8px;
    border: 1px solid var(--ff-border);
    border-radius: var(--ff-radius-md);
    background: transparent;
    color: var(--ff-text);
    font: inherit;
    font-size: var(--ff-type-caption);
    cursor: pointer;
  }
  .ff-stickview__syncbtn:hover {
    background: var(--ff-hover);
  }
  .ff-stickview__notice {
    display: flex;
    align-items: center;
    gap: var(--ff-space-4);
    padding: var(--ff-space-3) var(--ff-stickview-gutter);
    border-bottom: 1px solid var(--ff-border);
    color: var(--ff-text-mid);
    font-size: var(--ff-type-caption);
  }
  .ff-stickview__notice > span {
    flex: 1;
    min-width: 0;
  }
  .ff-stickview__tracks {
    container-type: inline-size;
    position: relative;
    display: flex;
    flex-direction: column;
    padding-bottom: var(--ff-space-8);
    user-select: none;
  }
  .ff-stickview__trow {
    display: grid;
    grid-template-columns: 34px minmax(120px, 1.7fr) minmax(90px, 1.2fr) 56px 48px;
    align-items: center;
    gap: var(--ff-space-4);
    height: 28px;
    padding: 0 var(--ff-stickview-gutter);
  }
  .ff-stickview__trow.ff-stickview__th {
    height: 32px;
  }
  .ff-stickview__idx {
    color: var(--ff-faint);
  }
  .ff-stickview__track:hover:not(.ff-stickview__track--selected) {
    background: var(--ff-hover);
  }
  .ff-stickview__track--selected {
    background: var(--ff-select);
  }
  .ff-stickview__track--selected .ff-stickview__t {
    color: var(--ff-accent);
    font-weight: 500;
  }
  .ff-stickview__track--moving {
    opacity: 0.5;
  }
  .ff-stickview__tracks--reordering,
  .ff-stickview__tracks--reordering .ff-stickview__track {
    cursor: grabbing;
  }
  .ff-stickview__dropline {
    position: absolute;
    left: var(--ff-stickview-gutter);
    right: var(--ff-stickview-gutter);
    height: 2px;
    margin-top: -1px;
    border-radius: 1px;
    background: var(--ff-accent);
    pointer-events: none;
  }
  .ff-stickview__ghost {
    position: fixed;
    z-index: 1000;
    padding: 5px 11px;
    border-radius: 5px;
    background: var(--ff-accent);
    color: var(--ff-bg);
    font-size: var(--ff-type-compact);
    font-weight: 500;
    white-space: nowrap;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
    pointer-events: none;
  }
  @container (max-width: 640px) {
    .ff-stickview__c-size {
      display: none;
    }
  }
  @container (max-width: 460px) {
    .ff-stickview__trow {
      grid-template-columns: 26px minmax(90px, 1.6fr) minmax(70px, 1fr) 40px;
    }
    .ff-stickview__trow > :nth-child(4) {
      display: none;
    }
  }
  .ff-stickview__mid {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
