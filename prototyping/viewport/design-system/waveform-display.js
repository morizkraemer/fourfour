/**
 * WaveformDisplay — Lexicon-style DJ waveform component.
 *
 * Self-contained: no external dependencies, no Tauri, no global state.
 * Append to any container element. Call setData() with analysis data.
 *
 * Data shape expected by setData():
 *   {
 *     bands:         {low, mid, high} per-column 0..1 amplitudes (waveform-bands.js),
 *                    full track; the zoom view and the compact strip draw this,
 *     bandsOverview: optional lower-resolution {low, mid, high} for the overview bar,
 *     beats:         Array<{time_ms: number, bar_position: number}>,
 *     cues:          Array<{position: number, color?: string, key?: string, padded?: boolean, label?: string}>,  // position 0-1
 *     duration_ms:   number,
 *     bpm:           number,
 *   }
 *
 * Two modes (constructor option `mode`, default 'expanded'):
 *   'compact'  — single canvas, full-track static view, no zoom/pan, click/drag
 *                scrubs to seek. Playhead travels across the whole track.
 *   'expanded' — overview bar + zoom view. Overview: click/drag scrubs like
 *                compact (playhead jumps on the full-track preview). Zoom:
 *                Rekordbox-style playhead locked at centre while the waveform
 *                scrolls; horizontal drag scrubs, wheel zooms.
 *
 * For two decks on screen (all optional, the defaults are the behaviour above):
 *   overview: false   expanded without the overview bar, the zoom lane fills the height. Without `bands` the lane is an
 *                     empty deck: the beats of the data as faint lines, a centre line and the playhead.
 *   setVisibleMs(ms)  the zoom lane's span in wall-clock milliseconds; the lane shows ms x rate of the track, so lanes
 *                     with the same value scroll at the same pixel speed whatever the track length or tempo.
 *   timeLabels: false, setViewportBox()   a compact strip as the overview of such a lane.
 */
import { drawBandRange, dimPlayed, ink, paletteVersion, wavePalette } from './waveform-render.js';
import { ZOOM_LOOK, paintSampleDots, paintZoom } from './waveform-zoom.js';
import { PlayheadClock } from './playhead-clock.js';
import { ZOOM_PEAK_WEIGHT, reduceBands } from './waveform-bands.js';

const DRAG_THRESHOLD_PX = 4;
const CUE_TAB_W = 12;
const CUE_TAB_H = 12;
const CUE_GRAB_PX = 4;

const OVERVIEW_DECAY = 0.93;
const COMPACT_DECAY = 0.88;
const ZOOM_DECAY = 0.86;
const MAX_ZOOM = 512.0;
const MIN_VISIBLE_MS = 4;
const MAX_VISIBLE_MS = 600000;
const DEFAULT_VISIBLE_MS = 5000;
const EMPTY_LANE_GRID = { gridBar: 0.14, gridBeat: 0.045, gridEighth: 0, gridSixteenth: 0 };
const EMPTY_LANE_CENTRE_ALPHA = 0.1;
const EMPTY_LANE_PLAYHEAD_ALPHA = 0.55;
const CUE_DOT_FROM_HEIGHT_PX = 24;
const VIEWPORT_BOX_MIN_PX = 3;
const FINE_TICK_MS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
const TICKS_ACROSS = 8;
const DETAIL_BELOW_COLUMNS_PER_PIXEL = 2;
const WINDOW_BELOW_DETAIL_COLUMNS_PER_PIXEL = 1;
const WINDOW_SCREENS = 3;
const WINDOW_THROTTLE_MS = 60;
const WINDOW_COLUMNS_PER_PX = 2;
const WINDOW_PREFETCH_ZOOM = 3;
const WINDOW_MAX_COLUMNS = 16384;
const WINDOW_MAX_MS = 30000;
const ASSUMED_SAMPLE_RATE = 44100;
const WHEEL_ZOOM_PER_PIXEL = 0.0025;
const WHEEL_LINE_PX = 16;
const SLIDE_PX = 100000;
const GRID_FADE_FROM_PX = 12;
const GRID_FADE_FULL_PX = 24;
const GRID_THINNED_BAR = 0.45;
const GRID_MIN_ALPHA = 0.01;

function gridFade(spacingPx) {
    return Math.max(0, Math.min(1, (spacingPx - GRID_FADE_FROM_PX) / (GRID_FADE_FULL_PX - GRID_FADE_FROM_PX)));
}

export default class WaveformDisplay {
    /**
     * @param {HTMLElement} container
     * `paint: 'frame'` draws data changes (setData, setDetailBands, setCues, setBeats, a paused playhead) once in the
     * next animation frame instead of on every call, so a mount that sets everything at once paints once, outside the
     * caller's task. The default paints synchronously.
     * `overview: false` leaves the overview bar out (expanded), `timeLabels: false` the time labels.
     * `onVisibleMsChange` hears the zoom view's span in wall-clock milliseconds after a wheel or button zoom.
     * @param {{ mode?: 'compact' | 'expanded', paint?: 'sync' | 'frame', overview?: boolean, timeLabels?: boolean, viewport?: { startFrac: number, endFrac: number } | null, onSeek?: (frac: number) => void, onCueMove?: (key: string, timeMs: number) => void, onVisibleMsChange?: (ms: number) => void }} [options]
     */
    constructor(container, options = {}) {
        this._container = container;
        this._mode = options.mode === 'compact' ? 'compact' : 'expanded';
        this._paintOnFrame = options.paint === 'frame';
        // Expanded view locks the playhead at centre and scrolls the waveform.
        this._lockPlayhead = this._mode === 'expanded';
        if (options.onSeek) this.onSeek = options.onSeek;
        if (options.onCueMove) this.onCueMove = options.onCueMove;
        if (options.onVisibleMsChange) this.onVisibleMsChange = options.onVisibleMsChange;
        this._hasOverview = options.overview !== false;
        this._timeLabels = options.timeLabels !== false;
        this._visibleMs = null;
        this._rate = 1;
        this._viewportBox = options.viewport ?? null;
        this._viewportBoxEl = null;
        this._cueSnap = null;
        this._selectedCue = null;
        this._cueDrag = null;
        this._detailPending = false;

        // Create wrapper div
        this._wrapper = document.createElement('div');
        this._wrapper.className = 'waveform-display';

        // Overview canvas (full-track mini-view) — wrapped for playhead overlay
        this._overviewCanvas = document.createElement('canvas');
        this._overviewCanvas.className = 'waveform-display__overview';
        const overviewWrap = document.createElement('div');
        overviewWrap.style.cssText = 'position:relative;flex-shrink:0;';
        if (!this._showsOverview()) overviewWrap.style.display = 'none';
        this._overviewWrap = overviewWrap;
        overviewWrap.appendChild(this._overviewCanvas);
        this._overviewPlayhead = document.createElement('div');
        this._overviewPlayhead.style.cssText =
            'position:absolute;top:0;bottom:0;left:0;width:1px;background:var(--ff-wave-playhead,#fff);pointer-events:none;display:none';
        overviewWrap.appendChild(this._overviewPlayhead);

        // Zoom canvas (scrollable detail view) — wrapped for playhead overlay
        this._zoomCanvas = document.createElement('canvas');
        this._zoomCanvas.className = 'waveform-display__zoom';
        const zoomWrap = document.createElement('div');
        zoomWrap.style.cssText = 'position:relative;flex:1;min-height:0;';
        zoomWrap.appendChild(this._zoomCanvas);
        this._zoomPlayhead = document.createElement('div');
        this._zoomPlayhead.style.cssText =
            'position:absolute;top:0;bottom:0;left:0;width:1px;background:var(--ff-wave-playhead,#fff);pointer-events:none;display:none;z-index:2';
        zoomWrap.appendChild(this._zoomPlayhead);
        this._playedMask = document.createElement('div');
        this._playedMask.style.cssText =
            'position:absolute;top:0;bottom:0;left:0;width:100%;background:var(--ff-wave-dim);pointer-events:none;display:none';
        zoomWrap.appendChild(this._playedMask);
        this._zoomWrap = zoomWrap;

        this._wrapper.appendChild(overviewWrap);
        this._wrapper.appendChild(zoomWrap);
        container.appendChild(this._wrapper);

        this._paletteVersion = paletteVersion();
        this._themeObserver = new MutationObserver(() => {
            this._overviewDirty = true;
            this._render();
        });
        this._themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-theme'],
        });

        this._sizes = new WeakMap();
        this._sizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
            let changed = false;
            let resized = false;
            for (const entry of entries) {
                const box = entry.borderBoxSize && entry.borderBoxSize[0];
                const size = {
                    w: box ? box.inlineSize : entry.contentRect.width,
                    h: box ? box.blockSize : entry.contentRect.height,
                };
                const known = this._sizes.get(entry.target);
                if (!known || known.w !== size.w || known.h !== size.h) changed = true;
                if (known?.w && known.w !== size.w) resized = true;
                this._sizes.set(entry.target, size);
            }
            // Still before this frame is shown: painting on the next one would show the old picture stretched first.
            if (resized) this._paint();
            else if (changed) this._render();
        });
        if (this._sizeObserver) {
            this._sizeObserver.observe(this._overviewCanvas);
            this._sizeObserver.observe(this._zoomCanvas);
        }
        this._playheadX = new WeakMap();
        this._slides = new WeakMap();

        // Offscreen cache of the overview waveform (bars + cues). The overview
        // image never changes during playback — only the viewport rectangle
        // scrolls — so we render the bars once and blit them every frame.
        this._overviewCache = document.createElement('canvas');
        this._overviewDirty = true;
        this._overviewCacheW = 0;
        this._overviewCacheH = 0;

        // State
        this._data = null;
        this._zoom = 1.0;
        this._offset = 0.0;
        this._dragging = false;
        this._dragStartX = 0;
        this._dragStartY = 0;
        this._dragStartOffset = 0;
        this._dragStartZoom = 1.0;
        this._dragStartPlayhead = 0;
        this._dragMoved = false;
        // 'none' until the drag passes the threshold, then 'scrub' | 'zoom'.
        this._gesture = 'none';
        this._scrubbing = false;
        // 'overview' | 'zoom' — which surface started the current drag.
        this._dragSurface = null;
        this._playheadFrac = -1;

        // Playhead. The transport only reports position at ~20Hz, with jittery
        // delivery. While playing, a PlayheadClock runs at the true speed and the
        // reports only correct it, so every display frame gets a position that
        // advances smoothly (see playhead-clock.js).
        this._playing = false;
        this._phTarget = -1;     // last authoritative position (0–1)
        this._phClock = -1;      // displayed position (0–1)
        this._interpRaf = null;
        this._clock = new PlayheadClock();

        // rAF handle — coalesces rapid scroll/drag events into one draw per frame
        this._zoomRafId = null;

        this._windowSource = null;
        this._window = null;
        this._windowToken = 0;
        this._windowTimer = null;
        this._windowNext = null;
        this._windowInFlight = null;

        this._bindEvents();
    }

    /** Switch render mode ('compact' | 'expanded'). */
    setMode(mode) {
        const next = mode === 'compact' ? 'compact' : 'expanded';
        if (next === this._mode) return;
        this._mode = next;
        this._lockPlayhead = next === 'expanded';
        this._overviewWrap.style.display = this._showsOverview() ? '' : 'none';
        if (next === 'compact') {
            this._zoom = 1.0;
            this._offset = 0.0;
        } else if (this._visibleMs !== null) {
            this._fitSpan();
        }
        this._render();
        this._updatePlayheadOverlay();
    }

    /**
     * Replace data and re-render. Resets zoom and scroll position (a span fixed with setVisibleMs stays).
     * @param {any} data
     * @param {number} [playheadFrac]
     */
    setData(data, playheadFrac = undefined) {
        this._data = data;
        this._selectedCue = null;
        this._cueDrag = null;
        this._dropWindow();
        this._overviewDirty = true;
        this._clock.stop(0);
        if (playheadFrac !== undefined && playheadFrac >= 0) {
            this._playheadFrac = playheadFrac;
            this._phClock = playheadFrac;
            this._phTarget = playheadFrac;
        } else {
            this._phClock = -1;
        }
        // Expanded opens pre-zoomed to ~5s on screen; compact shows the whole
        // track. Fit (resetZoom) returns expanded to the full-track view.
        this._zoom = this._defaultZoom();
        if (this._lockPlayhead) {
            this._offset = this._centeredOffset();
        } else {
            this._offset = 0.0;
        }
        this._invalidate();
    }

    /**
     * Add (or drop) the high-resolution series of the zoom view: zoom, scroll position and the rest of the data stay.
     * It arrives after the track is loaded, so the first paint uses the 150 columns per second until then.
     */
    setDetailBands(bandsZoom) {
        if (!this._data || this._data.bandsZoom === bandsZoom) return;
        this._data = { ...this._data, bandsZoom };
        this._invalidate();
    }

    /**
     * Where the zoom view gets fine detail once even the high-resolution series is wider than a pixel:
     * `source(startMs, endMs, columns)` resolves to a window (`windowFromBytes`) or null, or rejects. Requests are
     * throttled and only the newest is kept; until one arrives the high-resolution series stays on screen.
     */
    setWindowSource(source) {
        if (this._windowSource === source) return;
        this._windowSource = source || null;
        this._dropWindow();
        this._render();
    }

    /**
     * While the high-resolution series is on its way, zoom levels that would draw it show the bare ground instead of
     * the 150 columns per second, so the zoom view never switches looks under the user.
     */
    setDetailPending(pending) {
        if (this._detailPending === !!pending) return;
        this._detailPending = !!pending;
        if (this._data) this._invalidate();
    }

    _dropWindow() {
        this._window = null;
        this._windowToken++;
        this._windowNext = null;
        if (this._windowTimer) clearTimeout(this._windowTimer);
        this._windowTimer = null;
    }

    /** Replace the beat grid only (an edit): zoom, scroll position and the rest of the data stay. */
    setBeats(beats) {
        if (!this._data || this._data.beats === beats) return;
        this._data = { ...this._data, beats };
        this._overviewDirty = true;
        this._invalidate();
    }

    /**
     * Where a dragged hot cue lands: `snap(timeMs)` returns the position to use (the nearest beat), or null for
     * no snapping. Holding Alt while dragging bypasses it.
     */
    setCueSnap(snap) {
        this._cueSnap = snap || null;
    }

    /** Replace the cue markers only (an edit): zoom, scroll position and the rest of the data stay. */
    setCues(cues) {
        if (!this._data || this._data.cues === cues) return;
        if (this._selectedCue && !cues.some((c) => c.key === this._selectedCue)) this._selectedCue = null;
        this._data = { ...this._data, cues };
        this._overviewDirty = true;
        this._invalidate();
    }

    // Initial zoom on load. Compact is always full-track. Expanded targets a
    // ~5s visible window (Rekordbox-style close-up) derived from the duration.
    _defaultZoom() {
        if (this._mode === 'compact') return 1.0;
        const dur = this._data?.duration_ms;
        if (!dur) return 1.0;
        if (this._visibleMs !== null) return dur / (this._visibleMs * this._rate);
        return Math.max(1.0, Math.min(this._maxZoom(), dur / DEFAULT_VISIBLE_MS));
    }

    _showsOverview() {
        return this._mode !== 'compact' && this._hasOverview;
    }

    /** The whole track fills the zoom view and the playhead travels across it (never with a fixed span). */
    _showsWholeTrack() {
        return this._zoom <= 1.0 && this._visibleMs === null;
    }

    /** Zoom and scroll position from the fixed span; the zoom may go below 1 when the span is longer than the track. */
    _fitSpan() {
        this._zoom = this._defaultZoom();
        if (this._lockPlayhead) this._offset = this._centeredOffset();
    }

    /**
     * Fix the span of the zoom view to `ms` wall-clock milliseconds (null: back to a zoom relative to the track's length).
     * The view then shows ms x rate of the track with the playhead always centred, also for a track shorter than that,
     * and setData keeps the span. Does not call `onVisibleMsChange`.
     */
    setVisibleMs(ms) {
        const next = ms > 0 && Number.isFinite(ms) ? Math.max(MIN_VISIBLE_MS, Math.min(MAX_VISIBLE_MS, ms)) : null;
        if (next === this._visibleMs) return;
        this._visibleMs = next;
        if (this._mode === 'compact') return;
        if (next === null) {
            this._zoom = Math.max(1.0, Math.min(this._maxZoom(), this._zoom));
            this._offset = this._centeredOffset();
        } else {
            this._fitSpan();
        }
        this._invalidate();
    }

    /** The span of the zoom view in wall-clock milliseconds, fixed or not; null without a track. */
    getVisibleMs() {
        if (this._visibleMs !== null) return this._visibleMs;
        const dur = this._data?.duration_ms;
        return dur ? dur / this._zoom / this._rate : null;
    }

    /** The part of the track ({ startFrac, endFrac }) a zoom lane elsewhere shows, drawn as a box on the compact strip; null hides it. */
    setViewportBox(box) {
        this._viewportBox = box ? { startFrac: box.startFrac, endFrac: box.endFrac } : null;
        this._updateViewportBox();
    }

    _updateViewportBox() {
        const box = this._mode === 'compact' ? this._viewportBox : null;
        const w = box ? this._canvasSize(this._zoomCanvas).w : 0;
        const from = box ? Math.max(0, Math.min(1, box.startFrac)) * w : 0;
        const to = box ? Math.max(0, Math.min(1, box.endFrac)) * w : 0;
        if (!(to > from)) {
            if (this._viewportBoxEl) this._hidePlayhead(this._viewportBoxEl);
            return;
        }
        let el = this._viewportBoxEl;
        if (!el) {
            el = document.createElement('div');
            el.className = 'waveform-display__viewport';
            el.style.cssText = 'position:absolute;top:0;bottom:0;left:0;box-sizing:border-box;pointer-events:none;z-index:1;'
                + 'background:rgba(var(--ff-wave-ink,255,255,255),0.08);border:1px solid rgba(var(--ff-wave-ink,255,255,255),0.3)';
            this._zoomWrap.appendChild(el);
            this._viewportBoxEl = el;
        }
        if (el.style.display !== 'block') el.style.display = 'block';
        const snap = (px) => Math.round(px * devicePixelRatio) / devicePixelRatio;
        const width = `${snap(Math.max(VIEWPORT_BOX_MIN_PX, to - from))}px`;
        if (el.style.width !== width) el.style.width = width;
        const x = snap(Math.max(0, Math.min(w - parseFloat(width), (from + to - parseFloat(width)) / 2)));
        if (this._playheadX.get(el) === x) return;
        this._playheadX.set(el, x);
        this._moveTo(el, x);
    }

/** Clear to empty state. */
    clear() {
        this._data = null;
        this._overviewDirty = true;
        this._zoom = 1.0;
        this._offset = 0.0;
        this._render();
    }

    // Offset that keeps the current playhead centred in the zoom view.
    // At zoom 1 the whole track is visible, so show [0,1] and let the playhead
    // travel freely. When zoomed in, allow the offset to run past
    // [0, 1-visible] so the head stays dead-centre at the track ends (blank
    // space shows beyond the edges, Rekordbox-style).
    _centeredOffset() {
        if (this._showsWholeTrack()) return 0;
        const frac = this._playheadFrac < 0 ? 0 : this._playheadFrac;
        return frac - 0.5 / this._zoom;
    }

    /** Re-render at current size — call after container resize. */
    redraw() {
        this._render();
    }

    /**
     * Report the authoritative playhead position (0–1 fraction). Pass -1 to
     * hide. Fed by the (coarse, ~20Hz) transport — while playing the position
     * is smoothly interpolated up to the display refresh rate.
     */
    setPlayhead(frac) {
        this.setTransport(this._playing, frac, this._rate);
    }

    /** Tell the engine whether the transport is playing (drives interpolation). */
    setPlaying(playing) {
        const frac = this._phTarget >= 0
            ? this._phTarget
            : (this._playheadFrac >= 0 ? this._playheadFrac : 0);
        this.setTransport(playing, frac, this._rate);
    }

    /**
     * Atomic play-state + position update. Prefer this over separate setPlaying /
     * setPlayhead so play/pause transitions don't fight each other across effects.
     * `rate` is the tempo the track plays at (1 = as recorded): the playhead runs at it between reports, and with a
     * fixed span it scales the zoom view. Pass the steady tempo, not one with a momentary sync correction in it.
     */
    setTransport(playing, frac, rate = 1) {
        this._setRate(rate);
        if (this._scrubbing) return;
        this._playing = !!playing;

        if (frac < 0) {
            this._phTarget = -1;
            this._stopInterp();
            this._clock.stop(0);
            this._phClock = -1;
            this._applyPlayhead(-1, false);
            return;
        }

        this._phTarget = frac;
        const durationMs = this._data?.duration_ms || 0;

        if (!this._playing || !durationMs) {
            // Paused, the reported position is where playback resumes and what grid Set and cues use, so the
            // playhead rests exactly there (on pause it moves the few ms the interpolated clock was off).
            this._stopInterp();
            this._phClock = frac;
            this._clock.stop(frac * durationMs);
            this._applyPlayhead(this._phClock, false);
            return;
        }

        // Resuming from pause / first report: run from where the waveform rests,
        // the report then corrects (or, after a seek, replaces) that position.
        if (!this._clock.running) {
            this._clock.start((this._phClock >= 0 ? this._phClock : frac) * durationMs, this._now());
            if (this._phClock < 0) this._phClock = frac;
        }
        this._clock.report(frac * durationMs, this._now(), this._rate);
        this._startInterp();
    }

    _setRate(rate) {
        const next = rate > 0 && Number.isFinite(rate) ? rate : 1;
        if (next === this._rate) return;
        this._rate = next;
        if (this._visibleMs === null || this._mode === 'compact') return;
        this._fitSpan();
        this._render();
    }

    _now() {
        return (typeof performance !== 'undefined' && performance.now)
            ? performance.now() : Date.now();
    }

    // Push a position to the canvas: in expanded the waveform scrolls under the
    // fixed centre playhead; in compact only the overlay element moves.
    // `inFrame` (the interpolation loop) paints now; a transport report may wait for the next frame (paint: 'frame').
    _applyPlayhead(frac, inFrame = true) {
        this._playheadFrac = frac;
        if (this._lockPlayhead && frac >= 0) {
            this._offset = this._centeredOffset();
            if (inFrame) this._paint();
            else this._invalidate();
        } else {
            this._updatePlayheadOverlay();
        }
    }

    _startInterp() {
        if (this._interpRaf || !this._playing) return;
        const loop = (frameTs) => {
            if (!this._playing) { this._interpRaf = null; return; }
            this._interpRaf = requestAnimationFrame(loop);
            if (frameTs === this._paintedFrame) return;
            this._paintedFrame = frameTs;
            this._stepInterp();
        };
        this._interpRaf = requestAnimationFrame(loop);
    }

    _stopInterp() {
        if (this._interpRaf) cancelAnimationFrame(this._interpRaf);
        this._interpRaf = null;
    }

    // One position per display frame from the clock: constant speed between
    // reports, so the scroll advances smoothly at the display refresh rate.
    _stepInterp() {
        if (this._scrubbing) return;
        const durationMs = this._data?.duration_ms || 0;
        if (!durationMs || !this._clock.running) return;
        this._setClock(this._clock.positionAt(this._now()) / durationMs);
    }

    _setClock(pos) {
        pos = Math.max(0, Math.min(1, pos));
        if (Math.abs(pos - this._phClock) < 1e-9) return;
        this._phClock = pos;
        this._applyPlayhead(this._phClock);
    }

    _canvasSize(canvas) {
        const cached = this._sizes.get(canvas);
        if (cached) return cached;
        const rect = canvas.getBoundingClientRect();
        const size = { w: rect.width, h: rect.height };
        if (this._sizeObserver) this._sizes.set(canvas, size);
        return size;
    }

    _showPlayhead(el, frac, canvas) {
        if (el.style.display !== 'block') el.style.display = 'block';
        const x = Math.round(frac * this._canvasSize(canvas).w * 64) / 64 - 0.5;
        if (this._playheadX.get(el) === x) return;
        this._playheadX.set(el, x);
        this._moveTo(el, x);
    }

    _showPlayedMask(frac) {
        const mask = this._playedMask;
        if (mask.style.display !== 'block') mask.style.display = 'block';
        const w = this._canvasSize(this._zoomCanvas).w;
        const x = Math.round(frac * w * 64) / 64 - w;
        if (this._playheadX.get(mask) === x) return;
        this._playheadX.set(mask, x);
        this._moveTo(mask, x);
    }

    _moveTo(el, x) {
        let slide = this._slides.get(el);
        if (!slide) {
            slide = el.animate([{ transform: `translateX(${-SLIDE_PX}px)` }, { transform: `translateX(${SLIDE_PX}px)` }], { duration: 2 * SLIDE_PX, fill: 'both' });
            slide.pause();
            this._slides.set(el, slide);
        }
        slide.currentTime = x + SLIDE_PX;
    }

    _hidePlayhead(el) {
        if (el.style.display !== 'none') el.style.display = 'none';
    }

    _updatePlayheadOverlay() {
        const frac = this._playheadFrac;
        if (frac < 0 || frac > 1 || !this._data) {
            this._hidePlayhead(this._overviewPlayhead);
            this._hidePlayhead(this._zoomPlayhead);
            this._hidePlayhead(this._playedMask);
            return;
        }
        if (this._mode !== 'compact') {
            if (this._hasOverview) this._showPlayhead(this._overviewPlayhead, frac, this._overviewCanvas);
            this._hidePlayhead(this._playedMask);
        } else {
            this._showPlayedMask(frac);
        }
        if (this._lockPlayhead) {
            this._hidePlayhead(this._zoomPlayhead);
            return;
        }
        const visibleFrac = 1.0 / this._zoom;
        const start = this._offset;
        const end = start + visibleFrac;
        if (frac >= start && frac <= end) {
            this._showPlayhead(this._zoomPlayhead, (frac - start) / visibleFrac, this._zoomCanvas);
        } else {
            this._hidePlayhead(this._zoomPlayhead);
        }
    }

    /** Programmatically set zoom and scroll position (for syncing displays). */
    setViewport(zoom, offset) {
        this._zoom = Math.max(1.0, Math.min(this._maxZoom(), zoom));
        this._offset = this._clampOffset(offset);
        this._render();
        this._updatePlayheadOverlay();
    }

    // ── Zoom controls (expanded toolbar) ───────────────────────────────────
    // Each keeps the playhead centred in expanded mode. No-ops in compact.

    /** Set zoom, re-centring on the playhead (expanded) or clamping (free). */
    _applyZoom(next) {
        if (this._mode === 'compact') return;
        if (this._visibleMs !== null) {
            this._changeSpan((this._visibleMs * this._zoom) / next);
            return;
        }
        this._zoom = Math.max(1.0, Math.min(this._maxZoom(), next));
        this._offset = this._lockPlayhead ? this._centeredOffset() : this._clampOffset(this._offset);
        this._render();
        this._updatePlayheadOverlay();
        if (this.onViewportChange) this.onViewportChange(this._zoom, this._offset);
        const visibleMs = this.getVisibleMs();
        if (this.onVisibleMsChange && visibleMs !== null) this.onVisibleMsChange(visibleMs);
    }

    /** A zoom gesture on a fixed span: apply it here and report it, so the other lanes can follow. */
    _changeSpan(ms) {
        const before = this._visibleMs;
        this.setVisibleMs(ms);
        if (this._visibleMs !== before && this.onVisibleMsChange) this.onVisibleMsChange(this._visibleMs);
    }

    zoomIn()    { this._applyZoom(this._zoom * 1.5); }
    zoomOut()   { this._applyZoom(this._zoom / 1.5); }
    resetZoom() {
        if (this._mode !== 'compact' && this._visibleMs !== null) this._changeSpan(DEFAULT_VISIBLE_MS);
        else this._applyZoom(this._defaultZoom());
    }

    /** Milliseconds of track under one CSS pixel of the zoom view (0 before data or layout). */
    msPerPixel() {
        const durationMs = this._data?.duration_ms;
        const w = this._canvasSize(this._zoomCanvas).w;
        if (!durationMs || !w) return 0;
        return durationMs / this._zoom / w;
    }

    /** Milliseconds per audio sample: the fine windows' sample rate, or ASSUMED_SAMPLE_RATE before the first one. */
    msPerSample() {
        return 1000 / (this._window?.sampleRate || ASSUMED_SAMPLE_RATE);
    }

    /** Remove canvases and all event listeners. */
    destroy() {
        if (this._zoomRafId) cancelAnimationFrame(this._zoomRafId);
        this._dropWindow();
        this._stopInterp();
        if (this._sizeObserver) this._sizeObserver.disconnect();
        this._themeObserver.disconnect();
        this._unbindEvents();
        for (const el of [this._overviewPlayhead, this._zoomPlayhead, this._playedMask, this._viewportBoxEl]) this._slides.get(el)?.cancel();
        this._wrapper.remove();
    }

    // ── Private ──────────────────────────────────────────────────────────

    // Synchronous full repaint of both canvases + overlays. Called directly from
    // the interpolation loop (already inside a frame); use _render() elsewhere.
    _paint() {
        if (this._zoomRafId) {
            cancelAnimationFrame(this._zoomRafId);
            this._zoomRafId = null;
        }
        this._renderOverview();
        this._renderZoom();
        this._updatePlayheadOverlay();
        if (this._viewportBox) this._updateViewportBox();
    }

    _render() {
        // Coalesce rapid playhead/scroll/drag updates into one draw per frame.
        if (this._zoomRafId) return;
        this._zoomRafId = requestAnimationFrame((frameTs) => {
            this._zoomRafId = null;
            if (frameTs === this._paintedFrame) {
                this._paint();
                return;
            }
            this._paintedFrame = frameTs;
            this._advanceClock();
            this._paint();
        });
    }

    // While playing, a frame's paint shows the interpolated position, so the interpolation loop can skip that frame.
    _advanceClock() {
        const durationMs = this._data?.duration_ms || 0;
        if (!this._interpRaf || this._scrubbing || !durationMs || !this._clock.running) return;
        const pos = Math.max(0, Math.min(1, this._clock.positionAt(this._now()) / durationMs));
        this._phClock = pos;
        this._playheadFrac = pos;
        if (this._lockPlayhead) this._offset = this._centeredOffset();
    }

    _invalidate() {
        if (this._paintOnFrame) this._render();
        else this._paint();
    }

    // Resize a canvas only when its pixel dimensions actually change.
    // Setting canvas.width always clears to transparent — that clear-then-draw
    // gap is what causes visible flicker on every scroll event.
    _resizeCanvas(canvas, w, h) {
        const dprW = Math.round(w * devicePixelRatio);
        const dprH = Math.round(h * devicePixelRatio);
        if (canvas.width !== dprW || canvas.height !== dprH) {
            canvas.width = dprW;
            canvas.height = dprH;
        }
        const ctx = canvas.getContext('2d');
        // Reset transform each frame (setTransform doesn't require a canvas reset)
        ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
        return ctx;
    }

    // ── Overview ─────────────────────────────────────────────────────────

    _renderOverview() {
        if (!this._showsOverview()) return;
        const canvas = this._overviewCanvas;
        const size = this._canvasSize(canvas);
        if (size.w === 0) return;

        const w = size.w;
        const h = size.h;
        const palette = wavePalette();
        const dpr = devicePixelRatio;
        const playedPx = this._playheadFrac > 0 ? Math.round(Math.min(1, this._playheadFrac) * w * dpr) : 0;
        const visibleFrac = 1.0 / this._zoom;
        const viewFromPx = this._zoom > 1.0 ? Math.round(Math.max(0, this._offset * w) * dpr) : 0;
        const viewToPx = this._zoom > 1.0 ? Math.round(Math.min(w, (this._offset + visibleFrac) * w) * dpr) : 0;
        const shown = `${w}|${h}|${dpr}|${playedPx}|${viewFromPx}|${viewToPx}|${palette.version}`;
        if (!this._overviewDirty && shown === this._overviewShown) return;
        this._overviewShown = shown;

        const ctx = this._resizeCanvas(canvas, w, h);

        if (this._overviewDirty || this._overviewCacheW !== w || this._overviewCacheH !== h || this._paletteVersion !== palette.version) {
            this._paletteVersion = palette.version;
            this._renderOverviewCache(w, h, palette);
            this._overviewCacheW = w;
            this._overviewCacheH = h;
            this._overviewDirty = false;
        }

        ctx.drawImage(this._overviewCache, 0, 0, w, h);

        if (playedPx > 0) dimPlayed(ctx, playedPx / dpr, h, palette);

        if (viewToPx > viewFromPx) {
            const x1 = viewFromPx / dpr;
            const x2 = viewToPx / dpr;
            ctx.fillStyle = ink(palette, 0.08);
            ctx.fillRect(x1, 0, x2 - x1, h);
            ctx.strokeStyle = ink(palette, 0.3);
            ctx.lineWidth = 1;
            ctx.strokeRect(x1, 0, x2 - x1, h);
        }
    }

    _renderOverviewCache(w, h, palette) {
        const cache = this._overviewCache;
        const dpr = devicePixelRatio;
        const widthPx = Math.round(w * dpr);
        const heightPx = Math.round(h * dpr);
        if (cache.width !== widthPx || cache.height !== heightPx) {
            cache.width = widthPx;
            cache.height = heightPx;
        }
        const ctx = cache.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = palette.bg;
        ctx.fillRect(0, 0, widthPx, heightPx);

        const bands = this._data?.bandsOverview || this._data?.bands;
        if (bands && bands.low.length > 0) {
            drawBandRange(ctx, bands, {
                startFrac: 0, endFrac: 1, widthPx, heightPx, palette, dpr, decay: OVERVIEW_DECAY, layout: 'stacked',
            });
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this._renderBeatGrid(ctx, w, h, 0, 1, palette, false);
        const cues = this._data?.cues;
        if (cues) {
            for (const cue of cues) {
                const frac = Math.max(0, Math.min(1, cue.position ?? 0));
                ctx.fillStyle = cue.color || '#4ade80';
                ctx.fillRect(this._lineAt(frac * w, 1) - 0.5, 0, 1, h);
            }
        }
    }

    // ── Zoom ──────────────────────────────────────────────────────────────

    _renderZoom() {
        const canvas = this._zoomCanvas;
        const size = this._canvasSize(canvas);
        if (size.w === 0) return;

        const w = size.w;
        const h = size.h;
        const ctx = this._resizeCanvas(canvas, w, h);
        const palette = wavePalette();

        if (this._isEmptyLane()) {
            this._renderEmptyLane(ctx, w, h, palette);
            return;
        }

        if (!this._data) {
            ctx.fillStyle = palette.bg;
            ctx.fillRect(0, 0, w, h);
            return;
        }

        const visibleFrac = 1.0 / this._zoom;
        const startFrac = this._offset;
        const endFrac = startFrac + visibleFrac;

        this._renderBands(ctx, w, h, startFrac, endFrac, palette);
        if (this._lockPlayhead && this._playheadFrac > startFrac) {
            const playedW = Math.min(w, ((this._playheadFrac - startFrac) / visibleFrac) * w);
            dimPlayed(ctx, playedW, h, palette);
        }

        this._renderBeatGrid(ctx, w, h, startFrac, endFrac, palette);
        this._renderTimeGrid(ctx, w, h, startFrac, endFrac, palette);
        this._renderCues(ctx, w, h, startFrac, endFrac);
        this._renderCentrePlayhead(ctx, w, h, palette);
    }

    _renderCentrePlayhead(ctx, w, h, palette) {
        if (!this._lockPlayhead || this._playheadFrac < 0) return;
        const x = this._showsWholeTrack() ? this._playheadFrac * w : w / 2;
        ctx.strokeStyle = palette.playhead;
        ctx.lineWidth = 1;
        const lineX = this._lineAt(x, 1);
        ctx.beginPath();
        ctx.moveTo(lineX, 0);
        ctx.lineTo(lineX, h);
        ctx.stroke();
    }

    /** A zoom lane without its overview bar and without a waveform: an empty deck, or one whose waveform is on its way. */
    _isEmptyLane() {
        return this._mode === 'expanded' && !this._hasOverview && !this._data?.bands?.low.length;
    }

    _renderEmptyLane(ctx, w, h, palette) {
        this._markBandSource('none');
        ctx.fillStyle = palette.bg;
        ctx.fillRect(0, 0, w, h);
        const startFrac = this._offset;
        const endFrac = startFrac + 1.0 / this._zoom;
        this._renderBeatGrid(ctx, w, h, startFrac, endFrac, { ...palette, ...EMPTY_LANE_GRID }, false);
        ctx.fillStyle = ink(palette, EMPTY_LANE_CENTRE_ALPHA);
        ctx.fillRect(0, this._lineAt(h / 2, 1) - 0.5, w, 1);
        this._renderCues(ctx, w, h, startFrac, endFrac);
        ctx.save();
        ctx.globalAlpha = EMPTY_LANE_PLAYHEAD_ALPHA;
        this._renderCentrePlayhead(ctx, w, h, palette);
        ctx.restore();
    }

    // Hot-cue markers: a vertical line + a dot at the top, matching the
    // compact strip so the two views agree. Positions are 0–1 fractions.
    // A cue being dragged follows the pointer; the selected one is outlined.
    _renderCues(ctx, w, h, startFrac, endFrac) {
        const cues = this._data?.cues;
        if (!cues || cues.length === 0 || endFrac <= startFrac) return;
        for (const cue of cues) {
            const dragged = this._cueDrag && this._cueDrag.moved && this._cueDrag.key === cue.key;
            const position = dragged ? this._cueDragFrac() : (cue.position ?? 0);
            const frac = Math.max(0, Math.min(1, position));
            if (frac < startFrac || frac > endFrac) continue;
            const x = ((frac - startFrac) / (endFrac - startFrac)) * w;
            const color = cue.color || '#4ade80';
            const selected = this._mode === 'expanded' && cue.key !== undefined && cue.key === this._selectedCue;
            ctx.fillStyle = color;
            ctx.fillRect(this._lineAt(x, 1) - 0.5, 0, selected ? 2 : 1, h);
            if (cue.label && this._mode === 'expanded') {
                const lineX = this._lineAt(x, 1);
                ctx.fillRect(lineX - 0.5, 0, CUE_TAB_W, CUE_TAB_H);
                if (selected) {
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1;
                    ctx.strokeRect(lineX, 0.5, CUE_TAB_W - 1, CUE_TAB_H - 1);
                }
                ctx.fillStyle = '#0a0a0a';
                ctx.font = '700 9px system-ui, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(cue.label, lineX - 0.5 + CUE_TAB_W / 2, CUE_TAB_H / 2 + 0.5);
            } else if (h >= CUE_DOT_FROM_HEIGHT_PX) {
                ctx.beginPath();
                ctx.arc(x, 2.5, 2.5, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    // With the high-resolution series the view can close in until a few milliseconds fill it, so single columns are drawn as wide flat bars.
    _maxZoom() {
        const durationMs = this._data?.duration_ms;
        if (this._mode === 'compact' || !this._data?.bandsZoom || !durationMs) return MAX_ZOOM;
        return Math.max(MAX_ZOOM, durationMs / MIN_VISIBLE_MS);
    }

    // The high-resolution series once the detail columns would be drawn wider than half a pixel.
    _zoomDetailBands(widthPx, startFrac, endFrac) {
        const fine = this._data.bandsZoom;
        return fine && this._wantsDetail(widthPx, startFrac, endFrac) ? fine : null;
    }

    _wantsDetail(widthPx, startFrac, endFrac) {
        const coarse = this._data.bands;
        if (!coarse?.low.length) return false;
        return ((endFrac - startFrac) * coarse.low.length) / widthPx < DETAIL_BELOW_COLUMNS_PER_PIXEL;
    }

    /** Which series the zoom view drew last (`data-bands` on its canvas): window, detail, columns, pending or none. */
    _markBandSource(source) {
        if (this._zoomCanvas.dataset.bands !== source) this._zoomCanvas.dataset.bands = source;
    }

    // A fetched window once the high-resolution series is wider than a pixel (asked for from WINDOW_PREFETCH_ZOOM times
    // further out, so it is there when the zoom gets that deep). Any window that covers the view and is finer
    // than that series is drawn, whatever its resolution against the pixels, so the view never falls back to wide bars
    // while the next one is on its way. A new one is asked for when the view nears its edge or a pixel holds less than
    // one of its columns while the audio has finer detail (more samples) to give.
    _zoomWindow(widthPx, startFrac, endFrac) {
        const fine = this._data.bandsZoom;
        const durationMs = this._data.duration_ms;
        if (!this._windowSource || !fine?.low.length || !durationMs) return null;
        const fineMsPerColumn = durationMs / fine.low.length;
        const startMs = startFrac * durationMs;
        const endMs = endFrac * durationMs;
        const spanMs = endMs - startMs;
        const msPerPx = spanMs / widthPx;
        if (msPerPx >= fineMsPerColumn * WINDOW_BELOW_DETAIL_COLUMNS_PER_PIXEL * WINDOW_PREFETCH_ZOOM) return null;
        const needed = msPerPx < fineMsPerColumn * WINDOW_BELOW_DETAIL_COLUMNS_PER_PIXEL;
        const win = this._window;
        const msPerSample = 1000 / (win?.sampleRate || ASSUMED_SAMPLE_RATE);
        let usable = false;
        let refresh = true;
        if (win) {
            const msPerColumn = (win.endMs - win.startMs) / win.low.length;
            usable = win.startMs <= Math.max(0, startMs) && win.endMs >= Math.min(durationMs, endMs) && msPerColumn < fineMsPerColumn;
            const nearStart = win.startMs > 0 && startMs - win.startMs < spanMs / 2;
            const nearEnd = win.endMs < durationMs && win.endMs - endMs < spanMs / 2;
            const coarse = msPerColumn > msPerPx && msPerColumn > msPerSample * 1.01;
            refresh = !usable || nearStart || nearEnd || coarse;
        }
        if (refresh) this._requestWindow(this._windowRequest(startMs, endMs, msPerPx, msPerSample, durationMs));
        return needed && usable ? win : null;
    }

    // WINDOW_SCREENS screens around the view at WINDOW_COLUMNS_PER_PX columns per pixel, or one column per sample when the
    // audio has no more than that (centred on the samples, so every sample sits at its column's centre); fewer screens
    // when the columns would not fit in one window.
    _windowRequest(startMs, endMs, msPerPx, msPerSample, durationMs) {
        const spanMs = endMs - startMs;
        const perSample = msPerPx / WINDOW_COLUMNS_PER_PX <= msPerSample;
        const msPerColumn = perSample ? msPerSample : msPerPx / WINDOW_COLUMNS_PER_PX;
        const reachMs = Math.min(WINDOW_MAX_MS, WINDOW_SCREENS * spanMs, WINDOW_MAX_COLUMNS * msPerColumn);
        const centre = (startMs + endMs) / 2;
        let from = Math.max(0, centre - reachMs / 2);
        let to = Math.min(durationMs, centre + reachMs / 2);
        if (perSample) {
            from = Math.max(0, (Math.round(from / msPerSample) - 0.5) * msPerSample);
            to = from + Math.max(1, Math.round((to - from) / msPerSample)) * msPerSample;
        }
        return { startMs: from, endMs: to, columns: Math.max(1, Math.round((to - from) / msPerColumn)) };
    }

    _requestWindow(request) {
        const inFlight = this._windowInFlight;
        if (inFlight && inFlight.columns === request.columns
            && Math.abs(inFlight.startMs - request.startMs) < 1e-6 && Math.abs(inFlight.endMs - request.endMs) < 1e-6) return;
        this._windowNext = request;
        if (this._windowTimer || this._windowInFlight) return;
        this._windowTimer = setTimeout(() => this._fetchWindow(), WINDOW_THROTTLE_MS);
    }

    _fetchWindow() {
        this._windowTimer = null;
        const request = this._windowNext;
        this._windowNext = null;
        if (!request || !this._windowSource) return;
        const token = this._windowToken;
        this._windowInFlight = request;
        Promise.resolve()
            .then(() => this._windowSource(request.startMs, request.endMs, request.columns))
            .then((win) => {
                if (token !== this._windowToken || !win) return;
                this._window = win;
                this._render();
            }, () => {})
            .finally(() => {
                this._windowInFlight = null;
                if (this._windowNext && token === this._windowToken) {
                    const next = this._windowNext;
                    this._windowNext = null;
                    this._requestWindow(next);
                }
            });
    }

    // The same painter as the high-resolution series, so the hand-over to a window is invisible: band colours inside
    // the window's lowest and highest samples, on the series' scale (`signalGain` bytes per full scale). A window of one
    // column per sample also puts a dot on each sample once they are far enough apart.
    _paintWindow(ctx, win, widthPx, heightPx, startFrac, endFrac, palette) {
        const durationMs = this._data.duration_ms;
        const spanMs = win.endMs - win.startMs;
        const a = (startFrac * durationMs - win.startMs) / spanMs;
        const b = (endFrac * durationMs - win.startMs) / spanMs;
        const signalScale = (this._data.bandsZoom?.signalGain ?? 0) / (32767 * 127);
        const source = signalScale > 0 ? { ...win, signalLow: win.lowest, signalHigh: win.highest, signalScale } : win;
        const shaped = reduceBands(source, a, b, widthPx, ZOOM_PEAK_WEIGHT);
        const fracPerPx = (endFrac - startFrac) / widthPx;
        for (let p = 0; p < widthPx; p++) {
            const frac = startFrac + (p + 0.5) * fracPerPx;
            if (frac >= 0 && frac <= 1) continue;
            shaped.low[p] = 0;
            shaped.mid[p] = 0;
            shaped.high[p] = 0;
        }
        const dpr = devicePixelRatio;
        const msPerPx = ((endFrac - startFrac) * durationMs) / widthPx;
        paintZoom(ctx, shaped, { look: ZOOM_LOOK, heightPx, palette, msPerPx, dpr });
        const msPerColumn = spanMs / win.low.length;
        const msPerSample = 1000 / win.sampleRate;
        if (!(signalScale > 0) || Math.abs(msPerColumn - msPerSample) > msPerSample * 1e-3) return;
        const viewStartMs = startFrac * durationMs;
        const first = Math.max(0, Math.floor((viewStartMs - win.startMs) / msPerColumn) - 1);
        const last = Math.min(win.low.length - 1, Math.ceil((viewStartMs + widthPx * msPerPx - win.startMs) / msPerColumn) + 1);
        paintSampleDots(ctx, {
            startMs: viewStartMs, msPerPx, msPerSample, sampleCount: last - first + 1,
            firstSample: Math.round((win.startMs + (first + 0.5) * msPerColumn) / msPerSample),
            sampleAt: (k) => win.highest[first + k] * signalScale, heightPx, palette, dpr, widthPx,
        });
    }

    _renderBands(ctx, w, h, startFrac, endFrac, palette) {
        const compact = this._mode === 'compact';
        const widthPx = Math.round(w * devicePixelRatio);
        const win = compact ? null : this._zoomWindow(widthPx, startFrac, endFrac);
        if (win) {
            this._markBandSource('window');
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.fillStyle = palette.bg;
            ctx.fillRect(0, 0, widthPx, Math.round(h * devicePixelRatio));
            this._paintWindow(ctx, win, widthPx, Math.round(h * devicePixelRatio), startFrac, endFrac, palette);
            ctx.restore();
            return;
        }
        const fine = compact ? null : this._zoomDetailBands(widthPx, startFrac, endFrac);
        const awaitingFine = !compact && !fine && this._detailPending && this._wantsDetail(widthPx, startFrac, endFrac);
        const bands = awaitingFine ? null : fine ?? (compact ? (this._data.bandsOverview || this._data.bands) : this._data.bands);
        this._markBandSource(awaitingFine ? 'pending' : fine ? 'detail' : bands?.low.length ? 'columns' : 'none');
        if (!bands || bands.low.length === 0) {
            ctx.fillStyle = palette.bg;
            ctx.fillRect(0, 0, w, h);
            return;
        }
        const dpr = devicePixelRatio;
        const widthDevicePx = Math.round(w * dpr);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        drawBandRange(ctx, bands, {
            startFrac,
            endFrac,
            widthPx: Math.round(w * dpr),
            heightPx: Math.round(h * dpr),
            palette,
            ground: palette.bg,
            dpr,
            decay: compact ? COMPACT_DECAY : fine ? 0 : ZOOM_DECAY,
            peakWeights: fine ? ZOOM_PEAK_WEIGHT : undefined,
            zoomLook: fine ? ZOOM_LOOK : null,
            msPerPx: ((endFrac - startFrac) * this._data.duration_ms) / widthDevicePx,
            scrolling: this._mode !== 'compact',
            layout: this._mode === 'compact' ? 'stacked' : 'centred',
        });
        ctx.restore();
    }

    // How many CSS pixels each beat gets in the current zoom viewport.
    _pxPerBeat(w, startFrac, endFrac, beats, durationMs) {
        const span = endFrac - startFrac;
        if (span <= 0 || !beats.length) return Infinity;
        // With a fixed span the view may reach past the track; only the part that holds beats counts, so two lanes
        // of the same tempo thin their grids alike.
        const trackW = this._visibleMs === null ? w : (w * Math.max(0, Math.min(1, endFrac) - Math.max(0, startFrac))) / span;
        let count = 0;
        for (const beat of beats) {
            const frac = beat.time_ms / durationMs;
            if (frac >= startFrac && frac <= endFrac) count++;
        }
        return trackW / Math.max(1, count);
    }

    // Beat-grid density for expanded zoom — thins out as more track fits on screen.
    _beatGridDetail(pxPerBeat) {
        if (pxPerBeat < 5) return 'sections';   // every 16 bars
        if (pxPerBeat < 10) return 'phrases';   // every 4 bars
        if (pxPerBeat < 20) return 'bars';      // bar lines, no beat ticks
        if (pxPerBeat < 32) return 'bars+beats'; // bars + faint beat ticks
        return 'full';
    }

    // x (CSS px) of a vertical line of `lineWidth` CSS px that lands on whole device pixels. A line on a
    // fractional position is anti-aliased across two pixels, so its brightness pulses while the view scrolls.
    _lineAt(x, lineWidth) {
        const dpr = devicePixelRatio;
        const deviceWidth = Math.max(1, Math.round(lineWidth * dpr));
        const device = x * dpr;
        return (deviceWidth % 2 ? Math.floor(device) + 0.5 : Math.round(device)) / dpr;
    }

    _beatX(frac, startFrac, endFrac, w) {
        return ((frac - startFrac) / (endFrac - startFrac)) * w;
    }

    _labelWidth(ctx, label) {
        if (!this._labelWidths) this._labelWidths = new Map();
        const key = ctx.font + '|' + label;
        let width = this._labelWidths.get(key);
        if (width === undefined) {
            width = ctx.measureText(label).width;
            this._labelWidths.set(key, width);
        }
        return width;
    }

    _drawBarLabel(ctx, x, barNumber, isPhrase, palette) {
        const fontSize = 10;
        const label = String(barNumber);
        ctx.font = `${isPhrase ? 'bold ' : ''}${fontSize}px system-ui`;
        const labelW = this._labelWidth(ctx, label) + 2;
        ctx.fillStyle = palette.bg;
        ctx.textAlign = 'left';
        ctx.fillRect(x + 2, 0, labelW + 2, fontSize + 4);
        ctx.fillStyle = ink(palette, isPhrase ? 0.9 : 0.6);
        ctx.fillText(label, x + 4, fontSize + 2);
    }

    _renderBeatGrid(ctx, w, h, startFrac, endFrac, palette, labels = this._mode === 'expanded') {
        const beats = this._data?.beats;
        const durationMs = this._data?.duration_ms;
        if (!beats || beats.length === 0 || !durationMs) return;
        const span = endFrac - startFrac;
        if (span <= 0) return;

        const pxPerBeat = this._pxPerBeat(w, startFrac, endFrac, beats, durationMs);
        const detail = this._beatGridDetail(pxPerBeat);
        const labelAll = labels && detail === 'full';
        const labelPhrases = labels && detail !== 'sections';
        const barFade = gridFade(pxPerBeat * 4);
        const phraseFade = gridFade(pxPerBeat * 16);
        const sectionFade = gridFade(pxPerBeat * 64);
        const beatAlpha = palette.gridBeat * gridFade(pxPerBeat);
        const eighthAlpha = palette.gridEighth * gridFade(pxPerBeat / 2);
        const sixteenthAlpha = palette.gridSixteenth * gridFade(pxPerBeat / 4);
        const fine = 1 / devicePixelRatio;
        const xOf = (ms) => ((ms / durationMs - startFrac) / span) * w;

        const line = (x, width, alpha) => {
            if (alpha < GRID_MIN_ALPHA || x < -1 || x > w + 1) return;
            const lineX = this._lineAt(x, width);
            ctx.strokeStyle = ink(palette, alpha);
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(lineX, 0);
            ctx.lineTo(lineX, h);
            ctx.stroke();
        };

        let barNumber = 0;
        for (let i = 0; i < beats.length; i++) {
            const beat = beats[i];
            const isBar = beat.bar_position === 1;
            if (isBar) barNumber++;
            const x = xOf(beat.time_ms);
            const next = beats[i + 1];
            const nextX = next ? xOf(next.time_ms) : x;
            if (nextX < -1) continue;
            if (x > w + 1) break;

            if (next && (eighthAlpha >= GRID_MIN_ALPHA || sixteenthAlpha >= GRID_MIN_ALPHA)) {
                const step = (nextX - x) / 4;
                line(x + step, fine, sixteenthAlpha);
                line(x + 2 * step, fine, eighthAlpha);
                line(x + 3 * step, fine, sixteenthAlpha);
            }

            if (!isBar) {
                line(x, fine, beatAlpha);
                continue;
            }
            const isPhrase = barNumber % 4 === 1;
            const isSection = barNumber % 16 === 1;
            const thinned = Math.max(isPhrase ? phraseFade : 0, isSection ? sectionFade : 0);
            const strength = Math.max(barFade, GRID_THINNED_BAR * thinned);
            if (strength <= 0) continue;
            line(x, 1, palette.gridBar * strength);
            if (x >= 0 && x <= w && (labelAll || (labelPhrases && isPhrase && strength >= 1))) {
                this._drawBarLabel(ctx, this._lineAt(x, 1), barNumber, isPhrase, palette);
            }
        }
    }

    _renderTimeGrid(ctx, w, h, startFrac, endFrac, palette) {
        const durationMs = this._data?.duration_ms;
        if (!durationMs || !this._timeLabels) return;

        const visibleMs = (endFrac - startFrac) * durationMs;
        const intervalMs =
            visibleMs > 120000 ? 30000 :
            visibleMs > 60000  ? 10000 :
            visibleMs > 20000  ? 5000  :
            visibleMs > 8000   ? 2000  :
            FINE_TICK_MS.find((tick) => tick * TICKS_ACROSS >= visibleMs) ?? 1000;

        const startMs = startFrac * durationMs;
        const endMs = endFrac * durationMs;
        const firstTick = Math.ceil(startMs / intervalMs) * intervalMs;

        // Compact: tuck the labels right against the bottom edge, smaller and
        // dimmer, so they sit out of the way of the (now taller) waveform.
        const compact = this._mode === 'compact';
        ctx.fillStyle = ink(palette, compact ? 0.22 : 0.35);
        ctx.font = compact ? '8px system-ui' : '9px system-ui';
        ctx.textAlign = 'left';
        ctx.textBaseline = compact ? 'bottom' : 'alphabetic';
        const yLabel = compact ? h : h - 3;

        for (let ms = firstTick; ms <= endMs; ms += intervalMs) {
            if (this._visibleMs !== null && (ms < 0 || ms > durationMs)) continue;
            const x = ((ms / durationMs - startFrac) / (endFrac - startFrac)) * w;
            const secs = Math.floor(ms / 1000);
            const subSecond = intervalMs < 1000 ? `.${String(Math.round(ms % 1000)).padStart(3, '0')}` : '';
            ctx.fillText(
                `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}${subSecond}`,
                x + 2, yLabel,
            );
        }
        ctx.textBaseline = 'alphabetic';
    }

    // ── Interaction ───────────────────────────────────────────────────────

    _clampOffset(offset) {
        return Math.max(0, Math.min(1.0 - 1.0 / this._zoom, offset));
    }

    _defaultCursor() {
        return this._mode === 'compact' ? 'pointer' : 'default';
    }

    // Track fraction (0–1) under a clientX on the overview bar (full track).
    _overviewFracAtClientX(clientX) {
        const rect = this._overviewCanvas.getBoundingClientRect();
        if (rect.width <= 0) return 0;
        return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    }

    // Track fraction (0–1) under a clientX on the zoom canvas, honouring the
    // current viewport. In compact (zoom 1, offset 0) this is just x/width.
    _zoomFracAtClientX(clientX) {
        const rect = this._zoomCanvas.getBoundingClientRect();
        const clickFrac = (clientX - rect.left) / rect.width;
        const visibleFrac = 1.0 / this._zoom;
        return Math.max(0, Math.min(1, this._offset + clickFrac * visibleFrac));
    }

    // Apply a scrub position visually (seek is deferred to mouseup).
    _previewScrub(frac) {
        this._playheadFrac = Math.max(0, Math.min(1, frac));
        if (this._lockPlayhead) this._offset = this._centeredOffset();
        this._render();
        this._updatePlayheadOverlay();
    }

    // The hot cue whose flag is under a pointer position on the zoom view (expanded only), or null.
    _cueAt(clientX, clientY) {
        if (this._mode !== 'expanded' || !this._data?.cues) return null;
        const rect = this._zoomCanvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        if (y < 0 || y > CUE_TAB_H + CUE_GRAB_PX || rect.width <= 0) return null;
        const visibleFrac = 1.0 / this._zoom;
        const cues = this._data.cues;
        for (let i = cues.length - 1; i >= 0; i--) {
            const cue = cues[i];
            if (!cue.padded || cue.key === undefined) continue;
            const cueX = (((cue.position ?? 0) - this._offset) / visibleFrac) * rect.width;
            if (x >= cueX - CUE_GRAB_PX && x <= cueX + CUE_TAB_W + CUE_GRAB_PX) return cue;
        }
        return null;
    }

    // Track fraction a dragged cue sits at: under the pointer, on the nearest beat when snapping is on and Alt is not held.
    _cueDragFrac() {
        const drag = this._cueDrag;
        const durationMs = this._data?.duration_ms || 0;
        if (!drag || !durationMs) return 0;
        let ms = this._zoomFracAtClientX(drag.clientX) * durationMs;
        if (this._cueSnap && !drag.alt) ms = this._cueSnap(ms) ?? ms;
        return Math.max(0, Math.min(1, ms / durationMs));
    }

    _bindEvents() {
        this._onCueMouseDown = (e) => {
            if (e.button !== 0) return false;
            const cue = this._cueAt(e.clientX, e.clientY);
            if (!cue) {
                if (this._selectedCue !== null) {
                    this._selectedCue = null;
                    this._render();
                }
                return false;
            }
            this._selectedCue = cue.key;
            this._cueDrag = { key: cue.key, startX: e.clientX, clientX: e.clientX, alt: e.altKey, moved: false };
            this._zoomCanvas.style.cursor = 'grabbing';
            this._render();
            return true;
        };

        this._onCueMouseMove = (e) => {
            const drag = this._cueDrag;
            drag.clientX = e.clientX;
            drag.alt = e.altKey;
            if (!drag.moved && Math.abs(e.clientX - drag.startX) < DRAG_THRESHOLD_PX) return;
            drag.moved = true;
            this._render();
        };

        this._onCueMouseUp = () => {
            const drag = this._cueDrag;
            const frac = drag.moved ? this._cueDragFrac() : null;
            this._cueDrag = null;
            this._zoomCanvas.style.cursor = this._defaultCursor();
            const durationMs = this._data?.duration_ms || 0;
            if (frac !== null && this.onCueMove && durationMs) this.onCueMove(drag.key, frac * durationMs);
            this._render();
        };

        this._onCueAlt = (e) => {
            if (!this._cueDrag || e.key !== 'Alt') return;
            this._cueDrag.alt = e.type === 'keydown';
            if (this._cueDrag.moved) this._render();
        };

        this._onZoomHover = (e) => {
            if (this._dragging || this._cueDrag) return;
            const cursor = this._cueAt(e.clientX, e.clientY) ? 'grab' : this._defaultCursor();
            if (this._zoomCanvas.style.cursor !== cursor) this._zoomCanvas.style.cursor = cursor;
        };

        this._onOverviewMouseDown = (e) => {
            if (e.button !== 0 || this._mode === 'compact') return;
            this._dragging = true;
            this._dragSurface = 'overview';
            this._dragMoved = false;
            this._gesture = 'none';
            this._scrubbing = false;
            this._dragStartX = e.clientX;
            this._dragStartY = e.clientY;
            e.preventDefault();
        };

        this._onMouseDown = (e) => {
            if (e.button !== 0) return;
            if (this._onCueMouseDown(e)) {
                e.preventDefault();
                return;
            }
            if (this._isEmptyLane() && !this.onSeek) return;
            this._dragging = true;
            this._dragSurface = 'zoom';
            this._dragMoved = false;
            this._gesture = 'none';
            this._scrubbing = false;
            this._dragStartX = e.clientX;
            this._dragStartY = e.clientY;
            this._dragStartOffset = this._offset;
            this._dragStartZoom = this._zoom;
            this._dragStartPlayhead = this._playheadFrac < 0 ? 0 : this._playheadFrac;
            e.preventDefault();
        };

        this._onMouseMove = (e) => {
            if (this._cueDrag) {
                this._onCueMouseMove(e);
                return;
            }
            if (!this._dragging) return;
            const dx = e.clientX - this._dragStartX;
            const dy = this._dragStartY - e.clientY;

            // Dragging always scrubs (both modes). Zoom is button/wheel only.
            if (this._gesture === 'none') {
                if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
                this._dragMoved = true;
                this._gesture = 'scrub';
                this._scrubbing = true;
                const cursorEl = this._dragSurface === 'overview'
                    ? this._overviewCanvas
                    : this._zoomCanvas;
                cursorEl.style.cursor = 'ew-resize';
            }

            // Visual-only: move the playhead now, defer the seek to mouseup so we
            // don't flood the audio backend.
            let frac;
            if (this._dragSurface === 'overview') {
                frac = this._overviewFracAtClientX(e.clientX);
            } else if (this._lockPlayhead) {
                const rect = this._zoomCanvas.getBoundingClientRect();
                const visibleFrac = 1.0 / this._zoom;
                frac = this._dragStartPlayhead - (dx / rect.width) * visibleFrac;
            } else {
                frac = this._zoomFracAtClientX(e.clientX);
            }
            this._previewScrub(frac);
        };

        this._onMouseUp = (e) => {
            if (this._cueDrag) {
                this._onCueMouseUp(e);
                return;
            }
            if (!this._dragging) return;
            const surface = this._dragSurface;
            this._dragging = false;
            this._dragSurface = null;

            if (surface === 'overview') {
                this._overviewCanvas.style.cursor = 'pointer';
            } else {
                this._zoomCanvas.style.cursor = this._defaultCursor();
            }

            // Scrub drag or a plain click — issue the actual seek here.
            let frac;
            if (this._gesture === 'scrub') {
                frac = this._playheadFrac;
            } else if (surface === 'overview') {
                frac = this._overviewFracAtClientX(e.clientX);
            } else {
                frac = this._zoomFracAtClientX(e.clientX);
            }
            this._gesture = 'none';
            this._scrubbing = false;
            if (this.onSeek && this._data?.duration_ms) {
                this._playheadFrac = Math.max(0, Math.min(1, frac));
                this._phClock = this._playheadFrac;
                this._phTarget = this._playheadFrac;
                this._clock.stop(this._phClock * this._data.duration_ms);
                if (this._lockPlayhead) this._offset = this._centeredOffset();
                this._render();
                this._updatePlayheadOverlay();
                this.onSeek(this._playheadFrac);
            }
        };

        // Wheel zooms in expanded (centred) by an amount that follows the scroll distance, so a trackpad's many small
        // events zoom as smoothly as a mouse notch; compact ignores it.
        this._onWheel = (e) => {
            if (this._mode === 'compact') return;
            e.preventDefault();
            const pixels = e.deltaMode === 1 ? e.deltaY * WHEEL_LINE_PX : e.deltaMode === 2 ? e.deltaY * this._canvasSize(this._zoomCanvas).h : e.deltaY;
            this._applyZoom(this._zoom * Math.exp(-pixels * WHEEL_ZOOM_PER_PIXEL));
        };

        this._zoomCanvas.style.cursor = this._defaultCursor();
        this._overviewCanvas.addEventListener('mousedown', this._onOverviewMouseDown);
        this._zoomCanvas.addEventListener('mousedown', this._onMouseDown);
        this._zoomCanvas.addEventListener('mousemove', this._onZoomHover);
        window.addEventListener('keydown', this._onCueAlt);
        window.addEventListener('keyup', this._onCueAlt);
        window.addEventListener('mousemove', this._onMouseMove);
        window.addEventListener('mouseup', this._onMouseUp);
        this._zoomCanvas.addEventListener('wheel', this._onWheel, { passive: false });
    }

    _unbindEvents() {
        this._overviewCanvas.removeEventListener('mousedown', this._onOverviewMouseDown);
        this._zoomCanvas.removeEventListener('mousedown', this._onMouseDown);
        this._zoomCanvas.removeEventListener('mousemove', this._onZoomHover);
        window.removeEventListener('keydown', this._onCueAlt);
        window.removeEventListener('keyup', this._onCueAlt);
        window.removeEventListener('mousemove', this._onMouseMove);
        window.removeEventListener('mouseup', this._onMouseUp);
        this._zoomCanvas.removeEventListener('wheel', this._onWheel);
    }
}
