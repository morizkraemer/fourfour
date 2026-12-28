//! The real engine on the fake device, driven by the app's own stores: `app/src/stores/real-engine.test.ts`
//! starts this test binary and talks to it over stdin and stdout, one JSON object per line. The arguments
//! are read as Tauri reads them (camel case names, the types of the commands in `deck_api.rs`).

use super::sync_tests::{channel, clicks, offsets, RATE};
use super::tests::{peak, FakeBackend};
use super::*;

use std::io::{BufRead, Write};

use serde::de::DeserializeOwned;
use serde_json::{json, Value};

const BUFFER_FRAMES: usize = 256;
const HEARD_SECONDS: usize = 20;

fn say(line: Value) {
    let mut out = std::io::stdout().lock();
    writeln!(out, "@{line}").and_then(|()| out.flush()).unwrap();
}

struct ToTheApp;

impl PlaybackEvents for ToTheApp {
    fn tick(&self, tick: PlaybackTick) {
        say(json!({ "event": "playback-tick", "payload": tick }));
    }

    fn error(&self, error: PlaybackError) {
        say(json!({ "event": "playback-error", "payload": error }));
    }
}

struct Bridge {
    engine: PlaybackEngine,
    backend: Arc<FakeBackend>,
    heard: Arc<Mutex<Vec<f32>>>,
}

type Answer = Result<Value, Value>;

fn answer<T: Serialize, E: Serialize>(result: Result<T, E>) -> Answer {
    result.map(|value| json!(value)).map_err(|error| json!(error))
}

impl Bridge {
    fn run(&self, command: &str, args: &Value) -> Answer {
        fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, Value> {
            serde_json::from_value(args[name].clone()).map_err(|e| json!(format!("invalid args `{name}`: {e}")))
        }
        let engine = &self.engine;
        let events = Arc::new(ToTheApp);
        let deck = || arg::<Deck>(args, "deck");
        let done = |()| Ok(Value::Null);
        match command {
            "deck_play" => answer(engine.deck_play(
                deck()?,
                events,
                &arg::<String>(args, "path")?,
                arg(args, "positionMs")?,
                arg(args, "durationMs")?,
                arg(args, "align")?,
                arg(args, "grid")?,
                arg(args, "fresh")?,
            )),
            "deck_pause" => answer(engine.deck_pause(deck()?)),
            "deck_seek" => answer(engine.deck_seek(deck()?, events, arg(args, "positionMs")?, arg(args, "align")?)),
            "deck_set_position" => answer(engine.deck_set_position(deck()?, arg(args, "positionMs")?)),
            "deck_stop" => answer(engine.deck_stop(deck()?)),
            "deck_set_grid" => done(engine.deck_set_grid(deck()?, &arg::<Vec<GridBeat>>(args, "beats")?)),
            "deck_set_tempo" => done(engine.deck_set_tempo(deck()?, arg(args, "ratio")?)),
            "deck_set_key_shift" => done(engine.deck_set_key_shift(deck()?, arg(args, "semitones")?)),
            "deck_set_key_lock" => done(engine.deck_set_key_lock(deck()?, arg(args, "on")?)),
            "deck_set_sync" => done(engine.deck_set_sync(deck()?, arg(args, "on")?)),
            "mixer_set_master" => done(engine.mixer_set_master(deck()?)),
            "mixer_set_crossfader" => done(engine.mixer_set_crossfader(arg(args, "value")?, arg(args, "rampMs")?)),
            "mixer_set_filter" => done(engine.mixer_set_filter(deck()?, arg(args, "value")?)),
            "mixer_swap_filters" => done(engine.mixer_swap_filters()),
            "playback_set_output_device" => answer(engine.set_output_device(arg(args, "name")?)),
            "bridge_track" => self.write_track(deck()?, arg(args, "bpm")?, arg(args, "firstMs")?, arg(args, "seconds")?),
            "bridge_heard" => Ok(self.heard(arg(args, "ms")?)),
            "bridge_lose_the_device" => done(self.backend.inject_error("unplugged")),
            _ => Err(json!(format!("the bridge does not know {command}"))),
        }
    }

    /// A track that clicks on every beat, on the left for deck A and on the right for deck B.
    fn write_track(&self, deck: Deck, bpm: f64, first_ms: f64, seconds: f64) -> Answer {
        let song = clicks(deck, RATE, bpm, first_ms, seconds).with_whole_ms();
        Ok(json!({ "path": song.path, "beats": song.grid, "durationMs": song.duration_ms }))
    }

    /// The last `ms` of the output: how loud each side is, and how far deck B's clicks are from deck A's.
    fn heard(&self, ms: f64) -> Value {
        let heard = self.heard.lock().unwrap();
        let samples = (ms * RATE as f64 / 1000.0) as usize * 2;
        let out = &heard[heard.len().saturating_sub(samples)..];
        let [left, right] = DECKS.map(|deck| peak(&channel(out, deck)));
        let offsets = if left > 0.1 && right > 0.1 { offsets(out) } else { Vec::new() };
        json!({ "a": left, "b": right, "offsetsMs": offsets })
    }
}

/// The device: takes a buffer whenever one is due.
fn play_out(backend: &FakeBackend, heard: &Mutex<Vec<f32>>, stop: &AtomicBool) {
    let started = Instant::now();
    let period = Duration::from_secs_f64(BUFFER_FRAMES as f64 / RATE as f64);
    let mut buffers = 0;
    while !stop.load(Ordering::SeqCst) {
        let buffer = backend.render_frames(BUFFER_FRAMES);
        {
            let mut heard = heard.lock().unwrap();
            heard.extend(buffer);
            let keep = HEARD_SECONDS * RATE as usize * 2;
            if heard.len() > 2 * keep {
                let old = heard.len() - keep;
                heard.drain(..old);
            }
        }
        buffers += 1;
        thread::sleep((started + period * buffers).saturating_duration_since(Instant::now()));
    }
}

#[test]
#[ignore = "waits for the app's real-engine.test.ts on stdin"]
fn serve_the_engine_to_the_app() {
    let backend = FakeBackend::with_channels(2);
    let engine = PlaybackEngine::with_backend(backend.clone());
    engine.configure(RATE, BUFFER_FRAMES as u32).unwrap();
    let heard = Arc::new(Mutex::new(Vec::new()));
    let stop = Arc::new(AtomicBool::new(false));
    let device = {
        let (backend, heard, stop) = (backend.clone(), heard.clone(), stop.clone());
        thread::spawn(move || play_out(&backend, &heard, &stop))
    };
    let bridge = Bridge { engine, backend, heard };
    say(json!({ "ready": true }));
    for line in std::io::stdin().lock().lines() {
        let call: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let mut reply = match bridge.run(call["command"].as_str().unwrap(), &call["args"]) {
            Ok(value) => json!({ "ok": value }),
            Err(error) => json!({ "error": error }),
        };
        reply["id"] = call["id"].clone();
        say(reply);
    }
    stop.store(true, Ordering::SeqCst);
    device.join().unwrap();
}
