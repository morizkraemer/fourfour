/** Measures of the big player. Its height follows from them, there is nothing to resize. */
export const ROW_A = 116;
const ROW_B = 115;
const ROW_B_EMPTY = 76;

const TOP_BORDER = 1;

export const rowB = (loaded: boolean): number => (loaded ? ROW_B : ROW_B_EMPTY);

export const bigPlayerHeight = (deckBLoaded: boolean): number => TOP_BORDER + ROW_A + rowB(deckBLoaded);

/** Columns of the hot cue block, the same on both decks so that their waves start at one place. */
export type CueColumns = 0 | 1 | 2;

export const CUE_ROWS = 4;

export const cueColumns = (hotCues: number): CueColumns => (hotCues === 0 ? 0 : hotCues <= CUE_ROWS ? 1 : 2);

const EDGE_PX = 8;
const BUTTON_PX = 47;
const CUE_COLUMN_PX = 63;
const CUE_GAP_PX = 5;

/** What stands left of the waves: CUE over play, then the hot cue block, with the same edge around each. */
export const sideWidth = (columns: CueColumns): number => {
  const buttons = EDGE_PX + BUTTON_PX + EDGE_PX;
  return columns === 0 ? buttons : buttons + columns * CUE_COLUMN_PX + (columns - 1) * CUE_GAP_PX + EDGE_PX;
};
