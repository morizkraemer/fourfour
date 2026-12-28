# Player: small strip and big player

_Last updated: 2026-12-28_

## The big player (two decks)

The small strip (`Player.svelte` with `$ds` `PlayerCompact`) shows the Master deck. Its arrow, or Tab, opens the big
player: `app/src/modules/TransitionPlayer.svelte` with its parts in `app/src/modules/transition/`. While deck B has a
track the strip also shows the letter of the deck it stands for. Closing and reopening never changes what the decks do.

| Part | What it holds |
|---|---|
| `DeckSide` (288 px) | cover with the deck letter, title, artist, eject (deck B only), CUE, play, hotswap |
| `DeckWaves` | tool row, whole-track overview (16 px), zoom lane; mirrored on deck B so the two lanes touch |
| `DeckStats` (196 px) | time and MASTER, BPM and SYNC, key and MT |
| `MixerRail` (112 px) | filter knob per deck, filter swap, crossfader, arrow back to the small strip |

- **Height** is fixed by the content (`transition/layout.ts`): deck A 116 px, deck B 115 px, 68 px while it is empty.
  There is no resize handle.
- **Zoom lanes** share one span of wall-clock time (`visibleMs`, 5 s to start). The wheel over either lane and the zoom
  shortcuts change both; each lane scales its track by the deck's base ratio, so locked beats sit above each other.
- **Empty deck B** shows deck A's beat grid and playhead in its lane. Everything is off except hotswap.
- **Hot cues** are chips, only those that are set. Press jumps and plays, Alt-click deletes, right-click renames,
  recolours or deletes; `+` sets the next free one. In a narrow window the chips drop their times.
- **Memory cues** are one stepper. The arrows jump and play; `‹` goes back to the start of the current cue first when
  more than 2 s past it. A click on the count jumps to the current cue again, Alt-click removes it; `+` adds one.
- **Grid** swaps that deck's tool row for its grid tools until Done or Escape. A nudge is one pixel of the zoom lane,
  with Alt one sample. **Track BPM** there is the stored BPM, not the played one: type it, halve or double it, or tap
  along (from the fourth tap on; while the deck plays, taps are timed on the track, so a synced deck gives its own BPM,
  and a jump starts the taps over).
  **Reset** gives grid and BPM back to the analysis; the deck plays on with the stored grid until the new one is there.
- **Stored BPM and key**: right-click the BPM or key field (or Shift+Enter in it). A plain click types the played value.
- **SYNC on the Master** hands the lead to the other deck. A dimmed SYNC means a beat grid is missing.
- **Crossfader** is locked to the loaded side until both decks have a track.

Keys: A / S are CUE and play on deck A, K / L on deck B, Space plays the Master, H hotswap, F swaps the filters. All can
be changed in the settings.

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
