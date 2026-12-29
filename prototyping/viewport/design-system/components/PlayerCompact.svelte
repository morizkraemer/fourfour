<script>
  // Compact player (Svelte port of player-compact.js). The full-width resting
  // player: cue + play, track meta, KEY/BPM nudges, times, expand, and a
  // CSS-bar waveform with played overlay / playhead / hot-cue markers.
  // deckBadge ('A' | 'B' | null): the deck's letter on the cover, for when two decks are loaded.
  // With onDeckBadge the letter is a button (deckBadgeTitle is its tooltip), e.g. to show the other deck.
  import './player-compact.css';
  import Nudge from './Nudge.svelte';
  import { bpmScrub, keyScrub } from '../utils/scrub.js';
  import { keyColor } from '../utils/key-color.js';
  import WaveformView from './WaveformView.svelte';
  import { nativeListener } from './nativeListener.js';

  let {
    cover = '',
    deckBadge = null,
    deckBadgeTitle = '',
    onDeckBadge = undefined,
    title,
    artist,
    currentTime,
    currentTimeMs = '.2',
    totalTime,
    progress = 0,
    cues = [],
    bands = null,
    bandsOverview = null,
    beats = [],
    durationMs = 0,
    trackKey = null,
    analyzing = false,
    onScrub = undefined,
    playing = false,
    bpm = '124.00',
    key = '8A',
    onPlayToggle,
    onCue,
    onCueDown,
    onCueUp,
    onBpmChange,
    onKeyChange,
    bpmValue = undefined,
    keyValue = undefined,
    onBpmCommit = undefined,
    onKeyCommit = undefined,
    onExpand,
    controls = undefined,
    disabled = false,
    waveformProps = {},
  } = $props();

  const stop = (fn) => (e) => {
    e.stopPropagation();
    fn?.(e);
  };

  const cueKey = (fn) => (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) fn?.(e);
  };
</script>

<div class="ff-player-compact">
  <div
    class="ff-player-compact__cover"
    class:ff-player-compact__cover--empty={!cover}
    class:ff-player-compact__cover--badged={deckBadge}>
    {#if cover}
      <img class="ff-player-compact__cover-image" src={cover} alt="" />
    {/if}
    {#if deckBadge && onDeckBadge}
      <button type="button" class="ff-player-compact__deck ff-player-compact__deck--button" title={deckBadgeTitle || `Deck ${deckBadge}`} aria-label={deckBadgeTitle || `Deck ${deckBadge}`} onclick={() => onDeckBadge()}>{deckBadge}</button>
    {:else if deckBadge}
      <span class="ff-player-compact__deck" title="Deck {deckBadge}">{deckBadge}</span>
    {/if}
  </div>

  <div class="ff-player-compact__left-controls">
    <button
      class="ff-player-compact__cue-btn"
      {disabled}
      {@attach nativeListener('click', stop(onCue))}
      {@attach nativeListener('pointerdown', stop(onCueDown))}
      {@attach nativeListener('pointerup', stop(onCueUp))}
      onpointercancel={stop(onCueUp)}
      onpointerleave={stop(onCueUp)}
      onkeydown={cueKey(onCueDown)}
      onkeyup={cueKey(onCueUp)}>
      <span class="ff-player-compact__cue-txt">CUE</span>
    </button>
    <button
      class="ff-player-compact__play-btn"
      title={playing ? 'Pause' : 'Play'}
      aria-label={playing ? 'Pause' : 'Play'}
      {disabled}
      {@attach nativeListener('click', stop(onPlayToggle))}>
      {#if playing}
        <svg class="ff-player-compact__play-icon" viewBox="0 0 24 24" width="11" height="11" fill="currentColor">
          <rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" />
        </svg>
      {:else}
        <svg class="ff-player-compact__play-icon" viewBox="0 0 24 24" width="11" height="11" fill="currentColor">
          <polygon points="6,4 6,20 18,12" />
        </svg>
      {/if}
    </button>
  </div>

  <div class="ff-player-compact__content">
    <div class="ff-player-compact__meta-row">
      <div class="ff-player-compact__title-group">
        <span class="ff-player-compact__meta-title">{title}</span>
        <span class="ff-player-compact__meta-artist">{artist}</span>
      </div>
      <div class="ff-player-compact__right-toggles">
        {#if controls}
          {@render controls()}
        {:else}
          <div class="ff-player-compact__bpm-key-group">
            <Nudge label="KEY" onChange={onKeyChange} variant="compact" model={onKeyCommit ? keyScrub : undefined} onCommit={onKeyCommit} color={keyColor(keyValue ?? key)} value={onKeyCommit ? keyValue : key} />
            <Nudge label="BPM" onChange={onBpmChange} variant="compact" model={onBpmCommit ? bpmScrub : undefined} onCommit={onBpmCommit} value={onBpmCommit ? bpmValue : bpm} />
          </div>
        {/if}
        <div class="ff-player-compact__times-group">
          <span class="ff-player-compact__time-cur">
            {currentTime}<span class="ff-player-compact__time-cur-ms">{currentTimeMs}</span>
          </span>
          <span class="ff-player-compact__time-tot">{totalTime}</span>
        </div>
        <button
          class="ff-player-compact__expand-btn"
          title="Expand player"
          aria-label="Expand player"
          aria-expanded="false"
          {@attach nativeListener('click', stop(onExpand))}>
          <svg
            class="ff-player-compact__expand-chevron"
            viewBox="0 0 24 24"
            width="12"
            height="12"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round">
            <polyline points="18 15 12 9 6 15" />
          </svg>
        </button>
      </div>
    </div>

    <div class="ff-player-compact__waveform" {...waveformProps}>
      <WaveformView
        mode="compact"
        {bands}
        {bandsOverview}
        {progress}
        {playing}
        {cues}
        {beats}
        {durationMs}
        {trackKey}
        {analyzing}
        onSeek={onScrub} />
    </div>
  </div>
</div>
