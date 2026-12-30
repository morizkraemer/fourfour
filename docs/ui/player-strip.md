# Player: small strip and big player

_Last updated: 2026-12-29_

## The big player (two decks)

The small strip (`Player.svelte` with `$ds` `PlayerCompact`) shows the Master deck. Its arrow, or Tab, opens the big
player: `app/src/modules/TransitionPlayer.svelte` with its parts in `app/src/modules/transition/`. While deck B has a
track the strip also shows the letter of the deck it stands for; with both decks loaded the letter is a button that
shows the other deck by making it Master (`setMaster`, nothing is sought or re-pitched by the click itself). Closing and reopening never changes what the decks do.

| Part | What it holds |
|---|---|
| `DeckSide` | round CUE over round play (filled green while playing), then the set hot cues and `+` for the next one (`HotCues`) |
| `DeckWaves` | the title line (23 px), whole-track overview (16 px), zoom lane; mirrored on deck B so the two lanes touch |
| `DeckTitle`, at the start of the line | deck letter, hotswap (`DeckHotswap`, white while on), title, artist, eject (deck B only) |
| `DeckTools`, at its end | memory cues, MT, Q, Grid (MT and Q are `TextToggle`: only the word, grey when off, MT red and Q blue when on, the same in the small strip); the grid tools take their place while the grid is open |
| `DeckStats` (79 px) | one column of four cells with the measures of the hot cue block (63 x 21 px, 5 px between, 8 px around): BPM, key, MSTR, SYNC. The empty deck B has only MSTR and SYNC, greyed, as high as its CUE and play |
| `MixerRail` (112 px) | filter knob per deck, filter swap, crossfader, arrow back to the small strip |

- **Height** is fixed by the content (`transition/layout.ts`): deck A 116 px, deck B 115 px, 76 px while it is empty.
  There is no resize handle.
- **Zoom lanes** each have their own span of wall-clock time (`visibleMs` per deck, 5 s to start). The wheel or a pinch
  zooms the lane under the pointer; the zoom commands of the palette and their keys zoom the Master deck. Two small
  buttons at the left edge of each lane, zoom in over zoom out, do the same by click; they sit in the middle of the
  lane's height, clear of the cue flags, and are off at the limits (4 ms and 10 min). An empty deck's lane continues
  the other deck's wave at that deck's zoom. At the same zoom locked beats sit above each other.
- **Time and length** of a deck lie over the top right corner of its zoom lane, on a dim translucent ground without a
  border. Clicks go through it and bar numbers and cue flags run under it. It is text on its own layer, changed ten
  times a second at most, so it never makes the wave paint again. An empty deck B has none.
- **A right-click on a zoom lane** opens a menu for the place under the pointer: "Set hotcue A here" (the next free
  letter, with its key) and "Set memory cue here", on the grid when Q is on. A right-click on a hot cue flag does not
  open it.
- **Empty deck B** is lower: two greyed ovals for CUE and play, deck A's beat grid and playhead in its lane, the letter,
  hotswap and "Drop a track". Everything is off except hotswap. The mixer rail is lower too: knobs, swap and crossfader
  are spread evenly and end on one line.
- **Hot cues** show only when they are set, eight at most, as cells beside CUE and play. Up to four stand in one
  column; the second column starts with the fifth (A to D, E to H). `+` sets the next free one at the playhead: a dashed
  cell after the hot cues, slim beside the column once four are set, in the place of the next free letter from five
  on, gone with eight. A deck without a hot cue shows no `+`: the first one is set with its
  key or with a right-click on the wave. Press jumps and plays, Alt-click
  deletes, right-click renames, recolours or deletes.
- **The waves of both decks start at one place**: 63, 134, 159 or 202 px from the left for no hot cue, up to three,
  four, or more, whatever the deck with more hot cues needs (`cueBlockWidth`, `sideWidth` in `transition/layout.ts`).
  A deck with up to four beside one with more uses the whole width (and shows the names); one without any shows its
  `+` over that width, so the room is never a leftover.
  Deleting a hot cue gives the room back at once. Only while hotswap tries one track after the other, or a track's cues
  are still being read, a change of track keeps the width (`shownBlock`), so the waves do not jump with every
  candidate; switching hotswap off gives the width back.
- **Dragging a track over a deck** draws one outline around it and says "Release to load" or, with dimmed waves,
  "Release to replace".
- **Memory cues** are one stepper with the red triangle that marks them on the overview. The arrows jump and play; `‹` goes back to the start of the current cue first when
  more than 2 s past it. A click on the count jumps to the current cue again, Alt-click removes it; `+` adds one.
- **Grid** swaps the tools of that deck's title line for its grid tools until Done or Escape; Done stands where Grid was.
  The row starts with its main action, the bright button "Set 1 at playhead": the grid moves so that the first beat of a
  bar is where the playhead stands. Then the two corrections, each a pair of arrows around its name: **Nudge** moves the
  whole grid by one pixel of the zoom lane (with Alt one sample), **Beat** moves the 1 to the beat before or after. In a
  narrow window the row drops the words "at playhead" and "Track" and keeps every tool. (Other DJ software does the same
  in its own words: a Set or grid-marker button at the playhead as the main action, slip or move arrows beside it.) **Track BPM** there is the stored BPM, not the played one: type it, halve or double it, or tap
  along (from the fourth tap on; while the deck plays, taps are timed on the track, so a synced deck gives its own BPM,
  and a jump starts the taps over).
  **Reset** gives grid and BPM back to the analysis; the deck plays on with the stored grid until the new one is there.
- **Played BPM and key** have no - and +: drag the field up or down (the two small arrows at its edge and the cursor say
  so), with Shift in finer steps (0.01 instead of 0.1 BPM). Arrow keys step a focused field, double-click or Alt-click
  resets it. A click on the BPM types a value; a click on the key opens the picker of the played key: the twelve keys
  the track can be shifted to, each in its colour, with the semitones from the track's own key (Enter in the field still
  types). The small strip keeps its - and +.
- **Stored BPM and key**: right-click the BPM or key field (or Shift+Enter in it).
- **SYNC on the Master** hands the lead to the other deck. A dimmed SYNC means a beat grid is missing.
- **Crossfader** is locked to the loaded side until both decks have a track.

Keys: a plain key is the Master deck, with Shift the other deck (Space, C, M, N, 1 to 8; Alt deletes a hot cue). A / S
are CUE and play on deck A, K / L on deck B, H hotswap, F swaps the filters. All can be changed in the settings; see
[keyboard-shortcuts.md](keyboard-shortcuts.md).

How it is built: "Two decks" in [ui-architecture.md](../architecture/ui-architecture.md) (stores) and in
[audio-engine-2026-10.md](../architecture/audio-engine-2026-10.md) (engine).

The rest of this file is the plan the small strip was built from. Its engine (rodio, `playback_play`) is long gone.

## Goal

Wire the bottom **player strip** (`PlayerCompact` + `app/modules/Player.svelte`) with:

1. **Real waveform** — RGB spectral bars from stored analysis (same scaling as legacy test UI).
2. **Selection sync** — single selected track loads metadata into the player.
3. **Playback** — play/pause, scrub seek, playhead driven by a Rust audio engine (none exists today).

## Discovery summary

### Waveform drawing (already in repo)

| Location | What |
|----------|------|
| `pioneer-test-ui/frontend/app.js:815–1045` | **Reference renderer**: color / mono / peaks modes, zoom 1–64×, pan, beat + time grid. Color bars use `{ amp, r, g, b }` with `rgb(r*255, …)`. |
| `pioneer-test-ui/src/main.rs:get_analysis_data` | Builds `waveform_color` from `ColorWaveform.detail` (150/sec) or `overview` (1200), normalizes bands with `scale = 1/max(low,mid,high)`, `amp = max/96`. |
| `analysis/.../waveform.py` | Python source of truth for 3-band FFT (bass=R, mid=G, high=B). |
| `prototyping/.../waveform.js` + `Waveform.svelte` | **Mini strip** only: mono peak bars + cue dots; no RGB. |
| `PlayerCompact.svelte` | **Placeholder**: CSS gradient + DOM playhead/cues — replace with canvas. |
| `docs/ui-architecture.md` | Target: framework-agnostic `WaveformRenderer` class on Canvas 2D. |

**Decision:** Extract color + mono draw paths from `app.js` into `waveform-renderer.ts` (design-system). Player strip uses **color** when `waveform_color` exists, else **mono** from 400-byte preview.

### Playback engine

| Location | What |
|----------|------|
| Test UI (`frontend/`) | **No playback** — waveform on double-click only (`showWaveform`). |
| `app/stores/player.svelte.ts` | `playing` / `progress` toggle only; `track` always `null`. |
| Workspace Rust | **No** `symphonia`/`rodio`/`cpal` in active `.rs` (old `src/analyzer/` removed; analysis is Python subprocess). |

**Decision:** Add `pioneer-test-ui/src/playback.rs` using **rodio** (OutputStream + Sink + symphonia-backed decoders). Rationale:

- Desktop-native, small dependency surface, fits Tauri command model.
- Decode path aligns with future Rust analyzer revival; no FFmpeg subprocess for preview.
- v1 position: sample-clock from sink + track duration (emit `playback-tick` ~20 Hz); seek = stop + reopen + `try_seek` / skip.

Alternatives considered:

- **Web Audio API in WebView** — fragile path access, duplicate decode, worse for large FLAC.
- **Python subprocess** — same latency issues as analyze; overkill for preview.
- **cpal + symphonia manual** — more control later; rodio is enough for strip MVP.

## Architecture

```
selection (1 track) ──► loadPlayerTrack() ──► get_analysis_data
                              │
                              ▼
                     player.track + waveformColor
                              │
         play/pause/scrub ◄───┴──► Tauri: playback_play / pause / seek / stop
                              │         emit playback-tick { position_ms, playing }
                              ▼
                     WaveformRenderer (canvas in PlayerCompact)
```

## Phases & checkpoints

### CP1 — Plan (this file)
- Document findings and phases.

### CP2 — Waveform renderer ✅
- [x] `waveform-renderer.ts`, `WaveformStrip.svelte`, `PlayerCompact` canvas swap, `svelte.js` export.

### CP3 — Selection → player ✅
- [x] `player.svelte.ts` + `Player.svelte` `$effect` on `selectedTrack()`.

### CP4 — Rust playback ✅
- [x] `playback.rs` + rodio/symphonia + `playback-tick` event.

### CP5 — Frontend playback wiring ✅
- [x] `playback.svelte.ts` + store transport + waveform scrub.

## Cues, grid, playhead (R160, 2026-11-07)

- Seeks fade the old audio out (5 ms raised cosine) before the flush, and the new audio in; presses during a fade are coalesced (`playback.rs`).
- Quantize snaps cues to the nearest 1/16 of the beat grid; the step is `quantize.division` (`app/src/stores/quantize.svelte.ts`).
- Grid: downbeats, beats, eighths, sixteenths with falling strength (`--ff-wave-grid-*-alpha`); finer levels fade in with spacing. The small strip and the overview of each deck share the whole-track grid.
- Playheads and the played mask move with a paused Web Animation (R112), not `style.transform`.

## Out of scope (follow-ups)

- Sample-accurate cue / quantize.
- LRU cache for full `waveform_color` arrays (lazy load per selected track only in v1).

## Verify

```bash
cd app && npm run build
cd pioneer-test-ui && cargo build
./dev.sh  # or cargo tauri dev
```

Manual:

1. Import + analyze a track.
2. Select track → strip shows title + RGB waveform.
3. Play → playhead moves; pause holds; click waveform seeks.
4. Select another track → transport stops, new waveform loads.
