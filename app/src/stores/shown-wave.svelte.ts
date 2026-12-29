/**
 * Tests only: the zoom lane of a deck as `DeckWaves.svelte` and `WaveformView.svelte` feed it, on the real
 * `WaveformDisplay` without a page. It tells where the drawn playhead is, which has a clock of its own.
 */
import { vi } from 'vitest';
import WaveformDisplay from '../../../prototyping/viewport/design-system/waveform-display.js';
import type { BeatMarker } from '../lib/beatGrid.ts';
import type { Deck } from './deck-registry.svelte.ts';

const FRAME_MS = 10;

/** An object that answers every property with a function that does nothing, except the ones given. */
const inert = (known: Record<string, unknown>): any =>
  new Proxy(known, { get: (target, name) => (name in target ? target[name as string] : () => {}), set: () => true });

function element(): any {
  const children: any[] = [];
  return inert({
    style: {},
    dataset: {},
    children,
    appendChild: (child: any) => children.push(child),
    getContext: () => inert({ measureText: () => ({ width: 0 }), createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 50 }),
    animate: () => inert({}),
  });
}

/** Stands in for the parts of a page the display needs. */
export function stubPage() {
  vi.stubGlobal('window', { ...(globalThis as any).window, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('document', { createElement: element, documentElement: {} });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('requestAnimationFrame', (run: (ts: number) => void) => setTimeout(() => run(performance.now()), FRAME_MS));
  vi.stubGlobal('cancelAnimationFrame', (id: any) => clearTimeout(id));
}

export interface ShownWave {
  /** Where the drawn playhead is in the track. */
  positionMs(): number;
  close(): void;
}

export function showWave(deck: Deck): ShownWave {
  const display: any = new WaveformDisplay(element(), { overview: false });
  const durationMs = () => deck.state.track?.durationMs ?? 0;
  const close = $effect.root(() => {
    let shownId: number | null = null;
    $effect(() => {
      const track = deck.state.track;
      const progress = deck.state.progress;
      if (!track || track.id === shownId) return;
      shownId = track.id;
      display.setData({ bands: track.bands, beats: track.beats, cues: [], duration_ms: track.durationMs }, progress);
    });
    $effect(() => {
      display.setTransport(deck.state.playing, deck.state.progress, deck.state.baseRatio);
    });
  });
  return { positionMs: () => display._playheadFrac * durationMs(), close };
}

function beatsIntoBar(beats: BeatMarker[], ms: number): number {
  const next = beats.findIndex((beat) => beat.time_ms > ms);
  const at = next < 0 ? beats.length - 2 : Math.max(0, next - 1);
  return beats[at].bar_position - 1 + (ms - beats[at].time_ms) / (beats[at + 1].time_ms - beats[at].time_ms);
}

/** How far deck B's drawn bars (or, with `beats` 1, its beats) are from deck A's, in beats. */
export function shownApart(waves: { a: ShownWave; b: ShownWave }, grids: { a: BeatMarker[]; b: BeatMarker[] }, beats = 4): number {
  const apart = beatsIntoBar(grids.b, waves.b.positionMs()) - beatsIntoBar(grids.a, waves.a.positionMs());
  return apart - Math.round(apart / beats) * beats;
}
