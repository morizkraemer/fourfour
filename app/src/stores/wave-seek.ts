import { masterPlayhead, type PlayheadDeck } from './playhead-deck.ts';
import { formatClock, isSeekKey, seekTargetMs } from '../lib/waveSeek.ts';

export function waveSliderProps(deck: PlayheadDeck = masterPlayhead) {
  const track = deck.state.track;
  if (!track) return {};
  const durationMs = track.durationMs;
  return {
    role: 'slider',
    tabindex: 0,
    'aria-label': 'Playback position',
    'aria-orientation': 'horizontal' as const,
    'aria-valuemin': 0,
    'aria-valuemax': Math.floor(durationMs / 1000),
    'aria-valuenow': Math.floor((deck.state.progress * durationMs) / 1000),
    'aria-valuetext': `${formatClock(deck.state.progress * durationMs)} of ${formatClock(durationMs)}`,
    'data-wave-slider': '',
    onkeydown: (e: KeyboardEvent) => onWaveSliderKeydown(e, deck),
  };
}

export function onWaveSliderKeydown(e: KeyboardEvent, deck: PlayheadDeck = masterPlayhead) {
  const track = deck.state.track;
  if (!track || e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey || !isSeekKey(e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  void deck.seekToMs(seekTargetMs(e.key, e.shiftKey, { positionMs: deck.currentPositionMs(), durationMs: track.durationMs, beats: track.beats }));
}
