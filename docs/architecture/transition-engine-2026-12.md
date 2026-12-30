# Two decks: measured (2026-12)

What the two-deck engine does in numbers. How it works: "Two decks" in
[audio-engine-2026-10.md](audio-engine-2026-10.md). The measurements are in
`pioneer-test-ui/src/deck_lab.rs`.

```
cargo test --release -p pioneer-test-ui --bin pioneer-test-ui lab_decks_ -- --ignored --nocapture
```

It takes about 7 minutes after the build and prints every row with its bar. A missed bar fails its
test, so with the misses below three tests fail today: `lab_decks_do_not_click`,
`lab_decks_keep_their_level` and `lab_decks_follow_any_grid_from_the_first_sample_to_the_last`.

- `FOURFOUR_LAB_OUT=<dir>` is where `lab_decks_render_listening_set` writes `blend.wav`,
  `filter-swap.wav`, `hotswap.wav` and `clicks.wav`.
- `FOURFOUR_LAB_TRACKS=<dir>` makes that one test use your own files, with grids from the app's
  analysis. This path has not been tried yet. Nothing else reads it.

Everything is rendered offline through the real output callback on a fake device at 48 kHz, from
generated audio. Phase is measured on what comes out: deck A clicks only left, deck B only right.
"Slow decoder" means real-time pace with the first audio of a start held back by 40 ms. Numbers are
from the dev server (a shared VM), release build, 2026-12-28.

## Bars not met

| Check | Result | Bar | Why |
|---|---|---|---|
| Two loud decks: kicks at 120 and 127 BPM, both at full scale | longest run at full scale 72 samples (1.5 ms), 102 samples a second; hard clipping: 180 and 871 | no run of 3 or more | The limiter has no look-ahead, so the first peak of each louder kick meets the ceiling. A look-ahead would delay the mix by 1 to 2 ms and break the seamless change to the one-deck path. |
| Two loud decks: the same pink noise twice | longest run 3 samples, 9 samples a second; hard clipping: 20 and 410 | no run of 3 or more | The same. |
| Clicks: sync off, tempo to 1.02, sync on | 1 spike in noise below 300 Hz, 0 in tones and in the groove | 0 | Not the switch itself. The stretcher leaves a small step every 30 ms, up to 0.0019 of full scale in this noise at any stretched tempo. One reached 0.00204 and the detector starts at 0.002. The cause is in `fourfour-stretch`. |
| Drifting grid stored in whole ms: largest step of the rate in 128 frames | 0.00125 (2.2 cents) | 0.00058 (1 cent) | Rounding to 1 ms makes the tempo wobble. `GridTable` straightens steady tempos only. The exact grid stays at 0.00052, and the phase holds on both. |

One more thing has no bar but matters: **low kicks under key lock.** The stretcher smears them. By
ratio they come 0 to 3 ms late (0.92: 2.2 ms, 0.95: 1.5 ms) or up to 0.6 ms early (1.10), and each
kick differs by about 1 ms. No fixed correction can remove that. The method is coarse here, because
a kick has no sharp edge. The phase results below are for clicks.

## Fixed on the way

| What | Before | After |
|---|---|---|
| Position under key lock: the stretcher plays beats off its stated latency, by ratio | up to 0.36 ms on average, 0.64 ms for clicks | up to 0.03 ms on average from 0.90 to 1.10, 0.34 ms for clicks (`STRETCH_LATE_MS` in `tempo.rs`) |
| Limiter let go between two peaks of a bass note and clipped each one | runs of 38 and 52 samples with 100 Hz sines | 1 and 2 samples: comes back over 150 ms (was 40 ms), and only as far as the peaks of the last 50 to 100 ms allow |
| Deck A after a loud blend | - | back to bit-identical 1.1 s after deck B stops, however loud it is itself |
| A file that ends at full level | 1 spike at the end | 0: the last 256 frames fade out |

## Phase

Bars: mean below 0.5 ms, worst below 2 ms, trend below 0.1 ms over the 5 minutes, no beat slips.

| 5 minutes, 120 BPM (48 kHz) against 126 BPM (44.1 kHz) | Mean | Worst | Trend | |
|---|---|---|---|---|
| Master at 0.92, key lock on | +0.040 ms | 0.251 ms | -0.001 ms | met |
| Master at 1.00, key lock on | -0.152 ms | 0.245 ms | -0.002 ms | met |
| Master at 1.08, key lock on | -0.107 ms | 0.258 ms | +0.002 ms | met |
| Master at 0.92, key lock off | +0.008 ms | 0.009 ms | 0.000 ms | met |
| Master at 1.00, key lock off | -0.005 ms | 0.006 ms | 0.000 ms | met |
| Master at 1.08, key lock off | +0.003 ms | 0.004 ms | 0.000 ms | met |
| 125 against 125 BPM, no chunk out of the stretcher | -0.005 ms | 0.005 ms | 0.000 ms | met |

| Other grids | Result | |
|---|---|---|
| First beat at 350 ms, 3 minutes to the last sample | clicks mean -0.089, worst 0.295 ms; the rate never steps | met |
| Tempo drifting by 2 % | clicks mean -0.172, worst 0.992 ms; largest step 0.00052 | met |
| The same grid in whole ms | clicks mean -0.183, worst 1.240 ms | met |
| 140 and 70 BPM, both ways round, ratio 1 | worst 0.006 ms | met |
| 140 and 72 BPM, ratio 0.9722 | mean -0.019, worst 0.212 ms | met |
| 70 and 136 BPM, ratio 1.0294 | mean +0.044, worst 0.114 ms | met |

### How late the audio is against the reported position

One deck, key lock on, ms, before and after the correction. Without key lock it is within 0.09 ms
at every ratio from 0.72 to 1.28.

| Ratio | Click | Hat | Clap | Average |
|---|---|---|---|---|
| 0.90 | -0.51 -> -0.32 | -0.02 -> +0.16 | 0.00 -> +0.17 | -0.18 -> 0.00 |
| 0.92 | -0.61 -> -0.31 | -0.14 -> +0.17 | -0.16 -> +0.13 | -0.30 -> 0.00 |
| 0.95 | -0.53 -> -0.18 | -0.24 -> +0.12 | -0.30 -> +0.05 | -0.36 -> 0.00 |
| 0.98 | -0.25 -> -0.01 | -0.21 -> +0.02 | -0.27 -> -0.03 | -0.24 -> -0.01 |
| 1.02 | +0.21 -> -0.01 | +0.20 -> -0.03 | +0.26 -> +0.04 | +0.22 -> 0.00 |
| 1.05 | +0.37 -> +0.07 | +0.21 -> -0.09 | +0.31 -> +0.02 | +0.30 -> 0.00 |
| 1.08 | +0.38 -> +0.15 | +0.13 -> -0.09 | +0.21 -> -0.02 | +0.24 -> +0.01 |
| 1.10 | +0.34 -> +0.19 | +0.07 -> -0.08 | +0.07 -> -0.09 | +0.16 -> +0.01 |

Outside 0.87 to 1.14 nothing is corrected, because the sounds disagree by up to 1.4 ms.

## Starts, seeks and changes

| Check | Result | Bar | |
|---|---|---|---|
| First beat after an aligned play or seek, beat and bar, slow decoder; 120/126, 125/125, 60/62, 140/72, 70/136, 140/70 BPM, 3 moments each | at most 0.200 ms off | 2 ms | met |
| Bar 1 on the Master's bar 1 (or half bar at double time), same starts | at most 0.141 ms off | 2 ms | met |
| Reported position against the clicks heard, same starts | at most 0.185 ms off | 2 ms | met |
| First audio at the synced tempo and pitch, ratios 0.92 to 1.06 | rate exact, pitch within 0.4 cents in the first 10 ms | 0.1 %, 15 cents | met |
| Master fader 0, +8, -8, 0 % in 1 s | at most 0.45 ms out | 5 ms | met |
| Master jumps by 8 % | at most 0.56 ms out | 5 ms | met |
| Grid moved by 20 ms | below 1 ms after 0.64 s | 1.5 s | met |
| Grid replaced (12 ms later, 0.05 % slower) | below 1 ms after 0.47 s | 1.5 s | met |

## Clicks

Spikes in the output compared with the same time without the action, in tones, a drum groove and
noise below 300 Hz. As a check on the detector, it finds 16 to 19 of 19 cuts of 1.6 ms in each. It
sees none of them in full-range pink noise, so that is not used here.

0 extra spikes: 6 seeks on each deck, 10 hotswaps (both also with a slow decoder), filter end to
end in 50 ms, filter swap, second swap half way, crossfader end to end in 10 ms, stop, pause and
resume on each deck, Master to B and back, grid 20 ms later, end of the Master's track, and the
ways into and out of the one-deck path (B starts, B stops, filter 0 to 0.05 to 0, crossfader off A
and back). Sync off and on has the one spike explained above.

## Levels and filter

| Check | Result | Bar | |
|---|---|---|---|
| Deck A at full scale, crossfader from -1 to 0, deck B empty or silent | bit-identical to the file | unity | met |
| Two full-scale decks in the middle, all pairs | peak 1.0000 | 1.0 | met |
| The same 100 Hz sine twice; 100 and 137 Hz; 1000 and 1370 Hz | longest run at full scale 1, 2, 1 samples after the first 250 ms | below 3 | met, once settled |
| The same three pairs in the first 250 ms | longest run 75, 51, 6 samples (1.6, 1.1, 0.1 ms) | - | no look-ahead, as with the kicks above |
| Two full-scale decks, then deck B stops | deck A bit-identical to its file after 1.1 s | - | |

Since 2026-12-29 the left side is a cut of the mids instead of the low-pass measured in the negative rows below: two bells
at 500 Hz and 1.8 kHz, Q 0.85, 0 to -24 dB, linear in dB over the travel. Tested bars: 400 Hz to 2 kHz within 20 % of the
depth, 100 Hz at most 16 % and 10 kHz at most 10 % of it.

| Knob | Cut-off | At the cut-off | Second octave beyond it | |
|---|---|---|---|---|
| -0.10 | 13427 Hz | -3.01 dB | above the audio band | met |
| -0.30 | 4301 Hz | -3.01 dB | 41.7 dB | met |
| -0.50 | 1378 Hz | -3.01 dB | 25.2 dB | met |
| -0.75 | 332 Hz | -3.01 dB | 24.1 dB | met |
| -1.00 | 80 Hz | -3.01 dB | 24.1 dB | met |
| +0.10 | 31 Hz | -3.01 dB | 24.1 dB | met |
| +0.30 | 106 Hz | -3.01 dB | 24.1 dB | met |
| +0.50 | 365 Hz | -3.01 dB | 24.1 dB | met |
| +0.75 | 1708 Hz | -3.01 dB | 24.1 dB | met |
| +1.00 | 8000 Hz | -3.01 dB | 24.7 dB | met |

Bars: -3 dB within 1 dB at the frequency shown, at least 20 dB per octave.

## Cost

Callback time in percent of the buffer's length, mean / p99, thread CPU time. Wall-clock time is
within 0.2 points of it. Bar: p99 at or below 25 %.

| | 128 frames | 256 frames | 512 frames | |
|---|---|---|---|---|
| Two decks at ratio 1, key lock | 10.92 / 17.67 | 10.73 / 13.60 | 10.72 / 12.60 | met |
| Two decks stretching | 12.34 / 20.26 | 12.09 / 16.82 | 12.11 / 14.86 | met |
| First 60 ms of a hotswap (no bar) | 27.97 / 41.92 | 27.22 / 34.55 | 25.68 / 32.78 | |
| Deck A alone at 1.00, deck B empty | 5.36 / 10.47 | 5.28 / 8.30 | 5.25 / 6.76 | |
| One-deck engine before this work at 1.00 | 5.29 / 10.44 | 5.23 / 8.16 | 5.30 / 7.34 | |
| Deck A alone at 1.08, deck B empty | 6.07 / 12.46 | 5.97 / 9.23 | 5.94 / 7.46 | |
| One-deck engine before this work at 1.08 | 6.00 / 10.49 | 6.13 / 9.57 | 5.99 / 7.94 | |

The one-deck engine is commit 49513d10 with the same file and build settings, the middle of three
runs in a row. An empty deck B costs nothing that stands out from the spread between runs.

The lab does not repeat that comparison, so no test fails if the one-deck path gets slower. By hand:
check out 49513d10 in a second worktree, copy the rig, `Load`, `load_during` and the "deck A alone"
rows of `lab_decks_cpu` into a test there (with `playback_play` and `playback_set_tempo` in place of
the deck commands), build both with `cargo test --release --no-run`, and run the two tests in turn,
three times each, on a quiet machine.

| Check | Result | Bar | |
|---|---|---|---|
| Memory for deck B, taken when the output opens | 2.37 MB | - | |
| More while deck B plays a WAV file | 0.09 MB | - | |
| Wakeups with full rings: two decoders and the ticker | 20 a second each | about 20 | met |
| Threads after both decks stop, and after a pause once the meters have fallen | 0 | 0 | met |
| Allocations and frees in the callback: 10 hotswaps with filter swaps, grid edits and a Master change, 128 and 512 frames | 0 | 0 | met |

## Still open

- Nothing here was heard. A real output device, its driver's timing and the CPU of a laptop are
  untested, and so is real music.
- Every run had the output at 48 kHz. The correction for the stretcher's lateness (up to 0.35 ms) was
  measured there and is applied as the same time at every device rate. At 44.1 or 96 kHz it may be
  off by up to that much.
- A file longer than its duration in the library plays on after the deck has stopped, to the end of
  the file. The one-deck engine did the same.
- `sync_tests.rs` and the lab run Rust only. The stores of the app on this engine: `app/src/stores/real-engine.test.ts`.
  In the app window neither has run together with a webview yet.

## Checklist for the Mac session

Two decks on a real output, headphones on, tracks you know well. The first block needs only ears, the second a second
device or machine. Write down track pair, buffer size and tempo for everything that sounds wrong.

Ears:

1. **Two kicks as one.** Two tracks of nearly the same BPM, crossfader in the middle. Listen for a flam or a hollow kick
   at 0 %, +4, -4, +8 and -8 %, then a pair at half or double time (140 and 70). Expect: tight at 0 %; away from it key
   lock smears low kicks by up to 3 ms, so say whether MT off sounds better there.
2. **Filter.** Sweep both ways, slow and fast. Is -24 dB of mids the right end on the left, is 8 kHz on the right, does the middle
   feel like off? Then `F`: is 150 ms the right swap?
3. **Crossfader and limiter.** Two loud tracks, middle position. Is the limiter audible on kicks? (Known: up to 1.5 ms at
   full scale on the hardest pair.) Does the curve dip or bump in the middle?
4. **Hotswap.** Arm it and arrow through 20 tracks, MP3 and AAC too, some not played today. Is the landing point musical,
   is the start clean, how long does it feel from key to sound?
5. **Grid nudge while both play.** Nudge deck B by 10 to 20 ms, and with Alt. Smooth or seasick?
6. **Leaving sync.** SYNC off and on, Master from A to B and back, let the Master run to its end, eject B. Nothing may jump
   in tempo or click.
7. **Knob, fader and grid tools** with a mouse and with a trackpad.

Device:

8. Buffers of 64 and 128 frames, two decks stretching (Master at +3 %), scroll the library meanwhile, 5 minutes each.
   Any dropout? CPU in Activity Monitor? Repeat on an older Apple laptop and on Linux arm64.
9. Unplug the device with both decks playing. Expect both to stop where they are, an error, and both to play again, in
   sync, on the next device.
10. Change device, rate and buffer size in the settings with both decks loaded. Expect both to stop and stay loaded.
11. Output at 44.1 kHz and 96 kHz: item 1 again at +5 %.
12. The small player alone for a few minutes: it must sound and behave as before.

## Merging the clean-playback branch

That branch (from `next`, not merged when this was written) changes the same callback for one deck: a sinc converter
instead of the linear one, a decoder poll of 50 ms and an output that opens once. A trial merge on 2026-12-28 conflicts in
three files; everything else merges by itself.

| Where | What to do |
|---|---|
| `playback.rs`, imports | keep both; `dot` and `ConverterKernel` from `tempo` are the new names |
| `playback.rs`, constants (`START_LEAD_MS` and the lead-in ones) | keep the two-deck side |
| `playback.rs`, `with_backend` | keep the two-deck constructor; their `UNOPENED_RING_SAMPLES` belongs into `DeckState::new` |
| `playback.rs`, `set_output_device`, `configure`, `ensure_output` | take theirs, with `halt_both` in place of `stop_locked` (one of those calls lies outside the conflict marks). Choosing the device that already plays then no longer stops the decks, so the device test in `real-engine.test.ts` has to pick another one |
| `playback_tests.rs`, end of file | keep both blocks |
| `audio-engine-2026-10.md`, end of file | keep both sections; the 50 ms decoder poll is in both |

Then check what no conflict marks: their decoder starts a little early (`ConverterKernel::reach_seconds`) to make up for the
filter's delay. The aligned start counts frames from the place it asked the decoder for, so the two offsets must not add
up. `sync_tests` with 44.1 kHz files and `lab_decks_start_on_the_beat_with_a_slow_decoder` show it. Run the whole lab again
after the merge: the numbers for 44.1 kHz files above are with the linear converter.
