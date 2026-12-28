//! The output callback: two deck voices, a filter and a crossfader gain for each, the sum and a
//! safety limiter. Everything here runs on the device's real-time thread and neither locks,
//! allocates nor frees; the commands reach it through the atomics of [`MixerControls`].
//!
//! While deck B is silent and nothing is set on deck A's way out, deck A renders straight into the
//! device buffer, so one deck sounds and costs what it does without a mixer. Nothing on the other
//! way adds a delay, so moving between the two is sample-continuous.
//!
//! Before each chunk the [`SyncController`] compares where both decks are and sets the follower's
//! rate. A deck that starts aligned stays silent here until its beat meets the running deck's.

use std::sync::atomic::{fence, AtomicBool, AtomicU32, AtomicU64, AtomicU8, Ordering};
use std::sync::Arc;

use ringbuf::traits::{Consumer, Observer, Producer, Split};
use ringbuf::{HeapCons, HeapProd, HeapRb};

use crate::deck_api::{Align, Deck, SyncState};
use crate::filter::DeckFilter;
use crate::playback::{attack_meter_levels, RenderState};
use crate::sync::{DeckInput, Following, GridTable, Multiple, StartRule, SyncController};
use crate::tempo::{CHUNK_FRAMES, MAX_DEVICE_CHANNELS};

pub(crate) const DECKS: [Deck; 2] = [Deck::A, Deck::B];
pub(crate) const DEFAULT_CROSSFADER_RAMP_MS: f64 = 5.0;
/// A cut faster than this is a click whatever the caller asked for.
const MIN_CROSSFADER_RAMP_MS: f64 = 1.0;
const LIMITER_CEILING: f32 = 1.0;
/// A gain that let go between two peaks of a bass note would clip each of them anew, so it comes
/// back no further than the peaks of the last one to two of these spans allow.
const LIMITER_MEMORY_SECONDS: f64 = 0.05;
/// Highest it lets those peaks come back to, so that a slightly higher one still fits.
const LIMITER_MARGIN: f64 = 0.98;
const LIMITER_RELEASE_SECONDS: f64 = 0.15;
/// Close enough to 1 that ending the release here is inaudible.
const LIMITER_RELEASED: f64 = 0.9999;
/// Grid edits the callback can leave waiting before the control side keeps the newest back.
const GRID_QUEUE: usize = 32;
/// An aligned start waits at most this long for the running deck; from further ahead it skips on to
/// the next place that fits.
const MAX_START_WAIT_MS: f64 = 150.0;
/// Silent chunks a late start may play in one go to catch up with the running deck.
const CATCH_UP_CHUNKS: usize = 4;
/// Further behind than this, priming again closer by is quicker than catching up.
const PRIME_AGAIN_FRAMES: f64 = 32.0 * CHUNK_FRAMES as f64;

/// A few words that belong together, from one writer to readers that never see a mix of two writes.
pub(crate) struct Snapshot<const N: usize> {
    version: AtomicU64,
    words: [AtomicU64; N],
}

impl<const N: usize> Snapshot<N> {
    pub(crate) fn new() -> Self {
        Self { version: AtomicU64::new(0), words: std::array::from_fn(|_| AtomicU64::new(0)) }
    }

    pub(crate) fn write(&self, words: [u64; N]) {
        let version = self.version.load(Ordering::Relaxed);
        self.version.store(version + 1, Ordering::Relaxed);
        fence(Ordering::Release);
        for (slot, word) in self.words.iter().zip(words) {
            slot.store(word, Ordering::Relaxed);
        }
        self.version.store(version + 2, Ordering::Release);
    }

    /// `None` while a write is under way.
    pub(crate) fn try_read(&self) -> Option<[u64; N]> {
        let version = self.version.load(Ordering::Acquire);
        let words = std::array::from_fn(|i| self.words[i].load(Ordering::Relaxed));
        fence(Ordering::Acquire);
        (version % 2 == 0 && self.version.load(Ordering::Relaxed) == version).then_some(words)
    }

    /// Waits for a write to finish; for control threads only.
    pub(crate) fn read(&self) -> [u64; N] {
        loop {
            if let Some(words) = self.try_read() {
                return words;
            }
            std::thread::yield_now();
        }
    }
}

/// Where a stream starts and how long its track is, from the play command to the callback.
#[derive(Clone, Copy, Debug)]
pub(crate) struct StreamStart {
    pub generation: u64,
    /// Source time of the first decoded frame; before 0 when the lead-in reaches past the start.
    pub start_ms: f64,
    pub duration_ms: u64,
    pub align: Align,
    /// See [`StartRule::first_beat`].
    pub first_beat: f64,
    /// Decoded frames before the place an aligned start is meant for.
    pub lead_in_frames: u64,
    /// The track starts at its own tempo and key, without a glide from the last ones.
    pub fresh: bool,
    /// Grid update that belongs to this stream; it must not sound before that one is in.
    pub grid_revision: u64,
}

const FRESH_BIT: u64 = 1 << 8;

impl StreamStart {
    pub(crate) const WORDS: usize = 7;

    pub(crate) fn to_words(self) -> [u64; Self::WORDS] {
        let mode = self.align as u64 | if self.fresh { FRESH_BIT } else { 0 };
        [
            self.generation,
            self.start_ms.to_bits(),
            self.duration_ms,
            mode,
            self.first_beat.to_bits(),
            self.lead_in_frames,
            self.grid_revision,
        ]
    }

    fn from_words(words: [u64; Self::WORDS]) -> Self {
        let [generation, start_ms, duration_ms, mode, first_beat, lead_in_frames, grid_revision] = words;
        let align = [Align::None, Align::Beat, Align::Bar]
            .into_iter()
            .find(|align| *align as u64 == mode & (FRESH_BIT - 1))
            .unwrap_or(Align::None);
        Self {
            generation,
            start_ms: f64::from_bits(start_ms),
            duration_ms,
            align,
            first_beat: f64::from_bits(first_beat),
            lead_in_frames,
            fresh: mode & FRESH_BIT != 0,
            grid_revision,
        }
    }

    pub(crate) fn position_ms(&self, frames: f64, sample_rate: u32) -> f64 {
        self.start_ms + frames * 1000.0 / sample_rate.max(1) as f64
    }

    pub(crate) fn is_past_end(&self, position_ms: f64) -> bool {
        self.duration_ms > 0 && position_ms >= self.duration_ms as f64
    }
}

/// What one deck had played at the last callback boundary, and how it followed.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub(crate) struct Heard {
    /// Stream generation the frames belong to.
    pub generation: u64,
    /// While the deck waits for an aligned start, the place it waits at.
    pub frames: f64,
    /// Newest grid update the callback has taken in.
    pub grid_revision: u64,
    /// Ratio without the phase correction while the deck follows the Master, else 0.
    pub synced_ratio: f64,
    pub phase_error_ms: f64,
}

const HEARD_WORDS: usize = 5;

/// Both decks' [`Heard`], taken at the same instant.
pub(crate) struct Positions(Snapshot<{ 2 * HEARD_WORDS }>);

impl Positions {
    pub(crate) fn new() -> Self {
        Self(Snapshot::new())
    }

    fn publish(&self, decks: [Heard; 2]) {
        let words = decks.map(|heard| {
            [
                heard.generation,
                heard.frames.to_bits(),
                heard.grid_revision,
                heard.synced_ratio.to_bits(),
                heard.phase_error_ms.to_bits(),
            ]
        });
        self.0.write(std::array::from_fn(|i| words[i / HEARD_WORDS][i % HEARD_WORDS]));
    }

    pub(crate) fn read(&self) -> [Heard; 2] {
        let words = self.0.read();
        [0, HEARD_WORDS].map(|at| Heard {
            generation: words[at],
            frames: f64::from_bits(words[at + 1]),
            grid_revision: words[at + 2],
            synced_ratio: f64::from_bits(words[at + 3]),
            phase_error_ms: f64::from_bits(words[at + 4]),
        })
    }
}

/// A deck's grid on its way to the callback.
struct GridUpdate {
    grid: Option<Arc<GridTable>>,
    revision: u64,
    /// Takes effect with this stream, not before; 0 = at once.
    stream_generation: u64,
}

/// The commands' end of the grid hand-over. Grids the callback is done with come back on a second
/// queue and are freed here.
pub(crate) struct GridSender {
    updates: HeapProd<GridUpdate>,
    returned: HeapCons<Option<Arc<GridTable>>>,
    revision: u64,
    /// The newest update, while the queue has no room for it.
    waiting: Option<GridUpdate>,
}

/// The callback's end.
pub(crate) struct GridReceiver {
    updates: HeapCons<GridUpdate>,
    returned: HeapProd<Option<Arc<GridTable>>>,
    grid: Option<Arc<GridTable>>,
    revision: u64,
}

/// A hand-over that starts with `grid` already in the callback.
pub(crate) fn grid_handover(grid: Option<Arc<GridTable>>) -> (GridSender, GridReceiver) {
    let (updates, updates_out) = HeapRb::new(GRID_QUEUE).split();
    // Room for what comes back between two sends: a full queue taken in, and refilled.
    let (returned_in, returned) = HeapRb::new(GRID_QUEUE * 2).split();
    (
        GridSender { updates, returned, revision: 0, waiting: None },
        GridReceiver { updates: updates_out, returned: returned_in, grid, revision: 0 },
    )
}

impl GridSender {
    pub(crate) fn send(&mut self, grid: Option<Arc<GridTable>>, stream_generation: u64) {
        self.revision += 1;
        let held_back = self.waiting.take().map_or(0, |update| update.stream_generation);
        let stream_generation = stream_generation.max(held_back);
        self.waiting = Some(GridUpdate { grid, revision: self.revision, stream_generation });
        self.flush();
    }

    /// Frees what came back and sends the update that found no room.
    pub(crate) fn flush(&mut self) {
        while self.returned.try_pop().is_some() {}
        if let Some(update) = self.waiting.take() {
            self.waiting = self.updates.try_push(update).err();
        }
    }

    pub(crate) fn revision(&self) -> u64 {
        self.revision
    }
}

impl GridReceiver {
    /// Takes in what is due for the stream now playing. True if a new track's grid was among it.
    fn take(&mut self, stream_generation: u64) -> bool {
        let mut new_track = false;
        while self.updates.try_peek().is_some_and(|u| u.stream_generation <= stream_generation) && !self.returned.is_full() {
            let Some(update) = self.updates.try_pop() else { break };
            let _ = self.returned.try_push(std::mem::replace(&mut self.grid, update.grid));
            self.revision = update.revision;
            new_track |= update.stream_generation != 0;
        }
        new_track
    }
}

/// Mixer settings and transport flags shared by the commands and the callback. It outlives an
/// output, so a rebuilt [`Mixer`] starts from what was set. The commands write under the engine
/// lock; the callback only ends a deck and hands the Master over.
pub(crate) struct MixerControls {
    /// Crossfader value (low half) and ramp in ms (high half), both `f32`.
    crossfader: AtomicU64,
    /// Knob value (`f32`, low half), swap-glide flag (bit 32) and a command counter above it.
    filters: [AtomicU64; 2],
    master: AtomicU8,
    sync_on: [AtomicBool; 2],
    /// Stream generation each deck is playing, 0 = not playing. Naming the stream keeps the
    /// callback from stopping a deck that was just started again.
    playing: [AtomicU64; 2],
}

const SWAP_GLIDE_BIT: u64 = 1 << 32;
const COMMAND_STEP: u64 = 1 << 33;

fn unit(value: f64) -> f64 {
    if value.is_finite() { value.clamp(-1.0, 1.0) } else { 0.0 }
}

fn low_f32(word: u64) -> f64 {
    f32::from_bits(word as u32) as f64
}

fn pack_crossfader(value: f64, ramp_ms: f64) -> u64 {
    (value as f32).to_bits() as u64 | ((ramp_ms as f32).to_bits() as u64) << 32
}

impl MixerControls {
    pub(crate) fn new() -> Self {
        Self {
            crossfader: AtomicU64::new(pack_crossfader(-1.0, DEFAULT_CROSSFADER_RAMP_MS)),
            filters: [AtomicU64::new(0), AtomicU64::new(0)],
            master: AtomicU8::new(Deck::A.index() as u8),
            sync_on: [AtomicBool::new(true), AtomicBool::new(true)],
            playing: [AtomicU64::new(0), AtomicU64::new(0)],
        }
    }

    pub(crate) fn set_crossfader(&self, value: f64, ramp_ms: Option<f64>) {
        let ramp_ms = ramp_ms.filter(|ms| ms.is_finite()).unwrap_or(DEFAULT_CROSSFADER_RAMP_MS);
        self.crossfader.store(pack_crossfader(unit(value), ramp_ms.max(MIN_CROSSFADER_RAMP_MS)), Ordering::Release);
    }

    fn crossfader_word(&self) -> u64 {
        self.crossfader.load(Ordering::Acquire)
    }

    #[cfg(test)]
    pub(crate) fn crossfader(&self) -> (f64, f64) {
        let word = self.crossfader_word();
        (low_f32(word), low_f32(word >> 32))
    }

    pub(crate) fn filter(&self, deck: Deck) -> f64 {
        low_f32(self.filter_word(deck))
    }

    fn filter_word(&self, deck: Deck) -> u64 {
        self.filters[deck.index()].load(Ordering::Acquire)
    }

    /// The counter makes every call count, also one that repeats the value while a glide runs.
    fn store_filter(&self, deck: Deck, value: f64, glide: bool) {
        let command = (self.filter_word(deck) & !(COMMAND_STEP - 1)).wrapping_add(COMMAND_STEP);
        let glide = if glide { SWAP_GLIDE_BIT } else { 0 };
        self.filters[deck.index()].store(command | glide | (value as f32).to_bits() as u64, Ordering::Release);
    }

    pub(crate) fn set_filter(&self, deck: Deck, value: f64) {
        self.store_filter(deck, unit(value), false);
    }

    pub(crate) fn swap_filters(&self) {
        let [a, b] = DECKS.map(|deck| self.filter(deck));
        self.store_filter(Deck::A, b, true);
        self.store_filter(Deck::B, a, true);
    }

    pub(crate) fn master(&self) -> Deck {
        DECKS[self.master.load(Ordering::SeqCst) as usize % 2]
    }

    pub(crate) fn set_master(&self, deck: Deck) {
        self.master.store(deck.index() as u8, Ordering::SeqCst);
    }

    pub(crate) fn sync_on(&self, deck: Deck) -> bool {
        self.sync_on[deck.index()].load(Ordering::SeqCst)
    }

    pub(crate) fn set_sync_on(&self, deck: Deck, on: bool) {
        self.sync_on[deck.index()].store(on, Ordering::SeqCst);
    }

    /// `deck` stopped being heard: if it was the Master and the other deck plays, that one takes over.
    pub(crate) fn hand_master_over_from(&self, deck: Deck) {
        if self.is_playing(deck.other()) {
            let (from, to) = (deck.index() as u8, deck.other().index() as u8);
            let _ = self.master.compare_exchange(from, to, Ordering::SeqCst, Ordering::SeqCst);
        }
    }

    pub(crate) fn is_playing(&self, deck: Deck) -> bool {
        self.playing[deck.index()].load(Ordering::SeqCst) != 0
    }

    pub(crate) fn set_playing(&self, deck: Deck, stream_generation: u64) {
        self.playing[deck.index()].store(stream_generation, Ordering::SeqCst);
    }

    pub(crate) fn clear_playing(&self, deck: Deck) {
        self.set_playing(deck, 0);
    }

    fn is_playing_stream(&self, deck: Deck, stream_generation: u64) -> bool {
        stream_generation != 0 && self.playing[deck.index()].load(Ordering::SeqCst) == stream_generation
    }

    /// False when the deck was stopped or started again in the meantime.
    fn end_stream(&self, deck: Deck, stream_generation: u64) -> bool {
        self.playing[deck.index()]
            .compare_exchange(stream_generation, 0, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
    }
}

/// A value on its way to a target in a straight line, one step per frame.
pub(crate) struct Ramp {
    value: f64,
    target: f64,
    step: f64,
    remaining: usize,
}

impl Ramp {
    pub(crate) fn at(value: f64) -> Self {
        Self { value, target: value, step: 0.0, remaining: 0 }
    }

    pub(crate) fn go_to(&mut self, target: f64, frames: f64) {
        self.target = target;
        self.remaining = (frames.round() as usize).max(1);
        self.step = (target - self.value) / self.remaining as f64;
    }

    pub(crate) fn value(&self) -> f64 {
        self.value
    }

    pub(crate) fn target(&self) -> f64 {
        self.target
    }

    pub(crate) fn is_settled(&self) -> bool {
        self.remaining == 0
    }

    pub(crate) fn skip(&mut self, frames: usize) {
        let moved = frames.min(self.remaining);
        self.remaining -= moved;
        self.value = if self.remaining == 0 { self.target } else { self.value + self.step * moved as f64 };
    }
}

/// Gain of the deck the crossfader moves away from; `x` is 0 in the middle and 1 at the far end.
fn fade_gain(x: f64) -> f32 {
    if x <= 0.0 {
        1.0
    } else if x >= 1.0 {
        0.0
    } else {
        (std::f64::consts::FRAC_PI_2 * x).cos() as f32
    }
}

fn crossfader_gains(x: f64) -> [f32; 2] {
    [fade_gain(x), fade_gain(-x)]
}

/// Keeps the sum of two decks at full scale without delaying it: the gain drops at once for a peak
/// above the ceiling and comes back over 150 ms to what the recent peaks need. Below the ceiling,
/// samples pass untouched.
struct SafetyLimiter {
    gain: f64,
    release: f64,
    /// Highest peak of the running span and of the one before it, before the gain.
    peaks: [f64; 2],
    span_frames: usize,
    span_left: usize,
}

impl SafetyLimiter {
    fn new(sample_rate: u32) -> Self {
        let rate = sample_rate.max(1) as f64;
        let release = 1.0 - (-1.0 / (LIMITER_RELEASE_SECONDS * rate)).exp();
        let span_frames = ((LIMITER_MEMORY_SECONDS * rate) as usize).max(1);
        Self { gain: 1.0, release, peaks: [0.0; 2], span_frames, span_left: span_frames }
    }

    fn is_open(&self) -> bool {
        self.gain == 1.0
    }

    /// `letting_go`: open fully whatever the peaks, because one deck alone is not limited.
    fn process(&mut self, samples: &mut [f32], channels: usize, letting_go: bool) {
        for frame in samples.chunks_mut(channels) {
            let peak = frame.iter().fold(0.0f32, |m, s| m.max(s.abs())) as f64;
            if self.span_left == 0 {
                self.peaks = [0.0, self.peaks[0]];
                self.span_left = self.span_frames;
            }
            self.span_left -= 1;
            self.peaks[0] = self.peaks[0].max(peak);
            let ceiling = LIMITER_CEILING as f64;
            let recent = self.peaks[0].max(self.peaks[1]);
            let goal = if letting_go || recent <= ceiling { 1.0 } else { LIMITER_MARGIN / recent };
            if self.gain < goal {
                self.gain += (goal - self.gain) * self.release;
                if self.gain > LIMITER_RELEASED {
                    self.gain = 1.0;
                }
            }
            if !letting_go && peak * self.gain > ceiling {
                self.gain = ceiling / peak;
            }
            if self.gain < 1.0 {
                let gain = self.gain as f32;
                for sample in frame {
                    *sample = (*sample * gain).clamp(-LIMITER_CEILING, LIMITER_CEILING);
                }
            }
        }
    }
}

/// What a deck does with the chunk at hand.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Gate {
    /// Its stream has not started: nothing has arrived, or it waits for the running deck.
    Closed,
    /// It starts this many frames into the chunk.
    OpensAt(usize),
    Open,
}

/// One deck's way to the crossfader.
struct Strip {
    voice: RenderState,
    grids: GridReceiver,
    filter: DeckFilter,
    filter_command: u64,
    /// Generation the voice is on; the fields below belong to it.
    generation: u64,
    /// `None` until the play command's words are in.
    stream: Option<StreamStart>,
    gate: Gate,
    /// The stretcher is being warmed up for the start.
    primed: bool,
    /// Frame the deck waits at while the gate is closed.
    waits_at: u64,
    /// Where the deck was last, also after its stream was stopped.
    position_ms: f64,
    synced_ratio: f64,
    phase_error_ms: f64,
    resting: bool,
}

impl Strip {
    fn new(voice: RenderState, grids: GridReceiver, sample_rate: u32, filter_command: u64) -> Self {
        Self {
            voice,
            grids,
            filter: DeckFilter::new(sample_rate, low_f32(filter_command)),
            filter_command,
            generation: 0,
            stream: None,
            gate: Gate::Closed,
            primed: false,
            waits_at: 0,
            position_ms: 0.0,
            synced_ratio: 0.0,
            phase_error_ms: 0.0,
            resting: false,
        }
    }

    fn take_filter_command(&mut self, command: u64) {
        if command == self.filter_command {
            return;
        }
        self.filter_command = command;
        self.resting = false;
        if command & SWAP_GLIDE_BIT != 0 {
            self.filter.glide_to(low_f32(command));
        } else {
            self.filter.set_target(low_f32(command));
        }
    }

    /// Follows the voice to a new stream. The words are read before the grids, so a stream that is
    /// known has its grid in the queue. True when the tempo of a new stream is to be taken at once.
    fn take_stream(&mut self, sample_rate: u32) -> bool {
        if self.voice.stream_generation() != self.generation {
            self.generation = self.voice.stream_generation();
            self.stream = None;
            self.gate = Gate::Closed;
            self.primed = false;
            self.waits_at = 0;
        }
        let known = self.stream.is_some();
        if !known {
            self.stream = self
                .voice
                .stream_start()
                .map(StreamStart::from_words)
                .filter(|s| s.generation == self.generation);
        }
        let Some(stream) = self.stream else { return false };
        if !known {
            self.waits_at = stream.lead_in_frames;
            self.voice.refresh_target();
        }
        self.position_ms = stream.position_ms(self.heard_frames(), sample_rate);
        !known
    }

    /// A new track is on its way to this deck and brings its own tempo.
    fn next_stream_is_fresh(&self) -> bool {
        let next = self.voice.stream_start().map(StreamStart::from_words);
        next.is_some_and(|s| s.generation > self.generation && s.fresh)
    }

    fn is_waiting(&self) -> bool {
        self.stream.is_some() && self.gate == Gate::Closed
    }

    fn sync_input(&self, sync_on: bool, playing: bool) -> DeckInput<'_> {
        DeckInput {
            position_ms: self.position_ms,
            ratio: self.voice.rate(),
            grid: self.grids.grid.as_deref(),
            running: playing && self.gate == Gate::Open && self.voice.is_sounding(),
            sync_on,
            plain_key_lock: self.voice.has_plain_key_lock(),
        }
    }

    /// Silent, with nothing in the ring and nothing left in the filter.
    fn is_idle(&self) -> bool {
        self.voice.is_idle() && (self.resting || self.filter.is_quiet())
    }

    fn rest(&mut self, frames: usize) {
        self.voice.rest(frames);
        if !self.resting {
            self.filter.reset();
            self.resting = true;
        }
    }

    fn render_voice(&mut self, out: &mut [f32], channels: usize) {
        let from = match self.gate {
            Gate::Closed => out.len(),
            Gate::OpensAt(frame) => (frame * channels).min(out.len()),
            Gate::Open => 0,
        };
        let (silence, audio) = out.split_at_mut(from);
        silence.fill(0.0);
        if !audio.is_empty() {
            self.gate = Gate::Open;
            self.voice.render_blocks(audio, channels);
        }
    }

    fn render(&mut self, chunk: &mut [f32], channels: usize) {
        self.resting = false;
        if self.voice.is_idle() {
            self.voice.rest(chunk.len() / channels);
            chunk.fill(0.0);
        } else {
            self.render_voice(chunk, channels);
        }
        self.filter.process(chunk, channels);
    }

    fn heard_frames(&self) -> f64 {
        match self.gate {
            Gate::Closed => self.waits_at as f64,
            Gate::OpensAt(_) | Gate::Open => self.voice.heard_frames(),
        }
    }

    fn heard(&self) -> Heard {
        Heard {
            // 0 until the words are in: only they say where the deck waits.
            generation: self.stream.map_or(0, |s| s.generation),
            frames: self.heard_frames(),
            grid_revision: self.grids.revision,
            synced_ratio: self.synced_ratio,
            phase_error_ms: self.phase_error_ms,
        }
    }

    fn has_reached_end(&self, sample_rate: u32) -> bool {
        let position_ms = self.stream.map(|s| (s, s.position_ms(self.heard_frames(), sample_rate)));
        position_ms.is_some_and(|(s, ms)| s.is_past_end(ms)) || self.voice.has_run_out()
    }

    /// Decides whether the waiting stream starts in this chunk. `other` is the deck it aligns to
    /// while that one plays.
    fn advance_start(&mut self, other: &Strip, start: &StartContext) {
        let Some(stream) = self.stream else { return };
        if self.grids.revision < stream.grid_revision || self.voice.available_frames(start.channels) == 0 {
            return;
        }
        let grids = (self.grids.grid.as_deref(), other.grids.grid.as_deref());
        let ((Some(own), Some(running)), true) = (grids, stream.align != Align::None && start.other_plays) else {
            self.start_where_it_waits(start);
            return;
        };
        // Two decks waiting for each other: the Master goes first.
        if other.is_waiting() && start.is_master {
            self.start_where_it_waits(start);
            return;
        }
        if !start.other_is_current || other.gate != Gate::Open || !other.voice.is_sounding() {
            return;
        }
        let speed = own.local_bpm(self.position_ms) * self.voice.settled_rate();
        let running_speed = running.local_bpm(other.position_ms) * other.voice.rate();
        let rule = StartRule {
            align: stream.align,
            first_beat: stream.first_beat,
            multiple: start.multiple.unwrap_or_else(|| Multiple::nearest(running_speed / speed)),
        };
        let meeting = Meeting {
            stream,
            own,
            running,
            rule,
            running_ms: other.position_ms,
            running_ms_per_frame: other.voice.rate() * 1000.0 / start.sample_rate as f64,
            beats_per_frame: rule.multiple.value() * running_speed / 60.0 / start.sample_rate as f64,
            sample_rate: start.sample_rate,
        };

        let muted_chunk = (start.average_chunk as usize).clamp(1, CHUNK_FRAMES);
        if !self.primed {
            self.voice.settle();
            let warm_up = self.voice.warm_up(muted_chunk);
            let after = if warm_up.chunks == 0 { 0.0 } else { (warm_up.chunks + 1) as f64 * start.average_chunk };
            let front = self.voice.heard_frames() as u64;
            // Not before the planned place: that could be the end of the bar before the wanted one.
            let ready_at = (front + warm_up.frames as u64).max(stream.lead_in_frames);
            self.waits_at = meeting.place_from(ready_at, after);
            let skip = (self.waits_at - front) as usize - warm_up.frames;
            let available = self.voice.available_frames(start.channels);
            self.voice.skip_frames(skip.min(available), start.channels);
            if available < skip + warm_up.needed_frames && !(skip <= available && self.voice.has_ended()) {
                return;
            }
            self.primed = true;
        }
        let mut muted = 0;
        if self.voice.wants_warm_up() {
            self.voice.play_muted(muted_chunk, start.channels);
            muted = 1;
            if self.voice.wants_warm_up() {
                return;
            }
        }
        let mut late = meeting.frames_late(self.voice.heard_frames(), 0.0);
        if late > PRIME_AGAIN_FRAMES {
            self.voice.cool_down();
            self.primed = false;
            return;
        }
        while late > 0.5 && muted < CATCH_UP_CHUNKS && !self.voice.has_run_out() {
            self.voice.play_muted(muted_chunk, start.channels);
            muted += 1;
            late = meeting.frames_late(self.voice.heard_frames(), 0.0);
        }
        self.waits_at = self.voice.heard_frames() as u64;
        let wait = (-late).round();
        if (0.0..start.frames as f64).contains(&wait) {
            self.gate = Gate::OpensAt(wait as usize);
        }
    }

    fn start_where_it_waits(&mut self, start: &StartContext) {
        let to_go = self.waits_at.saturating_sub(self.voice.heard_frames() as u64) as usize;
        if self.primed && to_go > 0 {
            self.voice.cool_down();
            self.primed = false;
        }
        let available = self.voice.available_frames(start.channels);
        self.voice.skip_frames(to_go.min(available), start.channels);
        if to_go < available || self.voice.has_ended() {
            self.gate = Gate::OpensAt(0);
        }
    }
}

/// A waiting deck and the running deck its start has to meet.
struct Meeting<'a> {
    stream: StreamStart,
    own: &'a GridTable,
    running: &'a GridTable,
    rule: StartRule,
    running_ms: f64,
    /// Source time the running deck covers per output frame.
    running_ms_per_frame: f64,
    /// Beats of the waiting deck that pass per output frame.
    beats_per_frame: f64,
    sample_rate: u32,
}

impl Meeting<'_> {
    /// Beats from `frame` of the waiting stream to where it has to be `after` output frames from
    /// now. A little below 0 means it can wait there.
    fn beats_to_go(&self, frame: f64, after: f64) -> f64 {
        let beat = self.own.beat_coord(self.stream.position_ms(frame, self.sample_rate));
        let max_wait = MAX_START_WAIT_MS / 1000.0 * self.sample_rate as f64 * self.beats_per_frame;
        let early = max_wait.min(self.rule.period() / 2.0);
        self.rule.beats_to_go(beat, self.running, self.running_ms + after * self.running_ms_per_frame, early)
    }

    /// Output frames by which a start at `frame` would be late; negative while it has to wait.
    fn frames_late(&self, frame: f64, after: f64) -> f64 {
        self.beats_to_go(frame, after) / self.beats_per_frame
    }

    /// The first frame from `frame` on where a start in `after` output frames is not late.
    fn place_from(&self, frame: u64, after: f64) -> u64 {
        let ahead = self.beats_to_go(frame as f64, after);
        if ahead <= 0.0 {
            return frame;
        }
        let ms = self.stream.position_ms(frame as f64, self.sample_rate);
        let further_ms = self.own.time_at(self.own.beat_coord(ms) + ahead) - ms;
        // The hair keeps rounding noise from costing a frame.
        frame + (further_ms * self.sample_rate as f64 / 1000.0 - 1e-3).ceil().max(0.0) as u64
    }
}

/// What a waiting deck has to know about the chunk.
struct StartContext {
    frames: usize,
    average_chunk: f64,
    channels: usize,
    sample_rate: u32,
    other_plays: bool,
    /// The other deck is on the stream it plays, not still on the one before.
    other_is_current: bool,
    is_master: bool,
    multiple: Option<Multiple>,
}

/// The shared state a [`Mixer`] reports to.
pub(crate) struct MixerOutputs {
    pub positions: Arc<Positions>,
    pub level_left: Arc<AtomicU32>,
    pub level_right: Arc<AtomicU32>,
}

pub(crate) struct Mixer {
    strips: [Strip; 2],
    controls: Arc<MixerControls>,
    outputs: MixerOutputs,
    sample_rate: u32,
    crossfader: Ramp,
    crossfader_command: u64,
    gains: [[f32; CHUNK_FRAMES]; 2],
    limiter: SafetyLimiter,
    chunk: Vec<f32>,
    sync: SyncController,
    /// As of this callback, read before the decks' own tempos: a command that changes one of these
    /// has set the tempo first.
    master: Deck,
    sync_on: [bool; 2],
}

impl Mixer {
    pub(crate) fn new(
        voices: [RenderState; 2],
        grids: [GridReceiver; 2],
        controls: Arc<MixerControls>,
        outputs: MixerOutputs,
        sample_rate: u32,
    ) -> Self {
        let [a, b] = voices;
        let [grids_a, grids_b] = grids;
        let crossfader_command = controls.crossfader_word();
        Self {
            strips: [
                Strip::new(a, grids_a, sample_rate, controls.filter_word(Deck::A)),
                Strip::new(b, grids_b, sample_rate, controls.filter_word(Deck::B)),
            ],
            outputs,
            sample_rate,
            crossfader: Ramp::at(low_f32(crossfader_command)),
            crossfader_command,
            gains: [[1.0; CHUNK_FRAMES]; 2],
            limiter: SafetyLimiter::new(sample_rate),
            chunk: vec![0.0; CHUNK_FRAMES * MAX_DEVICE_CHANNELS],
            sync: SyncController::default(),
            master: controls.master(),
            sync_on: DECKS.map(|deck| controls.sync_on(deck)),
            controls,
        }
    }

    /// The whole device callback.
    pub(crate) fn render(&mut self, data: &mut [f32], device_channels: u16) {
        let channels = (device_channels.max(1) as usize).min(MAX_DEVICE_CHANNELS);
        self.take_commands();
        for strip in &mut self.strips {
            strip.voice.begin_callback();
        }
        self.read_links();
        let frames = data.len() / channels;
        let average_chunk = frames as f64 / frames.div_ceil(CHUNK_FRAMES).max(1) as f64;
        for block in data.chunks_mut(CHUNK_FRAMES * channels) {
            self.follow(block.len() / channels, channels, average_chunk);
            if self.only_deck_a_is_heard() && self.limiter.is_open() {
                self.render_deck_a(block, channels);
            } else {
                self.mix_chunk(block, channels);
            }
            self.end_finished_streams();
        }
        for strip in &mut self.strips {
            strip.voice.finish_callback();
        }
        self.publish_positions();
        attack_meter_levels(data, device_channels, &self.outputs.level_left, &self.outputs.level_right);
    }

    fn take_commands(&mut self) {
        let command = self.controls.crossfader_word();
        if command != self.crossfader_command {
            self.crossfader_command = command;
            let frames = low_f32(command >> 32) * self.sample_rate as f64 / 1000.0;
            self.crossfader.go_to(low_f32(command), frames);
        }
        for (strip, deck) in self.strips.iter_mut().zip(DECKS) {
            strip.take_filter_command(self.controls.filter_word(deck));
        }
    }

    fn read_links(&mut self) {
        self.master = self.controls.master();
        self.sync_on = DECKS.map(|deck| self.controls.sync_on(deck));
        for strip in &mut self.strips {
            strip.voice.refresh_target();
        }
    }

    /// Puts the follower on the Master's grid for the next chunk and lets waiting decks start.
    fn follow(&mut self, frames: usize, channels: usize, average_chunk: f64) {
        let sample_rate = self.sample_rate;
        let mut starts = [false; 2];
        for (strip, starts) in self.strips.iter_mut().zip(&mut starts) {
            *starts = strip.take_stream(sample_rate);
            if strip.grids.take(strip.generation) {
                self.sync.forget_pair();
            }
        }
        let playing = DECKS.map(|deck| self.controls.is_playing(deck));
        let current = DECKS.map(|deck| self.controls.is_playing_stream(deck, self.strips[deck.index()].generation));
        let inputs = [0, 1].map(|i| self.strips[i].sync_input(self.sync_on[i], current[i]));
        let following = self.sync.follow(self.master, inputs, frames as f64 * 1000.0 / sample_rate as f64);
        self.set_follower(following, starts);

        for (deck, strip_playing) in DECKS.into_iter().zip(playing) {
            if !strip_playing || !self.strips[deck.index()].is_waiting() {
                continue;
            }
            let start = StartContext {
                frames,
                average_chunk,
                channels,
                sample_rate,
                other_plays: playing[deck.other().index()],
                other_is_current: current[deck.other().index()],
                is_master: deck == self.master,
                multiple: self.sync.multiple_of(deck),
            };
            let [a, b] = &mut self.strips;
            match deck {
                Deck::A => a.advance_start(b, &start),
                Deck::B => b.advance_start(a, &start),
            }
        }
    }

    fn set_follower(&mut self, following: Following, starts: [bool; 2]) {
        for (index, strip) in self.strips.iter_mut().enumerate() {
            let drive = following.drive.filter(|_| index != self.master.index());
            strip.voice.set_drive(drive);
            strip.synced_ratio = drive.map_or(0.0, |d| d.base);
            strip.phase_error_ms = if drive.is_some() { following.phase_error_ms } else { 0.0 };
            if starts[index] && (drive.is_some() || strip.stream.is_some_and(|s| s.fresh)) {
                strip.voice.settle();
            }
        }
        debug_assert_eq!(following.drive.is_some(), following.state == SyncState::Locked);
    }

    fn only_deck_a_is_heard(&self) -> bool {
        let [a, b] = &self.strips;
        let a_at_unity = self.crossfader.value() <= 0.0 && self.crossfader.target() <= 0.0;
        b.is_idle() && a.filter.is_bypassed() && a_at_unity
    }

    fn render_deck_a(&mut self, data: &mut [f32], channels: usize) {
        let frames = data.len() / channels;
        let [a, b] = &mut self.strips;
        b.rest(frames);
        self.crossfader.skip(frames);
        if a.is_idle() {
            a.rest(frames);
            data.fill(0.0);
        } else {
            a.resting = false;
            a.render_voice(data, channels);
        }
    }

    fn mix_chunk(&mut self, block: &mut [f32], channels: usize) {
        let frames = block.len() / channels;
        self.advance_gains(frames);
        block.fill(0.0);
        for (strip, gains) in self.strips.iter_mut().zip(&self.gains) {
            if strip.is_idle() {
                strip.rest(frames);
                continue;
            }
            let chunk = &mut self.chunk[..frames * channels];
            strip.render(chunk, channels);
            for ((out, frame), gain) in block.chunks_mut(channels).zip(chunk.chunks(channels)).zip(gains) {
                for (out, sample) in out.iter_mut().zip(frame) {
                    *out += sample * gain;
                }
            }
        }
        let letting_go = self.only_deck_a_is_heard();
        self.limiter.process(block, channels, letting_go);
    }

    fn advance_gains(&mut self, frames: usize) {
        let [gains_a, gains_b] = &mut self.gains;
        if self.crossfader.is_settled() {
            let [a, b] = crossfader_gains(self.crossfader.value());
            gains_a[..frames].fill(a);
            gains_b[..frames].fill(b);
            return;
        }
        for (gain_a, gain_b) in gains_a.iter_mut().zip(gains_b).take(frames) {
            self.crossfader.skip(1);
            [*gain_a, *gain_b] = crossfader_gains(self.crossfader.value());
        }
    }

    /// A deck whose track is over stops playing here, in the chunk it ended in, and hands the
    /// Master to the other deck if that one plays on.
    fn end_finished_streams(&mut self) {
        let mut ended = [false; 2];
        for ((strip, deck), ended) in self.strips.iter().zip(DECKS).zip(&mut ended) {
            let generation = strip.voice.stream_generation();
            *ended = self.controls.is_playing_stream(deck, generation) && strip.has_reached_end(self.sample_rate);
        }
        if ended == [false; 2] {
            return;
        }
        // Before the flags, so a tick that shows the deck stopped also shows where.
        self.publish_positions();
        for (deck, ended) in DECKS.into_iter().zip(&mut ended) {
            *ended = *ended && self.controls.end_stream(deck, self.strips[deck.index()].voice.stream_generation());
        }
        for (deck, ended) in DECKS.into_iter().zip(ended) {
            if ended {
                self.hand_master_over_from(deck);
            }
        }
    }

    /// The new Master keeps the tempo it follows at, as its own.
    fn hand_master_over_from(&mut self, deck: Deck) {
        let next = &self.strips[deck.other().index()];
        let hands_over = deck == self.master && self.controls.is_playing(deck.other());
        if hands_over && next.synced_ratio != 0.0 && !next.next_stream_is_fresh() {
            next.voice.replace_own_ratio(next.synced_ratio);
        }
        self.controls.hand_master_over_from(deck);
        self.read_links();
    }

    fn publish_positions(&self) {
        self.outputs.positions.publish([self.strips[0].heard(), self.strips[1].heard()]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::playback::{new_voice, STRETCH_PRESET};
    use crate::tempo::TempoParams;

    #[test]
    fn the_crossfader_law_is_full_in_the_middle_and_silent_at_the_far_end() {
        let half = std::f32::consts::FRAC_1_SQRT_2;
        for (x, a, b) in [(-1.0, 1.0, 0.0), (-0.5, 1.0, half), (0.0, 1.0, 1.0), (0.5, half, 1.0), (1.0, 0.0, 1.0)] {
            let gains = crossfader_gains(x);
            assert!((gains[0] - a).abs() < 1e-6 && (gains[1] - b).abs() < 1e-6, "{x}: {gains:?}");
        }
        assert_eq!(crossfader_gains(1.0)[0], 0.0);
        assert_eq!(crossfader_gains(-1.0), [1.0, 0.0]);
    }

    #[test]
    fn the_limiter_leaves_audio_at_or_below_full_scale_alone() {
        let mut limiter = SafetyLimiter::new(48_000);
        let input: Vec<f32> = (0..9_600).map(|n| (n as f32 * 0.03).sin()).chain([1.0, -1.0]).collect();
        let mut samples = input.clone();
        limiter.process(&mut samples, 2, false);
        assert!(samples.iter().zip(&input).all(|(a, b)| a.to_bits() == b.to_bits()));
        assert!(limiter.is_open());
    }

    #[test]
    fn the_limiter_links_all_channels_and_opens_again() {
        for channels in 1..=8usize {
            let mut limiter = SafetyLimiter::new(48_000);
            let mut frame = vec![0.5f32; channels];
            frame[channels - 1] = -2.0;
            limiter.process(&mut frame, channels, false);
            assert_eq!(frame[channels - 1], -1.0);
            assert!(frame[..channels - 1].iter().all(|s| *s == 0.25));
            let mut after = vec![0.5f32; 72_000 * channels];
            limiter.process(&mut after, channels, false);
            assert!(limiter.is_open());
            assert_eq!(after[after.len() - 1], 0.5);
        }
    }

    #[test]
    fn the_limiter_clips_only_the_first_peaks_of_a_bass_note() {
        let mut limiter = SafetyLimiter::new(48_000);
        let mut note: Vec<f32> = (0..48_000).map(|n| 2.0 * (n as f32 * std::f32::consts::TAU * 40.0 / 48_000.0).sin()).collect();
        limiter.process(&mut note, 1, false);
        assert!(note.iter().all(|s| s.abs() <= 1.0));
        assert!(note[1_200..].windows(3).all(|w| w.iter().any(|s| s.abs() < 0.99999)));
    }

    #[test]
    fn the_limiter_lets_go_while_one_deck_plays_on_loud() {
        let bass = |level: f32| -> Vec<f32> { (0..72_000).map(|n| level * (n as f32 * std::f32::consts::TAU * 100.0 / 48_000.0).sin()).collect() };
        // A lossy file can decode to above full scale; alone, deck A passes it as it is.
        for (level, letting_go, goal) in [(0.98, false, 1.0), (1.05, false, LIMITER_MARGIN / 1.05), (1.05, true, 1.0)] {
            let mut limiter = SafetyLimiter::new(48_000);
            limiter.process(&mut bass(1.9), 1, false);
            assert!((limiter.gain - 1.0 / 1.9).abs() < 1e-3, "{}", limiter.gain);
            limiter.process(&mut bass(level), 1, letting_go);
            assert!((limiter.gain - goal).abs() < 1e-3, "{level}: {}", limiter.gain);
            assert_eq!(limiter.is_open(), goal == 1.0);
        }
    }

    #[test]
    fn every_filter_command_counts_and_a_swap_exchanges_the_targets() {
        let controls = MixerControls::new();
        controls.set_filter(Deck::A, -0.5);
        let first = controls.filter_word(Deck::A);
        controls.set_filter(Deck::A, -0.5);
        assert_ne!(controls.filter_word(Deck::A), first);
        controls.set_filter(Deck::B, 7.0);
        controls.swap_filters();
        assert_eq!(DECKS.map(|d| controls.filter(d)), [1.0, -0.5]);
        assert!(controls.filter_word(Deck::A) & SWAP_GLIDE_BIT != 0);
        controls.set_filter(Deck::A, f64::NAN);
        assert_eq!(controls.filter(Deck::A), 0.0);
        assert!(controls.filter_word(Deck::A) & SWAP_GLIDE_BIT == 0);
    }

    #[test]
    fn a_swap_glides_for_150_ms_and_a_later_command_takes_over_half_way() {
        let controls = MixerControls::new();
        controls.set_filter(Deck::A, -0.8);
        controls.set_filter(Deck::B, 0.6);
        let mut strips = DECKS.map(|deck| {
            let (voice, _) = new_voice(Arc::new(TempoParams::new()), 48_000, 2, STRETCH_PRESET);
            Strip::new(voice, grid_handover(None).1, 48_000, controls.filter_word(deck))
        });
        let mut knobs_after = |controls: &MixerControls, ms: usize| {
            for (strip, deck) in strips.iter_mut().zip(DECKS) {
                strip.take_filter_command(controls.filter_word(deck));
                strip.filter.process(&mut vec![0.1; ms * 48 * 2], 2);
            }
            [0, 1].map(|i| (strips[i].filter.knob() * 1e4).round() / 1e4)
        };
        assert_eq!(knobs_after(&controls, 1), [-0.8, 0.6]);
        controls.swap_filters();
        assert_eq!(knobs_after(&controls, 75), [-0.1, -0.1]);
        controls.swap_filters();
        assert_eq!(knobs_after(&controls, 75), [-0.45, 0.25]);
        controls.set_filter(Deck::A, 0.3);
        assert_eq!(knobs_after(&controls, 10), [-0.075, 0.2967]);
        assert_eq!(knobs_after(&controls, 65), [0.3, 0.6]);
    }

    #[test]
    fn a_snapshot_is_never_torn() {
        let snapshot = Arc::new(Snapshot::<4>::new());
        let writer = {
            let snapshot = snapshot.clone();
            std::thread::spawn(move || {
                for n in 1..=200_000u64 {
                    snapshot.write([n; 4]);
                }
            })
        };
        let mut last = 0;
        while last < 200_000 {
            let words = snapshot.read();
            assert!(words.iter().all(|w| *w == words[0]) && words[0] >= last, "{words:?} after {last}");
            last = words[0];
        }
        writer.join().unwrap();
    }
}
