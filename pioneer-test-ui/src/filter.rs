//! The filter knob of one deck: left takes the mids out, right is a high-pass, the middle off. Two trapezoidal
//! (TPT) state-variable stages per channel, which stay stable while the knob moves. The mid cut is two bells
//! side by side, so it is wide and even; at no depth a bell is exactly the dry signal.

use std::f64::consts::PI;

use crate::mixer::Ramp;

/// Knob positions this close to the middle are off.
const DEAD_ZONE: f64 = 0.03;
/// Centres and width of the two bells of the mid cut: even from 400 Hz to 2 kHz, bass and hats stay.
const MID_CUT_HZ: [f64; 2] = [500.0, 1_800.0];
const MID_CUT_Q: f64 = 0.85;
/// Depth of the mid cut at the end of the knob.
const MID_CUT_DB: f64 = -24.0;
/// Cut-off at the dead zone and at the end of the knob.
const HIGH_PASS_HZ: (f64, f64) = (20.0, 8_000.0);
const MIN_CUTOFF_HZ: f64 = 20.0;
const MAX_CUTOFF_OF_RATE: f64 = 0.45;
/// Q of the two stages of a fourth-order Butterworth, so the cut-off is the -3 dB point.
const FIRST_STAGE_Q: f64 = 0.5412;
const SECOND_STAGE_Q: f64 = 1.3066;
const STAGE_DAMPING: [f64; 2] = [1.0 / FIRST_STAGE_Q, 1.0 / SECOND_STAGE_Q];
const KNOB_SECONDS: f64 = 0.02;
const SWAP_GLIDE_SECONDS: f64 = 0.15;
/// Dry/wet crossfade into and out of the filter.
const FADE_STEP: f64 = 1.0 / 256.0;
/// The cut-off is computed this often and the coefficient interpolated per sample in between.
const SEGMENT_FRAMES: usize = 32;
/// More device channels than this carry silence only.
const MAX_FILTER_CHANNELS: usize = 8;
const DENORMAL_GUARD: f64 = 1e-30;
const QUIET: f64 = 1e-6;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Side {
    Off,
    MidCut,
    HighPass,
}

fn side_of(knob: f64) -> Side {
    if knob.abs() <= DEAD_ZONE {
        Side::Off
    } else if knob < 0.0 {
        Side::MidCut
    } else {
        Side::HighPass
    }
}

/// 0 at the edge of the dead zone, 1 at the end of the knob.
fn travel(knob: f64) -> f64 {
    ((knob - DEAD_ZONE) / (1.0 - DEAD_ZONE)).clamp(0.0, 1.0)
}

/// Cut-off of the high-pass at a knob position; a knob already past the middle counts as the dead zone.
fn cutoff_hz(knob: f64, sample_rate: f64) -> f64 {
    let (from, to) = HIGH_PASS_HZ;
    (from * (to / from).powf(travel(knob))).max(MIN_CUTOFF_HZ).min(MAX_CUTOFF_OF_RATE * sample_rate)
}

/// Depth of the mid cut at a knob position, in dB.
fn mid_cut_db(knob: f64) -> f64 {
    MID_CUT_DB * travel(-knob)
}

/// One stage: `signal + band_mix * band + low_mix * low`.
#[derive(Clone, Copy)]
struct Stage {
    a1: f64,
    a2: f64,
    a3: f64,
    band_mix: f64,
    low_mix: f64,
}

impl Stage {
    fn new(g: f64, damping: f64, band_mix: f64, low_mix: f64) -> Self {
        let a1 = 1.0 / (1.0 + g * (g + damping));
        Self { a1, a2: g * a1, a3: g * g * a1, band_mix, low_mix }
    }

    fn high_pass(g: f64, damping: f64) -> Self {
        Self::new(g, damping, -damping, -1.0)
    }

    /// `amplitude` is the square root of the gain at the centre.
    fn bell(g: f64, amplitude: f64) -> Self {
        let damping = 1.0 / (MID_CUT_Q * amplitude);
        Self::new(g, damping, damping * (amplitude * amplitude - 1.0), 0.0)
    }
}

#[derive(Clone, Copy, Default)]
struct Integrators {
    first: f64,
    second: f64,
}

pub struct DeckFilter {
    sample_rate: f64,
    knob: Ramp,
    side: Side,
    wet: f64,
    /// What the knob sets on this side at its current position: the high-pass's `tan(pi * cutoff / rate)`,
    /// or the bells' amplitude.
    setting: f64,
    /// `tan(pi * centre / rate)` of the bells.
    mid_centres: [f64; 2],
    stages: [[Integrators; 2]; MAX_FILTER_CHANNELS],
}

impl DeckFilter {
    pub fn new(sample_rate: u32, knob: f64) -> Self {
        let sample_rate = sample_rate.max(1) as f64;
        let mut filter = Self {
            sample_rate,
            knob: Ramp::at(knob),
            side: Side::Off,
            wet: 0.0,
            setting: 0.0,
            mid_centres: MID_CUT_HZ.map(|hz| (PI * hz.min(MAX_CUTOFF_OF_RATE * sample_rate) / sample_rate).tan()),
            stages: Default::default(),
        };
        filter.reset();
        filter
    }

    /// Knob position -1..1: left cuts the mids, right is a high-pass, the middle is off.
    pub fn set_target(&mut self, knob: f64) {
        self.knob.go_to(knob, KNOB_SECONDS * self.sample_rate);
    }

    /// The slower move of a filter swap.
    pub fn glide_to(&mut self, knob: f64) {
        self.knob.go_to(knob, SWAP_GLIDE_SECONDS * self.sample_rate);
    }

    #[cfg(test)]
    pub(crate) fn knob(&self) -> f64 {
        self.knob.value()
    }

    /// Off and staying off: `process` would not touch a sample.
    pub fn is_bypassed(&self) -> bool {
        self.side == Side::Off && side_of(self.knob.value()) == Side::Off && side_of(self.knob.target()) == Side::Off
    }

    /// Nothing audible left to ring out.
    pub fn is_quiet(&self) -> bool {
        self.stages.iter().flatten().all(|s| s.first.abs() < QUIET && s.second.abs() < QUIET)
    }

    /// For a silent deck: clears the state and puts the knob where it was heading, so the next
    /// sound is filtered from its first sample.
    pub fn reset(&mut self) {
        self.knob = Ramp::at(self.knob.target());
        self.switch_to(side_of(self.knob.value()));
        self.wet = if self.side == Side::Off { 0.0 } else { 1.0 };
    }

    fn switch_to(&mut self, side: Side) {
        self.side = side;
        self.setting = self.setting_now();
        self.stages = Default::default();
    }

    fn setting_now(&self) -> f64 {
        let knob = self.knob.value();
        match self.side {
            Side::MidCut => 10f64.powf(mid_cut_db(knob) / 40.0),
            _ => (PI * cutoff_hz(knob, self.sample_rate) / self.sample_rate).tan(),
        }
    }

    /// Filters whole interleaved frames in place.
    pub fn process(&mut self, samples: &mut [f32], channels: usize) {
        if self.is_bypassed() {
            self.knob.skip(samples.len() / channels);
            return;
        }
        for segment in samples.chunks_mut(SEGMENT_FRAMES * channels) {
            self.process_segment(segment, channels);
        }
    }

    /// Mid cut to high-pass goes through dry: the filter fades out on the side it is on, its state
    /// is cleared and the other side fades in, however fast the knob crossed the middle.
    fn process_segment(&mut self, segment: &mut [f32], channels: usize) {
        let frames = segment.len() / channels;
        if self.wet == 0.0 && self.side != side_of(self.knob.value()) {
            self.switch_to(side_of(self.knob.value()));
        }
        let was_moving = !self.knob.is_settled();
        self.knob.skip(frames);
        if self.side == Side::Off {
            return;
        }
        let from = self.setting;
        if was_moving {
            self.setting = self.setting_now();
        }
        let step = (self.setting - from) / frames as f64;
        let fade = if side_of(self.knob.value()) == self.side { FADE_STEP } else { -FADE_STEP };
        let filtered_channels = channels.min(MAX_FILTER_CHANNELS);

        for (index, frame) in segment.chunks_exact_mut(channels).enumerate() {
            let setting = from + step * (index + 1) as f64;
            let coefficients = match self.side {
                Side::MidCut => self.mid_centres.map(|g| Stage::bell(g, setting)),
                _ => STAGE_DAMPING.map(|damping| Stage::high_pass(setting, damping)),
            };
            self.wet = (self.wet + fade).clamp(0.0, 1.0);
            for (sample, stages) in frame[..filtered_channels].iter_mut().zip(&mut self.stages) {
                let dry = *sample as f64;
                let mut signal = dry;
                for (state, stage) in stages.iter_mut().zip(coefficients) {
                    let v3 = signal - state.second;
                    let band = stage.a1 * state.first + stage.a2 * v3;
                    let low = state.second + stage.a2 * state.first + stage.a3 * v3;
                    state.first = 2.0 * band - state.first;
                    state.second = 2.0 * low - state.second;
                    signal += stage.band_mix * band + stage.low_mix * low;
                }
                *sample = (dry + (signal - dry) * self.wet) as f32;
            }
        }
        for state in self.stages.iter_mut().flatten() {
            for value in [&mut state.first, &mut state.second] {
                if value.abs() < DENORMAL_GUARD {
                    *value = 0.0;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Level in dB a sine of `hz` comes out at, measured once the filter has settled.
    fn response_db(knob: f64, hz: f64, rate: u32) -> f64 {
        let mut filter = DeckFilter::new(rate, knob);
        let sine = |n: usize| (2.0 * PI * hz * n as f64 / rate as f64).sin();
        let mut samples: Vec<f32> = (0..rate as usize).flat_map(|n| [sine(n) as f32 * 0.5; 2]).collect();
        filter.process(&mut samples, 2);
        let settled = &samples[samples.len() / 2..];
        let rms = (settled.iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / settled.len() as f64).sqrt();
        20.0 * (rms / (0.5 / 2f64.sqrt())).log10()
    }

    #[test]
    fn the_knob_maps_to_the_cutoffs_of_the_contract() {
        let near = |a: f64, b: f64| assert!((a / b - 1.0).abs() < 1e-9, "{a} is not {b}");
        near(cutoff_hz(0.03, 48_000.0), 20.0);
        near(cutoff_hz(0.515, 48_000.0), (20.0f64 * 8_000.0).sqrt());
        near(cutoff_hz(1.0, 48_000.0), 8_000.0);
        near(cutoff_hz(1.0, 8_000.0), 3_600.0);
        near(mid_cut_db(-1.0), -24.0);
        near(mid_cut_db(-0.515), -12.0);
        assert_eq!(mid_cut_db(-0.03), 0.0);
    }

    #[test]
    fn the_left_side_takes_the_mids_out_evenly_and_leaves_bass_and_hats() {
        for rate in [44_100, 48_000] {
            for knob in [-0.3, -0.5, -0.75, -1.0] {
                let depth = mid_cut_db(knob);
                for hz in [400.0, 500.0, 700.0, 1_000.0, 1_500.0, 2_000.0] {
                    let level = response_db(knob, hz, rate);
                    assert!((level - depth).abs() < 0.2 * -depth, "knob {knob}: {level:.1} dB at {hz} Hz, not {depth:.1}");
                }
                for (hz, most) in [(50.0, 0.06), (100.0, 0.16), (10_000.0, 0.10)] {
                    let level = response_db(knob, hz, rate);
                    assert!(level < 0.01 && level > depth * most - 0.05, "knob {knob}: {level:.2} dB at {hz} Hz");
                }
            }
        }
    }

    #[test]
    fn just_past_the_dead_zone_the_mid_cut_starts_from_the_dry_sound() {
        let level = response_db(-0.031, 1_000.0, 48_000);
        assert!(level.abs() < 0.05, "{level:.3} dB");
    }

    #[test]
    fn the_cutoff_is_the_minus_3_db_point_and_the_slope_is_24_db_per_octave() {
        for rate in [44_100, 48_000] {
            for knob in [0.35, 0.6, 0.9] {
                let cutoff = cutoff_hz(knob, rate as f64);
                let at_cutoff = response_db(knob, cutoff, rate);
                assert!((at_cutoff + 3.01).abs() < 0.2, "knob {knob}: {at_cutoff:.2} dB at {cutoff:.0} Hz");
                let octave = 0.5;
                let (one, two) = (response_db(knob, cutoff * octave, rate), response_db(knob, cutoff * octave * octave, rate));
                if cutoff * octave * octave < rate as f64 * 0.45 {
                    assert!(one - two > 22.0, "knob {knob}: {:.1} dB per octave", one - two);
                }
                let passed = response_db(knob, cutoff / octave / octave, rate);
                if cutoff / octave / octave < rate as f64 * 0.45 {
                    assert!(passed.abs() < 0.2, "knob {knob}: {passed:.2} dB in the pass band");
                }
            }
        }
    }

    #[test]
    fn inside_the_dead_zone_not_a_bit_changes() {
        let mut filter = DeckFilter::new(48_000, 0.0);
        let input: Vec<f32> = (0..4_096).map(|n| (n as f32 * 0.7).sin() * 1.3).collect();
        for knob in [0.0, 0.03, -0.03, 0.01] {
            let mut samples = input.clone();
            filter.set_target(knob);
            filter.process(&mut samples, 2);
            assert!(samples.iter().zip(&input).all(|(a, b)| a.to_bits() == b.to_bits()));
            assert!(filter.is_bypassed());
        }
    }

    #[test]
    fn it_stays_finite_and_bounded_at_every_rate_and_channel_count_under_fast_knob_moves() {
        for rate in [8_000u32, 44_100, 48_000, 192_000] {
            for channels in [1usize, 2, 4, 8] {
                let mut filter = DeckFilter::new(rate, 0.0);
                let mut noise = 0x2545_f491u32;
                let mut worst = 0.0f32;
                for round in 0..400 {
                    filter.set_target([1.0, -1.0, 0.04, -0.04, 0.0, 0.7][round % 6]);
                    let mut samples: Vec<f32> = (0..128 * channels)
                        .map(|_| {
                            noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                            (noise >> 8) as f32 / 8_388_608.0 - 1.0
                        })
                        .collect();
                    filter.process(&mut samples, channels);
                    assert!(samples.iter().all(|s| s.is_finite()));
                    worst = samples.iter().fold(worst, |m, s| m.max(s.abs()));
                }
                assert!(worst < 4.0, "{rate} Hz, {channels} channels: peak {worst}");
            }
        }
    }

    #[test]
    fn a_silent_deck_rings_out_and_resets_to_the_knob() {
        let mut filter = DeckFilter::new(48_000, -1.0);
        filter.process(&mut [0.5; 960], 2);
        assert!(!filter.is_quiet());
        for _ in 0..200 {
            filter.process(&mut [0.0; 960], 2);
        }
        assert!(filter.is_quiet());
        filter.set_target(0.5);
        filter.reset();
        assert_eq!((filter.side, filter.wet, filter.knob.value()), (Side::HighPass, 1.0, 0.5));
    }
}
