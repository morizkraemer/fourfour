use super::tempo_lab::hf_spike_positions;
use super::tempo_tests::{left, noise, Lab};
use super::tests::*;
use super::*;

use std::f64::consts::PI;
use std::path::{Path, PathBuf};

const RATE: u32 = 48_000;

/// Two decks on the fake device, fed so that a render does not depend on how fast the decoders run:
/// a buffer is only rendered once every playing deck has plenty in its ring.
pub(crate) struct TwoDecks {
    pub(crate) rig: Rig,
    pub(crate) block: usize,
}

impl TwoDecks {
    pub(crate) fn new(block: usize) -> Self {
        Self::with_channels(block, 2)
    }

    pub(crate) fn with_channels(block: usize, channels: u16) -> Self {
        Self { rig: rig_with(FakeBackend::with_channels(channels)), block }
    }

    pub(crate) fn engine(&self) -> &PlaybackEngine {
        &self.rig.engine
    }

    pub(crate) fn play(&self, deck: Deck, path: &Path, position_ms: f64, duration_ms: u64) -> u64 {
        let seq = self
            .engine()
            .deck_play(deck, self.rig.events(), path.to_str().unwrap(), position_ms, Some(duration_ms), Align::None, None, false)
            .unwrap();
        self.let_the_decoder_start();
        seq
    }

    pub(crate) fn seek(&self, deck: Deck, position_ms: f64) -> u64 {
        let seq = self.engine().deck_seek(deck, self.rig.events(), position_ms, Align::None).unwrap();
        self.let_the_decoder_start();
        seq
    }

    /// An empty callback makes a silent deck take the new stream, so its first audio cannot arrive
    /// half way through a buffer.
    pub(crate) fn let_the_decoder_start(&self) {
        self.rig.backend.render_frames(0);
    }

    pub(crate) fn wait_for_decoders(&self) {
        let fed = || {
            let inner = self.engine().lock();
            DECKS.into_iter().all(|deck| {
                let pipe = &inner.deck(deck).pipe;
                let acked = pipe.ack_generation.load(Ordering::SeqCst) == pipe.stream_generation.load(Ordering::SeqCst);
                let ended = pipe.ended_generation.load(Ordering::SeqCst) == pipe.decode_generation.load(Ordering::SeqCst);
                let producer = pipe.producer.lock().unwrap();
                !inner.mixer.is_playing(deck) || !acked || ended || producer.occupied_len() > producer.capacity().get() / 2
            })
        };
        assert!(wait_until(Duration::from_secs(10), fed), "a decoder stalled");
    }

    pub(crate) fn render_block(&self) -> Vec<f32> {
        self.wait_for_decoders();
        self.rig.backend.render_frames(self.block)
    }

    pub(crate) fn render(&self, frames: usize) -> Vec<f32> {
        (0..frames.div_ceil(self.block)).flat_map(|_| self.render_block()).collect()
    }

    pub(crate) fn position(&self, deck: Deck) -> f64 {
        self.engine().lock().position_now(deck)
    }

    pub(crate) fn is_playing(&self, deck: Deck) -> bool {
        self.engine().lock().mixer.is_playing(deck)
    }

    pub(crate) fn master(&self) -> Deck {
        self.engine().lock().mixer.master()
    }

    pub(crate) fn tick(&self) -> PlaybackTick {
        next_tick(&mut self.engine().lock(), false).0.expect("no deck is loaded")
    }
}

/// The tests run side by side and share files, so a file appears under its name only when complete.
fn audio_file(name: &str, seconds: f64, sample: impl Fn(u32, u16) -> f32) -> PathBuf {
    let path = scratch(&format!("mixer_{name}.wav"));
    let unfinished = scratch(&format!("mixer_{name}.{:?}.part", thread::current().id()));
    write_wav(&unfinished, RATE, 2, (RATE as f64 * seconds) as u32, sample);
    std::fs::rename(&unfinished, &path).unwrap();
    path
}

fn tone(hz: f64, level: f64, seconds: u32) -> PathBuf {
    audio_file(&format!("tone_{hz:.0}_{level}_{seconds}"), seconds as f64, |n, _| {
        (level * (2.0 * PI * hz * n as f64 / RATE as f64).sin()) as f32
    })
}

fn silence() -> PathBuf {
    audio_file("silence", 12.0, |_, _| 0.0)
}

/// Kick, bass and two high tones, different left and right.
fn groove(beat_hz: f64, tone_hz: f64) -> PathBuf {
    audio_file(&format!("groove_{beat_hz}_{tone_hz}"), 12.0, |n, c| {
        let t = n as f64 / RATE as f64;
        let since_kick = (t * beat_hz).fract() / beat_hz;
        let attack = (since_kick * 400.0).min(1.0);
        let kick = attack * (-since_kick * 14.0).exp() * (2.0 * PI * 55.0 * since_kick).sin();
        let tones = (2.0 * PI * tone_hz * t).sin() + (2.0 * PI * tone_hz * (3.0 + c as f64) * t).sin();
        (0.4 * kick + 0.1 * tones) as f32
    })
}

/// Level of one frequency in the left channel.
fn level_at(stereo: &[f32], hz: f64) -> f64 {
    let (mut re, mut im) = (0.0, 0.0);
    let frames = stereo.len() / 2;
    for n in 0..frames {
        let window = 1.0 - (2.0 * PI * n as f64 / frames as f64).cos();
        let phase = 2.0 * PI * hz * n as f64 / RATE as f64;
        re += stereo[n * 2] as f64 * window * phase.cos();
        im += stereo[n * 2] as f64 * window * phase.sin();
    }
    2.0 * re.hypot(im) / frames as f64
}

fn assert_level(out: &[f32], hz: f64, expected: f64, what: &str) {
    let level = level_at(out, hz);
    assert!((level - expected).abs() < 0.004, "{what}: {hz} Hz at {level:.4}, expected {expected:.4}");
}

fn first_difference(a: &[f32], b: &[f32]) -> Option<usize> {
    assert_eq!(a.len(), b.len());
    a.iter().zip(b).position(|(a, b)| a != b)
}

pub(crate) fn assert_no_extra_spikes(with: &[f32], without: &[f32], what: &str) {
    let (found, control) = (hf_spike_positions(&left(with)), hf_spike_positions(&left(without)));
    assert!(found.len() <= control.len(), "{what}: spikes at {found:?}, without the action at {control:?}");
}

#[test]
fn both_decks_play_and_pause_seek_and_stop_on_their_own() {
    let decks = TwoDecks::new(128);
    let (a, b) = (tone(440.0, 0.3, 10), tone(1_000.0, 0.2, 10));
    decks.engine().mixer_set_crossfader(0.0, None);
    decks.play(Deck::A, &a, 0.0, 10_000);
    decks.play(Deck::B, &b, 5_000.0, 10_000);
    let heard = |level_a: f64, level_b: f64, what: &str| {
        decks.render(1_024);
        let out = decks.render(9_600);
        assert_level(&out, 440.0, level_a, what);
        assert_level(&out, 1_000.0, level_b, what);
    };
    heard(0.3, 0.2, "both");

    decks.engine().deck_pause(Deck::A).unwrap();
    let (rest_a, before_b) = (decks.position(Deck::A), decks.position(Deck::B));
    heard(0.0, 0.2, "A paused");
    assert_eq!(decks.position(Deck::A), rest_a);
    assert!(decks.position(Deck::B) > before_b + 200.0);

    decks.seek(Deck::B, 1_000.0);
    heard(0.0, 0.2, "B after a seek");
    assert!((1_150.0..1_300.0).contains(&decks.position(Deck::B)));

    decks.seek(Deck::A, 7_000.25);
    decks.engine().deck_stop(Deck::B).unwrap();
    heard(0.3, 0.0, "B stopped");
    assert!((7_150.0..7_300.0).contains(&decks.position(Deck::A)));
    let tick = decks.tick();
    assert!(tick.decks.a.playing && !tick.decks.b.loaded);
    assert_eq!(decks.engine().deck_seek(Deck::B, decks.rig.events(), 0.0, Align::None).unwrap(), 4);
    assert!(!decks.is_playing(Deck::B), "an unloaded deck started");
}

#[test]
fn the_crossfader_follows_its_law() {
    let decks = TwoDecks::new(256);
    decks.play(Deck::A, &tone(440.0, 0.3, 10), 0.0, 10_000);
    decks.play(Deck::B, &tone(1_000.0, 0.2, 10), 0.0, 10_000);
    let half = std::f64::consts::FRAC_1_SQRT_2;
    for (x, gain_a, gain_b) in [(-1.0, 1.0, 0.0), (-0.5, 1.0, half), (0.0, 1.0, 1.0), (0.5, half, 1.0), (1.0, 0.0, 1.0)] {
        decks.engine().mixer_set_crossfader(x, None);
        decks.render(1_024);
        let out = decks.render(9_600);
        assert_level(&out, 440.0, 0.3 * gain_a, &format!("deck A at {x}"));
        assert_level(&out, 1_000.0, 0.2 * gain_b, &format!("deck B at {x}"));
    }
}

#[test]
fn a_crossfader_ramp_takes_the_time_asked_for() {
    let decks = TwoDecks::new(128);
    decks.play(Deck::A, &tone(440.0, 0.3, 10), 0.0, 10_000);
    decks.render(9_600);
    decks.engine().mixer_set_crossfader(1.0, Some(150.0));
    let out = decks.render(9_600);
    let at = |ms: usize| level_at(&out[ms * 48 * 2..(ms + 10) * 48 * 2], 440.0);
    assert!((at(60) - 0.3).abs() < 0.01, "deck A already moved in the first half: {}", at(60));
    assert!(at(130) > 0.05 && at(130) < 0.2, "{}", at(130));
    assert!(out[7_232 * 2..].iter().all(|s| *s == 0.0), "deck A still sounds after the ramp");
}

#[test]
fn two_full_scale_decks_stay_at_full_scale_without_flat_tops() {
    let decks = TwoDecks::new(256);
    decks.engine().mixer_set_crossfader(0.0, None);
    decks.play(Deck::A, &tone(100.0, 0.99, 6), 0.0, 6_000);
    decks.play(Deck::B, &tone(137.0, 0.99, 6), 0.0, 6_000);
    let out = decks.render(RATE as usize * 2);
    assert!(peak(&out) <= 1.0, "peak {}", peak(&out));
    assert!(peak(&out) > 0.98);
    let settled = left(&out[RATE as usize / 5 * 2..]);
    let mut longest = 0;
    let mut run = 0;
    for sample in &settled {
        run = if sample.abs() > 0.9999 { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    // Clipping the same sum at 1.0 instead gives flat tops of more than 130 frames.
    assert!(longest < 60, "{longest} frames in a row at full scale");
}

#[test]
fn a_filter_that_is_off_changes_nothing_with_both_decks_running() {
    let song = groove(2.0, 330.0);
    let render = |knob: Option<f64>| {
        let decks = TwoDecks::new(128);
        decks.engine().mixer_set_crossfader(0.0, None);
        decks.play(Deck::A, &song, 0.0, 12_000);
        decks.play(Deck::B, &silence(), 0.0, 12_000);
        if let Some(knob) = knob {
            decks.engine().mixer_set_filter(Deck::A, knob);
        }
        decks.render(48_000)
    };
    let without = render(None);
    assert!(is_audible(&without));
    for knob in [0.0, 0.03, -0.03] {
        assert_eq!(first_difference(&render(Some(knob)), &without), None, "knob {knob}");
    }
}

#[test]
fn the_filter_knob_cuts_where_the_contract_says() {
    let cutoff = 20.0 * (8_000.0f64 / 20.0).powf((0.6 - 0.03) / 0.97);
    let depth = -24.0 * (0.6 - 0.03) / 0.97;
    for (knob, hz, expected_db, tolerance) in [
        (0.6, cutoff, -3.0, 1.0),
        (0.6, cutoff / 2.0, -24.1, 1.5),
        (0.6, cutoff * 4.0, 0.0, 0.2),
        (-0.6, 500.0, depth, 0.2 * -depth),
        (-0.6, 1_000.0, depth, 0.2 * -depth),
        (-0.6, 60.0, 0.0, 1.0),
        (-0.6, 10_000.0, 0.0, 1.5),
    ] {
        let decks = TwoDecks::new(128);
        decks.engine().mixer_set_filter(Deck::A, knob);
        decks.play(Deck::A, &tone(hz, 0.5, 3), 0.0, 3_000);
        decks.render(4_800);
        let db = 20.0 * (level_at(&decks.render(24_000), hz) / 0.5).log10();
        assert!((db - expected_db).abs() < tolerance, "{hz:.0} Hz: {db:.2} dB, expected {expected_db}");
    }
}

/// The same second of two decks with and without `action`, which runs after 100 ms.
fn with_and_without(block: usize, crossfader: f64, action: impl Fn(&TwoDecks) -> Vec<f32>) -> (Vec<f32>, Vec<f32>) {
    let (a, b) = (groove(2.0, 330.0), groove(2.1, 220.0));
    let run = |action: Option<&dyn Fn(&TwoDecks) -> Vec<f32>>| {
        let decks = TwoDecks::new(block);
        decks.engine().mixer_set_crossfader(crossfader, None);
        decks.play(Deck::A, &a, 0.0, 12_000);
        decks.play(Deck::B, &b, 0.0, 12_000);
        let mut out = decks.render(4_800);
        if let Some(action) = action {
            out.extend(action(&decks));
        }
        let frames = RATE as usize - out.len() / 2;
        out.extend(decks.render(frames));
        out
    };
    (run(Some(&action)), run(None))
}

#[test]
fn fast_knob_and_crossfader_moves_do_not_click() {
    let sweep = |set: &dyn Fn(&TwoDecks, f64)| {
        let (with, without) = with_and_without(128, 0.0, |decks| {
            let mut out = Vec::new();
            for step in 0..=18 {
                set(decks, step as f64 / 9.0 - 1.0);
                out.extend(decks.render(128));
            }
            out
        });
        (max_step(&with, 2) / max_step(&without, 2), with, without)
    };
    // A high-pass alone turns the phases so that the peaks get steeper, hence the held knobs.
    let held = [-0.5, 0.1, 0.3, 0.5, 0.7]
        .map(|x| {
            let (with, without) = with_and_without(128, 0.0, |decks| {
                decks.engine().mixer_set_filter(Deck::A, x);
                Vec::new()
            });
            max_step(&with, 2) / max_step(&without, 2)
        })
        .into_iter()
        .fold(1.0, f32::max);
    let (ratio, with, without) = sweep(&|decks, x| decks.engine().mixer_set_filter(Deck::A, x));
    assert_no_extra_spikes(&with, &without, "filter end to end in 50 ms");
    assert!(ratio < 1.05 * held, "filter sweep: step {ratio:.3} times the signal's own, held knobs {held:.3}");
    let (ratio, with, without) = sweep(&|decks, x| decks.engine().mixer_set_crossfader(x, None));
    assert_no_extra_spikes(&with, &without, "crossfader end to end in 50 ms");
    assert!(ratio < 1.05, "crossfader sweep: step {ratio:.2} times the signal's own");

    for (what, from, to) in [("slam", -1.0, 1.0), ("slam back", 1.0, -1.0)] {
        let (with, without) = with_and_without(128, 0.0, |decks| {
            decks.engine().mixer_set_crossfader(from, None);
            decks.engine().mixer_set_filter(Deck::A, from);
            decks.engine().mixer_set_filter(Deck::B, to);
            let mut out = decks.render(9_600);
            decks.engine().mixer_set_crossfader(to, None);
            decks.engine().mixer_set_filter(Deck::A, to);
            decks.engine().mixer_set_filter(Deck::B, from);
            out.extend(decks.render(9_600));
            out
        });
        assert_no_extra_spikes(&with, &without, what);
        assert!(max_step(&with, 2) < 1.1 * max_step(&without, 2), "{what}");
    }
}

#[test]
fn a_filter_swap_glides_and_so_does_a_second_one_half_way() {
    for second_after in [None, Some(3_600)] {
        let (with, without) = with_and_without(128, 0.0, |decks| {
            decks.engine().mixer_set_filter(Deck::A, -0.8);
            decks.engine().mixer_set_filter(Deck::B, 0.6);
            let mut out = decks.render(9_600);
            decks.engine().mixer_swap_filters();
            if let Some(frames) = second_after {
                out.extend(decks.render(frames));
                decks.engine().mixer_swap_filters();
            }
            out.extend(decks.render(9_600));
            out
        });
        assert_no_extra_spikes(&with, &without, "filter swap");
        assert!(max_step(&with, 2) < 1.1 * max_step(&without, 2), "swap, second {second_after:?}");
    }
}

/// The voice alone is the callback this mixer was put around.
#[test]
fn with_deck_b_empty_the_mixer_is_bit_identical_to_the_voice_alone() {
    let path = groove(2.0, 330.0);
    let source = decode_to_vec(&path, 0, RATE, 2);
    for block in [128usize, 441, 1_024] {
        let decks = TwoDecks::new(block);
        decks.play(Deck::A, &path, 0.0, 12_000);
        let mut lab = Lab::new(source.clone(), block, STRETCH_PRESET);
        for (tempo, semitones, key_lock) in [(1.0, 0.0, true), (1.08, 0.0, true), (0.95, 2.0, true), (1.03, 0.0, false), (1.0, 0.0, false)] {
            decks.engine().deck_set_tempo(Deck::A, tempo);
            decks.engine().deck_set_key_shift(Deck::A, semitones);
            decks.engine().deck_set_key_lock(Deck::A, key_lock);
            lab.set(tempo, semitones, key_lock);
            let blocks = RATE as usize / block;
            let mixed: Vec<f32> = (0..blocks).flat_map(|_| decks.render_block()).collect();
            let alone = lab.run_blocks(blocks);
            assert!(is_audible(&alone));
            assert!(mixed.iter().zip(&alone).all(|(a, b)| a.to_bits() == b.to_bits()), "block {block} tempo {tempo}");
        }
    }
}

#[test]
fn deck_a_passes_unchanged_through_every_switch_of_the_fast_path() {
    let (song, nothing) = (groove(2.0, 330.0), silence());
    let run = |actions: &[&dyn Fn(&TwoDecks)]| {
        let decks = TwoDecks::new(128);
        decks.play(Deck::A, &song, 0.0, 12_000);
        let mut out = decks.render(9_600);
        for action in actions {
            action(&decks);
            out.extend(decks.render(9_600));
        }
        out.extend(decks.render(9_600 * (3 - actions.len())));
        out
    };
    let untouched = run(&[]);
    let start_b = |decks: &TwoDecks| {
        decks.play(Deck::B, &nothing, 0.0, 12_000);
    };
    let stop_b = |decks: &TwoDecks| {
        decks.engine().deck_stop(Deck::B).unwrap();
    };
    assert_eq!(first_difference(&run(&[&start_b, &stop_b]), &untouched), None, "deck B starts and stops");
    let nudge = |decks: &TwoDecks| decks.engine().mixer_set_crossfader(-0.9, None);
    let back = |decks: &TwoDecks| decks.engine().mixer_set_crossfader(-1.0, None);
    assert_eq!(first_difference(&run(&[&nudge, &back]), &untouched), None, "crossfader off A and back");
    assert_eq!(first_difference(&run(&[&start_b, &nudge, &back]), &untouched), None, "crossfader with deck B running");

    let filter_in = |decks: &TwoDecks| decks.engine().mixer_set_filter(Deck::A, 0.05);
    let filter_out = |decks: &TwoDecks| decks.engine().mixer_set_filter(Deck::A, 0.0);
    let filtered = run(&[&filter_in, &filter_out]);
    let from = first_difference(&filtered, &untouched).expect("the filter did nothing") / 2;
    assert!((9_600..9_600 + 960).contains(&from), "filtered from frame {from}");
    let back_after = 9_600 * 2 + 960 + 256 + 64;
    assert_eq!(first_difference(&filtered[back_after * 2..], &untouched[back_after * 2..]), None, "not back to bit-exact");
    let change: Vec<f32> = filtered.iter().zip(&untouched).map(|(a, b)| a - b).collect();
    let step = max_step(&change, 2);
    assert!(step < 0.2 * max_step(&untouched, 2), "the filter jumped in or out: {step}");
    assert_no_extra_spikes(&filtered, &untouched, "filter in and out");
}

#[test]
fn deck_b_fades_in_and_out_over_deck_a() {
    let (a, b) = (tone(60.0, 0.4, 10), tone(90.0, 0.4, 10));
    let decks = TwoDecks::new(128);
    decks.engine().mixer_set_crossfader(0.0, None);
    decks.play(Deck::A, &a, 0.0, 10_000);
    let mut out = decks.render(4_800);
    for _ in 0..4 {
        decks.play(Deck::B, &b, 2.7, 10_000);
        out.extend(decks.render(4_900));
        decks.engine().deck_stop(Deck::B).unwrap();
        out.extend(decks.render(4_900));
    }
    let own_step = (2.0 * PI * (60.0 + 90.0) * 0.4 / RATE as f64) as f32;
    let fade_step = (0.4 * PI / 2.0 / DECLICK_FRAMES as f64) as f32;
    let step = max_step(&out, 2);
    assert!(step < own_step + fade_step, "step {step}, the tones make {own_step}");
}

#[test]
fn a_deck_that_stops_through_a_closed_filter_rings_out() {
    let decks = TwoDecks::new(128);
    decks.engine().mixer_set_filter(Deck::A, -1.0);
    decks.play(Deck::A, &tone(70.0, 0.9, 5), 0.0, 5_000);
    let mut out = decks.render(9_600);
    decks.engine().deck_pause(Deck::A).unwrap();
    out.extend(decks.render(24_000));
    let step = max_step(&out, 2);
    assert!(step < 1.1 * 0.9 * (2.0 * PI * 70.0 / RATE as f64) as f32, "step {step}");
    assert!(out[out.len() - 256..].iter().all(|s| *s == 0.0), "the deck never came to rest");
}

#[test]
fn the_filter_is_stable_at_low_device_rates_and_any_channel_count() {
    let samples = noise(6.0, 0.9);
    let path = audio_file("noise", 6.0, |n, c| samples[n as usize * 2 + c as usize]);
    for (rate, channels) in [(8_000u32, 2u16), (44_100, 2), (44_100, 1), (8_000, 8)] {
        let decks = TwoDecks::with_channels(128, channels);
        decks.engine().configure(rate, 128).unwrap();
        decks.engine().mixer_set_crossfader(0.0, None);
        for deck in DECKS {
            decks.play(deck, &path, 0.0, 6_000);
        }
        for (a, b) in [(1.0, -1.0), (-1.0, 1.0), (0.04, -0.04), (1.0, 1.0), (-1.0, -1.0)] {
            decks.engine().mixer_set_filter(Deck::A, a);
            decks.engine().mixer_set_filter(Deck::B, b);
            let out = decks.render(rate as usize / 4);
            assert!(out.iter().all(|s| s.is_finite() && s.abs() <= 1.0), "{rate} Hz, {channels} channels, {a} and {b}");
        }
        assert!(is_audible(&decks.render(1_024)));
    }
}

#[test]
fn a_rebuilt_output_keeps_the_mixer_and_the_loaded_tracks() {
    let (a, b) = (tone(440.0, 0.3, 10), tone(1_000.0, 0.2, 10));
    let grid = vec![GridBeat { time_ms: 0.0, bar_position: 1 }, GridBeat { time_ms: 500.0, bar_position: 2 }];
    let decks = TwoDecks::new(128);
    let engine = decks.engine();
    engine.mixer_set_crossfader(1.0, None);
    engine.mixer_set_filter(Deck::B, 1.0);
    engine.mixer_set_master(Deck::B);
    engine.deck_set_key_lock(Deck::B, false);
    engine.deck_set_sync(Deck::A, false);
    decks.play(Deck::A, &a, 0.0, 10_000);
    decks.play(Deck::B, &b, 0.0, 10_000);
    engine.deck_set_grid(Deck::B, &grid);
    decks.render(4_800);

    let reopen: [&dyn Fn(); 3] = [
        &|| {
            engine.configure(RATE, 256).unwrap();
        },
        &|| engine.set_output_device(Some("fake".into())).unwrap(),
        &|| decks.rig.backend.inject_error("unplugged"),
    ];
    for reopen in reopen {
        let position = decks.position(Deck::B);
        reopen();
        let halted = next_tick(&mut engine.lock(), engine.device_lost.load(Ordering::SeqCst)).0.unwrap();
        assert!(!halted.decks.a.playing && !halted.decks.b.playing);
        assert_eq!((halted.decks.b.position_ms, halted.decks.b.loaded), (position, true));
        assert_eq!((halted.master, halted.decks.a.sync), (Deck::B, SyncState::Off));

        decks.play(Deck::A, &a, 0.0, 10_000);
        decks.play(Deck::B, &b, position, 10_000);
        let start = decks.render(1_024);
        assert!(start.iter().all(|s| s.abs() < 0.01), "crossfader or filter opened at their start values");
        let out = decks.render(9_600);
        assert_level(&out, 440.0, 0.0, "deck A behind the crossfader");
        assert_level(&out, 1_000.0, 0.0, "deck B behind its filter");
        let inner = engine.lock();
        assert_eq!((inner.mixer.crossfader().0, inner.mixer.filter(Deck::B)), (1.0, 1.0));
        assert!(!inner.deck(Deck::B).tempo.target().key_lock);
        assert!(inner.deck(Deck::B).grid.is_some(), "the grid was lost with the output");
    }
    assert_eq!(decks.rig.backend.opens.load(Ordering::SeqCst), 4);
}

#[test]
fn the_master_hands_over_in_the_buffer_its_track_ends_in() {
    for block in [128usize, 1_024] {
        for early_end_ms in [None, Some(400)] {
            let decks = TwoDecks::new(block);
            let short = audio_file("half_second", 0.5, |n, _| (n as f32 * 0.05).sin() * 0.3);
            let last_ms = early_end_ms.unwrap_or(500);
            decks.play(Deck::B, &tone(1_000.0, 0.2, 10), 0.0, 10_000);
            // Half a second of audio: it ends with the audio when the tagged length is too long.
            decks.play(Deck::A, &short, 0.0, early_end_ms.unwrap_or(900));
            let mut frames = 0;
            while decks.is_playing(Deck::A) {
                assert_eq!(decks.master(), Deck::A);
                frames += decks.render_block().len() / 2;
                assert!(frames < RATE as usize, "deck A never ended");
            }
            assert_eq!(frames, (last_ms as usize * 48).div_ceil(block) * block, "block {block}, end {last_ms} ms");
            assert_eq!(decks.master(), Deck::B);
            let tick = decks.tick();
            assert!(!tick.decks.a.playing && tick.decks.a.loaded && tick.decks.b.playing);
            assert_eq!((tick.decks.a.position_ms, tick.master), (last_ms as f64, Deck::B));
        }
    }
}

#[test]
fn the_master_moves_when_it_stops_or_fails_but_not_when_it_pauses_or_starts_again() {
    let decks = TwoDecks::new(128);
    let song = tone(440.0, 0.3, 10);
    for deck in DECKS {
        decks.play(deck, &song, 0.0, 10_000);
    }
    decks.render(1_024);
    decks.engine().deck_pause(Deck::A).unwrap();
    decks.render(1_024);
    assert_eq!(decks.master(), Deck::A, "a pause moved the Master");
    decks.play(Deck::A, &song, 2_000.0, 10_000);
    decks.play(Deck::A, &song, 3_000.0, 10_000);
    decks.render(1_024);
    assert_eq!(decks.master(), Deck::A, "a restart moved the Master");
    decks.engine().deck_stop(Deck::A).unwrap();
    assert_eq!(decks.master(), Deck::B);

    let broken = scratch("mixer_broken.wav");
    std::fs::write(&broken, [7u8; 600]).unwrap();
    decks.play(Deck::A, &song, 0.0, 10_000);
    decks.play(Deck::B, &broken, 0.0, 10_000);
    assert!(wait_until(Duration::from_secs(5), || {
        decks.rig.backend.render_frames(128);
        decks.master() == Deck::A
    }));
    assert!(!decks.is_playing(Deck::B));
    let errors = decks.rig.events.errors.lock().unwrap();
    assert_eq!(errors.iter().map(|e| e.deck).collect::<Vec<_>>(), [Some(Deck::B)]);

    decks.engine().deck_stop(Deck::A).unwrap();
    assert_eq!(decks.master(), Deck::A, "handed over to a deck that does not play");
}

#[test]
fn a_tick_never_shows_the_state_before_its_sequence_number() {
    let decks = TwoDecks::new(128);
    let song = tone(440.0, 0.3, 40);
    // Each round is a play, a seek, a pause and a move of the paused deck; the pause (every third
    // of four) rests near where the seek went.
    let target_of = |seq: u64| (((seq - (seq % 4 == 3) as u64) * 7) % 38) as f64 * 1_000.0;
    let stop = AtomicBool::new(false);
    let checked = AtomicUsize::new(0);
    thread::scope(|scope| {
        scope.spawn(|| {
            while !stop.load(Ordering::SeqCst) {
                decks.rig.backend.render_frames(128);
                thread::sleep(Duration::from_micros(300));
            }
        });
        scope.spawn(|| {
            let mut last = [0; 2];
            while !stop.load(Ordering::SeqCst) {
                let Some(tick) = next_tick(&mut decks.engine().lock(), false).0 else { continue };
                for (deck, last) in [&tick.decks.a, &tick.decks.b].into_iter().zip(&mut last) {
                    assert!(deck.seq >= *last);
                    *last = deck.seq;
                    if deck.loaded {
                        let past = deck.position_ms - target_of(deck.seq);
                        assert!((0.0..900.0).contains(&past), "seq {}: {past} ms past its target", deck.seq);
                        checked.fetch_add(1, Ordering::SeqCst);
                    }
                }
            }
        });
        let mut last = [0; 2];
        for round in 0..1_500 {
            for deck in DECKS {
                let seq = &mut last[deck.index()];
                let target = target_of(*seq + 1);
                let returned = match round % 3 {
                    0 => decks.play(deck, &song, target, 40_000),
                    1 => decks.seek(deck, target),
                    _ => {
                        let paused = decks.engine().deck_pause(deck).unwrap();
                        assert_eq!(paused.seq, *seq + 1);
                        *seq += 1;
                        decks.engine().deck_set_position(deck, target_of(*seq + 1)).unwrap()
                    }
                };
                *seq += 1;
                assert_eq!(returned, *seq);
            }
            thread::sleep(Duration::from_micros(200));
        }
        stop.store(true, Ordering::SeqCst);
    });
    assert!(checked.load(Ordering::SeqCst) > 1_000);
}

#[test]
fn no_thread_is_left_when_nothing_plays() {
    let decks = TwoDecks::new(128);
    let song = tone(440.0, 0.3, 40);
    let pump_until_idle = || {
        wait_until(Duration::from_secs(5), || {
            decks.rig.backend.render_frames(128);
            decks.engine().live_thread_count() == 0
        })
    };
    for deck in DECKS {
        decks.play(deck, &song, 0.0, 40_000);
    }
    decks.render(9_600);
    assert_eq!(decks.engine().live_thread_count(), 3, "two decoders and one ticker");
    decks.engine().deck_pause(Deck::A).unwrap();
    decks.engine().deck_pause(Deck::B).unwrap();
    assert!(pump_until_idle(), "paused decks kept a thread");
    let last = decks.rig.events.ticks.lock().unwrap().last().unwrap().clone();
    assert!(!last.decks.a.playing && !last.decks.b.playing && last.level_left == 0.0);
    assert!(last.decks.a.loaded && last.decks.b.loaded);
    let ticks = decks.rig.events.tick_count();
    thread::sleep(Duration::from_millis(200));
    assert_eq!(decks.rig.events.tick_count(), ticks);

    decks.play(Deck::B, &song, 39_900.0, 40_000);
    assert!(pump_until_idle(), "a track that ended kept a thread");
    let last = decks.rig.events.ticks.lock().unwrap().last().unwrap().clone();
    assert_eq!((last.decks.b.playing, last.decks.b.position_ms), (false, 40_000.0));
}

#[test]
fn a_tempo_set_while_a_deck_is_silent_is_there_when_it_starts() {
    let decks = TwoDecks::new(128);
    decks.render(96_000);
    decks.engine().deck_set_tempo(Deck::B, 1.25);
    decks.engine().deck_set_key_lock(Deck::B, false);
    decks.render(48_000);
    decks.engine().mixer_set_crossfader(1.0, None);
    decks.play(Deck::B, &tone(1_000.0, 0.2, 10), 0.0, 10_000);
    decks.render(256);
    assert!((decks.tick().decks.b.tempo_ratio - 1.25).abs() < 1e-6);
    let out = decks.render(9_600);
    assert_level(&out, 1_250.0, 0.2, "varispeed deck B");
    assert_eq!(decks.tick().decks.a.tempo_ratio, 1.0);
}

/// `cargo test --release ... report_cost_of_the_second_deck -- --ignored --nocapture`
#[test]
#[ignore = "prints callback times, meaningful in release only"]
fn report_cost_of_the_second_deck() {
    let song = tone(330.0, 0.4, 60);
    type Setup = fn(&TwoDecks, &Path);
    let cases: [(&str, Setup); 6] = [
        ("both decks empty", |_, _| {}),
        ("A at 1.00x, B empty", |d, p| {
            d.play(Deck::A, p, 0.0, 60_000);
        }),
        ("A at 1.08x, B empty", |d, p| {
            d.engine().set_tempo(1.08);
            d.play(Deck::A, p, 0.0, 60_000);
        }),
        ("A at 1.00x with filter, B empty", |d, p| {
            d.engine().mixer_set_filter(Deck::A, -0.5);
            d.play(Deck::A, p, 0.0, 60_000);
        }),
        ("A and B at 1.00x", |d, p| {
            d.engine().mixer_set_crossfader(0.0, None);
            d.play(Deck::A, p, 0.0, 60_000);
            d.play(Deck::B, p, 0.0, 60_000);
        }),
        ("A and B at 1.08x with filters", |d, p| {
            d.engine().mixer_set_crossfader(0.0, None);
            for deck in DECKS {
                d.engine().deck_set_tempo(deck, 1.08);
                d.engine().mixer_set_filter(deck, 0.4);
                d.play(deck, p, 0.0, 60_000);
            }
        }),
    ];
    for block in [128usize, 512] {
        for (label, setup) in &cases {
            let decks = TwoDecks::new(block);
            setup(&decks, &song);
            decks.render(48_000);
            let mut buf = vec![0.0f32; block * 2];
            let mut nanos: Vec<u64> = (0..20 * RATE as usize / block)
                .map(|_| {
                    decks.wait_for_decoders();
                    let started = Instant::now();
                    decks.rig.backend.render_into(&mut buf);
                    started.elapsed().as_nanos() as u64
                })
                .collect();
            nanos.sort_unstable();
            let budget = block as f64 / RATE as f64 * 1e9;
            let mean = nanos.iter().sum::<u64>() as f64 / nanos.len() as f64;
            let p99 = nanos[nanos.len() * 99 / 100] as f64;
            println!(
                "COST {block} frames, {label}: mean {:.2} us ({:.2} %), p99 {:.2} us ({:.2} %)",
                mean / 1e3, mean / budget * 100.0, p99 / 1e3, p99 / budget * 100.0
            );
        }
    }
}

#[cfg(all(target_os = "linux", target_env = "gnu"))]
#[test]
#[ignore = "prints the memory one deck takes when the output opens"]
fn report_memory_of_one_deck() {
    let in_use = || {
        let info = unsafe { libc::mallinfo2() };
        info.uordblks + info.hblkhd
    };
    let voice = || new_voice(Arc::new(TempoParams::new()), RATE, 2, STRETCH_PRESET);
    // The first voice also builds the resampler tables both decks share.
    let first = voice();
    let before = in_use();
    let second = voice();
    println!("MEMORY one deck at {RATE} Hz stereo: {:.2} MB", (in_use() - before) as f64 / 1e6);
    drop((first, second));
}
