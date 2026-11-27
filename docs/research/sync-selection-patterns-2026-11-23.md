# Sync selection patterns - how apps choose what stays on a device

2026-11-23, for the stick view "Keep updated" control (stick UI round 4). Web research, ~30 min.

| App | Pattern | Where the control sits | Label | State and progress |
|---|---|---|---|---|
| Finder / iTunes device sync | checkbox list, then Apply | left of each playlist row, Apply bottom right | "Selected artists, albums, genres, and playlists" | none per row; a top status bar and the storage bar |
| Spotify | one toggle per playlist | playlist header | "Download" | green arrow = done, grey arrow = marked but incomplete |
| Apple Music | per-playlist download | menu and header | "Download" | circle-arrow icon, filled when done; users ask what the arrow means |
| Dropbox selective sync | checkbox tree | Preferences, left of folder | "Selective sync" | none; unchecking deletes local files |
| OneDrive Files On-Demand | context menu plus status icon column | right-click, icon column in Finder | "Always keep on this device" | cloud, check, green pinned, sync arrow; Mac users see two contradicting icons |
| Lightroom Classic | checkbox that turns into a sync icon | left of the collection name | "Sync with Lightroom" | double-arrow icon per collection; global cloud icon with detail on hover |
| Engine DJ Sync Manager | checkbox list plus Sync button | row side, per drive | "Sync" | nothing until sync runs; forum threads full of "playlist missing" because the box was unticked |
| Rekordbox | right-click Export Playlist, or drag onto the device; Sync Manager checklist | context menu, sidebar | "Export Playlist" | no persistent state; re-export is manual, age unknown |
| Plexamp | download icon, stays in sync with the server | playlist or album | "Download" | spinner, then done; no visible "follows" switch |

Serato, Traktor, Kobo and Calibre were not checked (out of time).

Sources: support.apple.com/guide/mac-help/mchlbf6a1fab, community.spotify.com (Green and Grey Arrows), support.apple.com/guide/music-windows/mus131245dbe, help.dropbox.com/sync/selective-sync-overview, support.microsoft.com/onedrive/what-do-the-onedrive-icons-mean, techcommunity.microsoft.com (Files On-Demand status on Mac is confusing), helpx.adobe.com/lightroom-classic (sync with Lightroom mobile), support.enginedj.com (playlists missing after Sync Manager), cdn.rekordbox.com USB export guide, forums.plex.tv (make download a syncing feature).

## What is clear, what confuses
- A left checkbox is the universal "I want this on the device" control (Finder, Dropbox, Lightroom, Engine). Nobody reads it wrong.
- Confusion starts when the checkbox is the only signal: it says intent, not what is true on the device (Finder before Apply, Engine after an unticked box). Apps that are liked show intent and truth separately (Lightroom: checkbox plus icon and a global status).
- Icon-only state is guessed at (Apple Music arrows, OneDrive cloud vs check). Short text per row beats icons.
- The snapshot state ("on the device, frozen as of a date") has no precedent. Finder and Rekordbox always snapshot, Spotify and Plex always follow. We have to spell it out.
- Unchecking must never silently delete (Dropbox does, and it is the top complaint).

## Recommendation for fourfour
Merlin's lean is supported: a checkbox as the first column of each playlist row in the stick view, column header "Keep updated" (Lightroom Classic is the precedent, and all DJ tools use a left box). Two additions from the research:
1. The checkbox means only "follows the library". Taking a playlist off the stick stays a separate action (row end), so unchecking is safe.
2. The state is text at the end of the row, never an icon: "up to date", "updates on next sync", "updating", or "as of Nov 12" when the box is off. Tooltips on the box say what checking and unchecking do.
