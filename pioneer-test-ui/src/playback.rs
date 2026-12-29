//! Desktop audio preview playback (CoreAudio HAL via cpal on macOS).
//!
//! Architecture: symphonia decodes on a worker thread and pushes whole frames into a `ringbuf`
//! producer; the output callback only pops from the consumer, so it takes no locks, makes no
//! syscalls and never allocates. Control threads and the callback talk through generation
//! counters:
//!
//! - `decode_generation` identifies the current decode job. It is bumped under the producer
//!   lock, so a superseded decode thread can never push another sample after the bump.
//! - `stream_generation` is bumped after that; the callback flushes the ring when it sees a new
//!   value and echoes it in `ack_generation`. A decode thread waits for that echo before its
//!   first push, so nothing it pushes can be flushed and no stale sample survives a seek.
//!
//! Two decks play through one callback, see [`crate::mixer`]. Each deck has its own ring, pipe and
//! decode jobs; [`RenderState`] is one deck's voice in the callback.
//!
//! Output is behind [`OutputBackend`] and events behind [`PlaybackEvents`], so the engine runs
//! without a device or a Tauri app in tests.

use std::any::Any;
use std::fs::File;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{
    BufferSize, SampleFormat, SampleRate, StreamConfig, SupportedBufferSize, SupportedStreamConfig,
};
use ringbuf::{
    traits::{Consumer, Observer, Producer, Split},
    HeapCons, HeapProd, HeapRb,
};
use serde::Serialize;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::command_error::{CommandError, ErrorKind};
use tauri::{AppHandle, Emitter};

use crate::deck_api::{Align, Deck, DeckTick, DeckTicks, GridBeat, PauseResult, SyncState};
use crate::mixer::{
    grid_handover, GridSender, Heard, Mixer, MixerControls, MixerOutputs, Positions, Snapshot, StreamStart, DECKS,
};
use crate::sync::{base_ratio, follower_ratio, GridTable, Multiple, StartRule};
use crate::tempo::{Drive, TempoEngine, TempoParams, TempoTarget, WarmUp, CHUNK_FRAMES, MAX_DEVICE_CHANNELS};
use fourfour_stretch::Preset;

pub const DEFAULT_SAMPLE_RATE: u32 = 48_000;
pub const DEFAULT_BUFFER_FRAMES: u32 = 128;
const RING_HEADROOM_SECONDS: usize = 2;
const UNOPENED_RING_SAMPLES: usize = 1;
/// Length of the raised-cosine fades around a stream switch (play/seek/stop) and a dropout, ~5 ms
/// at 48 kHz. A switch first fades the old audio out over this many frames and only then flushes
/// it, so a jump never cuts a waveform mid-swing; the new audio fades in from the last sample
/// played. The fade-in starts when the new audio arrives, not at the switch: a slow decoder must
/// not use it up while the ring is empty.
const DECLICK_FRAMES: usize = 256;
const SILENT_LEVEL: f32 = 1e-4;
/// Per-frame decay applied to the last sample while the ring is empty (underrun), so running dry
/// fades to silence in about 2 ms instead of cutting off.
const UNDERRUN_DECAY: f32 = 0.98;
/// By then the smoothing in [`TempoEngine`] has reached any new tempo and key exactly.
const TEMPO_SETTLE_SECONDS: f64 = 1.0;
/// Max channels tracked for the declick crossfade seam.
const MAX_CH: usize = 8;
const TICK_INTERVAL: Duration = Duration::from_millis(50);
/// How often a decoder whose ring is full looks for room again. The ring holds at least `RING_HEADROOM_SECONDS` of audio
/// (half a second of playing at the fastest tempo), so the callback cannot run dry in between.
const RING_FULL_POLL: Duration = Duration::from_millis(50);
/// An aligned start is planned this far ahead of the running deck: what a decoder usually takes to
/// deliver, and the time the stretcher needs to warm up. Too long only costs time, too short is made up
/// for in the callback, so these are the short end.
const START_LEAD_MS: f64 = 10.0;
const WARM_UP_LEAD_MS: f64 = 40.0;
/// Decoded in front of an aligned start for the stretcher to warm up on, in output time.
const LEAD_IN_MS: f64 = 100.0;
const MIN_LEAD_IN_CHUNKS: f64 = 12.0;
const MAX_CONSECUTIVE_RESETS: u32 = 8;
pub(crate) const STRETCH_PRESET: Preset = Preset::REALTIME;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct PlaybackAudioConfig {
    pub sample_rate: u32,
    pub buffer_frames: u32,
}

impl Default for PlaybackAudioConfig {
    fn default() -> Self {
        Self {
            sample_rate: DEFAULT_SAMPLE_RATE,
            buffer_frames: DEFAULT_BUFFER_FRAMES,
        }
    }
}

#[derive(Clone, Serialize)]
pub struct PlaybackTick {
    pub position_ms: u64,
    pub duration_ms: u64,
    pub playing: bool,
    /// Stereo master peaks 0..1 (VU ballistics applied before emit).
    pub level_left: f32,
    pub level_right: f32,
    /// Tempo ratio the callback is playing now (1.0 = the track's own tempo).
    pub tempo_ratio: f32,
    /// Both decks; the fields above are deck A and the master bus.
    pub decks: DeckTicks,
    pub master: Deck,
}

#[derive(Clone, Debug, Serialize)]
pub struct PlaybackError {
    pub kind: ErrorKind,
    pub message: String,
    pub path: Option<String>,
    /// The deck whose track failed; `None` for a device error.
    pub deck: Option<Deck>,
}

#[derive(Clone, Serialize)]
pub struct AudioOutputDevice {
    pub name: String,
    pub is_default: bool,
}

pub trait PlaybackEvents: Send + Sync + 'static {
    fn tick(&self, tick: PlaybackTick);
    fn error(&self, error: PlaybackError);
}

impl PlaybackEvents for AppHandle {
    fn tick(&self, tick: PlaybackTick) {
        let _ = self.emit("playback-tick", tick);
    }

    fn error(&self, error: PlaybackError) {
        let _ = self.emit("playback-error", error);
    }
}

pub type RenderFn = Box<dyn FnMut(&mut [f32], u16) + Send + 'static>;
/// Builds the callback once the backend knows the rate and channel count the device opened with.
pub type MakeRender<'a> = &'a mut dyn FnMut(u32, u16) -> RenderFn;
pub type OutputErrorFn = Box<dyn Fn(String) + Send + Sync + 'static>;

pub struct OutputRequest {
    pub device_name: Option<String>,
    pub sample_rate: u32,
    pub buffer_frames: u32,
}

pub struct OpenedOutput {
    pub channels: u16,
    pub sample_rate: u32,
    /// Dropping this closes the output stream.
    pub stream: Box<dyn Any + Send>,
}

pub trait OutputBackend: Send + Sync + 'static {
    fn list_devices(&self) -> Result<Vec<AudioOutputDevice>, String>;
    /// `make_render` is called once with the device's actual sample rate and channel count; the
    /// callback it returns runs on the device's real-time thread with an interleaved f32 buffer
    /// and the channel count. `on_error` reports device failures (unplugged, format change).
    fn open(
        &self,
        request: &OutputRequest,
        make_render: MakeRender<'_>,
        on_error: OutputErrorFn,
    ) -> Result<OpenedOutput, String>;
}

struct EventHub {
    events: Mutex<Option<Arc<dyn PlaybackEvents>>>,
}

impl EventHub {
    fn set(&self, events: Arc<dyn PlaybackEvents>) {
        *lock_ignoring_poison(&self.events) = Some(events);
    }

    fn current(&self) -> Option<Arc<dyn PlaybackEvents>> {
        lock_ignoring_poison(&self.events).clone()
    }

    fn tick(&self, tick: PlaybackTick) {
        if let Some(events) = self.current() {
            events.tick(tick);
        }
    }

    fn error(&self, error: CommandError, deck: Option<Deck>) {
        crate::app_log::error(&format!("playback error: {}", error.message));
        if let Some(events) = self.current() {
            events.error(PlaybackError { kind: error.kind, message: error.message, path: error.path, deck });
        }
    }
}

fn lock_ignoring_poison<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

struct ThreadGuard(Arc<AtomicUsize>);

impl ThreadGuard {
    fn new(counter: &Arc<AtomicUsize>) -> Self {
        counter.fetch_add(1, Ordering::SeqCst);
        Self(counter.clone())
    }
}

impl Drop for ThreadGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Clone)]
pub(crate) struct SamplePipe {
    producer: Arc<Mutex<HeapProd<f32>>>,
    /// Bumped on each play/seek/stop so the callback flushes stale samples.
    stream_generation: Arc<AtomicU64>,
    /// Echo of `stream_generation` written by the callback after it flushed the ring.
    ack_generation: Arc<AtomicU64>,
    decode_generation: Arc<AtomicU64>,
    /// Decode generation whose decode job pushed its last sample (finished or failed).
    ended_generation: Arc<AtomicU64>,
    /// Decode generation for which the callback saw the ring run dry after `ended_generation`.
    drained_generation: Arc<AtomicU64>,
    /// Frames the callback consumed since it last flushed. Reset by the callback; read together
    /// with `ack_generation` so a tick never combines a new start position with an old count.
    frames_played: Arc<AtomicU64>,
    /// [`StreamStart`] of the newest stream.
    stream_start: Arc<Snapshot<{ StreamStart::WORDS }>>,
    /// Audible chunks that came out of the stretcher.
    #[cfg(test)]
    stretched_chunks: Arc<AtomicUsize>,
}

fn new_sample_pipe(capacity_samples: usize) -> (SamplePipe, HeapCons<f32>) {
    let rb = HeapRb::<f32>::new(capacity_samples);
    let (prod, cons) = rb.split();
    let pipe = SamplePipe {
        producer: Arc::new(Mutex::new(prod)),
        stream_generation: Arc::new(AtomicU64::new(0)),
        ack_generation: Arc::new(AtomicU64::new(0)),
        decode_generation: Arc::new(AtomicU64::new(0)),
        ended_generation: Arc::new(AtomicU64::new(0)),
        drained_generation: Arc::new(AtomicU64::new(0)),
        frames_played: Arc::new(AtomicU64::new(0)),
        stream_start: Arc::new(Snapshot::new()),
        #[cfg(test)]
        stretched_chunks: Arc::new(AtomicUsize::new(0)),
    };
    (pipe, cons)
}

impl SamplePipe {
    /// Invalidate the current decode job and flush the ring. Taking the producer lock makes the
    /// bump atomic with respect to a decode thread's push, so after this returns the old thread
    /// cannot add anything.
    fn supersede(&self) -> u64 {
        let generation = {
            let _producer = lock_ignoring_poison(&self.producer);
            self.decode_generation.fetch_add(1, Ordering::SeqCst) + 1
        };
        self.stream_generation.fetch_add(1, Ordering::SeqCst);
        generation
    }
}

/// One deck's voice: everything of it the output callback owns. No locks, no allocation.
///
/// A callback runs `begin_callback`, then `render_blocks` for each piece of the buffer (or `rest`
/// while the voice is idle), then `finish_callback`.
pub(crate) struct RenderState {
    cons: HeapCons<f32>,
    pipe: SamplePipe,
    tempo: Arc<TempoParams>,
    engine: TempoEngine,
    chunk: Vec<f32>,
    /// Read once per callback.
    decode_generation: u64,
    ended: bool,
    target: TempoTarget,
    /// [`TempoParams::ratio_seen`] as of `target`.
    own_ratio_seen: u64,
    drive: Option<Drive>,
    callback_generation: u64,
    declick_remaining: usize,
    fade_out_remaining: usize,
    switch_due: bool,
    starved: bool,
    seam: [f32; MAX_CH],
    last_sample: [f32; MAX_CH],
    /// The track is over and only silence is left of it.
    spent: bool,
    /// Tempo target the resting voice has been moving to, and frames left until it is there.
    resting_target: Option<TempoTarget>,
    settle_frames: usize,
    settle_after_change: usize,
}

impl RenderState {
    fn new(
        cons: HeapCons<f32>,
        pipe: SamplePipe,
        tempo: Arc<TempoParams>,
        engine: TempoEngine,
        sample_rate: u32,
    ) -> Self {
        Self {
            cons,
            pipe,
            decode_generation: 0,
            ended: false,
            target: tempo.target(),
            own_ratio_seen: tempo.ratio_seen(),
            drive: None,
            tempo,
            engine,
            chunk: vec![0.0; CHUNK_FRAMES * MAX_DEVICE_CHANNELS],
            callback_generation: 0,
            declick_remaining: 0,
            fade_out_remaining: 0,
            switch_due: false,
            starved: true,
            seam: [0.0; MAX_CH],
            last_sample: [0.0; MAX_CH],
            spent: false,
            resting_target: None,
            settle_frames: 0,
            settle_after_change: (sample_rate as f64 * TEMPO_SETTLE_SECONDS) as usize,
        }
    }

    pub(crate) fn stream_generation(&self) -> u64 {
        self.callback_generation
    }

    /// Source frames of the current stream played or skipped so far.
    pub(crate) fn heard_frames(&self) -> f64 {
        self.engine.heard_frames_f64()
    }

    /// `None` while a command is writing it; ask again in the next chunk.
    pub(crate) fn stream_start(&self) -> Option<[u64; StreamStart::WORDS]> {
        self.pipe.stream_start.try_read()
    }

    pub(crate) fn refresh_target(&mut self) {
        self.own_ratio_seen = self.tempo.ratio_seen();
        self.target = self.tempo.target();
    }

    /// Makes `ratio` the deck's own tempo, unless a command has set another one meanwhile.
    pub(crate) fn replace_own_ratio(&self, ratio: f64) {
        self.tempo.replace_ratio(self.own_ratio_seen, ratio);
    }

    /// The tempo from the sync controller, in place of the deck's own.
    pub(crate) fn set_drive(&mut self, drive: Option<Drive>) {
        self.drive = drive;
        self.engine.set_drive(drive);
    }

    pub(crate) fn rate(&self) -> f64 {
        self.engine.rate()
    }

    /// The rate this deck starts at, once any glide is over.
    pub(crate) fn settled_rate(&self) -> f64 {
        self.drive.map_or(self.target.ratio, |drive| drive.base)
    }

    pub(crate) fn has_plain_key_lock(&self) -> bool {
        self.target.key_lock && self.target.semitones == 0.0 && self.engine.semitones() == 0.0
    }

    pub(crate) fn is_sounding(&self) -> bool {
        !self.starved
    }

    pub(crate) fn has_ended(&self) -> bool {
        self.pipe.ended_generation.load(Ordering::Acquire) == self.decode_generation
    }

    // The next ones prepare a stream that has not started to sound.

    pub(crate) fn available_frames(&self, ch: usize) -> usize {
        self.cons.occupied_len() / ch
    }

    pub(crate) fn settle(&mut self) {
        self.engine.settle(self.target);
    }

    pub(crate) fn skip_frames(&mut self, frames: usize, ch: usize) {
        self.engine.skip(self.cons.as_slices(), ch, frames);
        self.cons.skip(frames * ch);
    }

    pub(crate) fn warm_up(&self, chunk: usize) -> WarmUp {
        self.engine.warm_up(self.target.key_lock, chunk)
    }

    pub(crate) fn wants_warm_up(&self) -> bool {
        self.engine.wants_stretch(self.target.key_lock) && !self.engine.is_stretching()
    }

    /// Plays `frames` (at most `CHUNK_FRAMES`) to nobody.
    pub(crate) fn play_muted(&mut self, frames: usize, ch: usize) {
        let ended = self.has_ended();
        let scratch = &mut self.chunk[..frames * ch];
        let result = self.engine.process_muted(self.cons.as_slices(), ch, ended, self.target, scratch);
        self.cons.skip(result.popped_frames * ch);
    }

    /// Forgets the warm-up; the position stays.
    pub(crate) fn cool_down(&mut self) {
        self.engine.cool_down();
    }

    /// The decoder is done and everything it decoded has been played.
    pub(crate) fn has_run_out(&self) -> bool {
        self.has_ended() && self.cons.is_empty()
    }

    /// Nothing sounds and nothing has arrived, so rendering would only write silence. Below the
    /// smallest normal number counts as silence: the underrun decay never gets out of there.
    pub(crate) fn is_idle(&self) -> bool {
        (self.starved || self.spent)
            && self.cons.is_empty()
            && self.declick_remaining == 0
            && self.fade_out_remaining == 0
            && !self.switch_due
            && self.last_sample.iter().all(|v| v.abs() < f32::MIN_POSITIVE)
    }

    /// Stands in for `render_blocks` while the voice is idle. Only a tempo or key set meanwhile
    /// costs something: it is followed here, so the next track starts at it instead of gliding.
    /// A deck that follows the other one is always there already.
    pub(crate) fn rest(&mut self, frames: usize) {
        if self.drive.is_some() {
            self.settle();
            self.resting_target = None;
            return;
        }
        if self.resting_target != Some(self.target) {
            self.resting_target = Some(self.target);
            self.settle_frames = self.settle_after_change;
        }
        let mut left = frames.min(self.settle_frames);
        self.settle_frames -= left;
        while left > 0 {
            let n = left.min(CHUNK_FRAMES);
            self.engine.process_chunk((&[], &[]), 1, false, self.target, &mut self.chunk[..n]);
            left -= n;
        }
    }

    fn is_silent(&self) -> bool {
        self.starved
            && self.declick_remaining == 0
            && self.last_sample.iter().all(|v| v.abs() < SILENT_LEVEL)
    }

    fn switch_stream(&mut self) {
        let stream_gen = self.pipe.stream_generation.load(Ordering::Acquire);
        self.cons.clear();
        self.engine.flush();
        self.pipe.frames_played.store(0, Ordering::Relaxed);
        self.callback_generation = stream_gen;
        self.declick_remaining = 0;
        self.fade_out_remaining = 0;
        self.switch_due = false;
        self.starved = true;
        self.spent = false;
        self.pipe.ack_generation.store(stream_gen, Ordering::Release);
    }

    pub(crate) fn begin_callback(&mut self) {
        let stream_gen = self.pipe.stream_generation.load(Ordering::Acquire);
        if stream_gen != self.callback_generation && self.fade_out_remaining == 0 {
            if self.is_silent() {
                self.switch_stream();
            } else {
                self.fade_out_remaining = DECLICK_FRAMES;
            }
        }
        self.decode_generation = self.pipe.decode_generation.load(Ordering::Acquire);
        self.ended = self.has_ended();
        self.refresh_target();
    }

    /// Renders whole frames of `ch` interleaved channels, at most `MAX_DEVICE_CHANNELS`.
    pub(crate) fn render_blocks(&mut self, data: &mut [f32], ch: usize) {
        self.resting_target = None;
        let ramp = DECLICK_FRAMES as f32;
        let (ended, target) = (self.ended, self.target);
        let chunk_frames = CHUNK_FRAMES.min(CHUNK_FRAMES * MAX_DEVICE_CHANNELS / ch);

        for block in data.chunks_mut(chunk_frames * ch) {
            if self.switch_due {
                block.fill(0.0);
                continue;
            }
            let frames = block.len() / ch;
            let result = self.engine.process_chunk(
                self.cons.as_slices(),
                ch,
                ended,
                target,
                &mut self.chunk[..frames * ch],
            );
            self.cons.skip(result.popped_frames * ch);
            #[cfg(test)]
            if self.engine.is_stretching() {
                self.pipe.stretched_chunks.fetch_add(1, Ordering::Relaxed);
            }

            for (index, frame) in block.chunks_mut(ch).enumerate() {
                if self.switch_due {
                    frame.fill(0.0);
                    continue;
                }
                let has_data = index < result.valid_frames;
                if has_data && self.starved {
                    self.starved = false;
                    self.seam = self.last_sample;
                    self.declick_remaining = DECLICK_FRAMES;
                }
                let (mix_old, mix_new) = if self.declick_remaining > 0 {
                    let t = raised_cosine(1.0 - (self.declick_remaining as f32 / ramp));
                    (1.0 - t, t)
                } else {
                    (0.0, 1.0)
                };
                let fade_out = if self.fade_out_remaining > 0 {
                    raised_cosine((self.fade_out_remaining - 1) as f32 / ramp)
                } else {
                    1.0
                };
                for (c, slot) in frame.iter_mut().enumerate() {
                    let seam_v = if c < MAX_CH { self.seam[c] } else { 0.0 };
                    let out = if has_data {
                        self.chunk[index * ch + c] * mix_new + seam_v * mix_old
                    } else if self.declick_remaining > 0 {
                        seam_v * mix_old
                    } else {
                        self.starved = true;
                        if c < MAX_CH {
                            self.last_sample[c] * UNDERRUN_DECAY
                        } else {
                            0.0
                        }
                    };
                    let out = out * fade_out;
                    *slot = out;
                    if c < MAX_CH {
                        self.last_sample[c] = out;
                    }
                }
                if self.declick_remaining > 0 {
                    self.declick_remaining -= 1;
                }
                if self.fade_out_remaining > 0 {
                    self.fade_out_remaining -= 1;
                    self.switch_due = self.fade_out_remaining == 0;
                }
            }
        }
        if ended && !data.is_empty() && self.cons.is_empty() {
            self.spent = data.iter().all(|v| v.abs() < f32::MIN_POSITIVE);
        }
    }

    pub(crate) fn finish_callback(&mut self) {
        if self.switch_due {
            self.switch_stream();
        }
        self.pipe
            .frames_played
            .store(self.engine.heard_frames(), Ordering::Relaxed);
        self.tempo.publish_live_ratio(self.engine.rate());
        if self.has_run_out() {
            self.pipe
                .drained_generation
                .store(self.decode_generation, Ordering::Release);
        }
    }
}

fn raised_cosine(t: f32) -> f32 {
    0.5 - 0.5 * (std::f32::consts::PI * t.clamp(0.0, 1.0)).cos()
}

pub(crate) fn new_voice(
    tempo: Arc<TempoParams>,
    sample_rate: u32,
    channels: u16,
    preset: Preset,
) -> (RenderState, SamplePipe) {
    let engine = TempoEngine::new(sample_rate, preset);
    let frames = engine.max_feed_ahead_frames() + sample_rate as usize * RING_HEADROOM_SECONDS;
    let (pipe, cons) = new_sample_pipe(frames * channels.max(1) as usize);
    let state = RenderState::new(cons, pipe.clone(), tempo, engine, sample_rate);
    (state, pipe)
}

/// One voice as a whole callback, without a mixer.
#[cfg(test)]
impl RenderState {
    fn render(&mut self, data: &mut [f32], channels: u16) {
        self.begin_callback();
        self.render_blocks(data, channels as usize);
        self.finish_callback();
    }
}

#[cfg(test)]
fn render_pipeline(
    _level_left: Arc<AtomicU32>,
    _level_right: Arc<AtomicU32>,
    tempo: Arc<TempoParams>,
    sample_rate: u32,
    channels: u16,
    preset: Preset,
) -> (RenderState, SamplePipe) {
    new_voice(tempo, sample_rate, channels, preset)
}

struct OutputInfo {
    channels: u16,
    sample_rate: u32,
    epoch: u64,
}

/// Everything the commands know about one deck.
struct DeckState {
    /// Raised by every transport command, under the engine lock and together with the state it
    /// describes; the ticker reads both under the same lock.
    seq: u64,
    path: Option<String>,
    duration_ms: u64,
    /// Where the deck rests. While `stream` is set the deck is wherever that stream has got to.
    position_ms: f64,
    stream: Option<StreamStart>,
    pipe: SamplePipe,
    tempo: Arc<TempoParams>,
    /// The callback has the same grid, or has it on the way.
    grid: Option<Arc<GridTable>>,
    grids: GridSender,
    /// Stands in for a slow disk: the decoder holds its first audio back this long.
    #[cfg(test)]
    decode_delay: Duration,
}

impl DeckState {
    fn new() -> Self {
        let (pipe, _cons) = new_sample_pipe(UNOPENED_RING_SAMPLES);
        Self {
            seq: 0,
            path: None,
            duration_ms: 0,
            position_ms: 0.0,
            stream: None,
            pipe,
            tempo: Arc::new(TempoParams::new()),
            grid: None,
            grids: grid_handover(None).0,
            #[cfg(test)]
            decode_delay: Duration::ZERO,
        }
    }

    fn raise_seq(&mut self) -> u64 {
        self.seq += 1;
        self.seq
    }

    fn set_grid(&mut self, grid: Option<Arc<GridTable>>, stream_generation: u64) {
        self.grid = grid.clone();
        self.grids.send(grid, stream_generation);
    }

    /// `position_ms` inside the track; not a number counts as the start.
    fn clamp_position(&self, position_ms: f64) -> f64 {
        let position_ms = position_ms.max(0.0);
        if self.duration_ms > 0 { position_ms.min(self.duration_ms as f64) } else { position_ms }
    }

    fn position_now(&self, heard: Heard, sample_rate: u32) -> f64 {
        let Some(stream) = self.stream else { return self.position_ms };
        // Until the callback has switched to this stream its count belongs to the last one.
        let frames = if heard.generation == stream.generation { heard.frames } else { stream.lead_in_frames as f64 };
        self.clamp_position(stream.position_ms(frames, sample_rate))
    }

    /// The callback reported this after it had taken in the last command on the deck.
    fn is_current(&self, heard: Heard) -> bool {
        heard.grid_revision == self.grids.revision() && self.stream.is_none_or(|s| s.generation == heard.generation)
    }
}

/// What a deck is started with.
struct Start {
    path: String,
    position_ms: f64,
    duration_ms: u64,
    align: Align,
    grid: GridChange,
    /// Back to the track's own tempo and key.
    fresh: bool,
}

enum GridChange {
    Keep,
    Replace(Option<Arc<GridTable>>),
}

struct Inner {
    config: PlaybackAudioConfig,
    device_name: Option<String>,
    output: Option<OutputInfo>,
    output_epoch: Arc<AtomicU64>,
    stream: Option<Box<dyn Any + Send>>,
    decks: [DeckState; 2],
    mixer: Arc<MixerControls>,
    /// Written by the callback of the open output.
    positions: Arc<Positions>,
    level_left: Arc<AtomicU32>,
    level_right: Arc<AtomicU32>,
    ticker_running: bool,
}

impl Inner {
    fn deck(&self, deck: Deck) -> &DeckState {
        &self.decks[deck.index()]
    }

    fn deck_mut(&mut self, deck: Deck) -> &mut DeckState {
        &mut self.decks[deck.index()]
    }

    fn sample_rate(&self) -> u32 {
        self.output.as_ref().map_or(1, |o| o.sample_rate)
    }

    fn position_now(&self, deck: Deck) -> f64 {
        self.deck(deck).position_now(self.positions.read()[deck.index()], self.sample_rate())
    }

    /// Stops a deck where it is heard now; it stays loaded.
    fn halt(&mut self, deck: Deck) {
        self.mixer.clear_playing(deck);
        let position_ms = self.position_now(deck);
        let state = self.deck_mut(deck);
        state.position_ms = position_ms;
        state.stream = None;
        state.pipe.supersede();
    }

    fn unload(&mut self, deck: Deck) {
        self.halt(deck);
        let state = self.deck_mut(deck);
        state.path = None;
        state.duration_ms = 0;
        state.position_ms = 0.0;
        if !DECKS.into_iter().any(|d| self.mixer.is_playing(d)) {
            self.silence_meters();
        }
    }

    fn silence_meters(&self) {
        store_f32(&self.level_left, 0.0);
        store_f32(&self.level_right, 0.0);
    }

    fn sync_state(&self, deck: Deck) -> SyncState {
        if self.mixer.master() == deck || !self.mixer.sync_on(deck) {
            SyncState::Off
        } else if DECKS.into_iter().all(|d| self.deck(d).grid.is_some()) {
            SyncState::Locked
        } else {
            SyncState::Free
        }
    }

    /// Ratio the deck plays at without the phase correction, or is gliding to after a tempo change.
    /// Half or double time is the callback's choice, except while it has yet to hear of a command
    /// and for a deck that rests, which may have been moved.
    fn base_ratio(&self, deck: Deck, heard: [Heard; 2]) -> f64 {
        let own = self.deck(deck).tempo.target().ratio;
        if self.sync_state(deck) != SyncState::Locked {
            return own;
        }
        let reported = heard[deck.index()].synced_ratio;
        let started = self.deck(deck).stream.is_some();
        let is_current = DECKS.into_iter().all(|d| self.deck(d).is_current(heard[d.index()]));
        let in_use = Some(reported).filter(|ratio| started && *ratio != 0.0 && is_current);
        let at = |d: Deck| self.deck(d).position_now(heard[d.index()], self.sample_rate());
        self.ratio_to_follow(deck, at(deck), at(deck.other()), in_use).unwrap_or(own)
    }

    /// [`Self::base_ratio`] worked out from the grids at these positions. With the ratio `in_use`,
    /// half or double time stays as it is there.
    fn ratio_to_follow(
        &self,
        deck: Deck,
        position_ms: f64,
        master_position_ms: f64,
        in_use: Option<f64>,
    ) -> Option<f64> {
        let master = self.deck(deck.other());
        let master_bpm = master.grid.as_ref()?.local_bpm(master_position_ms);
        let bpm = self.deck(deck).grid.as_ref()?.local_bpm(position_ms);
        let master_ratio = master.tempo.target().ratio;
        let same_time = master_bpm * master_ratio / bpm;
        let multiple = Multiple::nearest(in_use.map_or(same_time, |ratio| same_time / ratio));
        Some(base_ratio(follower_ratio(master_bpm, master_ratio, bpm, multiple)))
    }

    /// A deck that stops following plays on at the tempo it follows at. To be called before the
    /// change, so the callback finds the tempo in place once it sees that.
    fn keep_synced_tempo(&self, deck: Deck) {
        if self.sync_state(deck) == SyncState::Locked {
            self.deck(deck).tempo.set_ratio(self.base_ratio(deck, self.positions.read()));
        }
    }

    /// Where a stream has to begin so that the deck starts at `position_ms`, or at the aligned
    /// place next to it while the other deck plays.
    fn plan_stream(&self, deck: Deck, position_ms: f64, align: Align, generation: u64) -> StreamStart {
        let state = self.deck(deck);
        let plain = StreamStart {
            generation,
            start_ms: position_ms,
            duration_ms: state.duration_ms,
            align: Align::None,
            first_beat: 0.0,
            lead_in_frames: 0,
            fresh: false,
            grid_revision: state.grids.revision(),
        };
        let other = self.deck(deck.other());
        let (Some(grid), Some(running)) = (&state.grid, &other.grid) else { return plain };
        if align == Align::None || !self.mixer.is_playing(deck.other()) {
            return plain;
        }
        let running_now = self.position_now(deck.other());
        let running_ratio = other.tempo.live_ratio();
        let TempoTarget { ratio: own, semitones, key_lock } = state.tempo.target();
        let ratio = match self.sync_state(deck) {
            SyncState::Locked => self.ratio_to_follow(deck, position_ms, running_now, None).unwrap_or(own),
            SyncState::Off | SyncState::Free => own,
        };
        let warms_up = semitones != 0.0 || key_lock && ratio != 1.0;
        let lead_ms = START_LEAD_MS + if warms_up { WARM_UP_LEAD_MS } else { 0.0 };
        let running_then = running_now + lead_ms * running_ratio;
        let speed = grid.local_bpm(position_ms) * ratio;
        let rule = StartRule {
            align,
            first_beat: grid.beat_coord(position_ms).round(),
            multiple: Multiple::nearest(running.local_bpm(running_then) * running_ratio / speed),
        };
        let start_ms = rule.start_ms(grid, position_ms, running, running_then);

        let sample_rate = self.sample_rate() as f64;
        let lead_in = (LEAD_IN_MS * sample_rate / 1000.0).max(MIN_LEAD_IN_CHUNKS * CHUNK_FRAMES as f64) * ratio;
        let first_frame = (start_ms * sample_rate / 1000.0).floor() - lead_in.ceil();
        StreamStart {
            start_ms: first_frame * 1000.0 / sample_rate,
            align,
            first_beat: rule.first_beat,
            lead_in_frames: lead_in.ceil() as u64,
            ..plain
        }
    }

    /// Where a deck that waits for its aligned start is shown: in step with the running deck, so that it reaches the
    /// place it waits at when it starts to sound. A place that stands still until then would leave the wave, which
    /// scrolls on by itself, ahead of the audio. `None` for a deck that waits for nothing.
    fn run_in_position(&self, deck: Deck, heard: [Heard; 2]) -> Option<f64> {
        let (state, other) = (self.deck(deck), self.deck(deck.other()));
        let (own_heard, other_heard) = (heard[deck.index()], heard[deck.other().index()]);
        let stream = state.stream.filter(|s| s.align != Align::None)?;
        let has_started = own_heard.generation == stream.generation && !own_heard.waiting;
        let other_runs = self.mixer.is_playing(deck.other())
            && !other_heard.waiting
            && other.stream.is_some_and(|s| s.generation == other_heard.generation);
        if has_started || !other_runs {
            return None;
        }
        let (grid, running) = (state.grid.as_ref()?, other.grid.as_ref()?);
        let waits_at = state.position_now(own_heard, self.sample_rate());
        let running_ms = other.position_now(other_heard, self.sample_rate());
        let speed = grid.local_bpm(waits_at) * self.base_ratio(deck, heard);
        let running_speed = running.local_bpm(running_ms) * other.tempo.live_ratio();
        let rule = StartRule {
            align: stream.align,
            first_beat: stream.first_beat,
            multiple: Multiple::nearest(running_speed / speed),
        };
        let beat = grid.beat_coord(waits_at);
        let to_go = rule.beats_to_go(beat, running, running_ms, rule.longest_wait(speed / 60.0));
        Some(state.clamp_position(grid.time_at(beat + to_go)))
    }

    fn deck_tick(&self, deck: Deck, playing: bool, heard: [Heard; 2]) -> DeckTick {
        let state = self.deck(deck);
        let unloaded = DeckTick::unloaded(state.seq, self.sync_state(deck));
        if state.path.is_none() {
            return unloaded;
        }
        let phase_error_ms = if unloaded.sync == SyncState::Locked { heard[deck.index()].phase_error_ms } else { 0.0 };
        DeckTick {
            loaded: true,
            position_ms: self
                .run_in_position(deck, heard)
                .filter(|_| playing)
                .unwrap_or_else(|| state.position_now(heard[deck.index()], self.sample_rate())),
            duration_ms: state.duration_ms,
            playing,
            tempo_ratio: state.tempo.live_ratio() as f32,
            base_ratio: self.base_ratio(deck, heard) as f32,
            phase_error_ms: phase_error_ms as f32,
            ..unloaded
        }
    }
}

pub struct PlaybackEngine {
    backend: Arc<dyn OutputBackend>,
    inner: Arc<Mutex<Inner>>,
    hub: Arc<EventHub>,
    device_lost: Arc<AtomicBool>,
    live_threads: Arc<AtomicUsize>,
}

impl PlaybackEngine {
    /// Never fails for a missing device: the engine opens the output lazily on the first play,
    /// so commands keep returning errors instead of an unmanaged-state panic.
    pub fn new() -> Result<Self, String> {
        Ok(Self::with_backend(Arc::new(CpalBackend)))
    }

    pub fn with_backend(backend: Arc<dyn OutputBackend>) -> Self {
        let engine = Self {
            backend,
            inner: Arc::new(Mutex::new(Inner {
                config: PlaybackAudioConfig::default(),
                device_name: None,
                output: None,
                output_epoch: Arc::new(AtomicU64::new(0)),
                stream: None,
                decks: [DeckState::new(), DeckState::new()],
                mixer: Arc::new(MixerControls::new()),
                positions: Arc::new(Positions::new()),
                level_left: Arc::new(AtomicU32::new(0)),
                level_right: Arc::new(AtomicU32::new(0)),
                ticker_running: false,
            })),
            hub: Arc::new(EventHub {
                events: Mutex::new(None),
            }),
            device_lost: Arc::new(AtomicBool::new(false)),
            live_threads: Arc::new(AtomicUsize::new(0)),
        };
        {
            let mut inner = engine.lock();
            if let Err(e) = engine.open_output(&mut inner) {
                crate::app_log::warn(&format!("audio output unavailable at startup, will retry on play: {e}"));
            }
        }
        engine
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        lock_ignoring_poison(&self.inner)
    }

    pub fn live_thread_count(&self) -> usize {
        self.live_threads.load(Ordering::SeqCst)
    }

    pub fn list_output_devices(&self) -> Result<Vec<AudioOutputDevice>, String> {
        self.backend.list_devices()
    }

    pub fn output_device_name(&self) -> Result<Option<String>, String> {
        Ok(self.lock().device_name.clone())
    }

    pub fn set_output_device(&self, name: Option<String>) -> Result<(), CommandError> {
        let mut inner = self.lock();
        self.halt_both(&mut inner);
        inner.device_name = name;
        self.open_output(&mut inner)
    }

    pub fn configure(
        &self,
        sample_rate: u32,
        buffer_frames: u32,
    ) -> Result<PlaybackAudioConfig, CommandError> {
        let config = PlaybackAudioConfig {
            sample_rate: sample_rate.clamp(8_000, 192_000),
            buffer_frames: buffer_frames.clamp(32, 4096),
        };
        let mut inner = self.lock();
        self.halt_both(&mut inner);
        inner.config = config;
        self.open_output(&mut inner)?;
        Ok(config)
    }

    pub fn audio_config(&self) -> Result<PlaybackAudioConfig, String> {
        Ok(self.lock().config)
    }

    /// Both decks stay loaded where they are, with their grids, so they can go on after the output
    /// was opened again.
    fn halt_both(&self, inner: &mut Inner) {
        for deck in DECKS {
            inner.halt(deck);
        }
        inner.silence_meters();
    }

    /// Drops the old stream first (a device may not allow two streams), then opens a new one.
    /// On failure `output` stays `None` and the next play retries.
    fn open_output(&self, inner: &mut Inner) -> Result<(), CommandError> {
        inner.stream = None;
        inner.output = None;
        let epoch = inner.output_epoch.fetch_add(1, Ordering::SeqCst) + 1;
        let mut built = None;
        let outputs = || MixerOutputs {
            positions: Arc::new(Positions::new()),
            level_left: inner.level_left.clone(),
            level_right: inner.level_right.clone(),
        };
        let mut make_render = |sample_rate: u32, channels: u16| -> RenderFn {
            let [(voice_a, pipe_a), (voice_b, pipe_b)] =
                DECKS.map(|deck| new_voice(inner.deck(deck).tempo.clone(), sample_rate, channels, STRETCH_PRESET));
            let outputs = outputs();
            let [(send_a, take_a), (send_b, take_b)] = DECKS.map(|deck| grid_handover(inner.deck(deck).grid.clone()));
            built = Some(([(pipe_a, send_a), (pipe_b, send_b)], outputs.positions.clone()));
            let mut mixer =
                Mixer::new([voice_a, voice_b], [take_a, take_b], inner.mixer.clone(), outputs, sample_rate);
            let active_epoch = inner.output_epoch.clone();
            Box::new(move |data, channels| {
                if active_epoch.load(Ordering::SeqCst) != epoch {
                    data.fill(0.0);
                    return;
                }
                mixer.render(data, channels);
            })
        };
        let hub = self.hub.clone();
        let device_lost = self.device_lost.clone();
        let on_error: OutputErrorFn = Box::new(move |message| {
            device_lost.store(true, Ordering::SeqCst);
            hub.error(CommandError::new(ErrorKind::AudioOutputUnavailable, format!("Audio output error: {message}")), None);
        });
        let request = OutputRequest {
            device_name: inner.device_name.clone(),
            sample_rate: inner.config.sample_rate,
            buffer_frames: inner.config.buffer_frames,
        };
        let opened = self
            .backend
            .open(&request, &mut make_render, on_error)
            .map_err(|message| CommandError::new(ErrorKind::AudioOutputUnavailable, message))?;
        let (pipes, positions) = built
            .ok_or_else(|| CommandError::new(ErrorKind::AudioOutputUnavailable, "Audio backend opened without a renderer"))?;
        self.device_lost.store(false, Ordering::SeqCst);
        for (deck, (pipe, grids)) in inner.decks.iter_mut().zip(pipes) {
            deck.pipe = pipe;
            deck.grids = grids;
        }
        inner.positions = positions;
        inner.stream = Some(opened.stream);
        inner.output = Some(OutputInfo {
            channels: opened.channels,
            sample_rate: opened.sample_rate,
            epoch,
        });
        Ok(())
    }

    fn ensure_output(&self, inner: &mut Inner) -> Result<(u32, u16, u64), CommandError> {
        if inner.output.is_none() || self.device_lost.load(Ordering::SeqCst) {
            self.halt_both(inner);
            self.open_output(inner)?;
        }
        let out = inner
            .output
            .as_ref()
            .ok_or_else(|| CommandError::new(ErrorKind::AudioOutputUnavailable, "Audio output not initialized"))?;
        Ok((out.sample_rate, out.channels, out.epoch))
    }

    pub fn play(
        &self,
        events: Arc<dyn PlaybackEvents>,
        path: &str,
        position_ms: u64,
        duration_ms_hint: Option<u64>,
    ) -> Result<(), CommandError> {
        self.deck_play(Deck::A, events, path, position_ms as f64, duration_ms_hint, Align::None, None, false)
            .map(|_| ())
    }

    /// Starts or restarts a deck and returns the command's sequence number.
    #[allow(clippy::too_many_arguments)]
    pub fn deck_play(
        &self,
        deck: Deck,
        events: Arc<dyn PlaybackEvents>,
        path: &str,
        position_ms: f64,
        duration_ms_hint: Option<u64>,
        align: Align,
        grid: Option<Vec<GridBeat>>,
        fresh: bool,
    ) -> Result<u64, CommandError> {
        self.hub.set(events);
        std::fs::metadata(path).map_err(|e| open_error(path, &e))?;

        let (_, _, epoch) = {
            let mut inner = self.lock();
            self.ensure_output(&mut inner)?
        };

        let duration_ms = match duration_ms_hint.filter(|d| *d > 0) {
            Some(duration_ms) => duration_ms,
            None => probe_duration_ms(path)?,
        };

        let mut inner = self.lock();
        let still_current = inner.output.as_ref().is_some_and(|o| o.epoch == epoch);
        if !still_current {
            return Err(CommandError::other("Audio output changed while loading; try again"));
        }
        let same_track = inner.deck(deck).path.as_deref() == Some(path);
        let grid = if grid.is_some() || !same_track {
            GridChange::Replace(grid.as_deref().and_then(GridTable::new).map(Arc::new))
        } else {
            GridChange::Keep
        };
        let start = Start { path: path.to_string(), position_ms, duration_ms, align, grid, fresh };
        self.start_locked(&mut inner, deck, start)?;
        Ok(inner.deck_mut(deck).raise_seq())
    }

    /// The order matters to the callback: once it has switched to the new stream it finds the
    /// tempo, then the grid, then the words that say both are in, then audio.
    fn start_locked(&self, inner: &mut Inner, deck: Deck, start: Start) -> Result<(), CommandError> {
        let (sample_rate, channels, _) = self.ensure_output(inner)?;
        let state = inner.deck_mut(deck);
        let generation = state.pipe.supersede();
        let ack_target = state.pipe.stream_generation.load(Ordering::SeqCst);
        if start.fresh {
            state.tempo.reset();
        }
        match start.grid {
            GridChange::Replace(grid) => state.set_grid(grid, ack_target),
            GridChange::Keep => state.grids.flush(),
        }
        state.path = Some(start.path.clone());
        state.duration_ms = start.duration_ms;
        let position_ms = state.clamp_position(start.position_ms);
        let stream = StreamStart { fresh: start.fresh, ..inner.plan_stream(deck, position_ms, start.align, ack_target) };
        let state = inner.deck_mut(deck);
        state.position_ms = position_ms;
        state.stream = Some(stream);
        state.pipe.stream_start.write(stream.to_words());
        let pipe = state.pipe.clone();
        #[cfg(test)]
        let delay = state.decode_delay;
        inner.mixer.set_playing(deck, ack_target);

        spawn_decode_thread(DecodeJob {
            deck,
            path: start.path,
            start_sample: start_frame(stream.start_ms.max(0.0), sample_rate) * channels.max(1) as u64,
            silent_frames: start_frame((-stream.start_ms).max(0.0), sample_rate),
            sample_rate,
            channels,
            pipe,
            generation,
            ack_target,
            hub: self.hub.clone(),
            guard: ThreadGuard::new(&self.live_threads),
            #[cfg(test)]
            delay,
        });
        if !inner.ticker_running {
            inner.ticker_running = true;
            spawn_ticker(Ticker {
                inner: self.inner.clone(),
                hub: self.hub.clone(),
                device_lost: self.device_lost.clone(),
                guard: ThreadGuard::new(&self.live_threads),
            });
        }
        Ok(())
    }

    /// Starts the track that is on the deck again, with its grid, tempo and key.
    fn restart_locked(
        &self,
        inner: &mut Inner,
        deck: Deck,
        path: String,
        position_ms: f64,
        align: Align,
    ) -> Result<u64, CommandError> {
        // The duration established at play() stays, so the playhead and beat-grid timebase is
        // stable across scrubs.
        let duration_ms = inner.deck(deck).duration_ms;
        let start = Start { path, position_ms, duration_ms, align, grid: GridChange::Keep, fresh: false };
        self.start_locked(inner, deck, start)?;
        Ok(inner.deck_mut(deck).raise_seq())
    }

    /// Stops at the position heard now and returns it (ms), so the UI rests exactly where playback will resume
    /// instead of on the last tick.
    pub fn pause(&self) -> Result<u64, String> {
        self.deck_pause(Deck::A).map(|paused| paused.position_ms as u64)
    }

    pub fn deck_pause(&self, deck: Deck) -> Result<PauseResult, String> {
        let mut inner = self.lock();
        inner.halt(deck);
        let state = inner.deck_mut(deck);
        Ok(PauseResult { position_ms: state.position_ms, seq: state.raise_seq() })
    }

    pub fn resume(&self, events: Arc<dyn PlaybackEvents>) -> Result<(), CommandError> {
        self.hub.set(events);
        let mut inner = self.lock();
        let Some(path) = inner.deck(Deck::A).path.clone() else {
            return Ok(());
        };
        let position_ms = inner.position_now(Deck::A);
        let duration_ms = inner.deck(Deck::A).duration_ms;
        if duration_ms > 0 && position_ms >= duration_ms as f64 {
            return Ok(());
        }
        self.restart_locked(&mut inner, Deck::A, path, position_ms, Align::None).map(|_| ())
    }

    pub fn set_position(&self, position_ms: u64) -> Result<(), String> {
        self.deck_set_position(Deck::A, position_ms as f64).map(|_| ())
    }

    /// Moves a paused deck; one that plays stays where it is, `deck_seek` moves that.
    pub fn deck_set_position(&self, deck: Deck, position_ms: f64) -> Result<u64, String> {
        let mut inner = self.lock();
        let playing = inner.mixer.is_playing(deck);
        let state = inner.deck_mut(deck);
        if !playing {
            state.position_ms = state.clamp_position(position_ms);
            state.stream = None;
        }
        Ok(state.raise_seq())
    }

    pub fn seek(
        &self,
        events: Arc<dyn PlaybackEvents>,
        position_ms: u64,
    ) -> Result<(), CommandError> {
        self.deck_seek(Deck::A, events, position_ms as f64, Align::None).map(|_| ())
    }

    pub fn deck_seek(
        &self,
        deck: Deck,
        events: Arc<dyn PlaybackEvents>,
        position_ms: f64,
        align: Align,
    ) -> Result<u64, CommandError> {
        self.hub.set(events);
        let mut inner = self.lock();
        let Some(path) = inner.deck(deck).path.clone() else {
            return Ok(inner.deck_mut(deck).raise_seq());
        };
        self.restart_locked(&mut inner, deck, path, position_ms, align)
    }

    /// Unloading a track also drops its tempo and key shift, like ejecting on a CDJ.
    pub fn stop(&self) -> Result<(), String> {
        self.deck_stop(Deck::A).map(|_| ())
    }

    pub fn deck_stop(&self, deck: Deck) -> Result<u64, String> {
        let mut inner = self.lock();
        if inner.mixer.is_playing(deck.other()) {
            inner.keep_synced_tempo(deck.other());
        }
        inner.unload(deck);
        inner.mixer.hand_master_over_from(deck);
        let state = inner.deck_mut(deck);
        state.tempo.reset();
        state.set_grid(None, 0);
        Ok(state.raise_seq())
    }

    pub fn set_tempo(&self, ratio: f64) {
        self.deck_set_tempo(Deck::A, ratio);
    }

    pub fn deck_set_tempo(&self, deck: Deck, ratio: f64) {
        self.lock().deck(deck).tempo.set_ratio(ratio);
    }

    pub fn set_key_shift(&self, semitones: f64) {
        self.deck_set_key_shift(Deck::A, semitones);
    }

    pub fn deck_set_key_shift(&self, deck: Deck, semitones: f64) {
        self.lock().deck(deck).tempo.set_semitones(semitones);
    }

    pub fn set_key_lock(&self, on: bool) {
        self.deck_set_key_lock(Deck::A, on);
    }

    pub fn deck_set_key_lock(&self, deck: Deck, on: bool) {
        self.lock().deck(deck).tempo.set_key_lock(on);
    }

    pub fn deck_set_grid(&self, deck: Deck, beats: &[GridBeat]) {
        let grid = GridTable::new(beats).map(Arc::new);
        self.lock().deck_mut(deck).set_grid(grid, 0);
    }

    pub fn deck_set_sync(&self, deck: Deck, on: bool) {
        let inner = self.lock();
        if !on {
            inner.keep_synced_tempo(deck);
        }
        inner.mixer.set_sync_on(deck, on);
    }

    pub fn mixer_set_master(&self, deck: Deck) {
        let inner = self.lock();
        inner.keep_synced_tempo(deck);
        inner.mixer.set_master(deck);
    }

    pub fn mixer_set_crossfader(&self, value: f64, ramp_ms: Option<f64>) {
        self.lock().mixer.set_crossfader(value, ramp_ms);
    }

    pub fn mixer_set_filter(&self, deck: Deck, value: f64) {
        self.lock().mixer.set_filter(deck, value);
    }

    pub fn mixer_swap_filters(&self) {
        self.lock().mixer.swap_filters();
    }

    /// Stops playback and waits for the decoders and the ticker to exit.
    pub fn shutdown(&self, timeout: Duration) -> bool {
        {
            let mut inner = self.lock();
            for deck in DECKS {
                inner.unload(deck);
            }
            inner.stream = None;
            inner.output = None;
        }
        let deadline = Instant::now() + timeout;
        while self.live_thread_count() > 0 {
            if Instant::now() >= deadline {
                return false;
            }
            thread::sleep(Duration::from_millis(2));
        }
        true
    }
}

impl Drop for PlaybackEngine {
    fn drop(&mut self) {
        self.shutdown(Duration::from_secs(2));
    }
}

/// First device frame of a position. The nudge keeps a position that came from a frame count on
/// that frame, where the division left it a hair below.
fn start_frame(position_ms: f64, sample_rate: u32) -> u64 {
    (position_ms * sample_rate as f64 / 1000.0 + 1e-6) as u64
}

struct CpalBackend;

/// cpal streams are `!Send` on some hosts; the engine only keeps the handle alive and drops it.
struct AudioStreamHandle(#[allow(dead_code)] cpal::Stream);
unsafe impl Send for AudioStreamHandle {}

impl OutputBackend for CpalBackend {
    fn list_devices(&self) -> Result<Vec<AudioOutputDevice>, String> {
        list_output_devices()
    }

    fn open(
        &self,
        request: &OutputRequest,
        make_render: MakeRender<'_>,
        on_error: OutputErrorFn,
    ) -> Result<OpenedOutput, String> {
        let device = resolve_output_device(request.device_name.as_deref())?;
        let stream_config =
            resolve_stream_config(&device, request.sample_rate, request.buffer_frames)?;
        let channels = stream_config.channels;
        let sample_rate = stream_config.sample_rate.0;
        let mut render = make_render(sample_rate, channels);
        let stream = device
            .build_output_stream(
                &stream_config,
                move |data: &mut [f32], _| render(data, channels),
                move |err| on_error(err.to_string()),
                None,
            )
            .map_err(|e| format!("Failed to open CoreAudio output stream: {e}"))?;
        stream.play().map_err(|e| e.to_string())?;
        Ok(OpenedOutput {
            channels,
            sample_rate,
            stream: Box::new(AudioStreamHandle(stream)),
        })
    }
}

fn resolve_stream_config(
    device: &cpal::Device,
    sample_rate: u32,
    buffer_frames: u32,
) -> Result<StreamConfig, String> {
    let target = SampleRate(sample_rate);
    let mut ranges: Vec<_> = device
        .supported_output_configs()
        .map_err(|e| e.to_string())?
        .filter(|r| r.sample_format() == SampleFormat::F32)
        .collect();
    ranges.sort_by(|a, b| b.cmp_default_heuristics(a));

    for range in ranges {
        if let Some(supported) = range.clone().try_with_sample_rate(target) {
            return Ok(stream_config_with_buffer(&supported, buffer_frames));
        }
    }

    let default = device.default_output_config().map_err(|e| e.to_string())?;
    if default.sample_format() != SampleFormat::F32 {
        return Err("Default output device does not support f32 samples".to_string());
    }
    Ok(stream_config_with_buffer(&default, buffer_frames))
}

fn stream_config_with_buffer(
    supported: &SupportedStreamConfig,
    buffer_frames: u32,
) -> StreamConfig {
    let mut stream_config = supported.config();
    let frames = match supported.buffer_size() {
        SupportedBufferSize::Range { min, max } => buffer_frames.clamp(*min, *max),
        SupportedBufferSize::Unknown => buffer_frames,
    };
    stream_config.buffer_size = BufferSize::Fixed(frames);
    stream_config
}

fn store_f32(atom: &AtomicU32, v: f32) {
    atom.store(v.to_bits(), Ordering::Relaxed);
}

fn load_f32(atom: &AtomicU32) -> f32 {
    f32::from_bits(atom.load(Ordering::Relaxed))
}

/// Fast attack on peaks from the output callback; release happens in the ticker.
pub(crate) fn attack_meter_levels(data: &[f32], channels: u16, left: &AtomicU32, right: &AtomicU32) {
    let ch = channels.max(1) as usize;
    let mut pk_l = 0.0f32;
    let mut pk_r = 0.0f32;
    for frame in data.chunks(ch) {
        pk_l = pk_l.max(frame[0].abs());
        pk_r = match frame.get(1) {
            Some(r) => pk_r.max(r.abs()),
            None => pk_l,
        };
    }
    let cur_l = load_f32(left);
    let cur_r = load_f32(right);
    store_f32(left, cur_l.max(pk_l).min(1.0));
    store_f32(right, cur_r.max(pk_r).min(1.0));
}

fn release_meter_levels(left: &AtomicU32, right: &AtomicU32, factor: f32) {
    let l = load_f32(left) * factor;
    let r = load_f32(right) * factor;
    store_f32(left, if l < 0.004 { 0.0 } else { l });
    store_f32(right, if r < 0.004 { 0.0 } else { r });
}

fn list_output_devices() -> Result<Vec<AudioOutputDevice>, String> {
    let host = cpal::default_host();
    let default_name = host.default_output_device().and_then(|d| d.name().ok());
    let mut out = Vec::new();
    let devices = host
        .output_devices()
        .map_err(|e| format!("Failed to enumerate output devices: {e}"))?;
    for device in devices {
        let name = device
            .name()
            .unwrap_or_else(|_| "Unknown device".to_string());
        let is_default = default_name.as_ref() == Some(&name);
        if out.iter().any(|d: &AudioOutputDevice| d.name == name) {
            continue;
        }
        out.push(AudioOutputDevice { name, is_default });
    }
    out.sort_by(|a, b| {
        b.is_default
            .cmp(&a.is_default)
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(out)
}

fn resolve_output_device(name: Option<&str>) -> Result<cpal::Device, String> {
    let host = cpal::default_host();
    if let Some(name) = name.filter(|n| !n.is_empty()) {
        let devices = host
            .output_devices()
            .map_err(|e| format!("Failed to enumerate output devices: {e}"))?;
        for device in devices {
            if device.name().ok().as_deref() == Some(name) {
                return Ok(device);
            }
        }
        crate::app_log::warn(&format!(
            "Warning: Configured output device '{name}' not found. Falling back to system default."
        ));
    }
    host.default_output_device()
        .ok_or_else(|| "No default output audio device".to_string())
}

fn open_error(path: &str, err: &std::io::Error) -> CommandError {
    CommandError::from_io(err, format!("Open {path}: {err}")).with_path(path)
}

fn decode_error(path: &str, message: String) -> CommandError {
    CommandError::new(ErrorKind::DecodeFailed, message).with_path(path)
}

fn probe_format(
    path: &str,
) -> Result<Box<dyn symphonia::core::formats::FormatReader>, CommandError> {
    let file = File::open(path).map_err(|e| open_error(path, &e))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
    {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| decode_error(path, format!("Unsupported or corrupt audio file {path}: {e}")))?;
    Ok(probed.format)
}

fn probe_duration_ms(path: &str) -> Result<u64, CommandError> {
    catch_unwind(AssertUnwindSafe(|| probe_duration_ms_unguarded(path)))
        .unwrap_or_else(|_| Err(decode_error(path, format!("Decoder crashed probing {path}"))))
}

fn probe_duration_ms_unguarded(path: &str) -> Result<u64, CommandError> {
    let format = probe_format(path)?;
    let track = format
        .default_track()
        .ok_or_else(|| decode_error(path, "No default audio track".to_string()))?;
    let tb = track
        .codec_params
        .time_base
        .or(track
            .codec_params
            .sample_rate
            .map(|sr| symphonia::core::units::TimeBase {
                numer: 1,
                denom: sr,
            }))
        .ok_or_else(|| decode_error(path, "Unknown track duration".to_string()))?;
    let duration_frames = track.codec_params.n_frames.unwrap_or(0);
    if duration_frames == 0 {
        return Ok(0);
    }
    let time = tb.calc_time(duration_frames);
    Ok(time.seconds * 1000 + (time.frac * 1000.0) as u64)
}

/// Pushes whole frames. Returns `Ok(false)` once the job is superseded.
fn push_frames(
    pipe: &SamplePipe,
    generation: u64,
    ack_target: u64,
    channels: usize,
    mut samples: &[f32],
) -> Result<bool, String> {
    let ch = channels.max(1);
    while !samples.is_empty() {
        if pipe.decode_generation.load(Ordering::SeqCst) != generation {
            return Ok(false);
        }
        if pipe.ack_generation.load(Ordering::Acquire) != ack_target {
            thread::sleep(Duration::from_micros(200));
            continue;
        }
        let pushed = {
            let mut producer = lock_ignoring_poison(&pipe.producer);
            if pipe.decode_generation.load(Ordering::SeqCst) != generation {
                return Ok(false);
            }
            let free = producer.vacant_len() / ch * ch;
            let n = free.min(samples.len());
            if n > 0 {
                producer.push_slice(&samples[..n]);
            }
            n
        };
        samples = &samples[pushed..];
        if !samples.is_empty() {
            thread::sleep(RING_FULL_POLL);
        }
    }
    Ok(true)
}

struct DecodeJob {
    deck: Deck,
    path: String,
    start_sample: u64,
    /// Silence before the audio, for a lead-in that begins before the track does.
    silent_frames: u64,
    sample_rate: u32,
    channels: u16,
    pipe: SamplePipe,
    generation: u64,
    ack_target: u64,
    hub: Arc<EventHub>,
    guard: ThreadGuard,
    #[cfg(test)]
    delay: Duration,
}

fn spawn_decode_thread(job: DecodeJob) {
    thread::spawn(move || {
        let DecodeJob {
            deck,
            path,
            start_sample,
            silent_frames,
            sample_rate,
            channels,
            pipe,
            generation,
            ack_target,
            hub,
            guard: _guard,
            #[cfg(test)]
            delay,
        } = job;
        let result = catch_unwind(AssertUnwindSafe(|| {
            #[cfg(test)]
            thread::sleep(delay);
            let silence = vec![0.0; silent_frames as usize * channels as usize];
            if !push_frames(&pipe, generation, ack_target, channels as usize, &silence)? {
                return Ok(DecodeOutcome::Superseded);
            }
            run_decode(
                &path,
                start_sample,
                sample_rate,
                channels,
                &|| pipe.decode_generation.load(Ordering::SeqCst) == generation,
                &mut |samples| push_frames(&pipe, generation, ack_target, channels as usize, samples),
            )
        }));
        let failure = match result {
            Ok(Ok(DecodeOutcome::Superseded)) => return,
            Ok(Ok(DecodeOutcome::Finished)) => None,
            Ok(Err(e)) => Some(e),
            Err(_) => Some(decode_error(&path, format!("Decoder crashed on {path}"))),
        };
        if pipe.decode_generation.load(Ordering::SeqCst) == generation {
            if let Some(error) = failure {
                hub.error(error, Some(deck));
            }
            pipe.ended_generation.store(generation, Ordering::Release);
        }
    });
}

#[derive(Debug, PartialEq, Eq)]
enum DecodeOutcome {
    Finished,
    Superseded,
}

fn run_decode(
    path: &str,
    start_sample: u64,
    out_rate: u32,
    out_channels: u16,
    is_current: &dyn Fn() -> bool,
    sink: &mut dyn FnMut(&[f32]) -> Result<bool, String>,
) -> Result<DecodeOutcome, CommandError> {
    let out_ch = out_channels.max(1) as usize;
    let mut format = probe_format(path)?;
    if !is_current() {
        return Ok(DecodeOutcome::Superseded);
    }
    let track = format
        .default_track()
        .ok_or_else(|| decode_error(path, "No default audio track".to_string()))?;
    let track_id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| decode_error(path, format!("Unsupported codec in {path}: {e}")))?;
    let params_rate = track.codec_params.sample_rate.unwrap_or(out_rate);
    let time_base = track.codec_params.time_base;

    let lead_samples = reference_lead_samples(path, params_rate, out_rate, out_ch);
    let target_start = start_sample.saturating_sub(lead_samples);
    let mut samples_out: u64 = 0;
    if start_sample < lead_samples && !sink(&vec![0.0; (lead_samples - start_sample) as usize])? {
        return Ok(DecodeOutcome::Superseded);
    }

    // Seek the demuxer near the target instead of decoding-and-discarding every sample before it.
    if target_start > 0 {
        let target_seconds = target_start as f64 / (out_rate as f64 * out_ch as f64);
        match format.seek(
            symphonia::core::formats::SeekMode::Accurate,
            symphonia::core::formats::SeekTo::Time {
                time: symphonia::core::units::Time::from(target_seconds),
                track_id: Some(track_id),
            },
        ) {
            Ok(seeked) => {
                decoder.reset();
                let actual_seconds = match time_base {
                    Some(tb) => {
                        let t = tb.calc_time(seeked.actual_ts);
                        t.seconds as f64 + t.frac
                    }
                    None => seeked.actual_ts as f64 / params_rate as f64,
                };
                samples_out = (actual_seconds * out_rate as f64).round() as u64 * out_ch as u64;
            }
            // Seek unsupported for this source — fall back to decode-and-skip.
            Err(_) => samples_out = 0,
        }
    }

    let mut sample_buf: Option<SampleBuffer<f32>> = None;
    let mut resampler: Option<Resampler> = None;
    let mut resampled: Vec<f32> = Vec::new();
    let mut mapped: Vec<f32> = Vec::new();
    let mut consecutive_resets = 0u32;

    loop {
        if !is_current() {
            return Ok(DecodeOutcome::Superseded);
        }

        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::ResetRequired) => {
                consecutive_resets += 1;
                if consecutive_resets > MAX_CONSECUTIVE_RESETS {
                    return Err(decode_error(path, format!("Stream reset loop in {path}")));
                }
                decoder.reset();
                continue;
            }
            Err(SymphoniaError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                break;
            }
            Err(SymphoniaError::IoError(e)) => {
                return Err(CommandError::from_io(&e, format!("Read error in {path}: {e}")).with_path(path));
            }
            Err(e) => return Err(decode_error(path, format!("Read error in {path}: {e}"))),
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(SymphoniaError::DecodeError(e)) => {
                eprintln!("playback skipped undecodable packet ({path}): {e}");
                continue;
            }
            Err(e) => return Err(decode_error(path, format!("Decode error in {path}: {e}"))),
        };
        consecutive_resets = 0;
        let spec = *decoded.spec();
        let in_rate = spec.rate;
        let in_channels = spec.channels.count().max(1);
        if decoded.frames() == 0 {
            continue;
        }
        let needed = decoded.capacity() * in_channels;
        if sample_buf.as_ref().is_none_or(|b| b.capacity() < needed) {
            sample_buf = Some(SampleBuffer::<f32>::new(decoded.capacity() as u64, spec));
        }
        let buf = sample_buf
            .as_mut()
            .ok_or_else(|| CommandError::other("decode buffer missing"))?;
        buf.copy_interleaved_ref(decoded);
        let mut frame_samples: &[f32] = buf.samples();

        if in_rate != out_rate {
            if !resampler
                .as_ref()
                .is_some_and(|r| r.matches(in_rate, in_channels))
            {
                resampler = Some(Resampler::new(in_rate, out_rate, in_channels));
            }
            let rs = resampler
                .as_mut()
                .ok_or_else(|| CommandError::other("resampler missing"))?;
            resampled.clear();
            rs.process(frame_samples, &mut resampled);
            frame_samples = &resampled;
        }
        let out_samples: &[f32] = if in_channels == out_ch {
            frame_samples
        } else {
            map_channels(frame_samples, in_channels, out_ch, &mut mapped);
            &mapped
        };

        let len = out_samples.len() as u64;
        if samples_out + len <= target_start {
            samples_out += len;
            continue;
        }
        let skip = (target_start.saturating_sub(samples_out) as usize) / out_ch * out_ch;
        samples_out += len;
        if !sink(&out_samples[skip..])? {
            return Ok(DecodeOutcome::Superseded);
        }
    }

    Ok(DecodeOutcome::Finished)
}

/// Silence the Rekordbox/CDJ decoder plays before the audio of `path` (an mp3 whose Info frame it decodes as a
/// frame), in interleaved output samples. Analysis decodes the same lead, so grids, waveforms and playback share one
/// time base.
fn reference_lead_samples(path: &str, source_rate: u32, out_rate: u32, out_ch: usize) -> u64 {
    let frames = fourfour_analysis::mp3::leading_silence_frames(std::path::Path::new(path)) as u64;
    let source_rate = source_rate.max(1) as u64;
    (frames * out_rate as u64 + source_rate / 2) / source_rate * out_ch as u64
}

/// Streaming linear resampler. Keeps its read phase and the last frame across packets so packet
/// boundaries add no rounding drift or discontinuity.
struct Resampler {
    in_rate: u32,
    channels: usize,
    step: f64,
    pos: f64,
    prev: Vec<f32>,
    primed: bool,
}

impl Resampler {
    fn new(in_rate: u32, out_rate: u32, channels: usize) -> Self {
        Self {
            in_rate,
            channels,
            step: in_rate as f64 / out_rate.max(1) as f64,
            pos: 0.0,
            prev: vec![0.0; channels],
            primed: false,
        }
    }

    fn matches(&self, in_rate: u32, channels: usize) -> bool {
        self.in_rate == in_rate && self.channels == channels
    }

    fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        let ch = self.channels;
        let frames = input.len() / ch;
        if frames == 0 {
            return;
        }
        if !self.primed {
            self.prev.copy_from_slice(&input[..ch]);
            self.pos = 1.0;
            self.primed = true;
        }
        let frames_f = frames as f64;
        out.reserve((frames as f64 / self.step) as usize * ch + ch);
        while self.pos < frames_f {
            let i = self.pos as usize;
            let frac = (self.pos - i as f64) as f32;
            for c in 0..ch {
                let a = if i == 0 {
                    self.prev[c]
                } else {
                    input[(i - 1) * ch + c]
                };
                let b = input[i * ch + c];
                out.push(a + (b - a) * frac);
            }
            self.pos += self.step;
        }
        self.pos -= frames_f;
        self.prev.copy_from_slice(&input[(frames - 1) * ch..frames * ch]);
    }
}

fn map_channels(samples: &[f32], in_channels: usize, out_channels: usize, out: &mut Vec<f32>) {
    out.clear();
    if in_channels == 0 || out_channels == 0 {
        return;
    }
    let frames = samples.len() / in_channels;
    out.reserve(frames * out_channels);
    for f in 0..frames {
        let base = f * in_channels;
        let l = samples[base];
        let r = if in_channels > 1 { samples[base + 1] } else { l };
        match out_channels {
            1 => out.push((l + r) * 0.5),
            _ => {
                out.push(l);
                out.push(r);
                out.extend(std::iter::repeat_n(0.0, out_channels - 2));
            }
        }
    }
}

/// The one thread that reports to the app. It runs while a deck plays or the meters fall and ends
/// itself; the next play starts a new one.
struct Ticker {
    inner: Arc<Mutex<Inner>>,
    hub: Arc<EventHub>,
    device_lost: Arc<AtomicBool>,
    guard: ThreadGuard,
}

fn spawn_ticker(ticker: Ticker) {
    thread::spawn(move || {
        let _guard = &ticker.guard;
        loop {
            thread::sleep(TICK_INTERVAL);
            let (tick, go_on) = next_tick(
                &mut lock_ignoring_poison(&ticker.inner),
                ticker.device_lost.load(Ordering::SeqCst),
            );
            if let Some(tick) = tick {
                ticker.hub.tick(tick);
            }
            if !go_on {
                break;
            }
        }
    });
}

/// Both decks as they are now, and whether the ticker has to go on. All of it is read under the
/// engine lock, so a sequence number never comes with the state before its command.
fn next_tick(inner: &mut Inner, device_lost: bool) -> (Option<PlaybackTick>, bool) {
    if device_lost {
        for deck in DECKS {
            if inner.mixer.is_playing(deck) {
                inner.halt(deck);
            }
        }
    }
    if inner.decks.iter().all(|d| d.path.is_none()) {
        inner.silence_meters();
        inner.ticker_running = false;
        return (None, false);
    }
    for deck in &mut inner.decks {
        deck.grids.flush();
    }
    // The flags before the positions: the callback publishes a track's last position first.
    let playing = DECKS.map(|deck| inner.mixer.is_playing(deck));
    let heard = inner.positions.read();
    let any_playing = playing.contains(&true);
    release_meter_levels(&inner.level_left, &inner.level_right, if any_playing { 0.78 } else { 0.55 });
    let level_left = load_f32(&inner.level_left);
    let level_right = load_f32(&inner.level_right);
    let [a, b] = DECKS.map(|deck| inner.deck_tick(deck, playing[deck.index()], heard));
    inner.ticker_running = any_playing || level_left != 0.0 || level_right != 0.0;
    let tick = PlaybackTick {
        position_ms: a.position_ms as u64,
        duration_ms: a.duration_ms,
        playing: a.playing,
        level_left,
        level_right,
        tempo_ratio: a.tempo_ratio,
        decks: DeckTicks { a, b },
        master: inner.mixer.master(),
    };
    (Some(tick), inner.ticker_running)
}

#[tauri::command]
pub fn playback_configure(
    sample_rate: u32,
    buffer_frames: u32,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<PlaybackAudioConfig, CommandError> {
    engine.configure(sample_rate, buffer_frames)
}

#[tauri::command]
pub fn playback_get_config(
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<PlaybackAudioConfig, String> {
    engine.audio_config()
}

#[tauri::command]
pub fn playback_play(
    path: String,
    position_ms: u64,
    duration_ms: Option<u64>,
    app: AppHandle,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<(), CommandError> {
    engine.play(Arc::new(app), &path, position_ms, duration_ms)
}

#[tauri::command]
pub fn playback_pause(engine: tauri::State<'_, Arc<PlaybackEngine>>) -> Result<u64, String> {
    engine.pause()
}

#[tauri::command]
pub fn playback_resume(
    app: AppHandle,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<(), CommandError> {
    engine.resume(Arc::new(app))
}

#[tauri::command]
pub fn playback_seek(
    position_ms: u64,
    app: AppHandle,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<(), CommandError> {
    engine.seek(Arc::new(app), position_ms)
}

#[tauri::command]
pub fn playback_set_position(
    position_ms: u64,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.set_position(position_ms)
}

#[tauri::command]
pub fn playback_stop(engine: tauri::State<'_, Arc<PlaybackEngine>>) -> Result<(), String> {
    engine.stop()
}

#[tauri::command]
pub fn playback_set_tempo(
    ratio: f64,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.set_tempo(ratio);
    Ok(())
}

#[tauri::command]
pub fn playback_set_key_shift(
    semitones: f64,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.set_key_shift(semitones);
    Ok(())
}

#[tauri::command]
pub fn playback_set_key_lock(
    on: bool,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.set_key_lock(on);
    Ok(())
}

#[tauri::command]
pub fn playback_list_output_devices(
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<Vec<AudioOutputDevice>, String> {
    engine.list_output_devices()
}

#[tauri::command]
pub fn playback_get_output_device(
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<Option<String>, String> {
    engine.output_device_name()
}

#[tauri::command]
pub fn playback_set_output_device(
    name: Option<String>,
    engine: tauri::State<'_, Arc<PlaybackEngine>>,
) -> Result<(), CommandError> {
    engine.set_output_device(name)
}

#[cfg(test)]
#[path = "playback_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "mixer_tests.rs"]
mod mixer_tests;

#[cfg(test)]
#[path = "sync_tests.rs"]
mod sync_tests;

#[cfg(test)]
#[path = "tempo_tests.rs"]
mod tempo_tests;

#[cfg(test)]
#[path = "tempo_lab.rs"]
mod tempo_lab;

#[cfg(test)]
#[path = "deck_lab.rs"]
mod deck_lab;

#[cfg(test)]
#[path = "app_bridge.rs"]
mod app_bridge;
