/*
 * The filter knob's scale: -1..1, off around the middle, low-pass to the left, high-pass to the right. The engine
 * (pioneer-test-ui) turns the same value into the same cut-off, so the number the knob shows is the one you hear.
 */
export const FILTER_OFF = 0.03;

const LOW_PASS = { open: 20000, closed: 80 };
const HIGH_PASS = { open: 20, closed: 8000 };

/** Cut-off (-3 dB point) in Hz of a knob value, or null where the filter is off. */
export function filterCutoffHz(value) {
  const amount = Math.min(1, Math.abs(value));
  if (!(amount > FILTER_OFF)) return null;
  const t = (amount - FILTER_OFF) / (1 - FILTER_OFF);
  const { open, closed } = value < 0 ? LOW_PASS : HIGH_PASS;
  return open * (closed / open) ** t;
}

/** What the knob says about a value: "LP 420 Hz", "HP 1.9 kHz" or "Off". */
export function filterLabel(value) {
  const hz = filterCutoffHz(value);
  if (hz === null) return 'Off';
  const side = value < 0 ? 'LP' : 'HP';
  if (hz >= 9950) return `${side} ${Math.round(hz / 1000)} kHz`;
  if (hz >= 995) return `${side} ${(hz / 1000).toFixed(1)} kHz`;
  return `${side} ${hz >= 100 ? Math.round(hz / 10) * 10 : Math.round(hz)} Hz`;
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
