//! The sound checks behind the two-deck player: offline renders through the real callback on the
//! fake device, with generated audio. Every bar is printed with its number and a missed one fails
//! the test. Results and bars: `docs/architecture/transition-engine-2026-12.md`.
//!
//! `cargo test --release -p pioneer-test-ui --bin pioneer-test-ui lab_decks_ -- --ignored --nocapture`
//!
//! Two rigs. The paced one renders a buffer only when every playing deck has plenty in its ring, so
//! a slow decoder never fakes a result. The other one runs at the device's pace and holds the first
//! audio of a starting deck back for 40 ms, as a real machine does.

use super::mixer_tests::TwoDecks;
use super::sync_tests::*;
use super::tempo_lab::hf_spike_positions;
use super::tempo_tests::{cents, left, zero_cross_freq, Lab};
use super::tests::{decode_to_vec, memory_events_during, peak, scratch, wait_until, write_wav};
use super::*;

use std::f64::consts::PI;
use std::fmt::Display;
use std::path::{Path, PathBuf};

const RATE: u32 = 48_000;
const LATE: Duration = Duration::from_millis(40);

/// One table of results. While it lives no other lab test runs, so timings are not disturbed.
struct Report {
    rows: Vec<String>,
    missed: Vec<String>,
    _alone: MutexGuard<'static, ()>,
}

impl Report {
    fn new(title: &str) -> Self {
        static ALONE: Mutex<()> = Mutex::new(());
        let alone = lock_ignoring_poison(&ALONE);
        Self { rows: vec![format!("\n### {title}\n\n| Check | Result | Bar | |\n|---|---|---|---|")], missed: Vec::new(), _alone: alone }
    }

    fn bar(&mut self, check: impl Display, result: impl Display, bar: &str, met: bool) {
        let row = format!("| {check} | {result} | {bar} | {} |", if met { "met" } else { "NOT MET" });
        if !met {
            self.missed.push(row.clone());
        }
        self.rows.push(row);
    }

    fn note(&mut self, check: impl Display, result: impl Display) {
        self.rows.push(format!("| {check} | {result} | - | |"));
    }

    fn finish(self) {
        println!("{}\n", self.rows.join("\n"));
        assert!(self.missed.is_empty(), "bars not met:\n{}", self.missed.join("\n"));
    }
}

// ---- Generated audio. Times are seconds since the start of the event.

fn white(n: i64) -> f64 {
    let mut x = (n as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    ((x ^ (x >> 31)) >> 11) as f64 / (1u64 << 52) as f64 - 1.0
}

fn attack_decay(t: f64, attack: f64, decay: f64) -> f64 {
    if t < 0.0 { 0.0 } else { (1.0 - (-t * attack).exp()) * (-t * decay).exp() }
}

/// Over after 400 ms, before the next beat cuts it off.
fn kick(t: f64) -> f64 {
    (1.0 - t / 0.4).clamp(0.0, 1.0) * attack_decay(t, 1_500.0, 9.0) * (2.0 * PI * (45.0 * t + 110.0 / 35.0 * (1.0 - (-35.0 * t).exp()))).sin()
}

fn click(t: f64) -> f64 {
    let half = 32.0 / 48_000.0;
    if t.abs() < half { (PI * t / half / 2.0).cos().powi(2) * (2.0 * PI * 1_500.0 * t).sin() } else { 0.0 }
}

fn hat(t: f64, n: i64) -> f64 {
    attack_decay(t, 3_000.0, 60.0) * white(n)
}

fn clap(t: f64, n: i64) -> f64 {
    attack_decay(t, 3_000.0, 25.0) * 0.4 * (0..4).map(|back| white(n - back)).sum::<f64>()
}

/// Pink within 0.5 dB (Kellet's filter), peaks near full scale at level 1.
fn pink(frames: usize, level: f64) -> Vec<f32> {
    let mut b = [0.0f64; 7];
    (0..frames)
        .map(|n| {
            let w = white(n as i64);
            b[0] = 0.99886 * b[0] + w * 0.0555179;
            b[1] = 0.99332 * b[1] + w * 0.0750759;
            b[2] = 0.96900 * b[2] + w * 0.1538520;
            b[3] = 0.86650 * b[3] + w * 0.3104856;
            b[4] = 0.55000 * b[4] + w * 0.5329522;
            b[5] = -0.7616 * b[5] - w * 0.0168980;
            let pink = b.iter().sum::<f64>() + w * 0.5362;
            b[6] = w * 0.115926;
            (0.11 * level * pink).clamp(-level, level) as f32
        })
        .collect()
}

fn sine(hz: f64, t: f64) -> f64 {
    (2.0 * PI * hz * t).sin()
}

/// A file with the same audio on both channels.
fn mono_file(name: &str, rate: u32, seconds: f64, sample: impl Fn(f64, i64) -> f64) -> PathBuf {
    let path = scratch(&format!("lab_{name}.wav"));
    write_wav(&path, rate, 2, (rate as f64 * seconds) as u32, |n, _| sample(n as f64 / rate as f64, n as i64) as f32);
    path
}

fn even_grid(bpm: f64, first_ms: f64, seconds: f64) -> Vec<GridBeat> {
    (0..((seconds * 1000.0 - first_ms) * bpm / 60_000.0) as usize)
        .map(|i| GridBeat { time_ms: first_ms + i as f64 * 60_000.0 / bpm, bar_position: (i % 4) as u8 + 1 })
        .collect()
}

fn moved(grid: &[GridBeat], by_ms: f64) -> Vec<GridBeat> {
    grid.iter().map(|b| GridBeat { time_ms: b.time_ms + by_ms, ..*b }).collect()
}

#[derive(Clone, Copy, PartialEq)]
enum Material {
    /// Steady tones, where the smallest jump shows.
    Tones,
    /// Kick, hat, bass and a chord.
    Groove,
    /// Noise below 300 Hz; in brighter noise the detector does not see a cut.
    LowNoise,
}

impl Material {
    fn name(self) -> &'static str {
        match self {
            Material::Tones => "tones",
            Material::Groove => "groove",
            Material::LowNoise => "low noise",
        }
    }

    fn song(self, id: usize, bpm: f64, first_ms: f64, seconds: f64) -> Song {
        let root = 55.0 * ((id * 5 % 12) as f64 / 12.0).exp2();
        let chord = move |t: f64| [6.0, 7.2, 9.0].iter().map(|m| sine(root * m, t)).sum::<f64>();
        let name = format!("{}_{id}_{bpm}_{seconds}", self.name().replace(' ', "_"));
        let path = match self {
            Material::Tones => mono_file(&name, RATE, seconds, |t, _| 0.2 * sine(root * 4.0, t) + 0.05 * chord(t)),
            Material::LowNoise => {
                let mut noise = pink((RATE as f64 * seconds) as usize + id * 1_000, 0.999);
                for _ in 0..3 {
                    let mut low = 0.0;
                    noise.iter_mut().for_each(|s| {
                        low += (*s - low) * 0.039;
                        *s = low;
                    });
                }
                mono_file(&name, RATE, seconds, |_, n| noise[n as usize + id * 1_000] as f64)
            }
            Material::Groove => mono_file(&name, RATE, seconds, |t, n| {
                let beat = 60.0 / bpm;
                let since = |offset: f64| (t - first_ms / 1000.0 - offset).rem_euclid(beat);
                0.3 * kick(since(0.0)) + 0.06 * hat(since(beat / 2.0), n) + 0.07 * sine(root, t) + 0.02 * chord(t)
            }),
        };
        Song { path, grid: even_grid(bpm, first_ms, seconds), duration_ms: (seconds * 1000.0) as u64 }
    }
}

// ---- 1. Phase

/// Each deck B click against the deck A click it belongs to, in ms. The pairs are counted off from
/// the first one, so a beat that slips shows as a whole beat.
fn paired_offsets(out: &[f32]) -> Vec<f64> {
    let (a, b) = (heard_clicks(out, Deck::A, 0.1), heard_clicks(out, Deck::B, 0.1));
    let first = (0..a.len()).min_by(|i, j| (a[*i] - b[0]).abs().total_cmp(&(a[*j] - b[0]).abs())).unwrap();
    assert!((a.len() - first).abs_diff(b.len()) <= 1, "{} beats on deck A, {} on deck B", a.len() - first, b.len());
    b.iter().zip(&a[first..]).map(|(b, a)| (b - a) * 1000.0 / RATE as f64).collect()
}

/// Slope of the best line through evenly spaced values, from the first to the last one.
fn trend(values: &[f64]) -> f64 {
    let middle = (values.len() - 1) as f64 / 2.0;
    let (mut xy, mut xx) = (0.0, 0.0);
    for (i, y) in values.iter().enumerate() {
        xy += (i as f64 - middle) * y;
        xx += (i as f64 - middle).powi(2);
    }
    xy / xx * (values.len() - 1) as f64
}

const FIVE_MINUTES: f64 = 300_000.0;

fn lock_bars(report: &mut Report, what: &str, offsets: &[f64], beats: f64) {
    let (mean, worst, trend) = (mean(offsets), worst(offsets), trend(offsets));
    report.bar(
        what,
        format!("mean {mean:+.3} ms, worst {worst:.3} ms, trend {trend:+.3} ms, {} beats", offsets.len()),
        "mean < 0.5, worst < 2, trend < 0.1 ms, no beat slips",
        mean.abs() < 0.5 && worst < 2.0 && trend.abs() < 0.1 && (offsets.len() as f64 - beats).abs() <= 2.0,
    );
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_stay_locked_for_five_minutes() {
    let mut report = Report::new("Phase over 5 minutes, 120 BPM (48 kHz file, Master) against 126 BPM (44.1 kHz file)");
    let (a, b) = (clicks(Deck::A, RATE, 120.0, 130.0, 340.0), clicks(Deck::B, 44_100, 126.0, 350.0, 340.0));
    let cases = [true, false].map(|lock| [0.92, 1.0, 1.08].map(|ratio| (lock, ratio))).concat();
    let results: Vec<Vec<f64>> = thread::scope(|scope| {
        let runs = cases.iter().map(|(lock, ratio)| {
            let (a, b) = (&a, &b);
            scope.spawn(move || {
                let decks = mixing(256);
                for deck in DECKS {
                    decks.engine().deck_set_key_lock(deck, *lock);
                }
                play(&decks, Deck::A, a, 0.0, Align::None);
                decks.engine().deck_set_tempo(Deck::A, *ratio);
                render_ms(&decks, 1_500.0);
                play(&decks, Deck::B, b, 0.0, Align::Beat);
                paired_offsets(&render_ms(&decks, FIVE_MINUTES))
            })
        });
        runs.collect::<Vec<_>>().into_iter().map(|run| run.join().unwrap()).collect()
    });
    for ((lock, ratio), offsets) in cases.iter().zip(results) {
        let what = format!("Master at {ratio}, key lock {}", if *lock { "on" } else { "off" });
        lock_bars(&mut report, &what, &offsets, 600.0 * ratio);
    }
    report.finish();
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_at_the_same_tempo_never_stretch() {
    let mut report = Report::new("Equal tempos over 5 minutes, 125 against 125 BPM");
    let (a, b) = (clicks(Deck::A, RATE, 125.0, 130.0, 310.0), clicks(Deck::B, 44_100, 125.0, 350.0, 310.0));
    let decks = mixing(256);
    play(&decks, Deck::A, &a, 0.0, Align::None);
    render_ms(&decks, 700.0);
    play(&decks, Deck::B, &b, 1_000.0, Align::Beat);
    let offsets = paired_offsets(&render_ms(&decks, FIVE_MINUTES));
    lock_bars(&mut report, "Key lock on", &offsets, 625.0);
    let stretched = DECKS.map(|deck| stretched_chunks(&decks, deck));
    report.bar("Chunks out of the stretcher, deck A and B", format!("{stretched:?}"), "0", stretched == [0, 0]);
    report.finish();
}

struct FollowedGrid {
    offsets: Vec<f64>,
    worst_error_ms: f64,
    largest_step: f64,
    always_locked: bool,
}

/// Deck B from its first sample to its last one, looked at after every buffer.
fn follow_to_the_end(a: &Song, b: &Song) -> FollowedGrid {
    let decks = mixing(128);
    play(&decks, Deck::A, a, 0.0, Align::None);
    render_ms(&decks, 1_000.0);
    play(&decks, Deck::B, b, 0.0, Align::Beat);
    let mut result = FollowedGrid { offsets: Vec::new(), worst_error_ms: 0.0, largest_step: 0.0, always_locked: true };
    let mut out = Vec::new();
    let mut last_ratio = None;
    while decks.is_playing(Deck::B) {
        let block = decks.render(128);
        let sounds = last_ratio.is_some() || tick_of(&decks, Deck::B).position_ms > 0.0 && !decks_wait(&decks, Deck::B);
        out.extend(block);
        if !sounds {
            continue;
        }
        let tick = tick_of(&decks, Deck::B);
        if !tick.playing {
            break;
        }
        result.always_locked &= tick.sync == SyncState::Locked;
        result.worst_error_ms = result.worst_error_ms.max(tick.phase_error_ms.abs() as f64);
        let ratio = tick.tempo_ratio as f64;
        if let Some(last) = last_ratio.replace(ratio) {
            result.largest_step = result.largest_step.max((ratio - last as f64).abs());
        }
    }
    result.offsets = paired_offsets_until_b_ends(&out);
    result
}

/// The deck has not made a sound yet.
fn decks_wait(decks: &TwoDecks, deck: Deck) -> bool {
    let inner = decks.engine().lock();
    let state = inner.deck(deck);
    let heard = inner.positions.read()[deck.index()];
    state.stream.is_none_or(|s| heard.generation != s.generation || heard.frames <= s.lead_in_frames as f64)
}

fn paired_offsets_until_b_ends(out: &[f32]) -> Vec<f64> {
    let a = heard_clicks(out, Deck::A, 0.1);
    heard_clicks(out, Deck::B, 0.1).into_iter().map(|at| ms_to_nearest(at, &a)).collect()
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_follow_any_grid_from_the_first_sample_to_the_last() {
    let mut report = Report::new("Grids that start late or move, 120 BPM Master, 3 minutes");
    let seconds = 180.0;
    let a = clicks(Deck::A, RATE, 120.0, 130.0, seconds + 20.0);
    let drifting = |whole_ms: bool| {
        let mut beats = vec![350.0];
        while beats[beats.len() - 1] < seconds * 1000.0 - 1_000.0 {
            let at = beats[beats.len() - 1];
            beats.push(at + 60_000.0 / (126.0 * (1.0 + 0.02 * at / seconds / 1000.0)));
        }
        let song = clicks_at("drifting", Deck::B, RATE, seconds, beats);
        if whole_ms { song.with_whole_ms() } else { song }
    };
    // One cent of pitch is a ratio of 0.00058.
    let step_bar = 0.00058;
    let songs = [
        ("First beat at 350 ms, 126 BPM", clicks(Deck::B, RATE, 126.0, 350.0, seconds)),
        ("126 BPM drifting by 2 %", drifting(false)),
        ("The same grid in whole ms, as the library stores it", drifting(true)),
    ];
    for (what, b) in &songs {
        let found = follow_to_the_end(&a, b);
        report.bar(
            what,
            format!(
                "engine at most {:.3} ms out, clicks mean {:+.3} ms, worst {:.3} ms, always locked: {}",
                found.worst_error_ms, mean(&found.offsets), worst(&found.offsets), found.always_locked
            ),
            "mean < 0.5, worst < 2 ms, from the first sample to the last",
            found.always_locked && found.worst_error_ms < 2.0 && mean(&found.offsets).abs() < 0.5 && worst(&found.offsets) < 2.0,
        );
        let step = format!("{:.5} per 128 frames", found.largest_step);
        report.bar(format!("{what}: largest step of the rate"), step, "< 0.00058 (1 cent)", found.largest_step < step_bar);
    }
    report.finish();
}

// ---- 2. Half and double time

/// The clicks of the slower deck against the nearest ones of the faster deck, deck B minus deck A,
/// from deck B's first click on.
fn shared_beat_offsets(out: &[f32], bpm_a: f64, bpm_b: f64) -> Vec<f64> {
    let (a, b) = (heard_clicks(out, Deck::A, 0.1), heard_clicks(out, Deck::B, 0.1));
    let (from, to) = (b[0] - 3_000.0, a[a.len() - 1].min(b[b.len() - 1]) + 3_000.0);
    let between = |x: &[f64]| x.iter().copied().filter(|at| (from..to).contains(at)).collect::<Vec<_>>();
    if bpm_b > 1.41 * bpm_a {
        between(&a).into_iter().map(|at| -ms_to_nearest(at, &b)).collect()
    } else {
        between(&b).into_iter().map(|at| ms_to_nearest(at, &a)).collect()
    }
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_lock_at_half_and_double_time() {
    let mut report = Report::new("Half and double time, 60 s");
    for (bpm_a, bpm_b, ratio) in [(140.0, 70.0, 1.0), (70.0, 140.0, 1.0), (140.0, 72.0, 70.0 / 72.0), (70.0, 136.0, 140.0 / 136.0)] {
        let decks = mixing(256);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, bpm_a, 130.0, 70.0), 0.0, Align::None);
        render_ms(&decks, 1_300.0);
        play(&decks, Deck::B, &clicks(Deck::B, RATE, bpm_b, 350.0, 70.0), 0.0, Align::Beat);
        let offsets = shared_beat_offsets(&render_ms(&decks, 60_000.0), bpm_a, bpm_b);
        let base = tick_of(&decks, Deck::B).base_ratio as f64;
        report.bar(
            format!("{bpm_a} BPM Master, {bpm_b} BPM follower"),
            format!("ratio {base:.4}, {} shared beats, mean {:+.3} ms, worst {:.3} ms", offsets.len(), mean(&offsets), worst(&offsets)),
            &format!("ratio {ratio:.4}, mean < 0.5, worst < 2 ms"),
            (base - ratio).abs() < 1e-5 && offsets.len() >= 65 && mean(&offsets).abs() < 0.5 && worst(&offsets) < 2.0,
        );
    }
    report.finish();
}

// ---- 3. Aligned starts, with a decoder that is 40 ms late

#[derive(Clone, Copy, Debug, PartialEq)]
enum StartBy {
    Play,
    Seek,
}

struct Started {
    offsets: Vec<f64>,
    bar_offsets: Vec<f64>,
    /// How far the reported position is from the clicks heard, deck B's own time.
    reported_ms: Vec<f64>,
}

fn start_late(bpm_a: f64, bpm_b: f64, by: StartBy, align: Align, wait_ms: f64) -> Started {
    let decks = mixing(128);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, bpm_a, 130.0, 40.0), 0.0, Align::None);
    let song = clicks(Deck::B, RATE, bpm_b, 350.0, 60.0);
    if by == StartBy::Seek {
        play(&decks, Deck::B, &song, 20_000.0, Align::None);
        render_ms(&decks, 300.0);
        decks.engine().deck_pause(Deck::B).unwrap();
    }
    render_ms(&decks, wait_ms);
    decks.engine().lock().deck_mut(Deck::B).decode_delay = LATE;
    let target_ms = if align == Align::Bar { song.grid[8].time_ms } else { 4_321.0 };
    match by {
        StartBy::Play => play(&decks, Deck::B, &song, target_ms, align),
        StartBy::Seek => seek(&decks, Deck::B, target_ms, align),
    }
    let mut out = render_paced(&decks, 500.0);
    out.extend(render_ms(&decks, 9_000.0));

    let end = tick_of(&decks, Deck::B);
    let frames = out.len() as f64 / 2.0;
    let table = song.table();
    let reported_ms = heard_clicks(&out, Deck::B, 0.1)
        .into_iter()
        .map(|at| {
            let beat = table.beat_coord(end.position_ms - (frames - at) * 1000.0 / RATE as f64 * end.base_ratio as f64);
            (beat - beat.round()) * 60_000.0 / bpm_b
        })
        .collect();
    let half_bar_ms = if bpm_b > 1.41 * bpm_a { 120_000.0 / bpm_a } else { f64::INFINITY };
    let bars_a = heard_clicks(&out, Deck::A, 0.55);
    let bar_offsets = heard_clicks(&out, Deck::B, 0.55)
        .into_iter()
        .map(|at| ms_to_nearest(at, &bars_a))
        .map(|off| if off.abs() > half_bar_ms / 2.0 { off.abs() - half_bar_ms } else { off })
        .collect();
    Started { offsets: shared_beat_offsets(&out, bpm_a, bpm_b), bar_offsets, reported_ms }
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_start_on_the_beat_with_a_slow_decoder() {
    let mut report = Report::new("Aligned starts and seeks on a running deck, first audio 40 ms late");
    let tempos = [(120.0, 126.0), (125.0, 125.0), (60.0, 62.0), (140.0, 72.0), (70.0, 136.0), (140.0, 70.0)];
    let ways = [(StartBy::Play, Align::Beat), (StartBy::Seek, Align::Beat), (StartBy::Play, Align::Bar), (StartBy::Seek, Align::Bar)];
    for (bpm_a, bpm_b) in tempos {
        let results: Vec<Vec<Started>> = thread::scope(|scope| {
            let runs = ways.map(|(by, align)| {
                scope.spawn(move || [700.0, 1_930.0, 3_333.0].map(|wait_ms| start_late(bpm_a, bpm_b, by, align, wait_ms)).into())
            });
            runs.into_iter().map(|run| run.join().unwrap()).collect()
        });
        for ((by, align), starts) in ways.iter().zip(&results) {
            let firsts: Vec<f64> = starts.iter().map(|s| s.offsets[0]).collect();
            let all: Vec<f64> = starts.iter().flat_map(|s| s.offsets.clone()).collect();
            let reported: Vec<f64> = starts.iter().flat_map(|s| s.reported_ms.clone()).collect();
            let mut result = format!(
                "first beat at most {:.3} ms off, any beat {:.3} ms, position {:.3} ms",
                worst(&firsts), worst(&all), worst(&reported)
            );
            let mut met = worst(&firsts) < 2.0 && worst(&all) < 2.0 && worst(&reported) < 2.0;
            if *align == Align::Bar {
                let bars: Vec<f64> = starts.iter().flat_map(|s| s.bar_offsets.clone()).collect();
                result += &format!(", bars {:.3} ms", worst(&bars));
                met &= starts.iter().all(|s| !s.bar_offsets.is_empty()) && worst(&bars) < 2.0;
            }
            report.bar(format!("{bpm_a} and {bpm_b} BPM, {by:?}, {align:?}, 3 moments"), result, "< 2 ms", met);
        }
    }

    for (bpm_a, bpm_b) in [(127.2, 120.0), (110.4, 120.0), (125.0, 125.0), (70.0, 136.0)] {
        let decks = mixing(128);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, bpm_a, 130.0, 40.0), 0.0, Align::None);
        render_ms(&decks, 900.0);
        decks.engine().lock().deck_mut(Deck::B).decode_delay = LATE;
        play(&decks, Deck::B, &tone(Deck::B, 1_000.0, bpm_b, 40.0), 4_000.0, Align::Bar);
        let mut out = Vec::new();
        let mut first_ratio = None;
        while out.len() < RATE as usize {
            let block = render_paced(&decks, 128.0 * 1000.0 / RATE as f64 + 0.01);
            if first_ratio.is_none() && peak(&channel(&block, Deck::B)) > 1e-3 {
                first_ratio = Some(tick_of(&decks, Deck::B).tempo_ratio as f64);
            }
            out.extend(block);
        }
        let heard = channel(&out, Deck::B);
        let first = heard.iter().position(|s| s.abs() > 1e-3).unwrap();
        let base = tick_of(&decks, Deck::B).base_ratio as f64;
        let pitch = |from_ms: usize, to_ms: usize| cents(zero_cross_freq(&heard, first + from_ms * 48, first + to_ms * 48), 1_000.0);
        let ratio_off = (first_ratio.unwrap() / base - 1.0).abs();
        report.bar(
            format!("{bpm_a} and {bpm_b} BPM: first audio, ratio {base:.4}"),
            format!("rate {:.4} % off, pitch {:+.1} cents in the first 10 ms, {:+.1} in the next 30", ratio_off * 100.0, pitch(0, 10), pitch(10, 40)),
            "rate < 0.1 % off, pitch < 15 and < 10 cents",
            ratio_off < 1e-3 && pitch(0, 10).abs() < 15.0 && pitch(10, 40).abs() < 10.0,
        );
    }
    report.finish();
}

// ---- 4. Tempo and grid changes

struct Disturbed {
    furthest_ms: f64,
    /// From the end of the change until the error stays below 1 ms.
    back_after_s: f64,
}

/// `change` is called every 10 ms with the time since the start, for `change_ms`.
fn disturb(bpm_b: f64, change_ms: f64, change: &dyn Fn(&TwoDecks, &Song, f64)) -> Disturbed {
    let decks = mixing(120);
    let b = clicks(Deck::B, RATE, bpm_b, 350.0, 40.0);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 40.0), 0.0, Align::None);
    render_ms(&decks, 700.0);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    render_ms(&decks, 3_000.0);
    let mut result = Disturbed { furthest_ms: 0.0, back_after_s: 0.0 };
    for step in 0..((change_ms + 4_000.0) / 10.0) as usize {
        let at_ms = step as f64 * 10.0;
        if at_ms <= change_ms {
            change(&decks, &b, at_ms);
        }
        for part in 0..4 {
            decks.render(120);
            let error = tick_of(&decks, Deck::B).phase_error_ms.abs() as f64;
            result.furthest_ms = result.furthest_ms.max(error);
            if error > 1.0 {
                result.back_after_s = ((at_ms + (part + 1) as f64 * 2.5 - change_ms) / 1000.0).max(0.0);
            }
        }
    }
    result
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_lock_again_after_changes() {
    let mut report = Report::new("Changes while locked, 120 BPM Master");
    // The tempo fader from 0 to +8 % to -8 % and back to 0.
    let sweep = |ms: f64, of_ms: f64| {
        let x = ms / of_ms * 4.0;
        1.0 + 0.08 * if x < 1.0 { x } else if x < 3.0 { 2.0 - x } else { x - 4.0 }
    };
    for bpm_b in [126.0, 120.0] {
        for (what, seconds) in [("Master fader 0, +8, -8, 0 % in 4 s", 4.0), ("the same in 1 s", 1.0)] {
            let ms = seconds * 1000.0;
            let found = disturb(bpm_b, ms, &|decks, _, at_ms| decks.engine().deck_set_tempo(Deck::A, sweep(at_ms, ms)));
            report.bar(
                format!("{bpm_b} BPM: {what}"),
                format!("at most {:.2} ms out, below 1 ms {:.2} s after it", found.furthest_ms, found.back_after_s),
                "< 5 ms, back in 1.5 s",
                found.furthest_ms < 5.0 && found.back_after_s < 1.5,
            );
        }
        for to in [1.08, 0.92] {
            let found = disturb(bpm_b, 0.0, &|decks, _, _| decks.engine().deck_set_tempo(Deck::A, to));
            report.bar(
                format!("{bpm_b} BPM: Master jumps to {to}"),
                format!("at most {:.2} ms out, below 1 ms after {:.2} s", found.furthest_ms, found.back_after_s),
                "< 5 ms, back in 1.5 s",
                found.furthest_ms < 5.0 && found.back_after_s < 1.5,
            );
        }
        let edits: [(&str, &dyn Fn(&Song) -> Vec<GridBeat>); 3] = [
            ("grid 20 ms later", &|b| moved(&b.grid, 20.0)),
            ("grid 20 ms earlier", &|b| moved(&b.grid, -20.0)),
            ("new analysis: 12 ms later, 0.05 % slower", &|_| even_grid(bpm_b * 0.9995, 362.0, 40.0)),
        ];
        for (what, edit) in edits {
            let found = disturb(bpm_b, 0.0, &|decks, b, _| decks.engine().deck_set_grid(Deck::B, &edit(b)));
            report.bar(
                format!("{bpm_b} BPM: {what}"),
                format!("starts {:.2} ms out, below 1 ms after {:.2} s", found.furthest_ms, found.back_after_s),
                "back in 1.5 s",
                found.back_after_s < 1.5 && found.furthest_ms < 25.0,
            );
        }
    }
    report.finish();
}

// ---- 5. Clicks

struct Set {
    a: Song,
    /// Deck A's track, but over after 3 s.
    short_a: Song,
    b: Song,
    candidates: Vec<Song>,
}

impl Set {
    fn new(material: Material) -> Self {
        let tempos = [124.0, 118.0, 126.0, 120.0, 130.0, 61.0, 122.5, 128.0, 115.0, 120.0];
        let candidates = tempos.iter().enumerate().map(|(i, bpm)| material.song(i + 3, *bpm, 200.0 + 37.0 * i as f64, 24.0)).collect();
        let a = material.song(0, 120.0, 130.0, 24.0);
        let ending = mono_file(&format!("{}_ending", material.name().replace(' ', "_")), RATE, 3.0, {
            let whole = decode_to_vec(&a.path, 0, RATE, 2);
            move |_, n| whole[n as usize * 2] as f64
        });
        let short_a = Song { path: ending, grid: a.grid.clone(), duration_ms: 3_000 };
        Self { short_a, b: material.song(1, 126.0, 350.0, 24.0), a, candidates }
    }
}

type Action = Box<dyn Fn(&TwoDecks, &Set) + Sync>;

struct Scenario {
    name: &'static str,
    crossfader: f64,
    b_plays: bool,
    /// At the device's pace with a late decoder, instead of paced by the decoders.
    late: bool,
    /// Each with the time to play after it.
    steps: Vec<(Action, f64)>,
    a_ends: bool,
}

impl Scenario {
    fn new(name: &'static str, steps: Vec<(Action, f64)>) -> Self {
        Self { name, crossfader: 0.0, b_plays: true, late: false, steps, a_ends: false }
    }

    fn run(&self, set: &Set, act: bool) -> Vec<f32> {
        let decks = mixing(128);
        decks.engine().mixer_set_crossfader(self.crossfader, None);
        play(&decks, Deck::A, if act && self.a_ends { &set.short_a } else { &set.a }, 0.0, Align::None);
        let mut out = render_ms(&decks, 400.0);
        if self.b_plays {
            play(&decks, Deck::B, &set.b, 0.0, Align::Beat);
        }
        out.extend(render_ms(&decks, 800.0));
        if self.late {
            for deck in DECKS {
                decks.engine().lock().deck_mut(deck).decode_delay = LATE;
            }
        }
        for (action, then_ms) in &self.steps {
            if act {
                action(&decks, set);
            }
            out.extend(if self.late { render_paced(&decks, *then_ms) } else { render_ms(&decks, *then_ms) });
        }
        assert!(decks.rig.events.errors.lock().unwrap().is_empty());
        out
    }
}

fn step(then_ms: f64, action: impl Fn(&TwoDecks, &Set) + Sync + 'static) -> (Action, f64) {
    (Box::new(action), then_ms)
}

/// `count` moves of a knob, 128 frames apart.
fn sweep_steps(count: usize, set: impl Fn(&TwoDecks, f64) + Copy + Sync + 'static) -> Vec<(Action, f64)> {
    let mut steps: Vec<_> = (0..count)
        .map(|i| step(128.0 / 48.0, move |d, _| set(d, i as f64 / (count - 1) as f64 * 2.0 - 1.0)))
        .collect();
    steps.push(step(300.0, |_, _| {}));
    steps
}

fn hotswaps() -> Vec<(Action, f64)> {
    (0..10)
        .map(|n| {
            step(430.0, move |decks, set| {
                let song = &set.candidates[n];
                play(decks, Deck::B, song, song.grid[song.grid.len() / 3 / 4 * 4].time_ms, Align::Bar);
            })
        })
        .collect()
}

fn click_scenarios() -> Vec<Scenario> {
    let seeks = |deck: Deck| -> Vec<(Action, f64)> {
        (0..6)
            .map(|n| {
                let align = [Align::Beat, Align::Bar, Align::None][n % 3];
                step(310.0, move |d, _| seek(d, deck, 3_000.0 + n as f64 * 1_777.7, align))
            })
            .collect()
    };
    let filter_a = |to: f64| step(150.0, move |d, _| d.engine().mixer_set_filter(Deck::A, to));
    let crossfader = |to: f64, ramp_ms: f64| step(150.0, move |d, _| d.engine().mixer_set_crossfader(to, Some(ramp_ms)));
    let opposite_filters = || {
        step(200.0, |d, _| {
            d.engine().mixer_set_filter(Deck::A, -0.7);
            d.engine().mixer_set_filter(Deck::B, 0.5);
        })
    };
    let swap = |then_ms: f64| step(then_ms, |d, _| d.engine().mixer_swap_filters());
    let start_b = |then_ms: f64| step(then_ms, |d, s| play(d, Deck::B, &s.b, 2_000.0, Align::Beat));
    let stop = |deck: Deck| step(400.0, move |d, _| { d.engine().deck_stop(deck).unwrap(); });
    let pause = |deck: Deck| step(200.0, move |d, _| { d.engine().deck_pause(deck).unwrap(); });
    let resume = |deck: Deck| {
        step(400.0, move |d, _| {
            let at = d.position(deck);
            seek(d, deck, at, Align::Beat);
        })
    };
    let master = |deck: Deck| step(400.0, move |d, _| d.engine().mixer_set_master(deck));
    let sync = |on: bool| step(500.0, move |d, _| d.engine().deck_set_sync(Deck::B, on));

    let mut all = vec![
        Scenario::new("6 seeks on deck A", seeks(Deck::A)),
        Scenario::new("6 seeks on deck B", seeks(Deck::B)),
        Scenario::new("10 hotswaps", hotswaps()),
        Scenario::new("filter A end to end in 50 ms", sweep_steps(19, |d, x| d.engine().mixer_set_filter(Deck::A, x))),
        Scenario::new("filter swap", vec![opposite_filters(), swap(400.0)]),
        Scenario::new("second filter swap half way", vec![opposite_filters(), swap(75.0), swap(400.0)]),
        Scenario::new("crossfader end to end in 10 ms, and back", vec![crossfader(-1.0, 5.0), crossfader(1.0, 10.0), crossfader(-1.0, 10.0)]),
        Scenario::new("deck A stopped", vec![stop(Deck::A)]),
        Scenario::new("deck B stopped", vec![stop(Deck::B)]),
        Scenario::new("deck A paused and resumed", vec![pause(Deck::A), resume(Deck::A)]),
        Scenario::new("deck B paused and resumed", vec![pause(Deck::B), resume(Deck::B)]),
        Scenario::new("Master to B and back", vec![master(Deck::B), master(Deck::A)]),
        Scenario::new("sync off and on", vec![
            sync(false),
            step(500.0, |d, _| d.engine().deck_set_tempo(Deck::B, 1.02)),
            sync(true),
        ]),
        Scenario::new("grid of deck B 20 ms later", vec![step(1_200.0, |d, s| d.engine().deck_set_grid(Deck::B, &moved(&s.b.grid, 20.0)))]),
        Scenario { a_ends: true, ..Scenario::new("the Master's track ends", vec![step(2_500.0, |_, _| {})]) },
        Scenario { crossfader: -1.0, ..Scenario::new("fast path: deck B stopped and started behind the crossfader", vec![stop(Deck::B), start_b(500.0)]) },
        Scenario { b_plays: false, ..Scenario::new("fast path: deck B starts and stops", vec![start_b(700.0), stop(Deck::B)]) },
        Scenario { b_plays: false, ..Scenario::new("fast path: filter A 0, 0.05, 0", vec![filter_a(0.05), filter_a(0.0)]) },
        Scenario { b_plays: false, crossfader: -1.0, ..Scenario::new("fast path: crossfader off A and back", vec![crossfader(0.3, 5.0), crossfader(-1.0, 5.0)]) },
    ];
    let late = [("6 seeks on deck A, late decoder", seeks(Deck::A)), ("6 seeks on deck B, late decoder", seeks(Deck::B)), ("10 hotswaps, late decoder", hotswaps())];
    all.extend(late.map(|(name, steps)| Scenario { late: true, ..Scenario::new(name, steps) }));
    all
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_do_not_click() {
    let mut report = Report::new("Clicks: spikes with the action, and in the same time without it");
    let materials = [Material::Tones, Material::Groove, Material::LowNoise];
    let sets = materials.map(Set::new);
    let scenarios = click_scenarios();
    let next = AtomicUsize::new(0);
    let results = Mutex::new(vec![Vec::new(); scenarios.len()]);
    thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                while let Some(scenario) = scenarios.get(next.fetch_add(1, Ordering::SeqCst)) {
                    let index = scenarios.iter().position(|s| std::ptr::eq(s, scenario)).unwrap();
                    let found = sets.each_ref().map(|set| {
                        let spikes = |act: bool| hf_spike_positions(&left(&scenario.run(set, act)));
                        (spikes(true), spikes(false).len())
                    });
                    results.lock().unwrap()[index] = found.to_vec();
                }
            });
        }
    });
    for (material, set) in materials.iter().zip(&sets) {
        // The detector has to see a cut in every material.
        let whole = decode_to_vec(&set.a.path, 0, RATE, 2);
        let mut cut = Vec::new();
        for piece in 0..20 {
            cut.extend_from_slice(&whole[piece * 20_000 + piece * 158..][..20_000]);
        }
        let found = hf_spike_positions(&left(&cut)).len() - hf_spike_positions(&left(&whole[..cut.len()])).len();
        report.bar(format!("Detector: {} with 19 cuts of 1.6 ms", material.name()), format!("finds {found}"), "at least 8", found >= 8);
    }
    // What the stretcher does by itself, to judge a single spike in low noise by.
    let steps = [1.0, 0.95, 1.05].map(|ratio| {
        let decks = mixing(128);
        play(&decks, Deck::A, &sets[2].a, 0.0, Align::None);
        decks.engine().deck_set_tempo(Deck::A, ratio);
        render_ms(&decks, 1_000.0);
        let out = left(&render_ms(&decks, 15_000.0));
        let step = out.windows(3).map(|w| (w[0] - 2.0 * w[1] + w[2]).abs()).fold(0.0, f32::max);
        format!("{step:.5} at ratio {ratio}")
    });
    report.note("One deck, no action, low noise: largest step (the detector starts at 0.002)", steps.join(", "));
    for (scenario, found) in scenarios.iter().zip(results.into_inner().unwrap()) {
        let extra: usize = found.iter().map(|(with, without)| with.len().saturating_sub(*without)).sum();
        let each = materials.iter().zip(&found).map(|(m, (with, without))| {
            let at: Vec<String> = with.iter().take(4).map(|n| format!("{:.1}", *n as f64 / 48.0)).collect();
            let at = if with.len() > *without { format!(" at {} ms", at.join(", ")) } else { String::new() };
            format!("{} {}/{without}{at}", m.name(), with.len())
        });
        report.bar(scenario.name, each.collect::<Vec<_>>().join(", "), "0 extra", extra == 0);
    }
    report.finish();
}

// ---- 6. Levels

fn longest_run(samples: &[f32], is_in: impl Fn(f32) -> bool) -> usize {
    let (mut longest, mut run) = (0, 0);
    for sample in samples {
        run = if is_in(*sample) { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    longest
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_keep_their_level() {
    let mut report = Report::new("Levels");
    let noise = pink(RATE as usize * 8, 0.999);
    let source = mono_file("full_noise", RATE, 8.0, |_, n| noise[n as usize] as f64);
    let plain = left(&decode_to_vec(&source, 0, RATE, 2));
    for x in [-1.0, -0.5, 0.0] {
        for (b_runs, filter) in [(false, 0.0), (true, 0.03)] {
            let decks = TwoDecks::new(128);
            decks.engine().mixer_set_crossfader(x, None);
            decks.engine().mixer_set_filter(Deck::A, filter);
            decks.play(Deck::A, &source, 0.0, 8_000);
            if b_runs {
                decks.play(Deck::B, &mono_file(&format!("silence_{x}"), RATE, 8.0, |_, _| 0.0), 0.0, 8_000);
            }
            let out = left(&decks.render(RATE as usize * 6));
            let changed = (DECLICK_FRAMES..out.len()).filter(|i| out[*i].to_bits() != plain[*i].to_bits()).count();
            report.bar(
                format!("Deck A at full scale, crossfader {x}, deck B {}", if b_runs { "plays silence" } else { "empty" }),
                format!("{changed} of {} samples changed", out.len() - DECLICK_FRAMES),
                "0 (unity)",
                changed == 0,
            );
        }
    }

    let file = |name: &str, sample: &dyn Fn(f64, i64) -> f64| mono_file(&format!("full_{name}"), RATE, 8.0, |t, n| 0.999 * sample(t, n));
    let drums = |bpm: f64| move |t: f64, _: i64| (1.3 * kick((t - 0.13).rem_euclid(60.0 / bpm))).clamp(-1.0, 1.0);
    let hundred = file("100", &|t, _| sine(100.0, t));
    let pairs = [
        ("the same 100 Hz sine twice", hundred.clone(), hundred.clone()),
        ("sines of 100 and 137 Hz", hundred, file("137", &|t, _| sine(137.0, t))),
        ("sines of 1000 and 1370 Hz", file("1000", &|t, _| sine(1_000.0, t)), file("1370", &|t, _| sine(1_370.0, t))),
        ("the same pink noise twice", source.clone(), source.clone()),
        ("kicks at 120 and 127 BPM", file("kicks_a", &drums(120.0)), file("kicks_b", &drums(127.0))),
    ];
    for (what, a, b) in pairs {
        let decks = mixing(256);
        let mut clipped = vec![0.0f32; RATE as usize * 8];
        for (deck, path) in DECKS.into_iter().zip([&a, &b]) {
            decks.play(deck, path, 0.0, 8_000);
            clipped.iter_mut().zip(left(&decode_to_vec(path, 0, RATE, 2))).for_each(|(sum, s)| *sum += s);
        }
        clipped.iter_mut().for_each(|s| *s = s.clamp(-1.0, 1.0));
        let out = left(&decks.render(RATE as usize * 6));
        // Closer than the top of a round peak comes.
        let at_ceiling = |s: f32| s.abs() >= 0.999999;
        let per_second = |x: &[f32]| x.iter().filter(|s| at_ceiling(**s)).count() as f64 * RATE as f64 / x.len() as f64;
        // The first peaks have to be caught at the ceiling: there is no look-ahead.
        let part = RATE as usize / 4..out.len();
        let (settled, clipped) = (&out[part.clone()], &clipped[part]);
        let run = longest_run(settled, at_ceiling);
        report.bar(
            format!("Two full-scale decks in the middle: {what}"),
            format!(
                "peak {:.4}, after 250 ms the longest run at the ceiling is {run} samples and {:.0} samples a second are there (hard clipping: {} and {:.0})",
                peak(&out), per_second(settled), longest_run(clipped, at_ceiling), per_second(clipped)
            ),
            "peak at or below 1.0, no run of clipped samples (3 or more)",
            peak(&out) <= 1.0 && run < 3,
        );
        report.note(
            format!("The same, the first 250 ms: {what}"),
            format!("longest run at the ceiling {} samples", longest_run(&out[..RATE as usize / 4], at_ceiling)),
        );
    }

    let decks = mixing(128);
    decks.play(Deck::A, &source, 0.0, 8_000);
    decks.play(Deck::B, &source, 0.0, 8_000);
    decks.render(RATE as usize * 2);
    decks.engine().deck_stop(Deck::B).unwrap();
    let out = left(&decks.render(RATE as usize * 4));
    let changed = |i: &usize| out[*i].to_bits() != plain[RATE as usize * 2 + *i].to_bits();
    let back_ms = (0..out.len()).rev().find(changed).map_or(0.0, |i| (i + 1) as f64 / 48.0);
    report.bar(
        "Two full-scale decks, then deck B stops: deck A is bit-identical to its file again",
        format!("after {back_ms:.0} ms"),
        "within 2 s",
        back_ms < 2_000.0,
    );
    report.finish();
}

// ---- 7. Filter

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_filter_response() {
    let mut report = Report::new("Filter response, from an impulse through the callback");
    let path = mono_file("impulse", RATE, 4.0, |_, n| if n == 48_000 { 0.9 } else { 0.0 });
    for knob in [-0.1, -0.3, -0.5, -0.75, -1.0, 0.1, 0.3, 0.5, 0.75, 1.0] {
        let decks = TwoDecks::new(128);
        decks.engine().mixer_set_filter(Deck::A, knob);
        decks.play(Deck::A, &path, 0.0, 4_000);
        let out = left(&decks.render(RATE as usize * 3));
        let db = |hz: f64| {
            let (mut re, mut im) = (0.0, 0.0);
            for (n, sample) in out[48_000..].iter().enumerate() {
                let phase = 2.0 * PI * hz * n as f64 / RATE as f64;
                re += *sample as f64 * phase.cos();
                im += *sample as f64 * phase.sin();
            }
            20.0 * (f64::hypot(re, im) / 0.9).log10()
        };
        let t = (f64::abs(knob) - 0.03) / 0.97;
        let (cutoff, outwards) = if knob < 0.0 {
            (20_000.0 * (80.0f64 / 20_000.0).powf(t), 2.0)
        } else {
            (20.0 * (8_000.0f64 / 20.0).powf(t), 0.5)
        };
        let slope = |octave: f64| db(cutoff * f64::powf(outwards, octave)) - db(cutoff * f64::powf(outwards, octave + 1.0));
        let measurable = cutoff * outwards * outwards < 20_000.0 && cutoff * outwards * outwards > 5.0;
        let slope_text = if measurable { format!("{:.1} dB in the second octave", slope(1.0)) } else { "slope beyond the band".into() };
        report.bar(
            format!("Knob {knob:+.2}, {cutoff:.0} Hz"),
            format!("{:.2} dB at the cut-off, {:.2} dB two octaves inside, {slope_text}", db(cutoff), db(cutoff / outwards / outwards)),
            "-3 dB within 1 dB, 20 dB per octave or more",
            (db(cutoff) + 3.0).abs() < 1.0 && (!measurable || slope(1.0) >= 20.0),
        );
    }
    report.finish();
}

// ---- 8. CPU

#[cfg(target_os = "linux")]
fn thread_cpu_nanos() -> Option<u64> {
    let mut now = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    let known = unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut now) } == 0;
    known.then(|| now.tv_sec as u64 * 1_000_000_000 + now.tv_nsec as u64)
}

#[cfg(not(target_os = "linux"))]
fn thread_cpu_nanos() -> Option<u64> {
    None
}

/// Mean and p99 of one clock, in percent of the buffer's time.
#[derive(Clone, Copy)]
struct Load {
    mean: f64,
    p99: f64,
}

impl Load {
    fn of(mut nanos: Vec<u64>, block: usize) -> Self {
        nanos.sort_unstable();
        let percent = |n: f64| n / (block as f64 / RATE as f64 * 1e9) * 100.0;
        Self { mean: percent(nanos.iter().sum::<u64>() as f64 / nanos.len() as f64), p99: percent(nanos[nanos.len() * 99 / 100] as f64) }
    }
}

impl Display for Load {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:.2} / {:.2} %", self.mean, self.p99)
    }
}

/// Wall-clock and thread CPU time of the callback over `ms` of audio.
fn load_during(decks: &TwoDecks, ms: usize) -> (Vec<u64>, Vec<u64>) {
    let mut buf = vec![0.0f32; decks.block * 2];
    let (mut wall, mut cpu) = (Vec::new(), Vec::new());
    for _ in 0..ms * 48 / decks.block {
        decks.wait_for_decoders();
        let (cpu_from, from) = (thread_cpu_nanos(), Instant::now());
        decks.rig.backend.render_into(&mut buf);
        wall.push(from.elapsed().as_nanos() as u64);
        if let (Some(from), Some(to)) = (cpu_from, thread_cpu_nanos()) {
            cpu.push(to - from);
        }
    }
    (wall, cpu)
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_cpu() {
    let mut report = Report::new("Callback time in percent of the buffer, mean / p99");
    let set = Set::new(Material::Groove);
    let same = Material::Groove.song(2, 120.0, 350.0, 24.0);
    for block in [128usize, 256, 512] {
        let mut row = |what: &str, (wall, cpu): (Vec<u64>, Vec<u64>), has_bar: bool| {
            let wall = Load::of(wall, block);
            let Some(cpu) = (!cpu.is_empty()).then(|| Load::of(cpu, block)) else {
                report.note(format!("{block} frames, {what}"), format!("wall-clock {wall}"));
                return;
            };
            let (what, result) = (format!("{block} frames, {what}"), format!("wall-clock {wall}, thread CPU {cpu}"));
            if has_bar { report.bar(what, result, "p99 of the CPU time at or below 25 %", cpu.p99 <= 25.0) } else { report.note(what, result) }
        };
        for (what, tempo) in [("deck A alone at 1.00", 1.0), ("deck A alone at 1.08", 1.08)] {
            let decks = TwoDecks::new(block);
            play(&decks, Deck::A, &set.a, 0.0, Align::None);
            decks.engine().deck_set_tempo(Deck::A, tempo);
            render_ms(&decks, 1_000.0);
            row(what, load_during(&decks, 18_000), false);
        }
        for (what, b, tempo) in [("two decks at ratio 1, key lock", &same, 1.0), ("two decks stretching", &set.b, 1.03)] {
            let decks = mixing(block);
            play(&decks, Deck::A, &set.a, 0.0, Align::None);
            decks.engine().deck_set_tempo(Deck::A, tempo);
            render_ms(&decks, 1_000.0);
            play(&decks, Deck::B, b, 0.0, Align::Beat);
            render_ms(&decks, 500.0);
            row(what, load_during(&decks, 18_000), true);
        }
        let decks = mixing(block);
        play(&decks, Deck::A, &set.a, 0.0, Align::None);
        decks.engine().deck_set_tempo(Deck::A, 1.03);
        render_ms(&decks, 1_000.0);
        let mut starts = (Vec::new(), Vec::new());
        for n in 0..40 {
            play(&decks, Deck::B, &set.candidates[n % 10], 3_000.0 + n as f64 * 111.0, Align::Bar);
            let (wall, cpu) = load_during(&decks, 60);
            starts.0.extend(wall);
            starts.1.extend(cpu);
            render_ms(&decks, 200.0);
        }
        row("the first 60 ms of 40 hotswaps", starts, false);
    }
    report.finish();
}

// ---- 9. Memory, 10. idle, 11. allocations

#[cfg(all(target_os = "linux", target_env = "gnu"))]
#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_memory() {
    let mut report = Report::new("Memory of the second deck, 48 kHz stereo");
    let in_use = || {
        let info = unsafe { libc::mallinfo2() };
        (info.uordblks + info.hblkhd) as f64 / 1e6
    };
    let voice = || new_voice(Arc::new(TempoParams::new()), RATE, 2, STRETCH_PRESET);
    // The first voice also builds the resampler tables both decks share.
    let first = voice();
    let before = in_use();
    let second = voice();
    report.note("Taken when the output opens, whether deck B is used or not", format!("{:.2} MB", in_use() - before));
    drop((first, second));

    let set = Set::new(Material::Tones);
    let decks = mixing(256);
    play(&decks, Deck::A, &set.a, 0.0, Align::None);
    render_ms(&decks, 1_000.0);
    let before = in_use();
    play(&decks, Deck::B, &set.b, 0.0, Align::Beat);
    render_ms(&decks, 1_000.0);
    report.note("More while deck B plays a WAV file (decoder, grid)", format!("{:.2} MB", in_use() - before));
    report.finish();
}

/// Times each thread of this process went to sleep so far.
#[cfg(target_os = "linux")]
fn sleeps_by_thread() -> std::collections::HashMap<u32, u64> {
    let sleeps = |task: std::io::Result<std::fs::DirEntry>| {
        let task = task.ok()?;
        let status = std::fs::read_to_string(task.path().join("status")).ok()?;
        let count = status.lines().find_map(|l| l.strip_prefix("voluntary_ctxt_switches:"))?;
        Some((task.file_name().to_str()?.parse().ok()?, count.trim().parse().ok()?))
    };
    std::fs::read_dir("/proc/self/task").unwrap().filter_map(sleeps).collect()
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_idle() {
    let mut report = Report::new("Threads");
    let set = Set::new(Material::Tones);
    let decks = mixing(128);
    let threads_before = sleeps_by_thread();
    play(&decks, Deck::A, &set.a, 0.0, Align::None);
    play(&decks, Deck::B, &set.b, 0.0, Align::Beat);
    render_paced(&decks, 1_000.0);
    let from = sleeps_by_thread();
    let started = Instant::now();
    render_paced(&decks, 5_000.0);
    let seconds = started.elapsed().as_secs_f64();
    let mut per_second: Vec<f64> = sleeps_by_thread()
        .iter()
        .filter(|(id, _)| !threads_before.contains_key(id))
        .map(|(id, count)| (count - from.get(id).unwrap_or(count)) as f64 / seconds)
        .collect();
    per_second.sort_by(f64::total_cmp);
    let text: Vec<String> = per_second.iter().map(|n| format!("{n:.1}")).collect();
    report.bar(
        "Both decks play with full rings: wakeups a second of the two decoders and the ticker",
        text.join(", "),
        "3 threads, about 20 each",
        per_second.len() == 3 && per_second.iter().all(|n| *n < 25.0),
    );

    for deck in DECKS {
        decks.engine().deck_stop(deck).unwrap();
    }
    let started = Instant::now();
    let idle = wait_until(Duration::from_secs(5), || {
        decks.rig.backend.render_frames(128);
        decks.engine().live_thread_count() == 0
    });
    let took = format!("{} threads after {:.0} ms", decks.engine().live_thread_count(), started.elapsed().as_secs_f64() * 1000.0);
    report.bar("Both decks stopped", took, "0 threads", idle);
    decks.engine().deck_play(Deck::A, decks.rig.events(), set.a.path.to_str().unwrap(), 0.0, Some(24_000), Align::None, None, true).unwrap();
    render_paced(&decks, 500.0);
    decks.engine().deck_pause(Deck::A).unwrap();
    let started = Instant::now();
    let idle = wait_until(Duration::from_secs(5), || {
        decks.rig.backend.render_frames(128);
        decks.engine().live_thread_count() == 0
    });
    let took = format!("{} threads after {:.0} ms", decks.engine().live_thread_count(), started.elapsed().as_secs_f64() * 1000.0);
    report.bar("Paused, once the meters have fallen", took, "0 threads", idle);

    let cut_short = Song { path: set.a.path.clone(), grid: Vec::new(), duration_ms: 1_000 };
    play(&decks, Deck::A, &cut_short, 0.0, Align::None);
    render_paced(&decks, 1_500.0);
    let after = peak(&render_paced(&decks, 500.0));
    let playing = decks.is_playing(Deck::A);
    report.note("File longer than its duration in the library, 0.5 s after that end", format!("playing: {playing}, level {after:.3}"));
    report.finish();
}

#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_callback_never_allocates_in_a_hotswap_series() {
    let mut report = Report::new("Allocations and frees in the callback");
    let set = Set::new(Material::Groove);
    for block in [128usize, 512] {
        let decks = mixing(block);
        let mut buf = vec![0.0f32; block * 2];
        let mut events = (0, 0, 0);
        let mut buffers = 0;
        let mut run = |ms: f64| {
            let period = Duration::from_secs_f64(block as f64 / RATE as f64);
            let started = Instant::now();
            for n in 0..(ms * 48.0) as usize / block {
                let (rust, allocs, frees) = memory_events_during(|| decks.rig.backend.render_into(&mut buf));
                events = (events.0 + rust, events.1 + allocs, events.2 + frees);
                buffers += 1;
                thread::sleep((started + period * (n as u32 + 1)).saturating_duration_since(Instant::now()));
            }
        };
        play(&decks, Deck::A, &set.a, 0.0, Align::None);
        run(500.0);
        for deck in DECKS {
            decks.engine().lock().deck_mut(deck).decode_delay = LATE;
        }
        for (n, (swap, then_ms)) in hotswaps().into_iter().enumerate() {
            swap(&decks, &set);
            run(then_ms / 2.0);
            decks.engine().mixer_set_filter(Deck::A, n as f64 / 5.0 - 1.0);
            decks.engine().mixer_swap_filters();
            decks.engine().deck_set_grid(Deck::B, &moved(&set.candidates[n].grid, 5.0));
            run(then_ms / 2.0);
        }
        decks.engine().mixer_set_master(Deck::B);
        run(300.0);
        decks.engine().deck_stop(Deck::B).unwrap();
        run(300.0);
        report.bar(format!("10 hotswaps with filter swaps and grid edits, {block} frames, {buffers} buffers"), format!("{events:?}"), "(0, 0, 0)", events == (0, 0, 0));
    }
    report.finish();
}

// ---- The stretcher on its own

/// Level over 1 ms, for finding an event whose waveform the stretcher has changed.
fn envelope(x: &[f64]) -> Vec<f64> {
    let half = 24usize;
    let mut sums = vec![0.0];
    x.iter().for_each(|v| sums.push(sums[sums.len() - 1] + v * v));
    let level = |i: usize| {
        let (from, to) = (i.saturating_sub(half), (i + half).min(x.len()));
        ((sums[to] - sums[from]).max(0.0) / (to - from) as f64).sqrt()
    };
    (0..x.len()).map(level).collect()
}

/// Frames by which `pattern` is later in `x` than `guess`.
fn frames_late(pattern: &[f64], x: &[f64], guess: f64) -> f64 {
    const REACH: i64 = 240;
    let start = guess.round() as i64;
    let likeness = |lag: i64| {
        let part = &x[(start + lag) as usize..][..pattern.len()];
        let energy = part.iter().map(|v| v * v).sum::<f64>();
        pattern.iter().zip(part).map(|(a, b)| a * b).sum::<f64>() / (energy + 1e-20).sqrt()
    };
    let best = (-REACH..=REACH).max_by(|a, b| likeness(*a).total_cmp(&likeness(*b))).unwrap();
    let [before, at, after] = [-1, 0, 1].map(|d| likeness(best + d));
    start as f64 - guess + best as f64 + 0.5 * (before - after) / (before - 2.0 * at + after)
}

/// Ms by which each beat of `source` comes out later than the engine says, at a steady ratio. The
/// expected envelope is the source's own, stretched, so only the place counts.
fn heard_late(source: &[f64], beat_s: f64, before_ms: f64, after_ms: f64, ratio: f64, key_lock: bool) -> Vec<f64> {
    let stereo = source.iter().flat_map(|v| [*v as f32; 2]).collect();
    let mut lab = Lab::new(stereo, 256, STRETCH_PRESET);
    lab.set(ratio, 0.0, key_lock);
    lab.settle();
    lab.locate(0);
    lab.positions.clear();
    let beats = (source.len() as f64 / RATE as f64 / beat_s) as usize;
    let out: Vec<f64> = lab.run_seconds((source.len() as f64 / RATE as f64 / ratio) as f32 - 0.2).iter().step_by(2).map(|v| *v as f64).collect();
    let (expected, heard) = (envelope(source), envelope(&out));
    (4..beats - 2)
        .map(|beat| {
            let from = beat as f64 * beat_s * RATE as f64 - before_ms * 48.0;
            let pattern: Vec<f64> = (0..((before_ms + after_ms) * 48.0 / ratio) as usize)
                .map(|n| {
                    let at = from + n as f64 * ratio;
                    expected[at as usize] * (1.0 - at.fract()) + expected[at as usize + 1] * at.fract()
                })
                .collect();
            let block = lab.positions.iter().position(|p| *p >= from).unwrap();
            let within = (from - lab.positions[block - 1]) / (lab.positions[block] - lab.positions[block - 1]);
            frames_late(&pattern, &heard, (block as f64 + within) * 256.0) / 48.0
        })
        .collect()
}

/// The numbers behind `STRETCH_LATE_MS` in `tempo.rs`, and what is left with it.
#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_offset_of_the_stretcher() {
    let mut report = Report::new("How late the audio is against the reported position, ms");
    let (beat_s, seconds) = (60.0 / 126.0, 32.0);
    type Sound = Box<dyn Fn(f64, i64) -> f64 + Sync>;
    let since = move |t: f64| t.rem_euclid(beat_s);
    let around = move |t: f64| t - (t / beat_s).round() * beat_s;
    let sounds: [(&str, f64, Sound); 4] = [
        ("click", 1.0, Box::new(move |t, _| 0.5 * click(around(t)))),
        ("hat", 15.0, Box::new(move |t, n| 0.4 * hat(since(t), n))),
        ("clap", 20.0, Box::new(move |t, n| 0.4 * clap(since(t), n))),
        ("kick", 15.0, Box::new(move |t, _| 0.7 * kick(since(t)))),
    ];
    let sources: Vec<(&str, f64, Vec<f64>)> = sounds
        .iter()
        .map(|(name, after_ms, sound)| {
            let frames = (seconds * RATE as f64) as usize;
            (*name, *after_ms, (0..frames).map(|n| sound(n as f64 / RATE as f64, n as i64)).collect())
        })
        .collect();
    let spread = |v: &[f64]| (v.iter().map(|x| (x - mean(v)).powi(2)).sum::<f64>() / v.len() as f64).sqrt();
    let wide: [f64; 18] = [0.72, 0.76, 0.80, 0.84, 0.86, 0.88, 0.90, 0.91, 0.92, 0.93, 0.94, 0.95, 0.96, 0.97, 0.98, 0.985, 0.99, 0.995];
    let ratios: Vec<f64> = wide.into_iter().chain([1.0002]).chain(wide.iter().rev().map(|r| ((2.0 - r) * 1e4).round() / 1e4)).collect();
    let next = AtomicUsize::new(0);
    let rows = Mutex::new(Vec::new());
    thread::scope(|scope| {
        for _ in 0..6 {
            scope.spawn(|| {
                while let Some(ratio) = ratios.get(next.fetch_add(1, Ordering::SeqCst)) {
                    let measure = |lock: bool| -> Vec<Vec<f64>> {
                        sources.iter().map(|(_, after_ms, source)| heard_late(source, beat_s, 1.0, *after_ms, *ratio, lock)).collect()
                    };
                    let found = (measure(true), measure(false));
                    rows.lock().unwrap().push((*ratio, found));
                }
            });
        }
    });
    let mut rows = rows.into_inner().unwrap();
    rows.sort_by(|a, b| a.0.total_cmp(&b.0));
    for (ratio, (stretched, resampled)) in rows {
        let cells = |found: &[Vec<f64>]| {
            let cell = |((name, ..), v): (&(&str, f64, Vec<f64>), &Vec<f64>)| format!("{name} {:+.2} ({:.2})", mean(v), spread(v));
            sources.iter().zip(found).map(cell).collect::<Vec<_>>().join(", ")
        };
        let sharp = stretched[..3].iter().map(|v| mean(v)).sum::<f64>() / 3.0;
        let text = format!("average of the first three {sharp:+.3}; {}", cells(&stretched));
        if (0.9..=1.1).contains(&ratio) {
            report.bar(format!("ratio {ratio}, key lock"), text, "< 0.1", sharp.abs() < 0.1);
        } else {
            report.note(format!("ratio {ratio}, key lock"), text);
        }
        let largest = resampled.iter().map(|v| mean(v).abs()).fold(0.0, f64::max);
        report.bar(format!("ratio {ratio}, no key lock"), format!("at most {largest:.3}"), "< 0.1", largest < 0.1);
    }
    report.finish();
}

// ---- Listening set

/// Generated songs, or the first files of FOURFOUR_LAB_TRACKS with the grids of the app's analysis.
fn listening_songs() -> Vec<Song> {
    let Ok(dir) = std::env::var("FOURFOUR_LAB_TRACKS") else {
        let tempos = [124.0, 126.0, 122.0, 128.0, 125.0, 120.0, 127.0, 123.0];
        return tempos.iter().enumerate().map(|(i, bpm)| Material::Groove.song(i, *bpm, 210.0 + 40.0 * i as f64, 120.0)).collect();
    };
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir).unwrap().filter_map(|f| f.ok().map(|f| f.path())).filter(|p| p.is_file()).collect();
    files.sort();
    let song = |path: PathBuf| {
        let beats = fourfour_analysis::service::analyze(&path).ok()?.beat_grid.beats;
        let grid = beats.iter().map(|b| GridBeat { time_ms: b.time_ms as f64, bar_position: b.bar_position }).collect();
        let duration_ms = probe_duration_ms(path.to_str()?).ok()?;
        Some(Song { path, grid, duration_ms })
    };
    files.into_iter().filter_map(song).take(8).collect()
}

/// The bar 1 nearest to `part` of the song.
fn bar_near(song: &Song, part: f64) -> f64 {
    let bars = song.grid.iter().filter(|b| b.bar_position == 1).map(|b| b.time_ms);
    let wanted = song.duration_ms as f64 * part;
    bars.min_by(|a, b| (a - wanted).abs().total_cmp(&(b - wanted).abs())).unwrap_or(0.0)
}

/// Writes WAV files for the ears into FOURFOUR_LAB_OUT.
#[test]
#[ignore = "sound lab, release only"]
fn lab_decks_render_listening_set() {
    let mut report = Report::new("Listening set");
    let dir = std::env::var("FOURFOUR_LAB_OUT").map_or_else(|_| scratch("listening"), PathBuf::from);
    std::fs::create_dir_all(&dir).unwrap();
    let songs = listening_songs();
    assert!(songs.len() >= 2, "two songs at least");
    let mut save = |name: &str, what: &str, out: &[f32]| {
        let path: &Path = &dir.join(name);
        write_wav(path, RATE, 2, out.len() as u32 / 2, |n, c| out[n as usize * 2 + c as usize]);
        report.bar(format!("`{name}`: {what}"), format!("{:.0} s, peak {:.3}", out.len() as f64 / 2.0 / RATE as f64, peak(out)), "peak at or below 1.0", peak(out) <= 1.0);
    };
    let begin = || {
        let decks = TwoDecks::new(128);
        play(&decks, Deck::A, &songs[0], bar_near(&songs[0], 0.35), Align::None);
        let out = render_ms(&decks, 6_000.0);
        (decks, out)
    };

    let (decks, mut out) = begin();
    let engine = decks.engine();
    engine.mixer_set_filter(Deck::B, 0.6);
    play(&decks, Deck::B, &songs[1], bar_near(&songs[1], 0.3), Align::Bar);
    engine.mixer_set_crossfader(0.0, Some(150.0));
    for step in 0..=80 {
        out.extend(render_ms(&decks, 100.0));
        engine.mixer_set_filter(Deck::B, 0.6 * (1.0 - step as f64 / 80.0));
        engine.mixer_set_filter(Deck::A, 0.7 * step as f64 / 80.0);
    }
    for step in 0..=40 {
        engine.mixer_set_crossfader(step as f64 / 40.0, Some(100.0));
        out.extend(render_ms(&decks, 100.0));
    }
    engine.deck_stop(Deck::A).unwrap();
    out.extend(render_ms(&decks, 5_000.0));
    save("blend.wav", "A, B comes in through its high-pass, filters cross over, crossfader to B, A ejected", &out);

    let (decks, mut out) = begin();
    let engine = decks.engine();
    engine.mixer_set_filter(Deck::B, 0.6);
    play(&decks, Deck::B, &songs[1], bar_near(&songs[1], 0.3), Align::Bar);
    engine.mixer_set_crossfader(0.0, Some(150.0));
    for _ in 0..6 {
        out.extend(render_ms(&decks, 4_000.0));
        engine.mixer_swap_filters();
    }
    save("filter-swap.wav", "both decks, the high-pass changes sides every 4 s", &out);

    let (decks, mut out) = begin();
    decks.engine().mixer_set_crossfader(0.0, None);
    for song in songs[1..].iter().cycle().take(8) {
        play(&decks, Deck::B, song, bar_near(song, 0.35), Align::Bar);
        out.extend(render_ms(&decks, 4_000.0));
    }
    save("hotswap.wav", "A plays on, a new track lands on deck B every 4 s", &out);

    let ticks = |deck: Deck, rate: u32, bpm: f64| clicks(deck, rate, bpm, 300.0, 40.0);
    let decks = mixing(128);
    play(&decks, Deck::A, &ticks(Deck::A, RATE, 120.0), 0.0, Align::None);
    let mut out = render_ms(&decks, 3_000.0);
    play(&decks, Deck::B, &ticks(Deck::B, 44_100, 126.0), 0.0, Align::Bar);
    out.extend(render_ms(&decks, 20_000.0));
    save("clicks.wav", "120 BPM clicks left, 126 BPM clicks locked to them right", &out);
    report.finish();
}
