//! Beat sync of the two decks: grid lookups, the tempo and phase the follower has to play, and where
//! a deck starts so that its beats fall on the other deck's. Pure maths: nothing here locks, and
//! nothing allocates after [`GridTable::new`], so the audio callback may call all of it.

use crate::deck_api::{Align, Deck, GridBeat, SyncState};
use crate::tempo::{clamp_ratio, Drive};

const BEATS_PER_BAR: f64 = 4.0;
/// Stored beats are whole milliseconds, which bends the tempo by up to 0.2 % from beat to beat. A
/// run of at least this many beats that a straight line explains is taken as constant tempo.
const MIN_STEADY_BEATS: usize = 16;
/// Rounding moves a beat by up to 0.5 ms; the rest is room for the error of the line itself.
const STEADY_TOLERANCE_MS: f64 = 0.7;

/// Another half or double time is only taken when it brings the ratio this much closer to 1.
const MULTIPLE_HYSTERESIS: f64 = 1.05;
/// A follower this close to the Master's tempo plays at ratio 1; the phase correction absorbs the rest.
const SAME_TEMPO: f64 = 1e-4;
/// The follower takes this long to remove an error, apart from the limits on the bend.
const PULL_IN_MS: f64 = 150.0;
const BEND_LIMIT: f64 = 0.04;
const FAR_BEND_LIMIT: f64 = 0.08;
const FAR_MS: f64 = 30.0;
/// At the same tempo a bend this small goes through the resampler, whose pitch moves with it.
const FINE_BEND_LIMIT: f64 = 0.005;
/// Errors the fine bend would take more than a second for go through the stretcher.
const FINE_MS: f64 = 5.0;
const CALM_BEFORE_FINE_MS: f64 = 1_000.0;
/// Bending starts above the first and goes on until the error is below the second.
const BEND_ABOVE_MS: f64 = 0.1;
const BEND_UNTIL_MS: f64 = 0.02;

/// An aligned start waits at most this long for the running deck; from further ahead it skips on to
/// the next place that fits.
const MAX_START_WAIT_SECONDS: f64 = 0.15;

/// A track's beats in milliseconds, strictly increasing, at least two. The first interval runs on
/// before the first beat and the last one after the last beat, so every position has a phase.
#[derive(Clone, Debug, PartialEq)]
pub struct GridTable {
    times_ms: Vec<f64>,
    /// 0..=3, 0 = the first beat of a bar.
    beats_into_bar: Vec<u8>,
}

impl GridTable {
    /// `None` for fewer than two usable beats, which means "no grid".
    pub fn new(beats: &[GridBeat]) -> Option<Self> {
        let mut sorted: Vec<GridBeat> = beats.iter().copied().filter(|b| b.time_ms.is_finite()).collect();
        sorted.sort_by(|a, b| a.time_ms.total_cmp(&b.time_ms));
        sorted.dedup_by(|next, kept| next.time_ms <= kept.time_ms);
        let mut times_ms: Vec<f64> = sorted.iter().map(|b| b.time_ms).collect();
        undo_rounding(&mut times_ms);
        (sorted.len() >= 2).then(|| Self {
            times_ms,
            beats_into_bar: sorted.iter().map(|b| b.bar_position.saturating_sub(1) % 4).collect(),
        })
    }

    /// Continuous position in beats: n on beat n (from 0), negative before the first beat.
    pub fn beat_coord(&self, ms: f64) -> f64 {
        let segment = self.segment(ms);
        segment as f64 + self.beats_past(segment, ms)
    }

    /// The other way round: when the track is at `beat`.
    pub fn time_at(&self, beat: f64) -> f64 {
        let segment = (beat.max(0.0) as usize).min(self.times_ms.len() - 2);
        self.times_ms[segment] + (beat - segment as f64) * self.interval_ms(segment)
    }

    /// Beats since the last bar 1, in 0..4. It follows the grid's own bar positions, so a bar that
    /// was re-anchored in the middle of the track is right on both sides of the edit.
    pub fn bar_coord(&self, ms: f64) -> f64 {
        let segment = self.segment(ms);
        let coord = (self.beats_into_bar[segment] as f64 + self.beats_past(segment, ms)).rem_euclid(BEATS_PER_BAR);
        // rem_euclid rounds a tiny negative up to 4.0 itself.
        if coord < BEATS_PER_BAR { coord } else { 0.0 }
    }

    pub fn local_bpm(&self, ms: f64) -> f64 {
        60_000.0 / self.interval_ms(self.segment(ms))
    }

    /// Index of the beat that starts the interval used for `ms`; always has a beat after it.
    fn segment(&self, ms: f64) -> usize {
        self.times_ms
            .partition_point(|t| *t <= ms)
            .saturating_sub(1)
            .min(self.times_ms.len() - 2)
    }

    fn interval_ms(&self, segment: usize) -> f64 {
        self.times_ms[segment + 1] - self.times_ms[segment]
    }

    fn beats_past(&self, segment: usize, ms: f64) -> f64 {
        (ms - self.times_ms[segment]) / self.interval_ms(segment)
    }
}

/// Moves the beats of every steady run onto the straight line through them. Shorter runs and
/// tempo changes keep their beats as they are.
fn undo_rounding(times_ms: &mut [f64]) {
    let mut from = 0;
    while from + MIN_STEADY_BEATS <= times_ms.len() {
        let steady = |count: usize| steady_line(&times_ms[from..from + count]);
        let Some(mut line) = steady(MIN_STEADY_BEATS) else {
            from += 1;
            continue;
        };
        let longest = times_ms.len() - from;
        let mut count = MIN_STEADY_BEATS;
        let mut step = MIN_STEADY_BEATS;
        while step > 0 {
            let longer = (count + step).min(longest);
            match steady(longer).filter(|_| longer > count) {
                Some(found) => {
                    line = found;
                    count = longer;
                    step *= 2;
                }
                None => step /= 2,
            }
        }
        for (i, time) in times_ms[from..from + count].iter_mut().enumerate() {
            *time = line.0 + line.1 * i as f64;
        }
        from += count;
    }
}

/// Start and interval of the best line through evenly spaced beats, if it explains all of them.
fn steady_line(times_ms: &[f64]) -> Option<(f64, f64)> {
    let n = times_ms.len() as f64;
    let middle = (n - 1.0) / 2.0;
    let mean = times_ms.iter().sum::<f64>() / n;
    let slope = times_ms.iter().enumerate().map(|(i, t)| (i as f64 - middle) * (t - mean)).sum::<f64>()
        / (n * (n * n - 1.0) / 12.0);
    let start = mean - slope * middle;
    let fits = |(i, t): (usize, &f64)| (t - start - slope * i as f64).abs() <= STEADY_TOLERANCE_MS;
    times_ms.iter().enumerate().all(fits).then_some((start, slope))
}

/// Beats one deck plays per beat of another.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Multiple {
    Half,
    One,
    Double,
}

impl Multiple {
    pub fn value(self) -> f64 {
        match self {
            Multiple::Half => 0.5,
            Multiple::One => 1.0,
            Multiple::Double => 2.0,
        }
    }

    pub fn inverse(self) -> Self {
        match self {
            Multiple::Half => Multiple::Double,
            Multiple::One => Multiple::One,
            Multiple::Double => Multiple::Half,
        }
    }

    /// The one that brings `ratio` times itself closest to 1.
    pub fn nearest(ratio: f64) -> Self {
        [Multiple::One, Multiple::Half, Multiple::Double]
            .into_iter()
            .min_by(|a, b| a.distance(ratio).total_cmp(&b.distance(ratio)))
            .unwrap_or(Multiple::One)
    }

    fn nearest_or_keep(current: Option<Self>, ratio: f64) -> Self {
        let best = Self::nearest(ratio);
        current
            .filter(|kept| kept.distance(ratio) <= best.distance(ratio) + MULTIPLE_HYSTERESIS.ln())
            .unwrap_or(best)
    }

    fn distance(self, ratio: f64) -> f64 {
        (ratio * self.value()).ln().abs()
    }

    /// Follower minus Master in follower beats, where the beats of the coarser grid have to fall on
    /// beats of the finer one.
    fn phase_error(self, follower_beat: f64, master_beat: f64) -> f64 {
        match self {
            Multiple::Half => wrap(2.0 * follower_beat - master_beat) / 2.0,
            Multiple::One => wrap(follower_beat - master_beat),
            Multiple::Double => wrap(follower_beat - 2.0 * master_beat),
        }
    }
}

/// Distance to the nearest whole number, -0.5..=0.5.
fn wrap(x: f64) -> f64 {
    x - x.round()
}

/// Tempo ratio that makes a follower keep up with its Master, before the snap to 1.
pub fn follower_ratio(master_bpm: f64, master_ratio: f64, follower_bpm: f64, multiple: Multiple) -> f64 {
    clamp_ratio(master_bpm * master_ratio / follower_bpm * multiple.value())
}

/// [`follower_ratio`] as it is played and shown: 1 when the tempos are the same.
pub fn base_ratio(ratio: f64) -> f64 {
    if (ratio - 1.0).abs() <= SAME_TEMPO { 1.0 } else { ratio }
}

/// One deck as the controller sees it at the start of a chunk.
#[derive(Clone, Copy)]
pub struct DeckInput<'a> {
    pub position_ms: f64,
    /// Ratio the deck plays at.
    pub ratio: f64,
    pub grid: Option<&'a GridTable>,
    /// Its audio is moving; a deck that rests or waits has a tempo but no phase.
    pub running: bool,
    pub sync_on: bool,
    /// Key lock is on and the key is not shifted, so at ratio 1 the deck may play untouched.
    pub plain_key_lock: bool,
}

/// What the follower does in this chunk.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Following {
    pub state: SyncState,
    pub phase_error_ms: f64,
    pub drive: Option<Drive>,
}

impl Following {
    fn alone(state: SyncState) -> Self {
        Self { state, phase_error_ms: 0.0, drive: None }
    }
}

/// Keeps the deck that is not Master on the Master's grid. Called once per chunk.
#[derive(Default)]
pub struct SyncController {
    /// The follower and its beats per Master beat.
    pair: Option<(Deck, Multiple)>,
    bending: bool,
    coarse: bool,
    calm_ms: f64,
}

impl SyncController {
    /// A new track came in: half and double time are chosen afresh.
    pub fn forget_pair(&mut self) {
        self.pair = None;
    }

    pub fn follow(&mut self, master: Deck, decks: [DeckInput; 2], chunk_ms: f64) -> Following {
        let follower = master.other();
        let (lead, own) = (&decks[master.index()], &decks[follower.index()]);
        if !own.sync_on {
            self.let_go();
            return Following::alone(SyncState::Off);
        }
        let (Some(lead_grid), Some(own_grid)) = (lead.grid, own.grid) else {
            self.let_go();
            return Following::alone(SyncState::Free);
        };
        let (lead_bpm, own_bpm) = (lead_grid.local_bpm(lead.position_ms), own_grid.local_bpm(own.position_ms));
        let kept = self.pair.map(|(deck, multiple)| if deck == follower { multiple } else { multiple.inverse() });
        let multiple = Multiple::nearest_or_keep(kept, lead_bpm * lead.ratio / own_bpm);
        self.pair = Some((follower, multiple));

        let ratio = follower_ratio(lead_bpm, lead.ratio, own_bpm, multiple);
        let base = base_ratio(ratio);
        let error_ms = if lead.running && own.running {
            let beats = multiple.phase_error(own_grid.beat_coord(own.position_ms), lead_grid.beat_coord(lead.position_ms));
            beats * 60_000.0 / (own_bpm * ratio)
        } else {
            self.steady();
            0.0
        };
        let correction = self.correction(error_ms, base == 1.0 && own.plain_key_lock, chunk_ms);
        let untouched = base == 1.0 && !self.coarse && correction == 0.0;
        let drive = Drive {
            base,
            ratio: if untouched { 1.0 } else { ratio * (1.0 + correction) },
            coarse: self.coarse,
        };
        Following { state: SyncState::Locked, phase_error_ms: error_ms, drive: Some(drive) }
    }

    fn correction(&mut self, error_ms: f64, may_stay_untouched: bool, chunk_ms: f64) -> f64 {
        let size = error_ms.abs();
        self.bending = size > if self.bending { BEND_UNTIL_MS } else { BEND_ABOVE_MS };
        if !may_stay_untouched {
            self.coarse = false;
        } else if size > FINE_MS {
            self.coarse = true;
            self.calm_ms = 0.0;
        } else if self.coarse {
            self.calm_ms = if size < BEND_ABOVE_MS { self.calm_ms + chunk_ms } else { 0.0 };
            self.coarse = self.calm_ms < CALM_BEFORE_FINE_MS;
        }
        if !self.bending {
            return 0.0;
        }
        let limit = if may_stay_untouched && !self.coarse {
            FINE_BEND_LIMIT
        } else if size > FAR_MS {
            FAR_BEND_LIMIT
        } else {
            BEND_LIMIT
        };
        (-error_ms / PULL_IN_MS).clamp(-limit, limit)
    }

    fn steady(&mut self) {
        self.bending = false;
        self.coarse = false;
    }

    fn let_go(&mut self) {
        self.steady();
        self.pair = None;
    }

    /// Beats `deck` plays per beat of the other one, if the two are linked.
    pub fn multiple_of(&self, deck: Deck) -> Option<Multiple> {
        self.pair.map(|(follower, multiple)| if follower == deck { multiple } else { multiple.inverse() })
    }
}

/// Where a starting deck has to be for its beats or bars to fall on those of the running deck.
#[derive(Clone, Copy, Debug)]
pub struct StartRule {
    pub align: Align,
    /// Beat of the starting deck that counts as its bar 1.
    pub first_beat: f64,
    /// Beats the starting deck plays per beat of the running one.
    pub multiple: Multiple,
}

impl StartRule {
    /// The pattern repeats after this many beats of the starting deck.
    pub fn period(&self) -> f64 {
        match self.align {
            Align::Bar => BEATS_PER_BAR * self.multiple.value().min(1.0),
            Align::None | Align::Beat => self.multiple.value().min(1.0),
        }
    }

    /// How many beats the starting deck may wait for the running one, itself playing `beats_per_second`.
    pub fn longest_wait(&self, beats_per_second: f64) -> f64 {
        (MAX_START_WAIT_SECONDS * beats_per_second).min(self.period() / 2.0)
    }

    /// Beats from `beat` on to the aligned place, in `-early..period - early`.
    pub fn beats_to_go(&self, beat: f64, running: &GridTable, running_ms: f64, early: f64) -> f64 {
        let place = match self.align {
            Align::Bar => self.first_beat + self.multiple.value() * running.bar_coord(running_ms),
            Align::None | Align::Beat => self.multiple.value() * running.beat_coord(running_ms),
        };
        (place - beat + early).rem_euclid(self.period()) - early
    }

    /// Start for a request at `position_ms`: `Beat` moves it to the nearest place, `Bar` on by the
    /// running deck's offset inside its bar.
    pub fn start_ms(&self, starting: &GridTable, position_ms: f64, running: &GridTable, running_ms: f64) -> f64 {
        let (from, early) = match self.align {
            // Just enough that a bar 1 met exactly is not taken for the end of a bar.
            Align::Bar => (self.first_beat, 1e-6),
            Align::None | Align::Beat => (starting.beat_coord(position_ms), self.period() / 2.0),
        };
        let beat = from + self.beats_to_go(from, running, running_ms, early);
        let start_ms = starting.time_at(beat);
        if start_ms < 0.0 { starting.time_at(beat + self.period()) } else { start_ms }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid(first_ms: f64, interval_ms: f64, count: usize) -> Vec<GridBeat> {
        (0..count)
            .map(|i| GridBeat { time_ms: first_ms + i as f64 * interval_ms, bar_position: (i % 4) as u8 + 1 })
            .collect()
    }

    fn beat(time_ms: f64, bar_position: u8) -> GridBeat {
        GridBeat { time_ms, bar_position }
    }

    fn assert_near(actual: f64, expected: f64) {
        assert!((actual - expected).abs() < 1e-9, "{actual} is not {expected}");
    }

    #[test]
    fn a_first_beat_at_350_ms_is_beat_zero() {
        let table = GridTable::new(&grid(350.0, 500.0, 8)).unwrap();
        assert_near(table.beat_coord(350.0), 0.0);
        assert_near(table.beat_coord(600.0), 0.5);
        assert_near(table.beat_coord(850.0), 1.0);
        assert_near(table.bar_coord(350.0), 0.0);
        assert_near(table.bar_coord(2_350.0), 0.0);
        assert_near(table.bar_coord(2_100.0), 3.5);
        assert_near(table.local_bpm(1_000.0), 120.0);
    }

    #[test]
    fn positions_outside_the_grid_run_on_at_the_edge_tempo() {
        let table = GridTable::new(&[beat(350.0, 1), beat(850.0, 2), beat(1_250.0, 3)]).unwrap();
        assert_near(table.beat_coord(0.0), -0.7);
        assert_near(table.bar_coord(0.0), 3.3);
        assert_near(table.beat_coord(-650.0), -2.0);
        assert_near(table.bar_coord(-650.0), 2.0);
        assert_near(table.local_bpm(-650.0), 120.0);
        assert_near(table.beat_coord(1_250.0), 2.0);
        assert_near(table.beat_coord(2_050.0), 4.0);
        assert_near(table.bar_coord(2_050.0), 0.0);
        assert_near(table.local_bpm(2_050.0), 150.0);
    }

    #[test]
    fn unsorted_and_repeated_beats_are_cleaned_up() {
        let table = GridTable::new(&[
            beat(1_500.0, 4),
            beat(500.0, 2),
            beat(0.0, 1),
            beat(500.0, 3),
            beat(f64::NAN, 1),
            beat(1_000.0, 3),
        ])
        .unwrap();
        assert_eq!(table.times_ms, [0.0, 500.0, 1_000.0, 1_500.0]);
        assert_near(table.bar_coord(500.0), 1.0);
        assert_near(table.local_bpm(500.0), 120.0);
    }

    #[test]
    fn fewer_than_two_distinct_beats_are_no_grid() {
        assert!(GridTable::new(&[]).is_none());
        assert!(GridTable::new(&[beat(350.0, 1)]).is_none());
        assert!(GridTable::new(&[beat(350.0, 1), beat(350.0, 2)]).is_none());
    }

    #[test]
    fn a_variable_tempo_grid_is_continuous_at_every_beat() {
        let mut beats = Vec::new();
        let mut time_ms = 350.0;
        for i in 0..64 {
            beats.push(beat(time_ms, (i % 4) as u8 + 1));
            time_ms += 500.0 - i as f64 * 2.0;
        }
        let table = GridTable::new(&beats).unwrap();
        for (i, b) in beats.iter().enumerate() {
            assert_near(table.beat_coord(b.time_ms), i as f64);
            assert_near(table.bar_coord(b.time_ms), (i % 4) as f64);
            assert!((table.beat_coord(b.time_ms - 1e-6) - i as f64).abs() < 1e-6);
        }
        assert_near(table.local_bpm(100.0), 120.0);
        assert_near(table.local_bpm(beats[10].time_ms + 1.0), 60_000.0 / 480.0);
        let mut last = f64::NEG_INFINITY;
        for step in 0..4_000 {
            let coord = table.beat_coord(step as f64 * 10.0 - 1_000.0);
            assert!(coord > last);
            last = coord;
        }
    }

    #[test]
    fn a_downbeat_moved_mid_track_holds_on_both_sides() {
        let table = GridTable::new(&[
            beat(0.0, 1),
            beat(500.0, 2),
            beat(1_000.0, 1),
            beat(1_500.0, 2),
            beat(2_000.0, 3),
        ])
        .unwrap();
        assert_near(table.bar_coord(500.0), 1.0);
        assert_near(table.bar_coord(1_000.0), 0.0);
        assert_near(table.bar_coord(2_250.0), 2.5);
    }

    #[test]
    fn the_bar_coordinate_never_reaches_four() {
        let table = GridTable::new(&grid(350.0, 500.0, 8)).unwrap();
        for ms in [350.0 - 1e-14, 350.0f64.next_down(), 2_350.0f64.next_down(), -1e-12] {
            let coord = table.bar_coord(ms);
            assert!((0.0..4.0).contains(&coord), "{coord}");
        }
    }

    fn table(first_ms: f64, bpm: f64, count: usize) -> GridTable {
        GridTable::new(&grid(first_ms, 60_000.0 / bpm, count)).unwrap()
    }

    #[test]
    fn time_at_is_the_inverse_of_beat_coord() {
        let table = GridTable::new(&[beat(350.0, 1), beat(850.0, 2), beat(1_250.0, 3)]).unwrap();
        for ms in [-700.0, 0.0, 350.0, 600.0, 850.0, 1_249.0, 1_250.0, 9_000.0] {
            assert_near(table.time_at(table.beat_coord(ms)), ms);
        }
    }

    #[test]
    fn beats_rounded_to_whole_milliseconds_get_their_tempo_back() {
        for bpm in [128.0, 124.3, 173.99, 87.5] {
            let mut beats = grid(130.4, 60_000.0 / bpm, 700);
            beats.iter_mut().for_each(|b| b.time_ms = b.time_ms.round());
            let table = GridTable::new(&beats).unwrap();
            for i in 0..699 {
                let ms = 130.4 + (i as f64 + 0.5) * 60_000.0 / bpm;
                assert!((table.local_bpm(ms) / bpm - 1.0).abs() < 1e-5, "{bpm}: {}", table.local_bpm(ms));
                assert!((table.beat_coord(ms) - i as f64 - 0.5).abs() * 60_000.0 / bpm < 0.1);
            }
        }
    }

    #[test]
    fn a_tempo_change_in_a_rounded_grid_stays_where_it_is() {
        let mut beats = grid(0.0, 500.0, 40);
        let change_ms = beats[39].time_ms;
        beats.extend((1..40).map(|i| beat((change_ms + i as f64 * 461.54).round(), (i % 4) as u8 + 1)));
        let table = GridTable::new(&beats).unwrap();
        for (i, b) in beats.iter().enumerate() {
            assert!((table.time_at(i as f64) - b.time_ms).abs() < 1.0, "beat {i}");
        }
        assert!((table.local_bpm(5_000.0) - 120.0).abs() < 0.05);
        assert!((table.local_bpm(change_ms + 9_000.0) - 130.0).abs() < 0.05);
    }

    #[test]
    fn half_and_double_time_are_taken_when_nearer_and_kept_for_five_percent() {
        for (ratio, multiple) in
            [(1.0, Multiple::One), (1.3, Multiple::One), (2.0, Multiple::Half), (0.5, Multiple::Double), (1.5, Multiple::Half)]
        {
            assert_eq!(Multiple::nearest(ratio), multiple, "{ratio}");
        }
        let edge = std::f64::consts::SQRT_2;
        assert_eq!(Multiple::nearest_or_keep(Some(Multiple::One), edge * 1.02), Multiple::One);
        assert_eq!(Multiple::nearest_or_keep(Some(Multiple::Half), edge / 1.02), Multiple::Half);
        assert_eq!(Multiple::nearest_or_keep(Some(Multiple::One), edge * 1.03), Multiple::Half);
        assert_eq!(Multiple::nearest_or_keep(None, edge * 1.02), Multiple::Half);
    }

    #[test]
    fn phase_error_is_the_way_to_the_nearest_shared_beat() {
        assert_near(Multiple::One.phase_error(7.1, 3.0), 0.1);
        assert_near(Multiple::One.phase_error(7.9, 3.0), -0.1);
        // Half time: a follower beat may fall on any Master beat, so half a follower beat is no error.
        assert_near(Multiple::Half.phase_error(5.5, 3.0), 0.0);
        assert_near(Multiple::Half.phase_error(5.3, 3.0), -0.2);
        // Double time: every other follower beat falls on a Master beat.
        assert_near(Multiple::Double.phase_error(5.0, 2.5), 0.0);
        assert_near(Multiple::Double.phase_error(5.2, 2.5), 0.2);
    }

    /// Two decks in plain numbers: the follower does exactly what it is told.
    struct Pair {
        controller: SyncController,
        grids: [GridTable; 2],
        positions_ms: [f64; 2],
        ratio: f64,
        drive: Option<Drive>,
    }

    impl Pair {
        const CHUNK_MS: f64 = 256.0 / 48.0;

        fn new(master_bpm: f64, follower_bpm: f64, error_ms: f64) -> Self {
            Self {
                controller: SyncController::default(),
                grids: [table(0.0, master_bpm, 400), table(0.0, follower_bpm, 400)],
                positions_ms: [6_000.0, 60_000.0 / follower_bpm * 6.0 * master_bpm / 60.0 + error_ms],
                ratio: 1.0,
                drive: None,
            }
        }

        fn step(&mut self) -> Following {
            let deck = |i: usize, ratio: f64| DeckInput {
                position_ms: self.positions_ms[i],
                ratio,
                grid: Some(&self.grids[i]),
                running: true,
                sync_on: true,
                plain_key_lock: true,
            };
            let following = self.controller.follow(Deck::A, [deck(0, self.ratio), deck(1, 1.0)], Self::CHUNK_MS);
            self.drive = following.drive;
            self.positions_ms[0] += Self::CHUNK_MS * self.ratio;
            self.positions_ms[1] += Self::CHUNK_MS * following.drive.unwrap().ratio;
            following
        }
    }

    #[test]
    fn an_error_is_bent_away_without_overshoot_and_within_the_limits() {
        for (master, follower, error_ms, seconds) in
            [(120.0, 126.0, 20.0, 1.2), (120.0, 126.0, -20.0, 1.2), (120.0, 126.0, 100.0, 2.5), (120.0, 120.0, 20.0, 1.2), (120.0, 120.0, 3.0, 1.2)]
        {
            let mut pair = Pair::new(master, follower, error_ms);
            let mut last = f64::INFINITY;
            for chunk in 0..600 {
                let now = pair.step();
                let drive = now.drive.unwrap();
                let bend = drive.ratio / drive.base - 1.0;
                let limit = if now.phase_error_ms.abs() > 30.0 { 0.08 } else { 0.04 };
                assert!(bend.abs() <= limit + 1e-4, "bend {bend} at {} ms", now.phase_error_ms);
                assert!(now.phase_error_ms * error_ms >= -1e-3, "overshoot to {}", now.phase_error_ms);
                assert!(now.phase_error_ms.abs() <= last + 1e-6);
                last = now.phase_error_ms.abs();
                if chunk as f64 * Pair::CHUNK_MS > seconds * 1000.0 {
                    assert!(last < 0.1, "{error_ms} ms: still {last} ms");
                }
            }
            assert_eq!(pair.step().drive.unwrap().ratio, pair.drive.unwrap().base, "it never stops bending");
        }
    }

    #[test]
    fn the_same_tempo_goes_to_the_stretcher_for_large_errors_only_and_comes_back() {
        let mut small = Pair::new(125.0, 125.0, 2.0);
        for _ in 0..400 {
            let drive = small.step().drive.unwrap();
            assert!(!drive.coarse && (drive.ratio - 1.0).abs() < 0.00501);
        }
        let mut large = Pair::new(125.0, 125.0, 40.0);
        assert!(large.step().drive.unwrap().coarse);
        let coarse = (0..800).take_while(|_| large.step().drive.unwrap().coarse).count() as f64 * Pair::CHUNK_MS;
        assert!((1_500.0..3_000.0).contains(&coarse), "{coarse} ms");
        assert_eq!(large.step().drive, Some(Drive { base: 1.0, ratio: 1.0, coarse: false }));
    }

    #[test]
    fn a_hair_of_tempo_difference_counts_as_the_same_tempo() {
        let mut pair = Pair::new(125.005, 125.0, 0.0);
        let mut worst: f64 = 0.0;
        for _ in 0..12_000 {
            let now = pair.step();
            assert_eq!(now.drive.unwrap().base, 1.0);
            assert!(!now.drive.unwrap().coarse);
            worst = worst.max(now.phase_error_ms.abs());
        }
        assert!(worst < 0.11, "{worst}");
    }

    #[test]
    fn sync_off_and_missing_grids_leave_the_deck_alone() {
        let grid = table(0.0, 120.0, 8);
        let deck = |grid, sync_on| DeckInput { position_ms: 0.0, ratio: 1.0, grid, running: true, sync_on, plain_key_lock: true };
        let mut controller = SyncController::default();
        let mut state = |a, b| controller.follow(Deck::B, [a, b], 5.0).state;
        assert_eq!(state(deck(Some(&grid), false), deck(Some(&grid), true)), SyncState::Off);
        assert_eq!(state(deck(None, true), deck(Some(&grid), true)), SyncState::Free);
        assert_eq!(state(deck(Some(&grid), true), deck(None, true)), SyncState::Free);
        assert_eq!(state(deck(Some(&grid), true), deck(Some(&grid), false)), SyncState::Locked);
    }

    #[test]
    fn a_start_moves_by_half_a_beat_at_most_or_on_by_the_offset_in_the_bar() {
        let (running, starting) = (table(100.0, 120.0, 64), table(350.0, 126.0, 64));
        let beat_ms = 60_000.0 / 126.0;
        let rule = |align, first_beat, multiple| StartRule { align, first_beat, multiple };
        for running_ms in [100.0, 340.0, 360.0, 5_000.0] {
            for wanted in [5_000.0, 5_200.0, 6_000.0] {
                let start = rule(Align::Beat, 0.0, Multiple::One).start_ms(&starting, wanted, &running, running_ms);
                assert!((start - wanted).abs() <= beat_ms / 2.0 + 1e-6);
                assert_near(wrap(starting.beat_coord(start) - running.beat_coord(running_ms)), 0.0);
            }
        }
        // From position 0 it cannot move back.
        let start = rule(Align::Beat, 0.0, Multiple::One).start_ms(&starting, 0.0, &running, 100.0 + 50.0);
        assert!((0.0..=beat_ms).contains(&start));

        let bar_ms = starting.time_at(8.0);
        for (multiple, bar_beats, expected) in [
            (Multiple::One, 0.0, 0.0),
            (Multiple::One, 3.25, 3.25),
            (Multiple::Half, 3.0, 1.5),
            (Multiple::Double, 1.5, 3.0),
            (Multiple::Double, 2.5, 1.0),
        ] {
            let running_ms = running.time_at(12.0 + bar_beats);
            let start = rule(Align::Bar, 8.0, multiple).start_ms(&starting, bar_ms, &running, running_ms);
            assert!((starting.beat_coord(start) - 8.0 - expected).abs() < 1e-6, "{multiple:?} {bar_beats}");
        }
    }
}
