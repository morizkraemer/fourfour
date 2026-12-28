/** Row heights of the big player. Its height follows from them, there is nothing to resize. */
export const ROW_A = 116;
const ROW_B = 115;
const ROW_B_EMPTY = 68;

const TOP_BORDER = 1;

export const rowB = (loaded: boolean): number => (loaded ? ROW_B : ROW_B_EMPTY);

export const bigPlayerHeight = (deckBLoaded: boolean): number => TOP_BORDER + ROW_A + rowB(deckBLoaded);
