use std::collections::HashSet;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::Serialize;

use super::model::{ImportOptions, ImportProgress, SourceLibrary};
use super::{LibraryIndex, load_analyses};
use crate::LocalLibrary;

#[derive(Debug, Clone, Default, Serialize)]
pub struct StickImportReport {
    pub imported: u32,
    pub already_in_library: u32,
    pub added_to_playlist: u32,
    pub copied_bytes: u64,
    pub not_on_stick: u32,
}

fn folder_name(artist: &str) -> String {
    let cleaned: String = artist
        .chars()
        .map(|c| if c.is_control() || matches!(c, '/' | '\\' | ':') { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() { "Unknown Artist".to_string() } else { trimmed.to_string() }
}

fn free_destination(dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let stem = Path::new(file_name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = Path::new(file_name).extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (2..).map(|n| dir.join(format!("{stem} {n}{ext}"))).find(|p| !p.exists()).expect("unbounded")
}

impl LocalLibrary {
    /// Brings tracks from a stick into the library: the audio is copied under `dest_dir/<artist>/`,
    /// cues and grid come from the stick's ANLZ files, and tracks the library already has (same file
    /// name and size) are only counted. With `playlist_id`, every chosen track that is in the library
    /// afterwards joins that playlist.
    pub fn import_stick_tracks(
        &self,
        source: &SourceLibrary,
        usb_paths: &[String],
        dest_dir: &Path,
        playlist_id: Option<i64>,
        progress: &(dyn Fn(ImportProgress) + Sync),
    ) -> Result<StickImportReport> {
        let wanted: HashSet<&str> = usb_paths.iter().map(String::as_str).collect();
        let index = LibraryIndex::build(self)?;
        let mut report = StickImportReport::default();
        let mut member_ids: Vec<i64> = Vec::new();
        let mut to_import = SourceLibrary {
            kind: source.kind,
            tracks: Vec::new(),
            playlists: Vec::new(),
            implied_remap: None,
            skipped_smart_playlists: 0,
        };
        let mut copied_paths: Vec<PathBuf> = Vec::new();
        let chosen: Vec<_> = source.tracks.iter().filter(|t| wanted.contains(t.track.usb_path.as_str())).collect();
        report.not_on_stick = (wanted.len() - chosen.len()) as u32;
        for src in chosen {
            let on_stick = Path::new(&src.path);
            if let Some(id) = index.find(on_stick, src.track.file_size) {
                report.already_in_library += 1;
                member_ids.push(id);
                continue;
            }
            let file_name = on_stick.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if file_name.is_empty() {
                continue;
            }
            let dir = dest_dir.join(folder_name(&src.track.artist));
            std::fs::create_dir_all(&dir).with_context(|| format!("create {}", dir.display()))?;
            let dest = free_destination(&dir, &file_name);
            let bytes = std::fs::copy(on_stick, &dest).with_context(|| format!("copy {} to {}", on_stick.display(), dest.display()))?;
            report.copied_bytes += bytes;
            let mut track = src.clone();
            track.path = dest.to_string_lossy().into_owned();
            to_import.tracks.push(track);
            copied_paths.push(dest);
        }
        if !to_import.tracks.is_empty() {
            let analyses = load_analyses(&to_import, progress);
            let imported = self.import_rekordbox(&to_import, &analyses, &ImportOptions::default(), progress)?;
            report.imported = imported.tracks_imported;
            let after = LibraryIndex::build(self)?;
            for (path, src) in copied_paths.iter().zip(&to_import.tracks) {
                if let Some(id) = after.find(path, src.track.file_size) {
                    member_ids.push(id);
                }
            }
        }
        if let Some(playlist_id) = playlist_id {
            if let Some(playlist) = self.get_playlist(playlist_id)? {
                let mut ids: Vec<i64> = playlist.track_ids.iter().map(|&id| id as i64).collect();
                let have: HashSet<i64> = ids.iter().copied().collect();
                let fresh: Vec<i64> = member_ids.iter().copied().filter(|id| !have.contains(id)).collect::<HashSet<_>>().into_iter().collect();
                let mut fresh_in_order: Vec<i64> = member_ids.iter().copied().filter(|id| fresh.contains(id)).collect();
                fresh_in_order.dedup();
                report.added_to_playlist = fresh_in_order.len() as u32;
                ids.extend(fresh_in_order);
                self.set_playlist_tracks(playlist_id, &ids)?;
            }
        }
        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rekordbox::model::{SourceKind, SourceTrack};
    use pioneer_usb_writer::models::Track;

    fn stick_track(root: &Path, artist: &str, file: &str, size: usize) -> SourceTrack {
        let dir = root.join("Contents").join(artist);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(file);
        std::fs::write(&path, vec![7u8; size]).unwrap();
        SourceTrack {
            source_id: file.to_string(),
            path: path.to_string_lossy().into_owned(),
            track: Track {
                id: 0,
                source_path: Default::default(),
                usb_path: format!("/Contents/{artist}/{file}"),
                title: file.trim_end_matches(".mp3").to_string(),
                artist: artist.to_string(),
                album: String::new(),
                genre: String::new(),
                label: String::new(),
                remixer: String::new(),
                comment: String::new(),
                year: 0,
                disc_number: 0,
                track_number: 0,
                tempo: 12400,
                key: "8A".into(),
                duration_secs: 300.0,
                sample_rate: 44100,
                bitrate: 320,
                file_size: size as u64,
                artwork: None,
            },
            rating: None,
            color: None,
            cues: Vec::new(),
            anlz_dat: None,
            grid: None,
            artwork: None,
        }
    }

    #[test]
    fn copies_new_tracks_counts_known_ones_and_fills_the_playlist() {
        let tmp = tempfile::tempdir().unwrap();
        let stick = tmp.path().join("STICK");
        let music = tmp.path().join("Music");
        std::fs::create_dir_all(&music).unwrap();
        let lib = LocalLibrary::open_in_memory().unwrap();

        let known = stick_track(&stick, "Bicep", "Glue.mp3", 3000);
        let mut in_library = known.track.clone();
        in_library.source_path = music.join("Bicep - Glue.mp3");
        std::fs::write(&in_library.source_path, vec![1u8; 3000]).unwrap();
        in_library.source_path = music.join("Glue.mp3");
        std::fs::write(&in_library.source_path, vec![1u8; 3000]).unwrap();
        let known_id = lib.add_track(&in_library).unwrap();
        let playlist_id = lib.create_playlist("From the stick").unwrap();

        let fresh = stick_track(&stick, "Overmono", "Sundown.mp3", 4500);
        let source = SourceLibrary {
            kind: SourceKind::Usb,
            tracks: vec![known.clone(), fresh.clone(), stick_track(&stick, "DJ Koze", "Pick Up.mp3", 10)],
            playlists: Vec::new(),
            implied_remap: None,
            skipped_smart_playlists: 0,
        };
        let report = lib
            .import_stick_tracks(
                &source,
                &[known.track.usb_path.clone(), fresh.track.usb_path.clone(), "/Contents/Nobody/Missing.mp3".into()],
                &music,
                Some(playlist_id),
                &|_| {},
            )
            .unwrap();

        assert_eq!((report.imported, report.already_in_library, report.not_on_stick), (1, 1, 1));
        assert_eq!(report.copied_bytes, 4500);
        let copy = music.join("Overmono").join("Sundown.mp3");
        assert_eq!(std::fs::metadata(&copy).unwrap().len(), 4500);
        let tracks = lib.get_all_tracks().unwrap();
        assert_eq!(tracks.len(), 2);
        let imported = tracks.iter().find(|t| t.title == "Sundown").unwrap();
        assert_eq!(imported.source_path, copy, "the library points at the copy, not the stick");
        let playlist = lib.get_playlist(playlist_id).unwrap().unwrap();
        assert_eq!(playlist.track_ids, vec![known_id as u32, imported.id]);
        assert_eq!(report.added_to_playlist, 2);

        let again = lib.import_stick_tracks(&source, &[fresh.track.usb_path.clone()], &music, Some(playlist_id), &|_| {}).unwrap();
        assert_eq!((again.imported, again.already_in_library, again.added_to_playlist), (0, 1, 0));
        assert_eq!(lib.get_all_tracks().unwrap().len(), 2);
    }
}
