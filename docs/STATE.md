# fourfour - state

_Updated: 2026-12-01 by orchestrator (Omarchy handoff) on `dev`. Live state only, max ~80 lines. History → docs/journal.md, facts → memory._
_Archived detail: docs/state-archive-2026-10-28.md_

## Direction
Not in Compass. Quiet engineering; never takes Merlin's focus hours.
Roles (2026-11-22): this thread owns the USB writer and sync engine too; Mo (GitHub morizkraemer) does real CDJ/hardware testing only.
Licence (2026-11-22, Merlin + Mo): GPL-3.0-or-later; rbxport (GPL) code may be reused. Not for sale, fully open source.
Analysis: Rust-native (Rust DSP + Beat This! ONNX), permissive model licences only. Key 58% exact vs rekordbox 51% (Beatport test split); BPM on par; 512-track folder 6:44 vs rekordbox 34:19.
USB sync: only chosen playlists go on a stick; plug in = sync; ask only on removals / won't fit / unanalyzed; never delete files fourfour didn't write. Design log: docs/ui/usb-sync-decisions.md.

## Ship target
Public macOS beta: a .dmg that scans a folder, analyzes it in Rust and exports a USB that plays on a CDJ-3000. Done when: the stick flow is reviewed (Q68), writer v2 passes the byte diff and Mo's CDJ-3000 check (Q63), the bundle id is neutral (24), and the app is signed.

## Rulebook
AGENTS.md ## Unattended (autonomy tight). No Tauri windows, audio output or USB writes on dev; those are `[mac]`. The Mac is usually offline (Omarchy is daily); Mac work is batched into Mac sessions. Workers: API credit runs with per-run --budget; shared cap per month across projects. Master push only with Merlin's OK per push.

## Branches and builds
- master 15001c9 (pushed 2026-11-26): + CI cleanup (all 5 jobs green), palette/table leak fix. 14 docs commits unpushed.
- stick-final 04fe27a (unlanded): stick split layout + plug-in auto-sync with asks + setup dialog h. Dev green (vitest 1201, smoke 226); Mac cargo test 946/0; check-dmg ok.
- Mac: build 2303 (stick-final) in /Applications 2026-11-28 on Merlin's go (2242 kept as fourfour.app.prev), bundle id app.ffdj.library. Blog post published 2026-11-22.
- linux-arm64 c29b983 (pushed, off stick-final): arm64 Linux deb CI job (ubuntu-24.04-arm) + Linux title bar in the app top band (Q86). Build 2306 installed on Omarchy (~/.local/opt/fourfour, launcher 'fourfour') 2026-12-02; title bar OK'd by Merlin 2026-12-02.
- Analysis branches (not merged, all off): phrase-r2 4cc1ab9, truth-eval 19f31bf, genre-r1 60cd1f9, h2h-rekordbox d591713, mac-2025-run 2171b43.

## Waiting on Merlin
0. Linux: land linux-arm64 (stick-final + arm64 CI + title bar) with stick-final; arm64 job trigger moves from branch push to master/dispatch on landing - rec: merge both together - branch: linux-arm64 c29b983
1. Stick UI final: needs a USB stick (none with Merlin 2026-12-02); try on Omarchy (build 2306) or Mac (2303), then merge stick-final into master (needs OK) and push (needs OK). Note: a won't-fit stick shows the warning but no "Sync now" in layout 2 - rec: OK for now - branch: stick-final 04fe27a
2. FF-GOLDEN: small Rekordbox export on INTENSO (5 tracks; exports A, A2, B, copied off between each). Gates the writer v2 byte diff - branch: writer-v2 (in master)
3. Mo's CDJ-3000 test of writer v2: steps still to write. rec: I write them, you OK filing them as an issue - branch: master
4. Security review (public repo, report ~/dev/pm/reviews/2026-11-23-security-fourfour.md; no fixes run, ranked):
   a. Corpus manifests with real track paths: untracked + pushed 2026-11-23 per Merlin; still in history. rec: leave history unless the list matters (rewrite = Mo force-push)
   b. AGENTS.md, STATE, journal, state-archive, beta checklist are public (hostnames, notes, budgets). rec: move orchestrator docs to a private repo
   c. Lab card media (33 png/mp4) not checked for personal library content. rec: a worker views and lists any to replace
   d. /Users/merlinkraemer and /home/merlin paths in tests, scripts, docs. rec: neutral paths over time
   e. Draft DMGs may embed build paths. rec: check before publishing any release
6. `.claude/settings.local.json` allows `git push *`, bypassing the push ask. rec: remove that allow line (Merlin edits it)
16. Bar 1 rule (in master): 5 regressions never listened to. rec: listen on the Mac - branch: master
21. Q50 rten 0.27 bump: slower, logits drift. rec: drop - branch: q50-rten27
24. Bundle id final name. rec: pick before public beta - branch: none
39. Beta user docs draft: 20 "(to confirm)" marks. rec: confirm on a Mac - branch: r53-user-docs-v2 56f7625
42. Phrase detection r2: labels 0.555 -> 0.605, boundaries flat (F 0.49). rec: keep off - branch: phrase-r2 4cc1ab9
45. Loudness reference level (off by default). rec: decide later
47. Energy 1-10 (off): vs DEAM Spearman 0.58 (electronic 0.65). rec: keep off until a UI need - branch: truth-eval
50. Playback wakeups (r123) untested on a device. rec: listen on the Mac, then land - branch: r123-idle-cpu 491ffcb
52. Real-app Mac soak (r140) needs the Mac ~1 h on power. rec: one evening - branch: r140-mac-soak 9d53fae
5. Old stash@{0} (waveform tweaks, prototyping only). rec: drop or branch - branch: none

### Needs Merlin at the Mac (batched Mac sessions, listed in ~/dev/pm/mac-needs.md)
Mac (mpb) is online only when Merlin boots macOS (2026-12-02); headless Mac jobs wait in mac-queue. Checklist for the next Mac session, in order:
1. Start the r140 soak first on power (~1 h, runs alongside) (52).
2. If no stick test on Omarchy yet: build 2303, plug a stick in, setup dialog, sync, eject; one won't-fit stick. Pass = OK merge (1).
3. FF-GOLDEN: Rekordbox export of 5 tracks on INTENSO, exports A, A2, B, copy off between each (2).
4. Ears: bar-1 regressions (16), r123 playback (50), playback ear check (docs/architecture/audio-engine-2026-10.md).
5. Beta docs: clear the 20 "(to confirm)" marks (39).

## Queue
### Genre [paused 2026-11-25 per Merlin] - r2: data is the limit; branches genre-r2-data, genre-r2-beatfeat kept
### Stick UI [review] [box] - finalized on stick-final (setup dialog h picked in round 5); build 2303 installed; next: Merlin tries it, then merge
### Q63 Writer v2 [in master, off] - next: FF-GOLDEN byte diff (slice 4), then Mo's CDJ-3000 check, then make it default
### Q8 Cross-platform CI [landed 2026-11-26] - ci.yml green on Linux, macOS, Windows
### Later
- bench_analysis --dump pairs results off by one after a failed file.
- Stick read for Rekordbox-only sticks: plan docs/plans/stick-read-2026-11-22.md.
- Clean old worktrees and cargo caches: 72 worktrees, 98 branches not in master; dev disk 70% (103 GB free).

## Run
status: idle · no queue run. Next only on Merlin's go.
review: https://dev.tail87069a.ts.net:4220 (lab cards)

## Rundown
2026-11-24/29: Mac tests green; CI fixed and on master; WebKit table leak fixed (master, pushed); genre paused. Stick UI finished over 5 setup-dialog rounds (h picked) on stick-final; build 2303 installed on the Mac 2026-11-28. Credits month $413/450.
Next: Merlin tries 2303, merge + push stick-final, FF-GOLDEN export, Mo's CDJ test, worktree cleanup.
