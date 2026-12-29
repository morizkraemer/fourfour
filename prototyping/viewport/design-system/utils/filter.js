/*
 * The filter knob's scale: -1..1, off around the middle, a cut of the mids to the left, high-pass to the right. The
 * engine (pioneer-test-ui) turns the same value into the same depth or cut-off, so the number shown is the one you hear.
 */
export const FILTER_OFF = 0.03;

const MID_CUT_DB = -24;
const HIGH_PASS = { open: 20, closed: 8000 };

const travel = (amount) => (Math.min(1, amount) - FILTER_OFF) / (1 - FILTER_OFF);

/** -1 where the knob cuts the mids, 1 where it is a high-pass, 0 where it is off. */
export const filterSide = (value) => (Math.abs(value) > FILTER_OFF ? Math.sign(value) : 0);

/** Depth in dB of the mid cut at a knob value; 0 where the mids stay. */
export const midCutDb = (value) => (filterSide(value) < 0 ? MID_CUT_DB * travel(-value) : 0);

/** Cut-off (-3 dB point) in Hz of the high-pass at a knob value, or null where there is none. */
export function filterCutoffHz(value) {
  if (filterSide(value) <= 0) return null;
  const { open, closed } = HIGH_PASS;
  return open * (closed / open) ** travel(value);
}

/** What the knob says about a value: "MID -12 dB", "HP 1.9 kHz" or "Off". */
export function filterLabel(value) {
  const side = filterSide(value);
  if (side === 0) return 'Off';
  if (side < 0) return `MID -${Math.max(1, Math.round(-midCutDb(value)))} dB`;
  const hz = filterCutoffHz(value);
  if (hz >= 995) return `HP ${(hz / 1000).toFixed(1)} kHz`;
  return `HP ${hz >= 100 ? Math.round(hz / 10) * 10 : Math.round(hz)} Hz`;
}

/** One keyboard step from `value`: leaves the off zone at its edge and stops at off when it would cross it. */
export function stepFilter(value, delta) {
  const off = Math.abs(value) <= FILTER_OFF;
  const next = (off ? Math.sign(delta) * FILTER_OFF : value) + delta;
  if (!off && Math.sign(next) !== Math.sign(value)) return 0;
  return snapFilter(next);
}

/** `value` inside -1..1, exactly 0 in the off zone. */
export function snapFilter(value) {
  const clamped = Math.max(-1, Math.min(1, value));
  return Math.abs(clamped) <= FILTER_OFF ? 0 : Math.round(clamped * 1000) / 1000;
}
