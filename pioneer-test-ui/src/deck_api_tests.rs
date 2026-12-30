//! The contract with the app, checked from both sides through the files in
//! `app/src/services/fixtures`: `deck-commands.json` is what the TypeScript wrappers send,
//! `deck-tick.json` is what the app receives.

use std::path::PathBuf;

use serde::de::DeserializeOwned;
use serde_json::{json, Map, Value};

use super::*;
use crate::playback::PlaybackTick;

fn fixture(name: &str) -> PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../app/src/services/fixtures").join(name)
}

struct Argument {
    name: String,
    rust_type: String,
}

fn camel_case(snake: &str) -> String {
    let mut words = snake.split('_');
    let first = words.next().unwrap_or_default().to_string();
    words.fold(first, |name, word| name + &word[..1].to_uppercase() + &word[1..])
}

/// Every command in deck_api.rs with the arguments the app has to send. Read from the source, so
/// the test cannot drift from the functions Tauri calls.
fn commands() -> Vec<(String, Vec<Argument>)> {
    // A Windows checkout has CRLF line ends.
    include_str!("deck_api.rs")
        .replace('\r', "")
        .split("#[tauri::command]")
        .skip(1)
        .map(|item| {
            let signature = item.split_once("pub fn ").unwrap().1;
            let (name, rest) = signature.split_once('(').unwrap();
            let arguments = rest
                .split_once(") ->")
                .unwrap()
                .0
                .split(", ")
                .flat_map(|part| part.split(",\n"))
                .filter_map(|part| part.trim().split_once(": "))
                .filter(|(name, _)| *name != "app" && *name != "engine")
                .map(|(name, rust_type)| Argument { name: camel_case(name), rust_type: rust_type.to_string() })
                .collect();
            (name.to_string(), arguments)
        })
        .collect()
}

fn accepts<T: DeserializeOwned>(value: &Value) -> Result<(), String> {
    serde_json::from_value::<T>(value.clone()).map(|_| ()).map_err(|e| e.to_string())
}

fn check_argument(argument: &Argument, value: &Value) -> Result<(), String> {
    match argument.rust_type.as_str() {
        "Deck" => accepts::<Deck>(value),
        "Align" => accepts::<Align>(value),
        "String" => accepts::<String>(value),
        "bool" => accepts::<bool>(value),
        "f64" => accepts::<f64>(value),
        "Option<f64>" => accepts::<Option<f64>>(value),
        "Option<u64>" => accepts::<Option<u64>>(value),
        "Vec<GridBeat>" => accepts::<Vec<GridBeat>>(value),
        "Option<Vec<GridBeat>>" => accepts::<Option<Vec<GridBeat>>>(value),
        other => Err(format!("add the type {other} to this test")),
    }
}

fn sorted(mut names: Vec<&str>) -> Vec<&str> {
    names.sort_unstable();
    names.dedup();
    names
}

#[test]
fn every_command_takes_the_arguments_the_app_sends() {
    let calls: Vec<Value> =
        serde_json::from_str(&std::fs::read_to_string(fixture("deck-commands.json")).unwrap()).unwrap();
    let commands = commands();
    assert_eq!(
        sorted(calls.iter().map(|call| call["command"].as_str().unwrap()).collect()),
        sorted(commands.iter().map(|(name, _)| name.as_str()).collect()),
    );
    let no_arguments = Map::new();
    for call in &calls {
        let name = call["command"].as_str().unwrap();
        let sent = call["args"].as_object().unwrap_or(&no_arguments);
        let (_, arguments) = commands.iter().find(|(command, _)| command == name).unwrap();
        assert_eq!(
            sorted(sent.keys().map(String::as_str).collect()),
            sorted(arguments.iter().map(|a| a.name.as_str()).collect()),
            "{name}",
        );
        for argument in arguments {
            check_argument(argument, &sent[&argument.name])
                .unwrap_or_else(|e| panic!("{name}.{}: {e}", argument.name));
        }
    }
}

#[test]
fn every_command_is_registered() {
    let handlers = include_str!("main.rs").split_once("generate_handler![").unwrap().1;
    let handlers: Vec<&str> = handlers.split_once("])").unwrap().0.split(',').map(str::trim).collect();
    let commands = commands();
    assert_eq!(commands.len(), 14);
    for (name, _) in commands {
        assert!(handlers.contains(&name.as_str()), "{name} is not registered");
    }
}

#[test]
fn decks_and_aligns_are_lower_case_on_the_wire() {
    assert_eq!(json!([Deck::A, Deck::B]), json!(["a", "b"]));
    assert_eq!(json!([Align::None, Align::Beat, Align::Bar]), json!(["none", "beat", "bar"]));
    assert_eq!(json!([SyncState::Off, SyncState::Locked, SyncState::Free]), json!(["off", "locked", "free"]));
    assert_eq!(serde_json::from_str::<Deck>("\"b\"").unwrap(), Deck::B);
    assert_eq!((Deck::A.index(), Deck::B.index()), (0, 1));
    assert_eq!((Deck::A.other(), Deck::B.other()), (Deck::B, Deck::A));
}

fn sample_tick() -> PlaybackTick {
    PlaybackTick {
        position_ms: 61_500,
        duration_ms: 240_000,
        playing: true,
        level_left: 0.5,
        level_right: 0.25,
        tempo_ratio: 1.03125,
        decks: DeckTicks {
            a: DeckTick {
                seq: 7,
                loaded: true,
                position_ms: 61_500.25,
                duration_ms: 240_000,
                playing: true,
                tempo_ratio: 1.03125,
                base_ratio: 1.03125,
                sync: SyncState::Off,
                phase_error_ms: 0.0,
            },
            b: DeckTick {
                seq: 3,
                loaded: true,
                position_ms: 90_000.5,
                duration_ms: 300_000,
                playing: true,
                tempo_ratio: 0.984375,
                base_ratio: 0.96875,
                sync: SyncState::Locked,
                phase_error_ms: -1.5,
            },
        },
        master: Deck::A,
    }
}

#[test]
fn the_tick_keeps_its_old_fields_and_adds_decks_and_master() {
    let tick = serde_json::to_value(sample_tick()).unwrap();
    let mut old_fields = tick.as_object().unwrap().clone();
    assert!(old_fields.remove("decks").is_some());
    assert_eq!(old_fields.remove("master"), Some(json!("a")));
    assert_eq!(
        Value::Object(old_fields),
        json!({
            "position_ms": 61_500,
            "duration_ms": 240_000,
            "playing": true,
            "level_left": 0.5,
            "level_right": 0.25,
            "tempo_ratio": 1.03125,
        }),
    );
}

#[test]
fn the_tick_fixture_the_app_reads_is_current() {
    #[derive(Serialize)]
    struct Fixture {
        tick: PlaybackTick,
        pause: PauseResult,
    }
    let fixture_value = Fixture { tick: sample_tick(), pause: PauseResult { position_ms: 61_500.25, seq: 8 } };
    let written = serde_json::to_string_pretty(&fixture_value).unwrap() + "\n";
    let path = fixture("deck-tick.json");
    if std::env::var_os("FF_UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &written).unwrap();
    }
    assert!(
        std::fs::read_to_string(&path).unwrap().replace('\r', "") == written,
        "deck-tick.json is out of date, run this test with FF_UPDATE_FIXTURES=1",
    );
}
