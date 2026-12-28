<script>
  /*
    The waveform options of the two-deck player on invented tracks: two zoom-only lanes of tracks with different length
    and tempo at one visible span (wheel over a lane zooms both), their 16 px overviews with the box of the lane, an
    empty lane that shows the other deck's beats; and the deck letter on the small player and in a track row.
  */
  import { PlayerCompact, TrackRow, WaveformView, columnVars } from '../../design-system/svelte.js';

  function track(bpm, seconds, firstBeatMs, seed) {
    const beatMs = 60000 / bpm;
    const durationMs = seconds * 1000;
    const beats = [];
    for (let i = 0; firstBeatMs + i * beatMs < durationMs; i++) beats.push({ time_ms: firstBeatMs + i * beatMs, bar_position: (i % 4) + 1 });
    const series = (columns, steady) => {
      const low = new Float32Array(columns);
      const mid = new Float32Array(columns);
      const high = new Float32Array(columns);
      for (let c = 0; c < columns; c++) {
        const beat = ((c / columns) * durationMs - firstBeatMs) / beatMs;
        const phase = steady ? 0.12 : beat - Math.floor(beat);
        const quiet = beat < 0 || Math.floor(beat / 64) % 4 === seed % 4;
        low[c] = quiet ? 0.08 : 0.95 * Math.exp(-phase * 3.2);
        mid[c] = (quiet ? 0.3 : 0.45) * (0.6 + 0.4 * Math.sin(beat * 1.7 + seed)) * Math.exp(-((phase * 2) % 1) * 1.4);
        high[c] = (quiet ? 0.1 : 0.4) * Math.exp(-((phase + (steady ? 0 : 0.5)) % 1) * 7);
      }
      return { low, mid, high };
    };
    return { bpm, durationMs, beats, bands: series(Math.round(seconds * 150), false), bandsOverview: series(1200, true) };
  }

  const A = track(125, 491, 0, 1);
  const B = track(140, 325, 350, 2);
  const CUES_A = [{ position: 0.4025, color: '#a78bfa', label: 'E', key: 'e', padded: true }, { position: 0.19, color: '#38bdf8', label: 'B', key: 'b', padded: true }];
  const CUES_B = [{ position: 0.303, color: '#ec4899', label: 'C', key: 'c', padded: true }];

  const barA = Math.round((0.4 * A.durationMs * A.bpm) / 60000 / 4) * 4;
  const progressA = (barA * 60000) / A.bpm / A.durationMs;
  const progressB = (350 + (56 * 4 * 60000) / B.bpm) / B.durationMs;
  const RATE_B = A.bpm / B.bpm;

  let visibleMs = $state(5000);

  function span(t, progress, rate) {
    const half = (visibleMs * rate) / t.durationMs / 2;
    return { startFrac: progress - half, endFrac: progress + half };
  }

  const COLUMNS = [
    { key: 'index', label: '#', width: 28 },
    { key: 'title', label: 'TITLE', flex: true },
    { key: 'artist', label: 'ARTIST', width: 160 },
    { key: 'bpm', label: 'BPM', width: 52 },
  ];
  const ROWS = [
    { index: '01', title: 'Afterimage (Extended Mix)', artist: 'Mira Sol', bpm: '125.00', deckMark: { label: 'A' } },
    { index: '02', title: 'Tidal Wire', artist: 'Ode & Ash', bpm: '125.00' },
    { index: '03', title: 'Glass Harbor', artist: 'Ode & Ash', bpm: '140.00', deckMark: { label: 'B', target: true } },
  ];
</script>

{#snippet lane(t, progress, rate, cues)}
  <WaveformView mode="expanded" overview={false} bands={t.bands} beats={t.beats} {cues} durationMs={t.durationMs} {progress} {rate} {visibleMs} onVisibleMsChange={(ms) => (visibleMs = ms)} trackKey={t.bpm} />
{/snippet}
{#snippet strip(t, progress, rate, cues)}
  <WaveformView mode="compact" bandsOverview={t.bandsOverview} bands={t.bandsOverview} beats={t.beats} {cues} durationMs={t.durationMs} {progress} timeLabels={false} viewport={span(t, progress, rate)} trackKey={t.bpm} />
{/snippet}

<div class="dwb">
  <div class="dwb__deck" data-live="lanes">
    <div class="dwb__ov">{@render strip(A, progressA, 1, CUES_A)}</div>
    <div class="dwb__zoom">{@render lane(A, progressA, 1, CUES_A)}</div>
    <div class="dwb__zoom">{@render lane(B, progressB, RATE_B, CUES_B)}</div>
    <div class="dwb__ov">{@render strip(B, progressB, RATE_B, CUES_B)}</div>
  </div>
  <div class="dwb__deck">
    <div class="dwb__zoom">{@render lane(A, progressA, 1, CUES_A)}</div>
    <div class="dwb__zoom dwb__zoom--empty">{@render lane({ ...A, bands: null }, progressA, 1, [])}</div>
  </div>
  <div class="dwb__deck">
    <PlayerCompact deckBadge="B" title="Glass Harbor" artist="Ode & Ash" currentTime="1:36" currentTimeMs=".3" totalTime="5:25" bpm="125.00" key="9A" progress={progressB} cues={CUES_B} bands={B.bandsOverview} bandsOverview={B.bandsOverview} beats={B.beats} durationMs={B.durationMs} trackKey="small" />
  </div>
  <div class="dwb__deck" style={columnVars(COLUMNS)}>
    {#each ROWS as track (track.index)}<TrackRow {track} columns={COLUMNS} state={track.deckMark?.target ? 'selected' : 'rest'} />{/each}
  </div>
</div>

<style>
  .dwb { display: flex; flex-direction: column; gap: var(--ff-space-8); width: 960px; padding: var(--ff-space-8); background: var(--ff-bg); font-family: var(--ff-font); }
  .dwb__deck { display: flex; flex-direction: column; gap: 1px; border: 1px solid var(--ff-border); }
  .dwb__ov { height: 16px; }
  .dwb__zoom { height: 77px; }
  .dwb__zoom--empty { height: 52px; }
</style>
