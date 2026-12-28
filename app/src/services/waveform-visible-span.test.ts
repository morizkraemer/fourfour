import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayheadClock } from '../../../prototyping/viewport/design-system/playhead-clock.js';
import WaveformDisplay from '../../../prototyping/viewport/design-system/waveform-display.js';

const WIDTH = 1000;
const HEIGHT = 90;
const GRID_BEAT = 'rgba(255, 255, 255, 0.34)';
const GRID_BAR = 'rgba(255, 255, 255, 0.7)';

interface Line { x: number; style: string; alpha: number }

/** Just enough of a canvas context for the display: it keeps the vertical lines of the last paint and the texts. */
class FakeContext {
  lines: Line[] = [];
  texts: string[] = [];
  arcs = 0;
  fillStyle = '';
  strokeStyle = '';
  globalAlpha = 1;
  lineWidth = 1;
  font = '';
  private x = 0;
  constructor(readonly canvas: FakeElement) {}
  fillRect(x: number, _y: number, w: number, h: number) {
    if (x === 0 && w >= WIDTH && h >= HEIGHT) {
      this.lines = [];
      this.texts = [];
      this.arcs = 0;
    }
  }
  moveTo(x: number) { this.x = x; }
  stroke() { this.lines.push({ x: this.x, style: this.strokeStyle, alpha: this.globalAlpha }); }
  fillText(text: string) { this.texts.push(text); }
  arc() { this.arcs++; }
  measureText(text: string) { return { width: text.length * 6 }; }
  createImageData(w: number, h: number) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
  setTransform() {}
  putImageData() {}
  drawImage() {}
  strokeRect() {}
  clearRect() {}
  beginPath() {}
  closePath() {}
  lineTo() {}
  fill() {}
  save() {}
  restore() {}
}

class FakeElement {
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = '';
  children: FakeElement[] = [];
  width = 0;
  height = 0;
  listeners = new Map<string, (e: unknown) => void>();
  slide = { currentTime: 0, pause() {}, cancel() {} };
  private context = new FakeContext(this);
  constructor(readonly tag: string) {}
  appendChild(child: FakeElement) { this.children.push(child); }
  addEventListener(type: string, handler: (e: unknown) => void) { this.listeners.set(type, handler); }
  removeEventListener(type: string) { this.listeners.delete(type); }
  getContext() { return this.context; }
  getBoundingClientRect() { return { left: 0, top: 0, width: WIDTH, height: HEIGHT }; }
  animate() { return this.slide; }
  remove() {}
}

let now = 0;
let frames: Array<(ts: number) => void> = [];

function frame(ms: number) {
  now += ms;
  const due = frames;
  frames = [];
  for (const run of due) run(now);
}

beforeEach(() => {
  now = 1000;
  frames = [];
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeElement(tag), documentElement: {} });
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  vi.stubGlobal('devicePixelRatio', 1);
  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('requestAnimationFrame', (run: (ts: number) => void) => frames.push(run));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => {}; });
});

afterEach(() => vi.unstubAllGlobals());

function bandsOf(durationMs: number) {
  const columns = Math.round(durationMs * 0.15);
  return { low: new Float32Array(columns).fill(0.6), mid: new Float32Array(columns).fill(0.3), high: new Float32Array(columns).fill(0.1) };
}

function track(bpm: number, durationMs: number, firstBeatMs = 0) {
  const beatMs = 60000 / bpm;
  const beats = [];
  for (let i = 0; firstBeatMs + i * beatMs < durationMs; i++) beats.push({ time_ms: firstBeatMs + i * beatMs, bar_position: (i % 4) + 1 });
  return { bands: bandsOf(durationMs), beats, cues: [], duration_ms: durationMs, bpm };
}

type Options = ConstructorParameters<typeof WaveformDisplay>[1];

function lane(data: unknown, options: Options = { overview: false }) {
  const container = new FakeElement('div');
  const display = new WaveformDisplay(container as unknown as HTMLElement, options);
  const [overviewWrap, zoomWrap] = container.children[0].children;
  const canvas = zoomWrap.children[0];
  if (data) display.setData(data);
  const context = canvas.getContext();
  const wheel = (deltaY: number) => canvas.listeners.get('wheel')!({ deltaY, deltaMode: 0, preventDefault() {} });
  const xs = (...styles: string[]) => context.lines.filter((l) => styles.includes(l.style)).map((l) => l.x);
  return { display, context, overviewWrap, zoomWrap, wheel, beatLines: () => xs(GRID_BEAT, GRID_BAR), barLines: () => xs(GRID_BAR) };
}

const spacings = (xs: number[]) => xs.slice(1).map((x, i) => x - xs[i]);
const meanSpacing = (xs: number[]) => (xs[xs.length - 1] - xs[0]) / (xs.length - 1);

describe('a fixed visible span', () => {
  const MASTER = { data: track(125, 491_000), at: 200_000 };
  const FOLLOWER = { data: track(140, 214_000, 350), at: 350 + Math.round((60_000 * 140) / 60000 / 4) * 4 * (60000 / 140) };

  it('draws the beat lines of two tracks of different length and tempo at the same pixels once they play equally fast', () => {
    const a = lane(MASTER.data);
    const b = lane(FOLLOWER.data);
    for (const visibleMs of [5000, 2300, 9000]) {
      a.display.setVisibleMs(visibleMs);
      b.display.setVisibleMs(visibleMs);
      a.display.setTransport(false, Math.round(MASTER.at / 480) * 480 / 491_000, 1);
      b.display.setTransport(false, FOLLOWER.at / 214_000, 125 / 140);
      const [xa, xb] = [a.beatLines(), b.beatLines()];
      expect(xa.length).toBeGreaterThan(3);
      expect(xb.length).toBe(xa.length);
      const expected = (480 / visibleMs) * WIDTH;
      expect(meanSpacing(xa)).toBeCloseTo(expected, -0.5);
      for (const [i, x] of xa.entries()) expect(Math.abs(x - xb[i])).toBeLessThanOrEqual(1);
      for (const gap of [...spacings(xa), ...spacings(xb)]) expect(Math.abs(gap - expected)).toBeLessThanOrEqual(1);
    }
  });

  it('shows ms x rate of the track, and follows a tempo change while paused', () => {
    const { display } = lane(MASTER.data);
    display.setVisibleMs(5000);
    display.setTransport(false, 0.5, 1);
    expect(display.msPerPixel() * WIDTH).toBeCloseTo(5000);
    display.setTransport(false, 0.5, 1.08);
    expect(display.msPerPixel() * WIDTH).toBeCloseTo(5400);
    expect(display.getVisibleMs()).toBe(5000);
  });

  it('survives a new track, and keeps the playhead centred on one shorter than the span', () => {
    const { display, context } = lane(MASTER.data);
    display.setVisibleMs(20_000);
    display.setData(track(120, 8_000), 0.25);
    expect(display.getVisibleMs()).toBe(20_000);
    expect(display.msPerPixel() * WIDTH).toBeCloseTo(20_000);
    expect(context.lines.filter((l) => l.style === '#ffffff').map((l) => l.x)).toEqual([500.5]);
  });

  it('labels no time before the start or after the end of the track', () => {
    const { display, context } = lane(MASTER.data);
    display.setVisibleMs(5000);
    display.setTransport(false, 0, 1);
    expect(context.texts.filter((t) => t.includes(':'))).toEqual(['0:00', '0:01', '0:02']);
  });

  it('reports wheel, button and reset zooms, not setVisibleMs, and two lanes that follow each other agree', () => {
    const reported: number[] = [];
    const b = lane(FOLLOWER.data);
    const a = lane(MASTER.data, { overview: false, onVisibleMsChange: (ms) => { reported.push(ms); b.display.setVisibleMs(ms); } });
    a.display.setVisibleMs(5000);
    b.display.setVisibleMs(5000);
    b.display.setTransport(false, 0.4, 0.9);
    expect(reported).toEqual([]);
    a.display.zoomIn();
    expect(reported.at(-1)).toBeCloseTo(5000 / 1.5);
    a.wheel(200);
    expect(reported.at(-1)).toBeCloseTo((5000 / 1.5) * Math.exp(0.5));
    expect(b.display.getVisibleMs()).toBe(a.display.getVisibleMs());
    a.display.resetZoom();
    expect(reported.at(-1)).toBe(5000);
    a.display.setVisibleMs(1);
    expect(a.display.getVisibleMs()).toBe(4);
  });

  it('unset is the zoom relative to the track, never below the whole track', () => {
    const reported: number[] = [];
    const { display } = lane(MASTER.data, { onVisibleMsChange: (ms) => reported.push(ms) });
    expect(display.getVisibleMs()).toBeCloseTo(5000);
    display.zoomOut();
    expect(reported.at(-1)).toBeCloseTo(7500);
    for (let i = 0; i < 20; i++) display.zoomOut();
    expect(display.getVisibleMs()).toBeCloseTo(491_000);
    display.setVisibleMs(5000);
    display.setVisibleMs(null);
    expect(display.getVisibleMs()).toBeCloseTo(5000);
  });
});

describe('the playback rate', () => {
  it('moves the clock at the given rate between reports', () => {
    const clock = new PlayheadClock();
    clock.start(10_000, 0);
    clock.report(10_000, 0, 1.06);
    expect(clock.positionAt(400)).toBeCloseTo(10_424);
    clock.report(10_424, 400, 0.94);
    expect(clock.positionAt(500)).toBeCloseTo(10_518);
  });

  it('scrolls lanes with the same span at the same pixel speed whatever their rate', () => {
    for (const rate of [0.5, 0.94, 1, 1.08, 2]) {
      const { display, barLines } = lane(track(120, 300_000));
      display.setVisibleMs(8000);
      display.setTransport(true, 0.5, rate);
      frame(16);
      const before = barLines();
      for (let i = 0; i < 15; i++) frame(16);
      const moved = 240 * (WIDTH / 8000);
      const after = barLines();
      expect(after.some((x) => before.some((y) => Math.abs(y - x - moved) <= 1)), `rate ${rate}`).toBe(true);
      const position = display.msPerPixel() * 1;
      expect(position).toBeCloseTo((8000 * rate) / WIDTH);
      display.destroy();
    }
  });
});

describe('an empty lane', () => {
  it('draws only the given beats, faint, and the centred playhead', () => {
    const { display, context } = lane({ ...track(125, 491_000), bands: undefined });
    display.setVisibleMs(5000);
    display.setTransport(false, 0.5, 1);
    const bars = context.lines.filter((l) => l.style === 'rgba(255, 255, 255, 0.14)');
    const beats = context.lines.filter((l) => l.style === 'rgba(255, 255, 255, 0.045)');
    expect(bars.length).toBeGreaterThanOrEqual(2);
    expect(beats.length).toBeGreaterThan(bars.length);
    expect(context.texts).toEqual([]);
    expect(context.lines.filter((l) => l.style === '#ffffff')).toEqual([{ x: 500.5, style: '#ffffff', alpha: 0.55 }]);
  });

  it('lines up with a lane that shows the track those beats come from', () => {
    const full = lane(track(125, 491_000));
    const empty = lane({ ...track(125, 491_000), bands: undefined });
    for (const l of [full, empty]) {
      l.display.setVisibleMs(5000);
      l.display.setTransport(false, 0.37, 1);
    }
    const bars = empty.context.lines.filter((l) => l.style === 'rgba(255, 255, 255, 0.14)').map((l) => l.x);
    expect(bars).toEqual(full.barLines());
  });

  it('has a playhead without any beats', () => {
    const { display, context } = lane({ beats: [], cues: [], duration_ms: 0 });
    display.setVisibleMs(5000);
    display.setTransport(false, 0, 1);
    expect(context.lines.map((l) => l.x)).toEqual([500.5]);
  });
});

describe('the overview options', () => {
  it('shows the overview bar unless told not to', () => {
    expect(lane(track(120, 60_000), {}).overviewWrap.style.display).toBeUndefined();
    expect(lane(track(120, 60_000)).overviewWrap.style.display).toBe('none');
  });

  it('leaves the time labels out of a compact strip on request', () => {
    expect(lane(track(120, 60_000), { mode: 'compact' }).context.texts.length).toBeGreaterThan(0);
    expect(lane(track(120, 60_000), { mode: 'compact', timeLabels: false }).context.texts).toEqual([]);
  });

  it('puts a box over the part of the track the zoom lane shows, and none by default', () => {
    const plain = lane(track(120, 60_000), { mode: 'compact' });
    expect(plain.zoomWrap.children.map((c) => c.className)).not.toContain('waveform-display__viewport');
    const { display, zoomWrap } = lane(track(120, 60_000), { mode: 'compact', timeLabels: false, viewport: { startFrac: 0.5, endFrac: 0.6 } });
    const box = zoomWrap.children.find((c) => c.className === 'waveform-display__viewport')!;
    const left = () => box.slide.currentTime - 100_000;
    expect([left(), box.style.width, box.style.display]).toEqual([500, '100px', 'block']);
    display.setViewportBox({ startFrac: -0.02, endFrac: 0.03 });
    expect([left(), box.style.width]).toEqual([0, '30px']);
    display.setViewportBox({ startFrac: 0.4, endFrac: 0.4001 });
    expect(box.style.width).toBe('3px');
    display.setViewportBox(null);
    expect(box.style.display).toBe('none');
  });
});
