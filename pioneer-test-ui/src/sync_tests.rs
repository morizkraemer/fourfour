//! Both decks through the real callback on the fake device, with a click on every beat: deck A only
//! on the left channel and deck B only on the right one, so each can be measured in the mix.

use super::mixer_tests::TwoDecks;
use super::tempo_lab::hf_spike_positions;
use super::tempo_tests::{cents, peak_positions, zero_cross_freq};
use super::tests::{scratch, write_wav};
use super::*;

use std::f64::consts::PI;
use std::path::PathBuf;

pub(super) const RATE: u32 = 48_000;
const BAR_ONE: f64 = 0.8;
const OTHER_BEATS: f64 = 0.3;

pub(super) struct Song {
    pub(super) path: PathBuf,
    pub(super) grid: Vec<GridBeat>,
    pub(super) duration_ms: u64,
}

impl Song {
    fn without_grid(mut self) -> Self {
        self.grid.clear();
        self
    }

    /// The grid as the library stores it.
    pub(super) fn with_whole_ms(mut self) -> Self {
        for beat in &mut self.grid {
            beat.time_ms = beat.time_ms.round();
        }
        self
    }

    pub(super) fn table(&self) -> GridTable {
        GridTable::new(&self.grid).unwrap()
    }
}

fn channel_of(deck: Deck) -> u16 {
    deck.index() as u16
}

fn file(name: &str, rate: u32, seconds: f64, sample: impl Fn(f64) -> f64, deck: Deck) -> PathBuf {
    let path = scratch(&format!("sync_{name}_{rate}_{seconds}_{deck:?}.wav"));
    let unfinished = scratch(&format!("sync_{name}.{:?}.part", thread::current().id()));
    write_wav(&unfinished, rate, 2, (rate as f64 * seconds) as u32, |n, c| {
        if c == channel_of(deck) { sample(n as f64) as f32 } else { 0.0 }
    });
    std::fs::rename(&unfinished, &path).unwrap();
    path
}

/// A click whose middle is exactly on each beat, louder on every bar 1.
pub(super) fn clicks_at(name: &str, deck: Deck, rate: u32, seconds: f64, beats_ms: Vec<f64>) -> Song {
    let half = 32.0 * rate as f64 / RATE as f64;
    let sample = |n: f64| {
        let ms = n * 1000.0 / rate as f64;
        let next = beats_ms.partition_point(|b| *b < ms);
        [next.checked_sub(1), Some(next)]
            .into_iter()
            .flatten()
            .filter_map(|i| beats_ms.get(i).map(|b| (i, n - b * rate as f64 / 1000.0)))
            .filter(|(_, from)| from.abs() < half)
            .map(|(i, from)| {
                let level = if i % 4 == 0 { BAR_ONE } else { OTHER_BEATS };
                level * (PI * from / half / 2.0).cos().powi(2) * (2.0 * PI * 1_500.0 * from / rate as f64).sin()
            })
            .sum()
    };
    let path = file(name, rate, seconds, sample, deck);
    let grid = beats_ms
        .iter()
        .enumerate()
        .map(|(i, ms)| GridBeat { time_ms: *ms, bar_position: (i % 4) as u8 + 1 })
        .collect();
    Song { path, grid, duration_ms: (seconds * 1000.0) as u64 }
}

pub(super) fn clicks(deck: Deck, rate: u32, bpm: f64, first_ms: f64, seconds: f64) -> Song {
    let interval = 60_000.0 / bpm;
    let count = ((seconds * 1000.0 - first_ms) / interval) as usize;
    let beats = (0..count).map(|i| first_ms + i as f64 * interval).collect();
    clicks_at(&format!("clicks_{bpm}_{first_ms}"), deck, rate, seconds, beats)
}

pub(super) fn tone(deck: Deck, hz: f64, bpm: f64, seconds: f64) -> Song {
    let path = file(&format!("tone_{hz}"), RATE, seconds, |n| 0.5 * (2.0 * PI * hz * n / RATE as f64).sin(), deck);
    Song { path, ..clicks(deck, RATE, bpm, 0.0, seconds) }
}

/// Both decks audible.
pub(super) fn mixing(block: usize) -> TwoDecks {
    let decks = TwoDecks::new(block);
    decks.engine().mixer_set_crossfader(0.0, None);
    decks
}

pub(super) fn play(decks: &TwoDecks, deck: Deck, song: &Song, position_ms: f64, align: Align) {
    decks
        .engine()
        .deck_play(
            deck,
            decks.rig.events(),
            song.path.to_str().unwrap(),
            position_ms,
            Some(song.duration_ms),
            align,
            Some(song.grid.clone()),
            true,
        )
        .unwrap();
    decks.let_the_decoder_start();
}

pub(super) fn seek(decks: &TwoDecks, deck: Deck, position_ms: f64, align: Align) {
    decks.engine().deck_seek(deck, decks.rig.events(), position_ms, align).unwrap();
    decks.let_the_decoder_start();
}

pub(super) fn render_ms(decks: &TwoDecks, ms: f64) -> Vec<f32> {
    decks.render((ms * RATE as f64 / 1000.0) as usize)
}

/// Buffers at the device's pace, whether a decoder keeps up or not.
pub(super) fn render_paced(decks: &TwoDecks, ms: f64) -> Vec<f32> {
    let period = Duration::from_secs_f64(decks.block as f64 / RATE as f64);
    let started = Instant::now();
    let buffers = (ms * RATE as f64 / 1000.0) as usize / decks.block;
    let mut out = Vec::new();
    for n in 0..buffers {
        out.extend(decks.rig.backend.render_frames(decks.block));
        thread::sleep((started + period * (n as u32 + 1)).saturating_duration_since(Instant::now()));
    }
    out
}

pub(super) fn channel(out: &[f32], deck: Deck) -> Vec<f32> {
    out.iter().skip(deck.index()).step_by(2).copied().collect()
}

/// Output frames of the clicks louder than `threshold`.
pub(super) fn heard_clicks(out: &[f32], deck: Deck, threshold: f64) -> Vec<f64> {
    peak_positions(&channel(out, deck), threshold as f32, 6_000)
}

pub(super) fn ms_to_nearest(at: f64, others: &[f64]) -> f64 {
    let nearest = others.iter().copied().min_by(|a, b| (a - at).abs().total_cmp(&(b - at).abs()));
    (at - nearest.expect("no clicks on the other deck")) * 1000.0 / RATE as f64
}

/// Milliseconds of each deck B click to the nearest deck A click.
pub(super) fn offsets(out: &[f32]) -> Vec<f64> {
    let a = heard_clicks(out, Deck::A, 0.1);
    let last = a.last().copied().unwrap_or(0.0) + 3_000.0;
    let b = heard_clicks(out, Deck::B, 0.1);
    b.into_iter().filter(|at| *at < last).map(|at| ms_to_nearest(at, &a)).collect()
}

pub(super) fn worst(offsets: &[f64]) -> f64 {
    offsets.iter().fold(0.0, |m, o| m.max(o.abs()))
}

pub(super) fn mean(offsets: &[f64]) -> f64 {
    offsets.iter().sum::<f64>() / offsets.len() as f64
}

pub(super) fn tick_of(decks: &TwoDecks, deck: Deck) -> DeckTick {
    let tick = decks.tick();
    if deck == Deck::A { tick.decks.a } else { tick.decks.b }
}

pub(super) fn stretched_chunks(decks: &TwoDecks, deck: Deck) -> usize {
    decks.engine().lock().deck(deck).pipe.stretched_chunks.load(Ordering::SeqCst)
}

#[test]
fn the_first_beat_after_an_aligned_start_is_on_the_masters_beat() {
    // Master BPM, follower BPM, its file's rate, requested start, buffer size.
    let cases = [
        (120.0, 126.0, RATE, 2_000.0, 128),
        (120.0, 126.0, 44_100, 7_340.0, 512),
        (126.0, 120.0, RATE, 0.0, 128),
        (125.0, 125.0, 44_100, 5_100.0, 1_024),
        (128.0, 121.5, 44_100, 9_990.0, 441),
        (60.0, 62.0, RATE, 4_321.0, 256),
        (140.0, 70.0, RATE, 3_000.0, 128),
        (70.0, 140.0, RATE, 3_000.0, 128),
    ];
    for (bpm_a, bpm_b, rate, start_ms, block) in cases {
        let what = format!("{bpm_a} and {bpm_b} BPM from {start_ms} ms, buffers of {block}");
        let decks = mixing(block);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, bpm_a, 130.0, 20.0), 0.0, Align::None);
        let mut out = render_ms(&decks, 1_310.0);
        let song = clicks(Deck::B, rate, bpm_b, 350.0, 20.0);
        play(&decks, Deck::B, &song, start_ms, Align::Beat);
        assert!(tick_of(&decks, Deck::B).playing, "{what}");
        let half_a_beat = 30_000.0 / bpm_b + 1.0;
        let waits_at = decks.position(Deck::B);
        assert!((waits_at - start_ms).abs() <= half_a_beat || start_ms == 0.0, "{what}: starts at {waits_at}");
        out.extend(render_ms(&decks, 3_500.0));
        let offsets = offsets(&out);
        assert!(offsets.len() >= 3, "{what}: {offsets:?}");
        // In double time every other beat falls between two beats of deck A.
        let between = if bpm_b > 1.5 * bpm_a { 30_000.0 / bpm_a } else { f64::INFINITY };
        let offsets: Vec<f64> = offsets.into_iter().filter(|o| (o.abs() - between).abs() > 5.0).collect();
        println!("START {what}: first {:.3} ms, worst {:.3} ms", offsets[0], worst(&offsets));
        assert!(offsets[0].abs() < 2.0 && worst(&offsets) < 2.0, "{what}: {offsets:?}");
        assert!(tick_of(&decks, Deck::B).phase_error_ms.abs() < 0.2, "{what}");
        assert!(decks.rig.events.errors.lock().unwrap().is_empty());
    }
}

/// Bar 1 of deck B against the beats of deck A, in the mix.
fn assert_bars_meet(out: &[f32], bpm_a: f64, bpm_b: f64, what: &str) {
    let bars_a = heard_clicks(out, Deck::A, 0.55);
    let bars_b = heard_clicks(out, Deck::B, 0.55);
    assert!(!bars_b.is_empty(), "{what}: deck B plays no bar 1");
    let double_time = bpm_b > 1.5 * bpm_a;
    for at in bars_b {
        let offset = ms_to_nearest(at, &bars_a);
        // In double time every other bar 1 falls on beat 3 of the slower deck.
        let half_bar = if double_time { 120_000.0 / bpm_a } else { 0.0 };
        let error = offset.abs().min((offset.abs() - half_bar).abs());
        assert!(error < 2.0, "{what}: bar 1 is {offset:.2} ms off");
    }
}

#[test]
fn bars_start_on_bars_at_any_tempo_with_a_slow_decoder_too() {
    let cases = [(120.0, 124.0), (125.0, 125.0), (60.0, 61.0), (140.0, 70.0), (70.0, 141.0)];
    thread::scope(|scope| {
        for (bpm_a, bpm_b) in cases {
            for (delay_ms, wait_ms) in [(0, 700.0), (40, 1_900.0), (40, 3_700.0)] {
                scope.spawn(move || {
                    let what = format!("{bpm_a} and {bpm_b} BPM after {wait_ms} ms, decoder {delay_ms} ms late");
                    let decks = mixing(128);
                    play(&decks, Deck::A, &clicks(Deck::A, RATE, bpm_a, 130.0, 24.0), 0.0, Align::None);
                    let mut out = render_ms(&decks, wait_ms);
                    decks.engine().lock().deck_mut(Deck::B).decode_delay = Duration::from_millis(delay_ms);
                    let song = clicks(Deck::B, RATE, bpm_b, 350.0, 40.0);
                    let bar_ms = song.grid[8].time_ms;
                    play(&decks, Deck::B, &song, bar_ms, Align::Bar);
                    let target_ms = decks.position(Deck::B);
                    out.extend(render_paced(&decks, 400.0));
                    let now_ms = tick_of(&decks, Deck::B).position_ms;
                    assert!(now_ms > target_ms && now_ms < target_ms + 500.0, "{what}: {target_ms} to {now_ms}");
                    let into_bar = target_ms - bar_ms;
                    assert!((-0.1..240_000.0 / bpm_b).contains(&into_bar), "{what}: starts {into_bar} ms into the bar");
                    out.extend(render_ms(&decks, 8_500.0));
                    assert_bars_meet(&out, bpm_a, bpm_b, &what);
                    let offsets = offsets(&out);
                    if bpm_b < 1.5 * bpm_a {
                        assert!(worst(&offsets) < 2.0, "{what}: {offsets:?}");
                    }
                });
            }
        }
    });
}

/// How far deck B's shown position is from deck A's grid, both from the same tick. Bar on bar for `Align::Bar`.
fn shown_apart_ms(decks: &TwoDecks, a: &GridTable, b: &GridTable, bpm_b: f64, align: Align) -> f64 {
    let [at_a, at_b] = DECKS.map(|deck| tick_of(decks, deck).position_ms);
    let beats = b.bar_coord(at_b) - a.bar_coord(at_a);
    let period = if align == Align::Bar { 4.0 } else { 1.0 };
    (beats - (beats / period).round() * period) * 60_000.0 / bpm_b
}

#[test]
fn a_deck_that_waits_for_its_start_is_shown_on_the_grid_and_moving() {
    let cases = [
        (126.0, Align::Bar, true, 0, 128),
        (126.0, Align::Bar, true, 200, 512),
        (120.0, Align::Bar, true, 60, 1_024),
        (126.0, Align::Beat, true, 700, 256),
        (126.0, Align::Bar, false, 60, 256),
    ];
    for (bpm_b, align, sync, delay_ms, block) in cases {
        let what = format!("{bpm_b} BPM, {align:?}, sync {sync}, {delay_ms} ms late, buffers of {block}");
        let decks = mixing(block);
        decks.engine().deck_set_sync(Deck::B, sync);
        let (a, b) = (clicks(Deck::A, RATE, 120.0, 130.0, 20.0), clicks(Deck::B, RATE, bpm_b, 350.0, 20.0));
        play(&decks, Deck::A, &a, 0.0, Align::None);
        render_ms(&decks, 1_310.0);
        decks.engine().lock().deck_mut(Deck::B).decode_delay = Duration::from_millis(delay_ms);
        let start_ms = b.grid[8].time_ms;
        play(&decks, Deck::B, &b, start_ms, align);

        let (table_a, table_b) = (a.table(), b.table());
        let step_ms = block as f64 * 1000.0 / RATE as f64;
        let mut ran_ms = 0.0;
        while ran_ms < delay_ms as f64 + 150.0 {
            // Without sync the deck leaves the grid at its own tempo once it runs.
            if sync || decks.engine().lock().positions.read()[Deck::B.index()].waiting {
                let apart_ms = shown_apart_ms(&decks, &table_a, &table_b, bpm_b, align);
                assert!(apart_ms.abs() < 1.0, "{what}: shown {apart_ms:.2} ms off after {ran_ms:.0} ms");
            }
            render_paced(&decks, step_ms + 0.01);
            ran_ms += step_ms;
        }
        let from_start_ms = tick_of(&decks, Deck::B).position_ms - start_ms;
        assert!((-300.0..240_000.0 / bpm_b + ran_ms).contains(&from_start_ms), "{what}: {from_start_ms} ms from the start");
    }
}

#[test]
fn a_replaced_candidate_needs_no_correction_from_its_first_sample_on() {
    thread::scope(|scope| {
        for (block, delay_ms) in [(128, 0), (512, 200), (1_024, 60), (1_024, 700)] {
            scope.spawn(move || {
                let decks = mixing(block);
                play(&decks, Deck::A, &clicks(Deck::A, 44_100, 120.0, 130.0, 30.0), 0.0, Align::None);
                render_ms(&decks, 700.0);
                decks.engine().lock().deck_mut(Deck::B).decode_delay = Duration::from_millis(delay_ms);
                for bpm_b in [126.0, 120.0, 124.0] {
                    let what = format!("{bpm_b} BPM, {delay_ms} ms late, buffers of {block}");
                    let song = clicks(Deck::B, 44_100, bpm_b, 350.0, 30.0).with_whole_ms();
                    play(&decks, Deck::B, &song, song.grid[16].time_ms, Align::Bar);
                    let mut out = Vec::new();
                    while out.len() < ((1_300 + delay_ms as usize) * RATE as usize / 1_000) * 2 {
                        out.extend(render_paced(&decks, block as f64 * 1000.0 / RATE as f64 + 0.01));
                        let tick = tick_of(&decks, Deck::B);
                        assert!(tick.phase_error_ms.abs() < 0.1, "{what}: {} ms", tick.phase_error_ms);
                    }
                    // The last candidate fades out in the first few milliseconds.
                    let offsets = offsets(&out[RATE as usize / 50 * 2..]);
                    assert!(offsets.len() >= 2 && worst(&offsets) < 2.0, "{what}: {offsets:?}");
                }
            });
        }
    });
}

#[test]
fn a_seek_of_the_master_lands_on_the_followers_beat() {
    let decks = mixing(128);
    let (a, b) = (clicks(Deck::A, RATE, 120.0, 130.0, 20.0), clicks(Deck::B, RATE, 126.0, 350.0, 20.0));
    play(&decks, Deck::A, &a, 0.0, Align::None);
    render_ms(&decks, 1_000.0);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    render_ms(&decks, 1_000.0);
    for target_ms in [7_777.0, 3_120.0, 9_000.0] {
        seek(&decks, Deck::A, target_ms, Align::Beat);
        assert!((decks.position(Deck::A) - target_ms).abs() <= 251.0);
        let out = render_ms(&decks, 1_600.0);
        let after = &out[RATE as usize / 5 * 2..];
        assert!(worst(&offsets(after)) < 2.0, "{:?}", offsets(after));
    }
    assert_eq!(decks.master(), Deck::A);
}

#[test]
fn aligned_starts_work_while_both_decks_are_starting() {
    let decks = mixing(128);
    let (a, b) = (clicks(Deck::A, RATE, 120.0, 130.0, 20.0), clicks(Deck::B, RATE, 126.0, 350.0, 20.0));
    play(&decks, Deck::A, &a, 0.0, Align::Beat);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    play(&decks, Deck::A, &a, 500.0, Align::Beat);
    let out = render_ms(&decks, 3_000.0);
    assert!(worst(&offsets(&out)) < 2.0, "{:?}", offsets(&out));

    // The deck it would align to stops first: it starts all the same.
    seek(&decks, Deck::B, 4_000.0, Align::Bar);
    decks.engine().deck_pause(Deck::A).unwrap();
    let out = render_ms(&decks, 1_000.0);
    assert!(heard_clicks(&out, Deck::B, 0.1).len() >= 2);
}

fn assert_a_locked_minute(name: &str, a: Song, b: Song) {
    let decks = mixing(512);
    play(&decks, Deck::A, &a, 0.0, Align::None);
    render_ms(&decks, 700.0);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    let found = offsets(&render_ms(&decks, 60_000.0));
    let half = found.len() / 2;
    println!(
        "LOCK {name}: {} beats, mean {:.3} ms, worst {:.3} ms, first half {:.3}, second half {:.3}",
        found.len(), mean(&found), worst(&found), mean(&found[..half]), mean(&found[half..])
    );
    assert!(found.len() > 115, "{} clicks", found.len());
    assert!(mean(&found).abs() < 0.5, "{name}: mean {}", mean(&found));
    assert!(worst(&found) < 2.0, "{name}: worst {}", worst(&found));
    assert!((mean(&found[half..]) - mean(&found[..half])).abs() < 0.1, "{name}: it drifts");
}

#[test]
fn a_minute_stays_locked_with_another_tempo_and_file_rate() {
    assert_a_locked_minute(
        "120 and 126 BPM, 44.1 kHz",
        clicks(Deck::A, RATE, 120.0, 130.0, 65.0),
        clicks(Deck::B, 44_100, 126.0, 350.0, 65.0),
    );
}

#[test]
fn a_minute_stays_locked_on_grids_stored_in_whole_milliseconds() {
    assert_a_locked_minute(
        "128 and 124.3 BPM in whole ms",
        clicks(Deck::A, RATE, 128.0, 130.3, 65.0).with_whole_ms(),
        clicks(Deck::B, RATE, 124.3, 351.7, 65.0).with_whole_ms(),
    );
}

#[test]
fn equal_tempos_stay_off_the_stretcher_for_a_minute() {
    let (a, b) = (clicks(Deck::A, RATE, 125.0, 130.0, 65.0), clicks(Deck::B, RATE, 125.0, 350.0, 65.0));
    let decks = mixing(512);
    play(&decks, Deck::A, &a, 0.0, Align::None);
    render_ms(&decks, 700.0);
    play(&decks, Deck::B, &b, 1_000.0, Align::Beat);
    let out = render_ms(&decks, 60_000.0);
    assert_eq!(stretched_chunks(&decks, Deck::B), 0);
    assert!(worst(&offsets(&out)) < 0.1, "worst {}", worst(&offsets(&out)));
    let tick = tick_of(&decks, Deck::B);
    assert_eq!((tick.tempo_ratio, tick.base_ratio, tick.sync), (1.0, 1.0, SyncState::Locked));

    // Untouched means untouched: the samples of the file, moved by whole frames.
    let heard = channel(&out, Deck::B);
    let source: Vec<f32> = super::tests::decode_to_vec(&b.path, 0, RATE, 2).into_iter().skip(1).step_by(2).collect();
    let click = heard_clicks(&out, Deck::B, 0.1)[2] as usize;
    let window = &heard[click - 200..click + 200];
    let at = source.windows(400).position(|w| w == window).expect("not in the file");
    let rest = RATE as usize * 50;
    assert!(heard[click..click + rest] == source[at + 200..at + 200 + rest]);
}

#[test]
fn nearly_equal_whole_ms_grids_are_held_by_the_resampler() {
    let decks = mixing(512);
    let a = clicks(Deck::A, RATE, 126.0, 130.3, 65.0).with_whole_ms();
    let b = clicks(Deck::B, RATE, 126.01, 350.0, 65.0).with_whole_ms();
    play(&decks, Deck::A, &a, 0.0, Align::None);
    render_ms(&decks, 700.0);
    play(&decks, Deck::B, &b, 1_000.0, Align::Beat);
    let out = render_ms(&decks, 40_000.0);
    assert_eq!(stretched_chunks(&decks, Deck::B), 0);
    assert_eq!(tick_of(&decks, Deck::B).base_ratio, 1.0);
    assert!(worst(&offsets(&out)) < 1.0, "worst {}", worst(&offsets(&out)));
}

#[test]
fn half_time_plays_at_its_own_tempo() {
    for (bpm_a, bpm_b) in [(140.0, 70.0), (70.0, 140.0)] {
        let decks = mixing(512);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, bpm_a, 130.0, 20.0), 0.0, Align::None);
        render_ms(&decks, 700.0);
        play(&decks, Deck::B, &clicks(Deck::B, RATE, bpm_b, 350.0, 20.0), 0.0, Align::Beat);
        let out = render_ms(&decks, 8_000.0);
        let tick = tick_of(&decks, Deck::B);
        assert_eq!((tick.base_ratio, tick.tempo_ratio), (1.0, 1.0));
        let (a, b) = (heard_clicks(&out, Deck::A, 0.1), heard_clicks(&out, Deck::B, 0.1));
        let (coarse, fine) = if bpm_a < bpm_b { (a, b) } else { (b, a) };
        let from_second = coarse.iter().filter(|at| **at > fine[0]);
        let offsets: Vec<f64> = from_second.map(|at| ms_to_nearest(*at, &fine)).collect();
        assert!(offsets.len() >= 6 && worst(&offsets) < 0.5, "{offsets:?}");
    }
}

/// How long deck B stays more than 1 ms off after `change`, and how far off it gets, by the clicks.
fn relock(b: Song, change: impl Fn(&TwoDecks, &Song)) -> (f64, f64) {
    let decks = mixing(128);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 30.0), 0.0, Align::None);
    render_ms(&decks, 700.0);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    render_ms(&decks, 3_000.0);
    change(&decks, &b);
    let mut last_off = 0.0;
    let mut furthest: f64 = 0.0;
    for block in 1..=1_500 {
        decks.render(128);
        let error = tick_of(&decks, Deck::B).phase_error_ms.abs() as f64;
        furthest = furthest.max(error);
        if error > 1.0 {
            last_off = block as f64 * 128.0 / RATE as f64;
        }
    }
    (last_off, furthest)
}

#[test]
fn a_tempo_ramp_and_a_grid_nudge_are_locked_again_within_a_second_and_a_half() {
    for bpm_b in [126.0, 120.0] {
        let song = || clicks(Deck::B, RATE, bpm_b, 350.0, 30.0);
        for tempo in [1.08, 0.92] {
            let (seconds, furthest) = relock(song(), |decks, _| decks.engine().deck_set_tempo(Deck::A, tempo));
            println!("RELOCK {bpm_b} BPM, Master to {tempo}: {seconds:.2} s, at most {furthest:.2} ms off");
            assert!(seconds < 1.5 && furthest < 5.0, "{seconds} s, {furthest} ms");
        }
        for nudge_ms in [20.0, -20.0, 4.0] {
            let (seconds, furthest) = relock(song(), |decks, song| {
                let moved: Vec<GridBeat> =
                    song.grid.iter().map(|b| GridBeat { time_ms: b.time_ms + nudge_ms, ..*b }).collect();
                decks.engine().deck_set_grid(Deck::B, &moved);
            });
            println!("RELOCK {bpm_b} BPM, grid by {nudge_ms} ms: {seconds:.2} s, at most {furthest:.2} ms off");
            assert!(seconds < 1.5 && (furthest - nudge_ms.abs()).abs() < 1.5, "{seconds} s, {furthest} ms");
        }
    }
}

#[test]
fn a_grid_moved_by_whole_beats_changes_nothing() {
    let (seconds, furthest) = relock(clicks(Deck::B, RATE, 126.0, 350.0, 30.0), |decks, song| {
        let moved: Vec<GridBeat> =
            song.grid.iter().map(|b| GridBeat { time_ms: b.time_ms + 60_000.0 / 126.0, ..*b }).collect();
        decks.engine().deck_set_grid(Deck::B, &moved);
    });
    assert!(seconds == 0.0 && furthest < 0.2, "{seconds} s, {furthest} ms");
}

#[test]
fn a_deck_is_locked_before_its_first_and_after_its_last_beat() {
    let mut a = clicks(Deck::A, RATE, 120.0, 130.0, 30.0);
    let mut b = clicks(Deck::B, RATE, 126.0, 3_350.0, 30.0);
    a.grid.truncate(17);
    b.grid.truncate(9);
    let decks = mixing(512);
    play(&decks, Deck::A, &a, 0.0, Align::None);
    render_ms(&decks, 500.0);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    let mut out = Vec::new();
    for _ in 0..40 {
        out.extend(render_ms(&decks, 400.0));
        let tick = tick_of(&decks, Deck::B);
        assert_eq!(tick.sync, SyncState::Locked);
        assert!(tick.phase_error_ms.abs() < 0.3 && (tick.base_ratio as f64 - 120.0 / 126.0).abs() < 1e-5, "{tick:?}");
    }
    assert!(offsets(&out).len() > 20 && worst(&offsets(&out)) < 2.0, "{:?}", offsets(&out));
}

#[test]
fn a_grid_with_a_moving_tempo_makes_no_rate_step() {
    // Every beat 0.4 % longer or shorter than the last, over three bars each way.
    let mut beats = vec![350.0];
    let mut interval: f64 = 480.0;
    for i in 0..60 {
        beats.push(beats[i] + interval);
        interval *= if (i / 12) % 2 == 0 { 1.004 } else { 1.0 / 1.004 };
    }
    let b = clicks_at("moving", Deck::B, RATE, 32.0, beats);
    let decks = mixing(128);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, 123.0, 130.0, 30.0), 0.0, Align::None);
    render_ms(&decks, 500.0);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    let mut out = render_ms(&decks, 300.0);
    let mut last = tick_of(&decks, Deck::B).tempo_ratio;
    let mut largest = 0.0f32;
    for _ in 0..25 * RATE as usize / 128 {
        out.extend(decks.render(128));
        let ratio = tick_of(&decks, Deck::B).tempo_ratio;
        largest = largest.max((ratio - last).abs());
        last = ratio;
    }
    println!("MOVING largest change per 128 frames {largest:.5}, worst {:.3} ms", worst(&offsets(&out)));
    assert!(largest < 0.0015, "the rate moved by {largest} in one buffer");
    assert!(worst(&offsets(&out)) < 2.0, "{:?}", offsets(&out));
}

#[test]
fn the_first_samples_after_an_aligned_start_have_the_tracks_pitch() {
    for block in [64, 128, 512] {
        let decks = mixing(block);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, 127.2, 130.0, 20.0), 0.0, Align::None);
        render_ms(&decks, 900.0);
        play(&decks, Deck::B, &tone(Deck::B, 1_000.0, 120.0, 20.0), 3_000.0, Align::Beat);
        let out = channel(&render_ms(&decks, 600.0), Deck::B);
        assert!((tick_of(&decks, Deck::B).base_ratio - 1.06).abs() < 1e-6);
        let first = out.iter().position(|s| s.abs() > 1e-3).unwrap();
        let pitch = |from_ms: usize, to_ms: usize| {
            cents(zero_cross_freq(&out, first + from_ms * 48, first + to_ms * 48), 1_000.0)
        };
        println!(
            "PITCH buffers of {block}: heard after {:.1} ms, {:.1} cents in the first 10 ms, {:.1} in the next 30",
            first as f64 / 48.0, pitch(0, 10), pitch(10, 40)
        );
        // 1.06 without key lock would be 101 cents.
        assert!(pitch(0, 10).abs() < 15.0 && pitch(10, 40).abs() < 10.0);
        let level = |from: usize| out[from..from + 480].iter().fold(0.0f32, |m, s| m.max(s.abs()));
        assert!((level(first + 480) - 0.5).abs() < 0.1, "level {}", level(first + 480));
    }
}

#[test]
fn without_a_grid_a_deck_plays_free_at_its_own_tempo() {
    let decks = mixing(256);
    let with_grid = clicks(Deck::A, RATE, 120.0, 130.0, 20.0);
    let without = clicks(Deck::B, RATE, 126.0, 350.0, 20.0).without_grid();
    play(&decks, Deck::A, &with_grid, 0.0, Align::None);
    play(&decks, Deck::B, &without, 2_000.0, Align::Bar);
    assert_eq!(decks.position(Deck::B), 2_000.0);
    decks.engine().deck_set_tempo(Deck::B, 1.03);
    render_ms(&decks, 1_000.0);
    let tick = tick_of(&decks, Deck::B);
    assert_eq!((tick.sync, tick.base_ratio, tick.phase_error_ms), (SyncState::Free, 1.03, 0.0));
    assert!((tick.tempo_ratio - 1.03).abs() < 1e-6);

    // Its analysis lands.
    let grid = clicks(Deck::B, RATE, 126.0, 350.0, 20.0).grid;
    decks.engine().deck_set_grid(Deck::B, &grid);
    assert_eq!(tick_of(&decks, Deck::B).sync, SyncState::Locked);
    render_ms(&decks, 5_000.0);
    let tick = tick_of(&decks, Deck::B);
    assert!((tick.base_ratio as f64 - 120.0 / 126.0).abs() < 1e-6 && tick.phase_error_ms.abs() < 0.2, "{tick:?}");
    // Its own tempo waited underneath.
    decks.engine().deck_set_grid(Deck::A, &[]);
    render_ms(&decks, 500.0);
    assert_eq!((tick_of(&decks, Deck::B).sync, tick_of(&decks, Deck::B).base_ratio), (SyncState::Free, 1.03));
    assert!(decks.rig.events.errors.lock().unwrap().is_empty());
}

#[test]
fn leaving_the_masters_grid_keeps_the_tempo_without_the_correction() {
    let synced = 120.0 * 1.02 / 126.0;
    let actions: [(&str, &dyn Fn(&TwoDecks)); 4] = [
        ("sync off", &|d| d.engine().deck_set_sync(Deck::B, false)),
        ("Master to B", &|d| d.engine().mixer_set_master(Deck::B)),
        ("A stops", &|d| {
            d.engine().deck_stop(Deck::A).unwrap();
        }),
        ("A ends", &|d| {
            while d.master() == Deck::A {
                d.render_block();
            }
        }),
    ];
    for (what, action) in actions {
        let decks = mixing(256);
        let mut a = clicks(Deck::A, RATE, 120.0, 130.0, 30.0);
        a.duration_ms = 5_000;
        play(&decks, Deck::A, &a, 0.0, Align::None);
        decks.engine().deck_set_tempo(Deck::A, 1.02);
        render_ms(&decks, 1_000.0);
        let b = clicks(Deck::B, RATE, 126.0, 350.0, 30.0);
        play(&decks, Deck::B, &b, 0.0, Align::Beat);
        render_ms(&decks, 2_000.0);
        if what != "A ends" {
            // In the middle of a correction, which must not become part of the tempo.
            let moved: Vec<GridBeat> = b.grid.iter().map(|b| GridBeat { time_ms: b.time_ms + 15.0, ..*b }).collect();
            decks.engine().deck_set_grid(Deck::B, &moved);
            render_ms(&decks, 60.0);
            assert!((tick_of(&decks, Deck::B).tempo_ratio as f64 - synced).abs() > 0.01, "{what}: no correction");
        }
        let before = tick_of(&decks, Deck::B).tempo_ratio as f64;
        action(&decks);
        assert!((tick_of(&decks, Deck::B).base_ratio as f64 - synced).abs() < 1e-5, "{what}");
        let (low, high) = (before.min(synced) - 1e-4, before.max(synced) + 1e-4);
        for _ in 0..200 {
            decks.render(256);
            let tick = tick_of(&decks, Deck::B);
            assert_eq!(tick.sync, SyncState::Off, "{what}");
            assert!((low..high).contains(&(tick.tempo_ratio as f64)), "{what}: {} of {low}..{high}", tick.tempo_ratio);
            assert!((tick.base_ratio as f64 - synced).abs() < 1e-5, "{what}: base {}", tick.base_ratio);
        }
        assert!((tick_of(&decks, Deck::B).tempo_ratio as f64 - synced).abs() < 1e-5, "{what}");
        if what == "Master to B" {
            render_ms(&decks, 1_500.0);
            let old_master = tick_of(&decks, Deck::A);
            assert_eq!(old_master.sync, SyncState::Locked);
            assert!((old_master.base_ratio - 1.02).abs() < 1e-5 && old_master.phase_error_ms.abs() < 0.2);
        }
    }
}

#[test]
fn a_tempo_set_on_a_locked_follower_waits_until_it_is_free() {
    let decks = mixing(256);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
    play(&decks, Deck::B, &clicks(Deck::B, RATE, 126.0, 350.0, 20.0), 0.0, Align::Beat);
    render_ms(&decks, 1_000.0);
    decks.engine().deck_set_tempo(Deck::B, 1.2);
    render_ms(&decks, 500.0);
    let tick = tick_of(&decks, Deck::B);
    assert!((tick.tempo_ratio as f64 - 120.0 / 126.0).abs() < 1e-3, "{tick:?}");
    assert_eq!(decks.engine().lock().deck(Deck::B).tempo.target().ratio, 1.2f32 as f64);
}

#[test]
fn a_paused_master_still_sets_the_tempo() {
    let decks = mixing(256);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
    render_ms(&decks, 500.0);
    decks.engine().deck_pause(Deck::A).unwrap();
    play(&decks, Deck::B, &clicks(Deck::B, RATE, 126.0, 350.0, 20.0), 1_000.0, Align::Bar);
    assert_eq!(decks.position(Deck::B), 1_000.0, "it aligned to a deck that rests");
    render_ms(&decks, 500.0);
    decks.engine().deck_set_tempo(Deck::A, 1.05);
    render_ms(&decks, 1_500.0);
    let tick = tick_of(&decks, Deck::B);
    assert!((tick.tempo_ratio - 1.0).abs() < 1e-6 && tick.sync == SyncState::Locked, "{tick:?}");
    assert_eq!(tick.phase_error_ms, 0.0);
}

#[test]
fn a_resting_follower_shows_the_tempo_of_the_place_it_rests_at() {
    let decks = mixing(256);
    let beats = (0..30).map(|i| i as f64 * 500.0).chain((0..30).map(|i| 15_000.0 + i as f64 * 480.0)).collect();
    let b = clicks_at("two_tempos", Deck::B, RATE, 30.0, beats);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
    play(&decks, Deck::B, &b, 1_000.0, Align::None);
    render_ms(&decks, 500.0);
    decks.engine().deck_pause(Deck::B).unwrap();
    render_ms(&decks, 200.0);
    assert!((tick_of(&decks, Deck::B).base_ratio - 1.0).abs() < 1e-6);
    decks.engine().deck_set_position(Deck::B, 20_000.0).unwrap();
    assert!((tick_of(&decks, Deck::B).base_ratio - 0.96).abs() < 1e-6);
}

#[test]
fn the_reported_position_is_what_is_heard_after_skipping_ahead() {
    for (bpm_b, delay_ms) in [(126.0, 40), (120.0, 40), (126.0, 300)] {
        let decks = mixing(128);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
        render_ms(&decks, 900.0);
        decks.engine().lock().deck_mut(Deck::B).decode_delay = Duration::from_millis(delay_ms);
        let song = clicks(Deck::B, RATE, bpm_b, 350.0, 20.0);
        play(&decks, Deck::B, &song, 5_000.0, Align::Beat);
        let mut out = render_paced(&decks, 500.0);
        out.extend(render_ms(&decks, 1_000.0));
        let frames = out.len() / 2;
        let end = tick_of(&decks, Deck::B);
        let table = song.table();
        for at in heard_clicks(&out, Deck::B, 0.1) {
            let ms = end.position_ms - (frames as f64 - at) * 1000.0 / RATE as f64 * end.base_ratio as f64;
            let beat = table.beat_coord(ms);
            let off_ms = (beat - beat.round()) * 60_000.0 / bpm_b;
            assert!(off_ms.abs() < 2.0, "{bpm_b} BPM, {delay_ms} ms late: reported {off_ms:.2} ms off");
        }
        assert!(worst(&offsets(&out[RATE as usize * 2..])) < 2.0);
    }
}

#[test]
fn more_grids_than_the_queue_holds_end_with_the_last_one() {
    let decks = mixing(256);
    let song = clicks(Deck::B, RATE, 126.0, 350.0, 20.0);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
    play(&decks, Deck::B, &song, 0.0, Align::Beat);
    render_ms(&decks, 1_000.0);
    for n in 0..200 {
        let moved: Vec<GridBeat> =
            song.grid.iter().map(|b| GridBeat { time_ms: b.time_ms + n as f64 / 10.0, ..*b }).collect();
        decks.engine().deck_set_grid(Deck::B, &moved);
    }
    // The update that found the queue full goes out with a tick.
    for _ in 0..40 {
        render_ms(&decks, 50.0);
        tick_of(&decks, Deck::B);
    }
    let inner = decks.engine().lock();
    let heard = inner.positions.read()[Deck::B.index()];
    assert_eq!(heard.grid_revision, inner.deck(Deck::B).grids.revision());
    assert!(heard.phase_error_ms.abs() < 0.2);
}

/// Extra spikes in deck B's audio against a run without the action, for tones that make none.
fn assert_clean(what: &str, bpm_b: f64, action: impl Fn(&TwoDecks, &Song) -> Vec<f32>) {
    let decks = mixing(128);
    play(&decks, Deck::A, &tone(Deck::A, 330.0, 120.0, 20.0), 0.0, Align::None);
    render_ms(&decks, 500.0);
    let b = tone(Deck::B, 220.0, bpm_b, 20.0);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    render_ms(&decks, 1_000.0);
    let out = action(&decks, &b);
    for (deck, hz) in [(Deck::A, 330.0), (Deck::B, 220.0)] {
        let heard = channel(&out, deck);
        let spikes = hf_spike_positions(&heard);
        assert!(spikes.is_empty(), "{what}, {bpm_b} BPM: deck {deck:?} clicks at {spikes:?}");
        // The tone's own slope at the largest bend, 3 dB louder in the middle of an equal-power fade
        // to the stretcher, and the 256-frame fades.
        let own = 2.0 * PI * hz * 1.09 / RATE as f64 * 0.5 * std::f64::consts::SQRT_2 + 0.5 * PI / 2.0 / DECLICK_FRAMES as f64;
        let step = heard.windows(2).fold(0.0f32, |m, w| m.max((w[1] - w[0]).abs())) as f64;
        assert!(step < own, "{what}, {bpm_b} BPM: deck {deck:?} jumps by {step:.4}, its own is {own:.4}");
    }
}

#[test]
fn starts_seeks_nudges_and_master_changes_do_not_click() {
    let shifted = |b: &Song, by_ms: f64| -> Vec<GridBeat> {
        b.grid.iter().map(|b| GridBeat { time_ms: b.time_ms + by_ms, ..*b }).collect()
    };
    for bpm_b in [120.0, 126.0] {
        assert_clean("aligned seeks", bpm_b, |decks, _| {
            let mut out = Vec::new();
            for n in 0..6 {
                seek(decks, Deck::B, 2_000.0 + n as f64 * 777.7, if n % 2 == 0 { Align::Beat } else { Align::Bar });
                out.extend(render_ms(decks, 210.0));
            }
            out
        });
        for by_ms in [3.0, 12.0, 60.0] {
            assert_clean(&format!("grid by {by_ms} ms"), bpm_b, |decks, b| {
                decks.engine().deck_set_grid(Deck::B, &shifted(b, by_ms));
                render_ms(decks, 3_500.0)
            });
        }
        assert_clean("Master back and forth", bpm_b, |decks, _| {
            let mut out = Vec::new();
            for deck in [Deck::B, Deck::A, Deck::B] {
                decks.engine().mixer_set_master(deck);
                out.extend(render_ms(decks, 300.0));
            }
            out
        });
        assert_clean("sync off and on", bpm_b, |decks, _| {
            decks.engine().deck_set_sync(Deck::B, false);
            let mut out = render_ms(decks, 300.0);
            decks.engine().deck_set_tempo(Deck::B, 1.03);
            out.extend(render_ms(decks, 700.0));
            decks.engine().deck_set_sync(Deck::B, true);
            out.extend(render_ms(decks, 2_500.0));
            out
        });
    }
}

#[test]
fn a_deck_paused_or_moved_while_it_waits_rests_at_its_place() {
    let decks = mixing(128);
    let (a, b) = (clicks(Deck::A, RATE, 120.0, 130.0, 20.0), clicks(Deck::B, RATE, 126.0, 350.0, 20.0));
    play(&decks, Deck::A, &a, 0.0, Align::None);
    render_ms(&decks, 800.0);
    play(&decks, Deck::B, &b, 4_000.0, Align::Beat);
    let place = decks.position(Deck::B);
    decks.render(256);
    let waiting_at = decks.position(Deck::B);
    assert!(decks.is_playing(Deck::B) && (waiting_at - place).abs() < 60.0, "{place} {waiting_at}");
    let paused = decks.engine().deck_pause(Deck::B).unwrap();
    assert_eq!(paused.position_ms, waiting_at);
    let out = render_ms(&decks, 300.0);
    assert!(channel(&out, Deck::B).iter().all(|s| *s == 0.0), "it started after the pause");
    assert_eq!(decks.position(Deck::B), paused.position_ms);

    for _ in 0..5 {
        seek(&decks, Deck::B, 9_000.0, Align::Bar);
        decks.render(256);
    }
    let out = render_ms(&decks, 2_500.0);
    assert!(worst(&offsets(&out)) < 2.0, "{:?}", offsets(&out));
}

#[test]
fn an_aligned_start_at_the_end_of_a_track_ends_it() {
    for (position_ms, bpm_b) in [(9_990.0, 126.0), (9_900.0, 120.0), (10_000.0, 126.0)] {
        let decks = mixing(128);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
        render_ms(&decks, 800.0);
        play(&decks, Deck::B, &clicks(Deck::B, RATE, bpm_b, 350.0, 10.0), position_ms, Align::Beat);
        render_ms(&decks, 1_500.0);
        assert!(!decks.is_playing(Deck::B), "{position_ms} ms");
        assert!(decks.is_playing(Deck::A) && decks.master() == Deck::A);
    }
}

#[test]
fn an_aligned_start_works_at_any_device_rate_and_channel_count() {
    for (rate, channels) in [(8_000u32, 2u16), (44_100, 4), (96_000, 2), (192_000, 2)] {
        let decks = TwoDecks::with_channels(256, channels);
        decks.engine().configure(rate, 256).unwrap();
        decks.engine().mixer_set_crossfader(0.0, None);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
        decks.render(rate as usize);
        play(&decks, Deck::B, &clicks(Deck::B, RATE, 126.0, 350.0, 20.0), 2_000.0, Align::Bar);
        decks.render(rate as usize / 2);
        let tick = tick_of(&decks, Deck::B);
        assert!(tick.position_ms > 2_200.0 && tick.phase_error_ms.abs() < 0.3, "{rate} Hz: {tick:?}");
        assert!((tick.base_ratio as f64 - 120.0 / 126.0).abs() < 1e-5);
    }
}

#[test]
fn a_rebuilt_output_locks_the_decks_again() {
    let decks = mixing(256);
    let (a, b) = (clicks(Deck::A, RATE, 120.0, 130.0, 20.0), clicks(Deck::B, RATE, 126.0, 350.0, 20.0));
    play(&decks, Deck::A, &a, 0.0, Align::None);
    play(&decks, Deck::B, &b, 0.0, Align::Beat);
    render_ms(&decks, 1_000.0);
    decks.engine().configure(44_100, 256).unwrap();
    // While nothing runs, the synced tempo is still known and kept when the sync goes off.
    decks.engine().deck_set_sync(Deck::B, false);
    let own = decks.engine().lock().deck(Deck::B).tempo.target().ratio;
    assert!((own - 120.0 / 126.0).abs() < 1e-6, "{own}");
    decks.engine().deck_set_sync(Deck::B, true);
    seek(&decks, Deck::A, 3_000.0, Align::Beat);
    render_ms(&decks, 500.0);
    seek(&decks, Deck::B, 3_000.0, Align::Beat);
    render_ms(&decks, 500.0);
    let tick = tick_of(&decks, Deck::B);
    assert!(tick.sync == SyncState::Locked && tick.phase_error_ms.abs() < 0.2, "{tick:?}");
}

#[test]
fn any_order_of_commands_leaves_two_decks_that_still_lock() {
    let decks = mixing(256);
    let songs = [clicks(Deck::A, RATE, 120.0, 130.0, 30.0), clicks(Deck::B, RATE, 126.0, 350.0, 30.0)];
    let stop = AtomicBool::new(false);
    thread::scope(|scope| {
        scope.spawn(|| {
            let mut frames = 64;
            while !stop.load(Ordering::SeqCst) {
                frames = frames * 5 % 1_021 + 1;
                let out = decks.rig.backend.render_frames(frames);
                assert!(out.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
                thread::sleep(Duration::from_micros(400));
            }
        });
        let mut state = 0x2545_f491u32;
        let mut next = |n: u32| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 8) % n
        };
        let engine = decks.engine();
        for _ in 0..2_500 {
            let deck = DECKS[next(2) as usize];
            let align = [Align::None, Align::Beat, Align::Bar][next(3) as usize];
            let song = &songs[deck.index()];
            let position_ms = next(29_000) as f64;
            match next(12) {
                0..=1 => play(&decks, deck, song, position_ms, align),
                2..=4 => seek(&decks, deck, position_ms, align),
                5 => drop(engine.deck_pause(deck).unwrap()),
                6 => drop(engine.deck_stop(deck).unwrap()),
                7 => engine.deck_set_grid(deck, if next(3) == 0 { &[] } else { &song.grid }),
                8 => engine.deck_set_sync(deck, next(2) == 0),
                9 => engine.mixer_set_master(deck),
                10 => engine.deck_set_key_lock(deck, next(2) == 0),
                _ => engine.deck_set_tempo(deck, 0.8 + next(40) as f64 / 100.0),
            }
            drop(next_tick(&mut engine.lock(), false));
            thread::sleep(Duration::from_micros(next(3_000) as u64));
        }
        stop.store(true, Ordering::SeqCst);
    });
    for deck in DECKS {
        decks.engine().deck_set_sync(deck, true);
        decks.engine().deck_set_key_lock(deck, true);
        decks.engine().deck_stop(deck).unwrap();
    }
    decks.engine().mixer_set_master(Deck::A);
    play(&decks, Deck::A, &songs[0], 0.0, Align::None);
    render_ms(&decks, 500.0);
    play(&decks, Deck::B, &songs[1], 0.0, Align::Beat);
    let out = render_ms(&decks, 3_000.0);
    assert!(worst(&offsets(&out)) < 2.0, "{:?}", offsets(&out));
}

#[test]
#[ignore = "prints how far the follower's audio is from the Master's at each ratio"]
fn report_the_offset_by_ratio() {
    for ratio in [0.84, 0.90, 0.92, 0.95, 0.98, 0.995, 1.005, 1.02, 1.05, 1.08, 1.10, 1.16] {
        let decks = mixing(256);
        play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
        render_ms(&decks, 700.0);
        play(&decks, Deck::B, &clicks(Deck::B, RATE, 120.0 / ratio, 350.0, 20.0), 0.0, Align::Beat);
        let offsets = offsets(&render_ms(&decks, 12_000.0));
        println!("OFFSET ratio {ratio}: mean {:.3} ms, worst {:.3} ms", mean(&offsets), worst(&offsets));
    }
}

/// `cargo test --release ... report_cost_of_sync -- --ignored --nocapture`
#[cfg(target_os = "linux")]
#[test]
#[ignore = "prints the callback's CPU time, meaningful in release only"]
fn report_cost_of_sync() {
    let cpu_nanos = || {
        let mut now = libc::timespec { tv_sec: 0, tv_nsec: 0 };
        unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut now) };
        now.tv_sec as u64 * 1_000_000_000 + now.tv_nsec as u64
    };
    for block in [128usize, 512] {
        let report = |what: &str, mut nanos: Vec<u64>| {
            nanos.sort_unstable();
            let percent = |n: f64| n / (block as f64 / RATE as f64 * 1e9) * 100.0;
            let mean = nanos.iter().sum::<u64>() as f64 / nanos.len() as f64;
            println!(
                "COST {block} frames, {what}: mean {:.2} %, p99 {:.2} %, max {:.2} % of the budget",
                percent(mean), percent(nanos[nanos.len() * 99 / 100] as f64), percent(nanos[nanos.len() - 1] as f64)
            );
        };
        let decks = mixing(block);
        let mut buf = vec![0.0f32; block * 2];
        let mut timed = |ms: usize| -> Vec<u64> {
            (0..ms * 48 / block)
                .map(|_| {
                    decks.wait_for_decoders();
                    let started = cpu_nanos();
                    decks.rig.backend.render_into(&mut buf);
                    cpu_nanos() - started
                })
                .collect()
        };
        play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 60.0), 0.0, Align::None);
        timed(500);
        report("deck A alone", timed(10_000));
        let same = clicks(Deck::B, RATE, 120.0, 350.0, 60.0);
        play(&decks, Deck::B, &same, 0.0, Align::Beat);
        timed(500);
        report("locked at the same tempo", timed(10_000));
        decks.engine().deck_set_tempo(Deck::A, 1.03);
        play(&decks, Deck::B, &clicks(Deck::B, RATE, 126.0, 350.0, 60.0), 0.0, Align::Beat);
        timed(500);
        report("locked, both on the stretcher", timed(10_000));
        let mut starts = Vec::new();
        for n in 0..60 {
            seek(&decks, Deck::B, 1_000.0 + n as f64 * 333.0, Align::Beat);
            starts.extend(timed(60));
        }
        report("the first 60 ms of aligned seeks", starts);
    }
}

#[test]
fn a_tempo_change_shows_on_both_decks_at_once_while_the_audio_glides_there() {
    let decks = mixing(128);
    play(&decks, Deck::A, &clicks(Deck::A, RATE, 120.0, 130.0, 20.0), 0.0, Align::None);
    render_ms(&decks, 300.0);
    play(&decks, Deck::B, &clicks(Deck::B, RATE, 72.0, 350.0, 20.0), 4_000.0, Align::Beat);
    render_ms(&decks, 500.0);
    for ratio in [1.04, 0.97] {
        decks.engine().deck_set_tempo(Deck::A, ratio);
        let follower = 120.0 * ratio / 72.0 / 2.0;
        for _ in 0..40 {
            render_ms(&decks, 5.0);
            let tick = decks.tick();
            assert!((tick.decks.a.base_ratio as f64 - ratio).abs() < 1e-6);
            assert!((tick.decks.b.base_ratio as f64 - follower).abs() < 1e-6, "{}", tick.decks.b.base_ratio);
        }
        assert!((tick_of(&decks, Deck::B).tempo_ratio as f64 - follower).abs() < 0.005);
    }
}

#[test]
fn a_deck_follows_the_grid_of_a_master_that_has_not_played_yet() {
    let decks = mixing(128);
    let lead = clicks(Deck::A, RATE, 120.0, 130.0, 20.0);
    decks.engine().deck_set_grid(Deck::A, &lead.grid);
    play(&decks, Deck::B, &clicks(Deck::B, RATE, 126.0, 350.0, 20.0), 4_000.0, Align::None);
    render_ms(&decks, 500.0);
    let follower = tick_of(&decks, Deck::B);
    assert_eq!(follower.sync, SyncState::Locked);
    assert!((follower.base_ratio as f64 - 120.0 / 126.0).abs() < 1e-6);
    assert!((follower.tempo_ratio as f64 - 120.0 / 126.0).abs() < 1e-3);
    play(&decks, Deck::A, &lead, 0.0, Align::Beat);
    let out = render_ms(&decks, 3_000.0);
    assert!(worst(&offsets(&out)[1..]) < 2.0);
}
