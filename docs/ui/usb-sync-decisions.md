# USB sync — design decisions

Running log of Merlin's calls on the USB sync flow. Concepts: round 1 mockups (A sidebar tree, B right panel, C playlist chips), 2026-10-15.

## Model (decided)
- Only playlists placed on a stick go on it. Plug in = sync, no button, no plan on every run.
- Ask only when it matters: files would be removed, it won't fit, tracks aren't analyzed.
- Never delete files fourfour didn't write.
- Each playlist on a stick either follows the library or stays as it is. The concept is right; the word "Frozen" is not — needs a better term.

## Kept from round 1
- The storage design (capacity bar, eject).
- Sticks as expandable nodes in the left sidebar, with their playlists underneath (A). The duplication with library playlists is acceptable because a stick can hold playlists the app doesn't have.
- The stick docked in the right side panel (B). The side panel is a board you drag onto that changes with what's needed: another app playlist, a stick overview, or one playlist on a stick.
- "Won't fit" as a stop.

## Rejected
- Playlist chips (C): doesn't scale past ~5 sticks and adds nothing the tree + panel can't show.
- The drag tooltip with cost and the Live/Frozen popover as built. Where this lives is open: the playlist header, or a separate modal.
- Large notification cards with dead space.
- A full-width storage header for a little information.

## Round 2 calls (2026-10-15)
- Wording: one switch, "Keep updated". Only playlists that follow the library show a "Synced" mark; the others show nothing (no second label).
- Either side can show anything: library, app playlist, stick, playlist on a stick. Left = browse, right = put. The drop target decides the action.
- Layouts must cover: stick open on the left with the side panel closed (full width — needs its own header design), stick left + panel open, and the other combinations.

## Open
- Header layout: what shows where, when (sidebar row vs panel header vs playlist header), compact.
- Reverse direction: playlists on a stick that aren't in the library (made elsewhere, or by Rekordbox) — show, import, keep.
- Removal threshold, remembering unplugged sticks (needs a stable stick id), backup stick copy vs mirror.

- 2026-10-27 (Merlin): a track dropped on a stick goes into that stick's "All tracks" collection (no playlist picker). Engine impact for the brother: loose tracks on a stick need to be owned/synced like playlist tracks.

## Round 3 built (2026-10-31, branch `b10-sync-ui-r3`, from `ov-1028`)
Built on the recommendations for STATE "Waiting on Merlin" 1-3 (not overruled):
- Panel closed: a sidebar playlist drag shows a "Put on {stick}" strip at the top of the stick view; only the strip takes the drop, the rest of the view does not. Hovered, it reads "Put on {stick} · Keep updated".
- Copying a playlist row from one stick onto another (sidebar row or docked board) puts it on with Keep updated on ("Copy to {stick} · Keep updated").
- Stick view on the left: stick header that adapts to its width (full: one row with size, counts, bar, used and free, status, Sync, Eject; half: free space only; panel: two lines; narrow: one row and a short bar), then the playlists on the stick (Tracks, Size, a quiet "Synced" mark, note) and an "Only on this stick" group for playlists made elsewhere. Clicking a row opens the stick playlist: crumb, name, counts, Keep updated switch with the sync age, or "as of {date}" when off.
- Drop targets name the action in one line: the strip, the docked board, and a small label next to the pointer over a sidebar stick row.
- Kept from ui-sync-flow: the stick header (name, capacity, last sync, Sync, Eject). The rest of that branch is superseded.
- Needs engine: per-playlist Keep updated off (`stick_set_keep_updated`, `kept_as_is` on `get_stick`; until then the switch stays on and is disabled), `last_sync` in `read_usb_state`, importing or copying a stick-only playlist. Plug in = sync is still a Sync button.

## Round 3 built (2026-11-23, branch `stick-ui-r3`, lab card `stick-ui-r3`)
After Merlin's Mac test of build 2148:
- Keep updated is a checkbox on each playlist row of the stick view and in the opened playlist header; the "as of" date sits in the meta line, so the control never moves.
- A stick counts as edited only when its effective contents differ from what was last synced (fingerprint), not after any click; off-then-on no longer says "Changes waiting".
- Sidebar and picker show no dot for an idle stick; the top bar chip is a dot plus the stick name, the status is its tooltip.
- Docked panel: one status line with Sync when something waits; capacity, Eject and details stay in the inspector.
- Menu: "Remove from stick" / "Remove from playlist".
- Tracks drag from the stick view onto All Tracks or a playlist; stick-only tracks are copied into `<library root>/From sticks/<artist>/` with cues and grid from the stick, known tracks are skipped.
- Pinned sticks while unplugged: recommended no for the beta (needs the writer v2 stick id and an offline model).

## Round 3 review (2026-11-23, Merlin on lab card `stick-ui-r3`)
Decided (kept as built): top bar dot plus stick name with the status as tooltip; short menu labels (Remove from stick / Remove from playlist); no pinned sticks for the beta; import copies stick-only audio into `From sticks/`.
Not right yet: the Keep updated column ("should probably be the first column from the left", intuitiveness to be researched first); the docked panel's wrapping column header and awkward layout.

## Round 4 built (2026-11-23, branch `stick-ui-r4`, lab card `stick-ui-r4`)
Research: docs/research/sync-selection-patterns-2026-11-23.md. A left checkbox is what every sync picker uses (Finder, Dropbox, Lightroom, Engine DJ); confusion comes from the box being the only signal, so intent and state are separated.
- Keep updated is the first column of the stick list: a checkbox left of each playlist name, column header "Keep updated". All tracks and stick-only rows have no box.
- State is text at the row end under "Status": "up to date", "waiting to sync", "updating", or "as of Nov 12" when the box is off. Tooltips on the box say what checking and unchecking do. Taking a playlist off stays the row-end x, so unchecking never removes anything.
- The opened playlist header keeps its checkbox and date from round 3.
- Stick list header uses the app's column header style (mono, small caps, 28px), never wraps; the docked panel drops Size below 640px and Status below 330px.

## Round 4 review (2026-11-25, Merlin on lab card `stick-ui-r4`)
Not right yet: "after-list keep is still not the most intuitve"; "keep-updated looks like the header for 2 collumns one is keep with checkmarks and updated for playlist titles". He asked for 3 concepts for "kept up to date" vs "copied once" to pick from.

## Round 5 built (2026-11-25, branch `stick-ui-r5`, lab card `stick-ui-r5`)
Three switchable concepts behind `?exp=stick-keep:a|b|c` (`app/src/lib/stickKeep.ts`); with no flag the round 4 list is unchanged. Wording in all three: "Kept up to date" and "Copied once".
- A, two sections: "Kept up to date" and "Copied once" lists, no checkbox column. A playlist moves by row menu ("Move to Copied once" / "Move to Kept up to date") or by dragging the row onto the other section.
- B, row switch: each row ends in status text plus a labelled "Auto-update" switch; the control has no column header. Below 330px the label and the status drop.
- C, status is the control: the row status ("up to date", "as of Nov 23") is a small button with a sync or lock icon; it opens a two-way choice (Kept up to date - follows your library / Copied once - stays as it is).
- Kept in all three: turning it off never removes anything, the row-end x takes a playlist off, status is short row text, the header never wraps, narrow panels work (260px tested).
- New in all variants and the round 4 list: "waiting to sync" shows only on the playlists the next sync adds tracks to (amber dot), not on every kept row.
- Recommended: A. The two states are the structure of the list, so the headings explain "copied once" (no other app has it), and there is no per-row control or column header to misread. Cost: moving is a right-click or a drag.
- Open until Merlin picks: the two losing variants and the flag are removed then.

## Round 5 review (2026-11-25, Merlin on lab card `stick-ui-r5`)
"not sure about the sections. give the whole thing to a fable desinger again they all seem a bit weird layoutwise". None of A, B, C picked.

## Round 6 built (2026-11-25, branch `stick-ui-r6`, lab card `stick-ui-r6`)
The whole stick layout redone, behind `?exp=stick-layout:1|2` (`app/src/lib/stickKeep.ts`); with no flag the round 4 list is unchanged, and the round 5 concepts still sit behind `?exp=stick-keep:a|b|c`.

Model (recommended, both layouts):
- Everything on a stick follows the library. There is no per-playlist control, column or section for it.
- A row says something only when it is an exception: "waiting to sync" (amber dot), "paused · Nov 23", "made elsewhere". An up to date row shows its name and numbers, nothing else.
- "Copied once" becomes "paused": a rare row menu action (Pause updates / Resume updates), also reached by editing a playlist on the stick. A paused playlist stays on the stick as it was; the opened playlist has a Resume updates button.

Layout, same in both: one flat list (Playlist, Tracks, Size), the note sits right after the name, so no column is ever empty. Playlists first, then playlists made elsewhere, then "Single tracks" (the old "All tracks" row, renamed because it never held all tracks on the stick). Space turns amber under 10% free.
- Layout 1, list plus inspector: the stick page is the flat list; name, space, status, Sync and Eject stay in the inspector. The docked panel is the list with one footer: status, Sync, Eject, space bar.
- Layout 2, split: the stick page has no inspector. Left column (340px): status with Sync and Eject on top, the playlists, the space bar at the bottom. Right: the tracks of the selected playlist, so there is no drill-in and no empty page. The docked panel has the same parts: status on top, list, space at the bottom.
- Recommended: layout 2. The page is filled, status and space sit with the list they describe, and tracks are one click away. Cost: the stick page no longer uses the inspector.
- New: `StickSummary.svelte` (status, Sync, Eject, space) used by the split column and the panel.
- Open until Merlin picks: the losing layout, the round 5 concepts and both flags are removed then.

## Stick asks (2026-11-25, branch `stick-asks`, lab card `stick-asks`)
Merlin: plug in = sync stays, with guards. "the ask about it is very important, so fresh stick gets a setup prompt. and maybe putting new playlist on a stick also asks first?"

Today, before this round (read from code):
- Plug in = sync was never built. Every write is a button press (Sync, Sync now, palette). On plug-in the app only reads the stick and dry-runs a plan to show "N changes waiting".
- (a) Stick fourfour never synced (no `PIONEER/fourfour-manifest.json`): shown as an empty stick. The first drag or menu add writes the manifest at once, with no setup step, and nothing syncs until Sync is pressed.
- (b) Stick made by Rekordbox or another app: same as (a), no manifest. Pressing Sync stops at a confirm that says "N tracks put there by other apps" (files stay, never deleted).
- (c) Known stick: contents come from the library by stick id, a dry run shows the waiting changes, Sync writes them. Removals, won't fit, unanalyzed tracks and other-app tracks stop at the confirm dialog.
- Playlist added to a stick, explicit (drag, "Put on stick"): written to the library list and the manifest at once, no undo, synced on the next press.
- Playlist added implicitly: a folder on a stick carries its whole tree (Rust `selected_playlist_tree` at plan time), so a playlist created or moved into that folder goes on the stick at the next sync with no ask.

Built:
- Fresh stick (no manifest): never syncs or accepts an add on its own. Plug-in opens a setup dialog (space, other-apps note, playlists, "Keep this stick updated automatically" on by default); the stick shows "Not set up" with a Set up button until then. Drops and Sync on it open the same dialog with the dropped playlists preselected. Nothing is written before the confirm; Not now leaves it read-only in fourfour.
- Known stick: with automatic updates on (default), plug-in and every change sync by themselves. Removals, won't fit, unanalyzed and other-app tracks still stop at the confirm, once per distinct plan.
- A playlist that appears in a synced folder is held and asked ("Add 'X' to MK stick?", Add / Not now) and kept out of the sync (`excluded` on the sync selection). A direct add answers itself: it shows "Waiting to sync" with Undo for 5 s, then writes.
- Big syncs (over 50 tracks or 1 GB) show "Syncing N tracks" with Cancel for 5 s first. Idle after a write reads "Safe to eject".
- Stored per stick id in localStorage (`fourfour.sticks.asks`): automatic on/off, playlists already answered. No library schema or USB format change.

## Stick setup redesign (2026-11-25, branch `stick-setup`, lab card `stick-setup`)
Merlin on card `stick-asks`: "i dont like the layout of the setup modal. let fable redesign it for better more intuitive layout and copy". The rest of stick asks stands.

Same job, new layout and copy (`app/src/modules/StickSetupDialog.svelte`, copy in `app/src/lib/stickAsks.ts` `setupOutcome`):
- Split like the round 6 stick page: the stick on the left (Space, On it now, Keep updated automatically), the playlists on the right (search, scrolling list, "N picked"). One footer line says what the main button will do, next to Not now and the one primary button.
- Title "Set up NAME", lead "This stick is new to fourfour. Pick the playlists to put on it."
- Space: bar with the stick's used share and the picked share, "X free of Y", then "Z free after sync". Too much picked: bar and text turn amber, "1.1 GB picked - too much".
- On it now: "4 tracks from other apps" + "They stay. fourfour never deletes music it did not put there." or "No music from other apps".
- Keep updated automatically (switch, on): "Syncs when you plug it in and when its playlists change." Off: "Changes wait until you press Sync."
- Footer, first line: "Nothing picked. The stick starts empty, add playlists any time." (button "Set up stick") / "Copies 14 tracks (630.0 MB) to NAME." (button "Set up and sync") / "Won't fit: 24 tracks need 1.1 GB, 600 MB free. Pick fewer playlists." (button disabled). Second line, always: "Nothing is written until you confirm. Not now leaves the stick untouched."
- A picked folder shows its playlists ticked and dimmed, since they come with it. Search flattens the list. Under 640px wide the columns stack (playlists first) and the footer line sits above the buttons.
- Fixed on the way: the picked size read a field the track store does not have (showed "NaN KB" and never said "won't fit").
- Alternative behind `?exp=stick-setup:b`: the same parts in one 460px column. Recommended: the split (default). Remove the flag when Merlin picks.

## Stick setup trim (2026-11-26, branch `stick-setup-r2`, lab card `stick-setup-r2`)
Merlin on card `stick-setup`: "now its a bit much". The split is gone; the dialog is one 420px column with only what changes the decision:
- Title "Set up NAME". One sentence: "Pick the playlists to put on this stick."
- Other apps' music, only when there is some, as a quiet tail on that sentence: "The 4 tracks already on it stay."
- The playlist checklist. A picked folder still ticks and dims its playlists. Search ("Find a playlist") shows only from 13 rows up.
- One footer line with the space inside it: "Nothing picked. 62.4 GB free." / "Copies 14 tracks (630.0 MB). 62.4 GB free." / amber "Won't fit: 1.1 GB picked, 600 MB free." (main button disabled).
- Two buttons: Not now / Set up stick (nothing picked) or Set up and sync.
- Cut: left column, Space block and bar, "On it now" block, "N picked", section headings, the "Nothing is written until you confirm" line, the "folder" word on folder rows.
- Keep updated automatically left the dialog: always on at setup, changed later with the switch in the stick view.
- The `?exp=stick-setup:b` flag and the stacked variant are removed; this is the only layout.

## Stick setup copy versions (2026-11-26, branch `stick-setup-r3`, lab card `stick-setup`)
Merlin on round 2: "still dont like it. i think its the copy or something. think new user, what is this doing? the concept isnt familiar to rekordbox users. try some differetn versions".
The concept to land: a stick is linked to playlists. Pick once, fourfour copies them, then keeps the stick matching them at every plug-in. Other music on the stick is never touched; nothing is written before the button.
Three copy versions on the round 2 layout, behind `?exp=stick-setup:a|b|c` (no flag = round 2 as it was). Copy lives in `setupCopy` (`app/src/lib/stickAsks.ts`).
- a, link: title "Link playlists to NAME". Lead "Pick playlists once. fourfour copies them to this stick, then keeps it matching those playlists every time you plug it in." Other music "The 4 tracks already on it are never touched." Footer "Copies 14 tracks (630.0 MB) now. 11.2 GB free." Button "Link and copy".
- b, Rekordbox bridge: title "Export to NAME". Lead "Like Export in Rekordbox, but only once. Change these playlists later and the stick updates when you plug it in." Other music "The 4 tracks already on it stay." Footer "Exports 14 tracks (630.0 MB). 11.2 GB free." Button "Export and keep updated".
- c, three steps: title "Set up NAME". 1 "Pick the playlists for this stick." (the list) 2 "fourfour copies them: 14 tracks, 630.0 MB of 11.2 GB free." 3 "Change a playlist later: the stick updates when you plug it in." Other music under step 3 "The 4 tracks already on it stay." Button "Copy to stick".
- All three: other music sits on its own muted line; nothing picked keeps "Set up stick"; too much picked keeps the amber "Won't fit: 1.1 GB picked, 600 MB free." with the version's button disabled.
- Recommended: c. It answers what this is, what the button does and what happens at the next plug-in as three lines in the order they happen, without leaning on Rekordbox words. Remove the flag and the two losers when Merlin picks.

## Stick setup layouts (2026-11-27, branch `stick-setup-r4`, lab card `stick-setup`)
Merlin on round 3: "this is now to dumb down. the ui should explain whats happening not a lot of text".
Three layouts that show the concept instead of saying it, behind `?exp=stick-setup:d|e|f` (a|b|c and no flag unchanged). Markup in `StickSetupDialog.svelte` (`visual` snippet), flag and bar maths in `stickAsks.ts` (`setupLayoutFrom`, `setupBar`).
- Shared: title "Set up stick", buttons Not now / Put on stick (Set up stick when nothing is picked). The only explaining words are the label "Synced at every plug-in" with a green sync glyph. Other apps' music is a quiet locked row ("4 tracks", "stays"). Space is a bar: grey = used, white = what the pick adds ("+14 tracks - 630.0 MB", "11.2 GB free"); too much fills the rest amber, reads "Won't fit - 1.1 GB" and disables the button.
- d, two panes: Library checklist on the left, the stick on the right filling as you tick (group "Synced at every plug-in" with the picked playlists and "+N", group "Already on stick"), bar under the stick.
- e, stick as hero: one column. A stick card on top (name, bar, the two groups; each picked playlist has an x), under it "Add from library" with the playlists not yet on it and a + per row. Picking moves a row up into the card.
- f, switches: one list, one switch per playlist under the stick's name, a sync glyph beside each switch that is on. Two summary rows under it: "2 playlists - synced at every plug-in" and "4 tracks already on stick - stays", then the bar.
- Recommended: d. Left is what you have, right is what the stick will hold, so the outcome is visible before the button. f is the lightest if the split still feels like much. Remove the flag and the losers when Merlin picks.

## Stick setup switches refined (2026-11-27, branch `stick-setup-r5`, lab card `stick-setup`)
Merlin on round 4: "f is best but still not there. the synced at every plug-in is weird wording and the ui is still not right".
What was off in f:
- Four left edges and three right edges (boxed list, inset summary rows, full-width bar), and a "Library / NAME" header pair that promised two columns the rows did not have.
- Track counts floated mid-row next to a green glyph and a white switch: two signals for one state, and the folder icon pushed one name out of line.
- Three stacked summaries said the same thing ("2 playlists - synced at every plug-in", "4 tracks already on stick - stays", the bar), and the button did not say what it does.
Fixed in all three new versions, behind `?exp=stick-setup:g|h|i` (a-f and no flag unchanged; `follow` snippet in `StickSetupDialog.svelte`):
- Flat list like the stick page, one left and one right edge shared by title, rows, bar and button. Columns: name, tracks, switch. Folder, lock and stick icons trail the name so every name starts on the same edge.
- Title "Set up NAME". On rows are bright, off rows grey. "Synced at every plug-in" is gone.
- Other apps' music is the last row: "Already on stick", lock, its count and a dimmed switch that is on and cannot be turned off.
- One bar under it ("+14 tracks - 630.0 MB", "11.2 GB free"; amber "Won't fit - 1.1 GB" and the button disabled). Button "Copy 14 tracks" (Set up stick when nothing is on).
- g, glyph: column heads Playlist / Tracks / On stick, no sync words. A green sync glyph appears after the name of every playlist that is on.
- h, heading: the list is headed "On this stick", with the glyph and "Keeps up to date" on the right. No column heads, no glyph in the rows.
- i, counts: no glyph, no phrase. A row that is on reads "6 tracks", "Already on stick" reads "4 tracks", and a total row "NAME - 18 tracks" sits above the bar ("+630.0 MB").
- Recommended: h. One short phrase a DJ would say tells a Rekordbox user this is not a one-time export; g leaves that to a glyph, i reads as a one-off copy. Remove the flag and the losers when Merlin picks.

## Decided 2026-11-27 (stick UI final, branch `stick-final`)
Merlin's picks: stick page = layout 2 (split), auto-sync with asks, setup dialog = variant h.
- Stick page: split view. Flat playlist list and the status and space summaries on the left, the opened playlist on the right. Playlists pause and resume updates from the row menu or the "Resume updates" button; nothing leaves the stick by pausing.
- Plug-in auto-sync stays, with the asks only for removals, "won't fit" and unanalyzed tracks. Held playlist adds, undo and big-sync cancel stay.
- Setup dialog: title "Set up NAME", list headed "On this stick" with "Keeps up to date" on the right, one switch per playlist, a locked "Already on stick" row, one space bar, button "Copy N tracks" ("Set up stick" with nothing picked).
- Removed with their flags: setup a-g and i, stick-keep a/b/c, stick-layout 1 and the round 4 list (`stick-layout:0`), the Keep updated checkbox list, the Auto-update switch, the status menu, the two-section list. `?exp=` has no stick flags left; earlier sections above are history.
- Not covered now: a stick that will not fit shows its warning but no "Sync now", so the sync plan "won't fit" dialog is not reachable from the stick page.
