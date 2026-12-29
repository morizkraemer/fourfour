<!--
  PlayerTempo.svelte - tempo and key of a deck: the BPM field shows the BPM being played (analysed BPM x tempo), the
  KEY field the key being played (analysed key shifted by semitones).

  Without props it is the small strip's row, for the Master deck. With `deck` and `field` it is that one field in the
  big player: dragged up or down (Shift for finer steps), without - and +. A click types the BPM or opens the picker of
  the played key; a right-click opens the popup that edits the stored BPM or key.
-->
<script lang="ts">
  import { keyColor } from '$ds';
  import TempoField from './TempoField.svelte';
  import TextToggle from './TextToggle.svelte';
  import LazyMount from '../lib/LazyMount.svelte';
  import { playedKeyPopup, trackBpmPopup, trackKeyPopup } from '../lib/lazy-views.ts';
  import { closeTrackModes } from '../stores/player.svelte.ts';
  import { masterDeck, type Deck } from '../stores/decks.svelte.ts';
  import { quantize, setQuantize } from '../stores/quantize.svelte.ts';
  import {
    BPM_CLICK_STEP,
    BPM_CLICK_STEP_FINE,
    DRAG_PX_PER_UNIT,
    bpmDiffers,
    bpmDragStep,
    clampShift,
    effectiveShift,
    formatBpm,
    parseBpmEntry,
    parseKeyEntry,
    percentAfterBpmStep,
    percentForBpm,
    percentFromRatio,
    playingBpm,
    shiftForKey,
    shiftedKey,
    type Tier,
  } from '../lib/tempo.ts';

  const MARKED = 'var(--ff-status-warn)';

  let { deck: given = null, field = null }: { deck?: Deck | null; field?: 'bpm' | 'key' | null } = $props();

  let deck = $derived(given ?? masterDeck());
  let track = $derived(deck.state.track);
  let tempo = $derived(deck.state.tempo);
  /** A locked follower plays at the Master's tempo, not at its own. */
  let following = $derived(deck.state.sync === 'locked');
  let percent = $derived(following ? percentFromRatio(deck.state.baseRatio) : tempo.percent);

  let analysedBpm = $derived(Number(track?.bpm));
  let analysedKey = $derived(track?.key ?? '');
  let hasBpm = $derived(Number.isFinite(analysedBpm) && analysedBpm > 0);
  let hasKey = $derived(shiftedKey(analysedKey, 0) !== null);
  let bpmNow = $derived(hasBpm ? playingBpm(analysedBpm, percent) : NaN);
  let bpmMarked = $derived(!following && bpmDiffers(analysedBpm, bpmNow));
  let pitchShift = $derived(effectiveShift(tempo.keyShift, percent, tempo.keyLock));
  let keyNow = $derived(shiftedKey(analysedKey, pitchShift) ?? '');

  function stepBpm(units: number, tier: Tier, fromButton: boolean) {
    if (!hasBpm) return;
    const bpmStep = fromButton ? (tier === 'fine' ? BPM_CLICK_STEP_FINE : BPM_CLICK_STEP) : bpmDragStep(tier);
    deck.setTempoPercent(percentAfterBpmStep(analysedBpm, percent, units, bpmStep));
  }

  function setBpm(typed: string): boolean {
    const bpm = parseBpmEntry(typed);
    if (bpm === null || !hasBpm) return false;
    deck.setTempoPercent(percentForBpm(bpm, analysedBpm));
    return true;
  }

  function stepKey(units: number) {
    if (hasKey) deck.setKeyShift(clampShift(tempo.keyShift + units));
  }

  function setKey(typed: string): boolean {
    const shift = parseKeyEntry(typed, analysedKey, pitchShift);
    if (shift === null) return false;
    deck.setKeyShift(shift - (pitchShift - tempo.keyShift));
    return true;
  }

  let anchor: HTMLElement | undefined = $state();
  let popupOpen = $derived(field === 'bpm' ? deck.state.trackBpmMode : field === 'key' && deck.state.trackKeyMode);

  /** The picker of the played key, open on a click on the key field of the big player. */
  let picking = $state(false);
  let pickerOpen = $derived(picking && field === 'key' && hasKey);

  function pickKey(key: string) {
    const shift = shiftForKey(analysedKey, key, pitchShift);
    if (shift !== null) deck.setKeyShift(clampShift(shift - (pitchShift - tempo.keyShift)));
    picking = false;
  }

  function toggleTrackEdit() {
    const open = !popupOpen;
    picking = false;
    closeTrackModes();
    if (field === 'bpm') deck.state.trackBpmMode = open;
    else deck.state.trackKeyMode = open;
  }

  /** Popups leave clicks on their field to the field: a left click there means typing the played value. */
  function onFieldPress(event: PointerEvent) {
    if (event.button === 0 && popupOpen) closeTrackModes();
  }
</script>

{#if field}
  <span class="ff-ptempo__field" onpointerdowncapture={onFieldPress}>
    {#if field === 'bpm'}
      <TempoField
        fill
        stepper={false}
        fine="shift"
        bind:valueEl={anchor}
        label="BPM"
        text={hasBpm ? formatBpm(bpmNow) : '---.--'}
        pxPerUnit={DRAG_PX_PER_UNIT.bpm}
        color={bpmMarked ? MARKED : undefined}
        disabled={!hasBpm}
        editText={hasBpm ? bpmNow.toFixed(2) : ''}
        hint="Right-click to edit the track BPM"
        onStep={stepBpm}
        onSet={setBpm}
        onReset={() => deck.setTempoPercent(0)}
        onEdit={toggleTrackEdit} />
    {:else}
      <TempoField
        fill
        stepper={false}
        fine="shift"
        bind:valueEl={anchor}
        label="Key"
        text={hasKey ? keyNow : '--'}
        pxPerUnit={DRAG_PX_PER_UNIT.key}
        color={hasKey ? keyColor(keyNow) : undefined}
        disabled={!hasKey}
        editText={hasKey ? keyNow : ''}
        hint="Right-click to edit the track key"
        onStep={stepKey}
        onSet={setKey}
        onReset={() => {
          picking = false;
          deck.setKeyShift(0);
        }}
        onEdit={toggleTrackEdit}
        onPick={() => {
          closeTrackModes();
          picking = !picking;
        }} />
    {/if}
  </span>
  {#if popupOpen}<LazyMount view={field === 'bpm' ? trackBpmPopup : trackKeyPopup} props={{ deck, anchor }} />{/if}
  {#if pickerOpen}
    <LazyMount
      view={playedKeyPopup}
      props={{
        anchor,
        analysedKey,
        keyNow,
        shifted: pitchShift !== 0,
        onPick: pickKey,
        onReset: () => {
          deck.setKeyShift(0);
          picking = false;
        },
        onClose: () => (picking = false),
      }} />
  {/if}
{:else}
<div class="ff-ptempo" class:ff-ptempo--idle={!track} role="group" aria-label="Tempo and key">
    <TextToggle label="MT" tone="red" on={tempo.keyLock} disabled={!track} title="Master Tempo: keep the key when the tempo changes" onToggle={() => deck.setKeyLock(!tempo.keyLock)} />
    <TextToggle label="Q" on={quantize.on} disabled={!track} title="Quantize: hot cues and CUE snap to the beat grid" onToggle={() => setQuantize(!quantize.on)} />
    <TempoField
      label="Key"
      text={hasKey ? keyNow : '—'}
      width="5ch"
      pxPerUnit={DRAG_PX_PER_UNIT.key}
      color={keyColor(keyNow)}
      disabled={!hasKey}
      editText={hasKey ? keyNow : ''}
      onStep={stepKey}
      onSet={setKey}
      onReset={() => deck.setKeyShift(0)} />
    <TempoField
      label="BPM"
      text={formatBpm(bpmNow)}
      width="8ch"
      pxPerUnit={DRAG_PX_PER_UNIT.bpm}
      color={bpmMarked ? MARKED : undefined}
      disabled={!hasBpm}
      editText={hasBpm ? bpmNow.toFixed(2) : ''}
      onStep={stepBpm}
      onSet={setBpm}
      onReset={() => deck.setTempoPercent(0)} />
  </div>
{/if}

<style>
  .ff-ptempo {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .ff-ptempo--idle {
    opacity: 0.45;
    pointer-events: none;
  }
  .ff-ptempo__field {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
  }
</style>
