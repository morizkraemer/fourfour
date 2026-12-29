/** Measures of the big player. Its height follows from them, there is nothing to resize. */
export const ROW_A = 116;
const ROW_B = 115;
const ROW_B_EMPTY = 76;

const TOP_BORDER = 1;

export const rowB = (loaded: boolean): number => (loaded ? ROW_B : ROW_B_EMPTY);

export const bigPlayerHeight = (deckBLoaded: boolean): number => TOP_BORDER + ROW_A + rowB(deckBLoaded);

export const CUE_ROWS = 4;
export const CUE_SLOTS = 8;

const EDGE_PX = 8;
const BUTTON_PX = 47;
const CUE_COLUMN_PX = 63;
const CUE_GAP_PX = 5;
/** The slim "+" beside a full column of four. */
export const ADD_PX = 20;
/** Two columns of hot cues, or one over that width, where the names fit. */
export const WIDE_BLOCK_PX = 2 * CUE_COLUMN_PX + CUE_GAP_PX;

/**
 * Width of the hot cue block for so many hot cues: nothing without any; one column up to four, with "+" as its next
 * cell and, once the four are set, slim beside it; two columns from the fifth on.
 */
export const cueBlockWidth = (hotCues: number): number => {
  if (hotCues === 0) return 0;
  if (hotCues < CUE_ROWS) return CUE_COLUMN_PX;
  return hotCues === CUE_ROWS ? CUE_COLUMN_PX + CUE_GAP_PX + ADD_PX : WIDE_BLOCK_PX;
};

/** What stands left of the waves: CUE over play, then the hot cue block if there is one, with the same edge around each. */
export const sideWidth = (block: number): number => EDGE_PX + BUTTON_PX + EDGE_PX + (block ? block + EDGE_PX : 0);

/** The numbers right of the waves: one column of cells as wide as a column of hot cues. */
export const STATS_PX = EDGE_PX + CUE_COLUMN_PX + EDGE_PX;

/** What the block showed last: its width, what the cues needed then, and for which tracks. */
export interface ShownBlock {
  width: number;
  needed: number;
  tracks: string;
}

/**
 * The block width to show now, the same on both decks so that their waves start at one place. Normally what the cues
 * need. While `hold` (hotswap tries one track after the other, or a track's cues are still being read) a change of
 * track keeps the width it had, so the waves do not jump with every candidate; a hot cue deleted on the tracks that
 * are there gives the room back at once.
 */
export function shownBlock(last: ShownBlock | null, needed: number, tracks: string, hold: boolean): ShownBlock {
  const deleted = last !== null && last.tracks === tracks && needed < last.needed;
  const kept = hold && last !== null && !deleted ? last.width : 0;
  return { width: Math.max(needed, kept), needed, tracks };
}

/** The zoom lane's span in wall-clock milliseconds: where it starts and how far it goes (the limits of the lane itself). */
export const ZOOM_DEFAULT_MS = 5000;
export const ZOOM_MIN_MS = 4;
export const ZOOM_MAX_MS = 600_000;
