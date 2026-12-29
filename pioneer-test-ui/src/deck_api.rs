//! The two-deck contract with the app: the types it exchanges and the `deck_*` / `mixer_*`
//! commands. The commands only forward to [`PlaybackEngine`].

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::command_error::CommandError;
use crate::playback::PlaybackEngine;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Deck {
    A,
    B,
}

impl Deck {
    pub fn index(self) -> usize {
        match self {
            Deck::A => 0,
            Deck::B => 1,
        }
    }

    pub fn other(self) -> Deck {
        match self {
            Deck::A => Deck::B,
            Deck::B => Deck::A,
        }
    }
}

/// How a start or seek lines up with the other deck while that one plays.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    None,
    Beat,
    Bar,
}

/// One beat of a track's grid: source time of the file, `bar_position` 1..=4.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct GridBeat {
    pub time_ms: f64,
    pub bar_position: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SyncState {
    /// The sync flag is off, or this deck is Master.
    Off,
    /// Following the Master's grid.
    Locked,
    /// Sync is on but a grid is missing.
    Free,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct DeckTick {
    /// Raised by every transport command on this deck; a tick shows the state after command `seq`.
    pub seq: u64,
    pub loaded: bool,
    /// Heard position in source time; before an aligned start sounds, the place in step with the running deck.
    pub position_ms: f64,
    pub duration_ms: u64,
    /// True from the play command on, also while the voice waits for its aligned start.
    pub playing: bool,
    /// Ratio the callback plays now, including the phase correction.
    pub tempo_ratio: f32,
    /// Ratio without the phase correction; for the BPM display and the wave scale.
    pub base_ratio: f32,
    pub sync: SyncState,
    /// Follower minus Master at the last callback, output time; 0 when not locked.
    pub phase_error_ms: f32,
}

impl DeckTick {
    pub fn unloaded(seq: u64, sync: SyncState) -> Self {
        Self {
            seq,
            loaded: false,
            position_ms: 0.0,
            duration_ms: 0,
            playing: false,
            tempo_ratio: 1.0,
            base_ratio: 1.0,
            sync,
            phase_error_ms: 0.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct DeckTicks {
    pub a: DeckTick,
    pub b: DeckTick,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct PauseResult {
    pub position_ms: f64,
    pub seq: u64,
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn deck_play(
    deck: Deck,
    path: String,
    position_ms: f64,
    duration_ms: Option<u64>,
    align: Align,
    grid: Option<Vec<GridBeat>>,
    fresh: bool,
    app: AppHandle,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<u64, CommandError> {
    engine.deck_play(deck, Arc::new(app), &path, position_ms, duration_ms, align, grid, fresh)
}

#[tauri::command]
pub fn deck_pause(deck: Deck, engine: State<'_, Arc<PlaybackEngine>>) -> Result<PauseResult, String> {
    engine.deck_pause(deck)
}

#[tauri::command]
pub fn deck_seek(
    deck: Deck,
    position_ms: f64,
    align: Align,
    app: AppHandle,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<u64, CommandError> {
    engine.deck_seek(deck, Arc::new(app), position_ms, align)
}

#[tauri::command]
pub fn deck_set_position(
    deck: Deck,
    position_ms: f64,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<u64, String> {
    engine.deck_set_position(deck, position_ms)
}

#[tauri::command]
pub fn deck_stop(deck: Deck, engine: State<'_, Arc<PlaybackEngine>>) -> Result<u64, String> {
    engine.deck_stop(deck)
}

#[tauri::command]
pub fn deck_set_grid(
    deck: Deck,
    beats: Vec<GridBeat>,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.deck_set_grid(deck, &beats);
    Ok(())
}

#[tauri::command]
pub fn deck_set_tempo(
    deck: Deck,
    ratio: f64,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.deck_set_tempo(deck, ratio);
    Ok(())
}

#[tauri::command]
pub fn deck_set_key_shift(
    deck: Deck,
    semitones: f64,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.deck_set_key_shift(deck, semitones);
    Ok(())
}

#[tauri::command]
pub fn deck_set_key_lock(
    deck: Deck,
    on: bool,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.deck_set_key_lock(deck, on);
    Ok(())
}

#[tauri::command]
pub fn deck_set_sync(
    deck: Deck,
    on: bool,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.deck_set_sync(deck, on);
    Ok(())
}

#[tauri::command]
pub fn mixer_set_master(deck: Deck, engine: State<'_, Arc<PlaybackEngine>>) -> Result<(), String> {
    engine.mixer_set_master(deck);
    Ok(())
}

#[tauri::command]
pub fn mixer_set_crossfader(
    value: f64,
    ramp_ms: Option<f64>,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.mixer_set_crossfader(value, ramp_ms);
    Ok(())
}

#[tauri::command]
pub fn mixer_set_filter(
    deck: Deck,
    value: f64,
    engine: State<'_, Arc<PlaybackEngine>>,
) -> Result<(), String> {
    engine.mixer_set_filter(deck, value);
    Ok(())
}

#[tauri::command]
pub fn mixer_swap_filters(engine: State<'_, Arc<PlaybackEngine>>) -> Result<(), String> {
    engine.mixer_swap_filters();
    Ok(())
}

#[cfg(test)]
#[path = "deck_api_tests.rs"]
mod tests;
