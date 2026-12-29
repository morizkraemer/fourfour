/** Measures of the big player. Its height follows from them, there is nothing to resize. */
export const ROW_A = 116;
const ROW_B = 115;
const ROW_B_EMPTY = 76;

const TOP_BORDER = 1;

export const rowB = (loaded: boolean): number => (loaded ? ROW_B : ROW_B_EMPTY);

export const bigPlayerHeight = (deckBLoaded: boolean): number => TOP_BORDER + ROW_A + rowB(deckBLoaded);

/**
 * Columns of the hot cue block, the same on both decks so that their waves start at one place. Without a hot cue on
 * either deck there is no block, only the slim "+" that sets the first one.
 */
export type CueColumns = 0 | 1 | 2;

export const CUE_ROWS = 4;
export const CUE_SLOTS = 8;

/** The cells a deck shows: its hot cues and, while a pad is free, the "+" that sets the next one. */
export const cueCells = (hotCues: number): number => (hotCues < CUE_SLOTS ? hotCues + 1 : hotCues);

export const cueColumns = (hotCues: number): CueColumns => (hotCues === 0 ? 0 : cueCells(hotCues) <= CUE_ROWS ? 1 : 2);

const EDGE_PX = 8;
const BUTTON_PX = 47;
const CUE_COLUMN_PX = 63;
const CUE_GAP_PX = 5;
export const ADD_PX = 20;

/** What stands left of the waves: CUE over play, then the hot cue block or the slim "+", with the same edge around each. */
export const sideWidth = (columns: CueColumns): number => {
  const buttons = EDGE_PX + BUTTON_PX + EDGE_PX;
  return buttons + (columns === 0 ? ADD_PX : columns * CUE_COLUMN_PX + (columns - 1) * CUE_GAP_PX) + EDGE_PX;
};

/** What the block showed last: its columns, what the cues needed then, and for which tracks. */
export interface ShownColumns {
  columns: CueColumns;
  needed: CueColumns;
  tracks: string;
}

/**
 * The columns to show now. Normally what the cues need. While `hold` (hotswap tries one track after the other, or a
 * track's cues are still being read) a change of track keeps the width it had, so the waves do not jump with every
 * candidate; a hot cue deleted on the tracks that are there gives the room back at once.
 */
export function shownColumns(last: ShownColumns | null, needed: CueColumns, tracks: string, hold: boolean): ShownColumns {
  const deleted = last !== null && last.tracks === tracks && needed < last.needed;
  const kept = hold && last !== null && !deleted ? last.columns : 0;
  return { columns: needed > kept ? needed : kept, needed, tracks };
}

/** The zoom lane's span in wall-clock milliseconds: where it starts and how far it goes (the limits of the lane itself). */
export const ZOOM_DEFAULT_MS = 5000;
export const ZOOM_MIN_MS = 4;
export const ZOOM_MAX_MS = 600_000;
