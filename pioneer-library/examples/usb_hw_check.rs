use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use pioneer_library::{LocalLibrary, NoProgress, SyncSelection, SyncTarget, volume_capacity};
use pioneer_usb_writer::models::{AnalysisResult, Beat, BeatGrid, WaveformPreview};
use pioneer_usb_writer::reader;
use pioneer_usb_writer::scanner;
use pioneer_usb_writer::waveform::{Meter, analyze};
use pioneer_usb_writer::writer::anlz::anlz_dir_for_path;

const PAGE: usize = 4096;
const ONELIBRARY_KEY: &str = "r8gddnr4k847830ar6cqzbkk0el6qytmb3trbbx805jm74vez64i5o8fnrqryqls";

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("inspect") => inspect(Path::new(&args[1])),
        Some("export") => export(Path::new(&args[1]), Path::new(&args[2]), Path::new(&args[3]), args.get(4).map(String::as_str)),
        Some("volumes") => volumes(),
        Some("fields") => {
            let lib = LocalLibrary::open(&Path::new(&args[1]).join("library.db"))?;
            for t in lib.get_all_tracks()? {
                println!("lib {} t={:?} a={:?} al={:?} g={:?} lb={:?} rx={:?} c={:?} k={:?} y={} tn={} dn={} tempo={} sr={} br={} dur={} art={} size={}", t.usb_path, t.title, t.artist, t.album, t.genre, t.label, t.remixer, t.comment, t.key, t.year, t.track_number, t.disc_number, t.tempo, t.sample_rate, t.bitrate, t.duration_secs, t.artwork.is_some(), t.file_size);
            }
            for t in reader::read_usb_state(Path::new(&args[2]))?.unwrap().tracks {
                println!("usb {} t={:?} a={:?} al={:?} g={:?} lb={:?} rx={:?} c={:?} k={:?} y={} tn={} dn={} tempo={} sr={} br={} dur={} art={} size={}", t.usb_path, t.title, t.artist, t.album, t.genre, t.label, t.remixer, t.comment, t.key, t.year, t.track_number, t.disc_number, t.tempo, t.sample_rate, t.bitrate, t.duration_secs, t.has_artwork, t.file_size);
            }
            Ok(())
        }
        Some("capacity") => {
            let c = volume_capacity(Path::new(&args[1]))?;
            println!("capacity total_bytes={} free_bytes={}", c.total_bytes, c.free_bytes);
            Ok(())
        }
        _ => bail!("usage: inspect <usb> | export <music> <usb> <work> [playlist] | volumes | capacity <path>"),
    }
}

fn u16le(b: &[u8], at: usize) -> usize {
    u16::from_le_bytes(b[at..at + 2].try_into().unwrap()) as usize
}
fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
}
fn be32(b: &[u8], at: usize) -> usize {
    u32::from_be_bytes(b[at..at + 4].try_into().unwrap()) as usize
}

fn pdb_summary(path: &Path) -> Result<()> {
    let bytes = std::fs::read(path).with_context(|| format!("read {}", path.display()))?;
    let page_size = u32le(&bytes, 4) as usize;
    let num_tables = u32le(&bytes, 8) as usize;
    println!(
        "pdb {}: bytes={} page_size={} tables={} next_unused={} sequence={} pages={} len_mod_page={}",
        path.file_name().unwrap().to_string_lossy(),
        bytes.len(),
        page_size,
        num_tables,
        u32le(&bytes, 0x0C),
        u32le(&bytes, 0x14),
        bytes.len() / PAGE,
        bytes.len() % PAGE
    );
    let mut max_data_seq = 0u32;
    let mut rows_by_type: BTreeMap<u32, (usize, usize, usize)> = BTreeMap::new();
    for page in 1..bytes.len() / PAGE {
        let p = &bytes[page * PAGE..(page + 1) * PAGE];
        let flags = p[0x1B];
        let table = u32le(p, 0x08);
        if u32le(p, 0x04) as usize != page {
            continue;
        }
        let entry = rows_by_type.entry(table).or_default();
        entry.0 += 1;
        if flags & 0x40 != 0 {
            continue;
        }
        max_data_seq = max_data_seq.max(u32le(p, 0x10));
        let n = p[0x18] as usize;
        for i in 0..n {
            let group_end = PAGE - (i / 16) * 36;
            let mask = u16le(p, group_end - 4);
            entry.1 += 1;
            if mask & (1 << (i % 16)) != 0 {
                entry.2 += 1;
            }
        }
    }
    println!("pdb max_data_page_sequence={max_data_seq}");
    for t in 0..num_tables {
        let at = 0x1C + t * 16;
        let ty = u32le(&bytes, at);
        let (pages, rows, present) = rows_by_type.get(&ty).copied().unwrap_or_default();
        println!(
            "pdb table type={ty:2} first_page={} last_page={} pages={pages} rows={rows} present_rows={present}",
            u32le(&bytes, at + 8),
            u32le(&bytes, at + 12)
        );
    }
    Ok(())
}

fn anlz_tags(path: &Path) -> Result<(Vec<String>, Option<String>)> {
    let b = std::fs::read(path)?;
    if &b[0..4] != b"PMAI" {
        bail!("no PMAI header");
    }
    let mut at = be32(&b, 4);
    let mut tags = Vec::new();
    let mut ppth = None;
    while at + 12 <= b.len() {
        let tag = String::from_utf8_lossy(&b[at..at + 4]).to_string();
        let header_len = be32(&b, at + 4);
        let total = be32(&b, at + 8);
        if total == 0 {
            bail!("zero-length section {tag}");
        }
        if tag == "PPTH" {
            let len = be32(&b, at + 12);
            let raw = &b[at + header_len..at + header_len + len];
            let units: Vec<u16> = raw.chunks(2).map(|c| u16::from_be_bytes([c[0], c[1]])).take_while(|u| *u != 0).collect();
            ppth = Some(String::from_utf16_lossy(&units));
        }
        tags.push(tag);
        at += total;
    }
    Ok((tags, ppth))
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, out);
            } else {
                out.push(p);
            }
        }
    }
}

fn inspect(usb: &Path) -> Result<()> {
    let rb = usb.join("PIONEER/rekordbox");
    let mut listing: Vec<_> = std::fs::read_dir(&rb)?.flatten().map(|e| {
        let len = e.metadata().map(|m| m.len()).unwrap_or(0);
        format!("{}({len})", e.file_name().to_string_lossy())
    }).collect();
    listing.sort();
    println!("rekordbox dir: {}", listing.join(" "));
    let mut top: Vec<_> = std::fs::read_dir(usb.join("PIONEER"))?.flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
    top.sort();
    println!("PIONEER dir: {}", top.join(" "));

    for name in ["export.pdb", "exportExt.pdb"] {
        let p = rb.join(name);
        if p.exists() {
            if let Err(e) = pdb_summary(&p) {
                println!("pdb {name}: READ FAILED {e:#}");
            }
        } else {
            println!("pdb {name}: absent");
        }
    }

    match reader::read_usb_state(usb) {
        Ok(Some(state)) => {
            let with_art = state.tracks.iter().filter(|t| t.has_artwork).count();
            println!(
                "onelibrary read_usb_state: tracks={} playlists={} playlist_entries={} with_artwork={}",
                state.tracks.len(),
                state.playlists.len(),
                state.playlists.iter().map(|p| p.track_ids.len()).sum::<usize>(),
                with_art
            );
        }
        Ok(None) => println!("onelibrary read_usb_state: none"),
        Err(e) => println!("onelibrary read_usb_state: FAILED {e:#}"),
    }
    match pioneer_library::rekordbox::load_usb(usb) {
        Ok(src) => {
            println!(
                "onelibrary load_usb: tracks={} playlists={} folders={} skipped_smart={} with_anlz_ref={} with_cues={}",
                src.tracks.len(),
                src.playlists.iter().filter(|p| !p.is_folder).count(),
                src.playlists.iter().filter(|p| p.is_folder).count(),
                src.skipped_smart_playlists,
                src.tracks.iter().filter(|t| t.anlz_dat.is_some()).count(),
                src.tracks.iter().filter(|t| !t.cues.is_empty()).count()
            );
            let loaded = pioneer_library::rekordbox::load_analyses(&src, &|_| {});
            let with_color = loaded.values().filter(|l| l.analysis.color_waveform.is_some()).count();
            let with_beats = loaded.values().filter(|l| !l.analysis.beat_grid.beats.is_empty()).count();
            println!("importer load_analyses: loaded={} with_beats={with_beats} with_color={with_color}", loaded.len());
        }
        Err(e) => println!("onelibrary load_usb: FAILED {e:#}"),
    }
    onelibrary_tables(usb);

    let mut files = Vec::new();
    walk(&usb.join("PIONEER/USBANLZ"), &mut files);
    let mut by_ext: BTreeMap<String, usize> = BTreeMap::new();
    let mut tagsets: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    let mut tag_presence: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    let (mut dat_ok, mut dat_fail, mut pwv6_ok, mut pwv6_fail) = (0, 0, 0, 0);
    let (mut hash_ok, mut hash_bad, mut no_ppth, mut tag_fail) = (0, 0, 0, 0);
    let mut beats_total = 0usize;
    let mut color_detail = 0usize;
    let mut file_names: BTreeSet<String> = BTreeSet::new();
    for f in &files {
        let name = f.file_name().unwrap().to_string_lossy().to_string();
        file_names.insert(name.clone());
        let ext = f.extension().map(|e| e.to_string_lossy().to_string()).unwrap_or_default();
        *by_ext.entry(ext.clone()).or_default() += 1;
        match anlz_tags(f) {
            Ok((tags, ppth)) => {
                *tagsets.entry(ext.clone()).or_default().entry(tags.join(",")).or_default() += 1;
                for t in tags.iter().collect::<BTreeSet<_>>() {
                    *tag_presence.entry(ext.clone()).or_default().entry(t.clone()).or_default() += 1;
                }
                if ext == "DAT" {
                    match ppth {
                        Some(p) => {
                            let rel = f.parent().unwrap().strip_prefix(usb).unwrap().to_string_lossy().to_string();
                            if anlz_dir_for_path(&p) == rel {
                                hash_ok += 1;
                            } else {
                                hash_bad += 1;
                            }
                        }
                        None => no_ppth += 1,
                    }
                }
            }
            Err(e) => {
                tag_fail += 1;
                println!("anlz tag walk failed: {e:#}");
            }
        }
        match ext.as_str() {
            "DAT" => match reader::anlz::read_anlz(f) {
                Ok(a) => {
                    dat_ok += 1;
                    beats_total += a.beat_grid.beats.len();
                    if a.color_waveform.is_some() {
                        color_detail += 1;
                    }
                }
                Err(e) => {
                    dat_fail += 1;
                    println!("read_anlz failed: {e:#}");
                }
            },
            "2EX" => match reader::anlz::read_pwv6_overview(f) {
                Some(v) if v.len() == 1200 => pwv6_ok += 1,
                _ => pwv6_fail += 1,
            },
            _ => {}
        }
    }
    println!("anlz files={} by_ext={:?} names={:?}", files.len(), by_ext, file_names);
    for (ext, sets) in &tagsets {
        for (set, n) in sets {
            println!("anlz {ext} order x{n}: {set}");
        }
    }
    for (ext, tags) in &tag_presence {
        println!("anlz {ext} presence: {tags:?}");
    }
    println!(
        "anlz read_anlz ok={dat_ok} failed={dat_fail} beats_total={beats_total} with_color_waveform={color_detail}; pwv6 ok={pwv6_ok} bad={pwv6_fail}; tag_walk_failed={tag_fail}"
    );
    println!("anlz path hash vs PPTH: match={hash_ok} mismatch={hash_bad} no_ppth={no_ppth}");
    Ok(())
}

fn onelibrary_tables(usb: &Path) {
    let db = usb.join("PIONEER/rekordbox/exportLibrary.db");
    if !db.exists() {
        println!("onelibrary tables: no exportLibrary.db");
        return;
    }
    let run = || -> Result<()> {
        let conn = rusqlite::Connection::open_with_flags(&db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        conn.execute_batch(&format!("PRAGMA key = '{ONELIBRARY_KEY}';"))?;
        let names: Vec<String> = conn
            .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let mut counts = Vec::new();
        for n in &names {
            let c: i64 = conn.query_row(&format!("SELECT count(*) FROM \"{n}\""), [], |r| r.get(0))?;
            counts.push(format!("{n}={c}"));
        }
        println!("onelibrary tables ({}): {}", names.len(), counts.join(" "));
        for n in names.iter().filter(|n| ["property", "information", "setting", "version"].iter().any(|k| n.to_lowercase().contains(k))) {
            let mut stmt = conn.prepare(&format!("SELECT * FROM \"{n}\" LIMIT 5"))?;
            let cols: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
            let ncol = cols.len();
            let rows: Vec<String> = stmt
                .query_map([], |r| {
                    let vals: Vec<String> = (0..ncol)
                        .map(|i| match r.get_ref(i).unwrap() {
                            rusqlite::types::ValueRef::Text(t) => String::from_utf8_lossy(t).to_string(),
                            rusqlite::types::ValueRef::Integer(v) => v.to_string(),
                            rusqlite::types::ValueRef::Real(v) => v.to_string(),
                            rusqlite::types::ValueRef::Null => "NULL".into(),
                            rusqlite::types::ValueRef::Blob(b) => format!("<blob {}>", b.len()),
                        })
                        .collect();
                    Ok(vals.join("|"))
                })?
                .collect::<rusqlite::Result<_>>()?;
            println!("onelibrary {n} cols={cols:?} rows={rows:?}");
        }
        Ok(())
    };
    if let Err(e) = run() {
        println!("onelibrary tables: FAILED {e:#}");
    }
}

fn read_wav(path: &Path) -> Option<(u32, usize, Vec<f32>)> {
    let b = std::fs::read(path).ok()?;
    if &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return None;
    }
    let mut at = 12;
    let (mut sr, mut ch, mut bits) = (0u32, 0usize, 0u16);
    while at + 8 <= b.len() {
        let id = &b[at..at + 4];
        let len = u32le(&b, at + 4) as usize;
        let body = &b[at + 8..(at + 8 + len).min(b.len())];
        if id == b"fmt " {
            ch = u16le(body, 2);
            sr = u32le(body, 4);
            bits = u16le(body, 14) as u16;
        } else if id == b"data" && bits == 16 {
            let samples = body.chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0).collect();
            return Some((sr, ch, samples));
        }
        at += 8 + len + (len & 1);
    }
    None
}

fn make_analysis(path: &Path, duration_secs: f64) -> AnalysisResult {
    let bpm = 124.0;
    let beat_ms = 60_000.0 / bpm;
    let beats = (0..((duration_secs * 1000.0 / beat_ms) as u32))
        .map(|i| Beat { bar_position: (i % 4 + 1) as u8, time_ms: (i as f64 * beat_ms) as u32, tempo: 12400 })
        .collect();
    let mut analysis = AnalysisResult {
        beat_grid: BeatGrid { beats },
        waveform: WaveformPreview { data: [0x48u8; 400] },
        bpm,
        key: "8A".into(),
        energy: Some(6),
        cue_points: vec![],
        color_waveform: None,
    };
    if let Some((sr, ch, samples)) = read_wav(path) {
        let mut meter = Meter::new(sr, ch);
        meter.push(&samples);
        let waves = analyze(&meter.finish());
        if let Some(p) = waves.preview() {
            analysis.waveform = p;
        }
        analysis.color_waveform = Some(waves.color_waveform());
    }
    analysis
}

fn export(music: &Path, usb: &Path, work: &Path, playlist: Option<&str>) -> Result<()> {
    std::fs::create_dir_all(work)?;
    let library = LocalLibrary::open(&work.join("library.db"))?;
    let existing = library.get_all_playlists()?;
    let ids: Vec<i64> = if existing.is_empty() {
        let tracks = scanner::scan_directory(music)?;
        println!("scanned {} tracks", tracks.len());
        for t in &tracks {
            println!("  usb_path={} title={:?} duration={:.1}", t.usb_path, t.title, t.duration_secs);
        }
        let ids = library.add_tracks(&tracks)?;
        for (id, t) in ids.iter().zip(&tracks) {
            let analysis = make_analysis(&t.source_path, t.duration_secs);
            library.set_analysis(*id, &analysis)?;
            let mut row = library.get_track(*id)?.unwrap();
            row.tempo = (analysis.bpm * 100.0) as u32;
            row.key = analysis.key.clone();
            library.update_track(*id, &row)?;
        }
        ids
    } else {
        library.get_all_tracks()?.iter().map(|t| t.id as i64).collect()
    };
    let name = playlist.unwrap_or("HW Check");
    let pid = match library.get_all_playlists()?.into_iter().find(|p| p.name == name) {
        Some(p) => p.id as i64,
        None => library.create_playlist(name)?,
    };
    let members: Vec<i64> = if name == "HW Check" { ids.clone() } else { ids.iter().take(3).copied().collect() };
    library.set_playlist_tracks(pid, &members)?;
    let all: Vec<i64> = library.get_all_playlists()?.iter().map(|p| p.id as i64).collect();
    let target = SyncTarget { volume: usb.to_path_buf(), selection: SyncSelection::Playlists { playlist_ids: all, track_ids: vec![] } };
    let prepared = library.prepare_multi_sync(&[target])?;
    for plan in prepared.plan() {
        match plan {
            Ok(p) => println!(
                "plan: add={} remove={} update={} unchanged={} skipped={} foreign_kept={} bytes_to_add={} bytes_needed={} free={:?} fits={:?}",
                p.add.len(), p.remove.len(), p.update_count, p.unchanged_count, p.skipped_unanalyzed.len(),
                p.foreign_kept_count, p.bytes_to_add, p.bytes_needed, p.free_bytes, p.fits
            ),
            Err(e) => println!("plan: FAILED {e:#}"),
        }
    }
    let t0 = std::time::Instant::now();
    for r in prepared.run(&NoProgress) {
        println!("run: status={:?} report={:?} error={:?} elapsed_ms={} wall_ms={}", r.status, r.report, r.error, r.elapsed_ms, t0.elapsed().as_millis());
    }
    Ok(())
}

fn volumes() -> Result<()> {
    for e in std::fs::read_dir("/Volumes")?.flatten() {
        let p = e.path();
        let out = std::process::Command::new("diskutil").args(["info", "-plist"]).arg(&p).output()?;
        let xml = String::from_utf8_lossy(&out.stdout);
        let key = |k: &str| -> Option<bool> {
            let v = xml.split(&format!("<key>{k}</key>")).nth(1)?.trim_start().to_string();
            if v.starts_with("<true/>") { Some(true) } else if v.starts_with("<false/>") { Some(false) } else { None }
        };
        let s = |k: &str| -> Option<String> {
            let v = xml.split(&format!("<key>{k}</key>")).nth(1)?.trim_start().strip_prefix("<string>")?.to_string();
            Some(v.split("</string>").next()?.to_string())
        };
        let image = s("BusProtocol").as_deref() == Some("Disk Image") || s("VirtualOrPhysical").as_deref() == Some("Virtual");
        let removable = !image && ["Ejectable", "RemovableMediaOrExternalDevice", "RemovableMedia"].iter().any(|k| key(k) == Some(true));
        println!(
            "volume {:?}: app_rule_removable={removable} disk_image={image} bus={:?} fs={:?} ejectable={:?} removable_media={:?} removable_or_external={:?}",
            p, s("BusProtocol"), s("FilesystemType"), key("Ejectable"), key("RemovableMedia"), key("RemovableMediaOrExternalDevice")
        );
    }
    Ok(())
}
