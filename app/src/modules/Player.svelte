<!--
  Player.svelte - The player at the bottom of the window: the small strip, which shows the Master deck (with its letter
  while two decks are in play), or the big two-deck player.
-->
<script>
  import { PlayerCompact } from '$ds';
  import { isTrackAnalyzing } from '../stores/library.svelte.ts';
  import { waveSliderProps } from '../stores/wave-seek.ts';
  import PlayerTempo from './PlayerTempo.svelte';
  import LazyMount from '../lib/LazyMount.svelte';
  import { transitionPlayer } from '../lib/lazy-views.ts';
  import { cuesOf } from '../stores/cues.svelte.ts';
  import { cueMarkers } from '../lib/cues.ts';
  import { dnd } from '../stores/dnd.svelte.ts';
  import { decks, mixer, setMaster } from '../stores/decks.svelte.ts';
  import { bigPlayerHeight } from './transition/layout.ts';
  import {
    player,
    currentTime,
    currentTimeMs,
    totalTime,
    togglePlay,
    seekToProgress,
    cuePreviewStart,
    cuePreviewStop,
    toggleExpanded,
  } from '../stores/player.svelte.ts';

  let cueMarkerList = $derived(cueMarkers(cuesOf(player.track?.id), player.track?.durationMs ?? 0));
  let deckBLoaded = $derived(decks.b.state.track !== null);
  let otherId = $derived(mixer.master === 'a' ? 'b' : 'a');
  /** The strip shows the Master deck, so showing the other deck means making that one Master. */
  let canSwitch = $derived(decks.a.state.track !== null && deckBLoaded);
</script>

<div
  class="ff-player-module"
  class:ff-player-module--drop={dnd.kind === 'tracks' && dnd.dropPlayer}
  data-drop-player={player.expanded ? undefined : ''}
  style:height={player.expanded ? `${bigPlayerHeight(deckBLoaded)}px` : undefined}>
  {#if player.expanded}
    <LazyMount view={transitionPlayer} />
  {:else}
  <PlayerCompact
    cover={player.cover}
    deckBadge={deckBLoaded ? mixer.master.toUpperCase() : null}
    deckBadgeTitle={canSwitch ? `Deck ${mixer.master.toUpperCase()}. Click to show deck ${otherId.toUpperCase()} (it becomes the Master deck)` : ''}
    onDeckBadge={canSwitch ? () => setMaster(otherId) : undefined}
    title={player.track?.title || 'No Track Loaded'}
    artist={player.track?.artist || '—'}
    playing={player.playing}
    progress={player.progress}
    currentTime={currentTime()}
    currentTimeMs={currentTimeMs()}
    totalTime={totalTime()}
    cues={cueMarkerList}
    bands={player.track?.bands ?? null}
    bandsOverview={player.track?.bandsOverview ?? null}
    beats={player.track?.beats ?? []}
    durationMs={player.track?.durationMs ?? 0}
    trackKey={player.track?.id ?? null}
    analyzing={player.track ? isTrackAnalyzing(player.track.id) : false}
    disabled={!player.track}
    onScrub={player.track ? seekToProgress : undefined}
    waveformProps={waveSliderProps()}
    onPlayToggle={player.track ? togglePlay : undefined}
    onCueDown={player.track ? cuePreviewStart : undefined}
    onCueUp={player.track ? cuePreviewStop : undefined}
    onExpand={toggleExpanded}>
    {#snippet controls()}<PlayerTempo />{/snippet}
  </PlayerCompact>
  {/if}
</div>

<style>
  .ff-player-module {
    position: relative;
    width: 100%;
    background: var(--ff-bg);
    border-top: 1px solid var(--ff-border);
  }
  .ff-player-module--drop {
    box-shadow: inset 0 2px 0 var(--ff-accent);
  }
</style>
