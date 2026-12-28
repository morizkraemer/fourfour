/**
 * Tells the ticks a deck's last transport command produced from older ones still on their way. The engine raises a
 * number with every command and writes it into its ticks, so while commands are unanswered only ticks numbered past all
 * of them count.
 */
export function createCommandSequence() {
  let known = 0;
  let unanswered = 0;

  return {
    sent() {
      unanswered += 1;
    },
    answered(seq: number) {
      unanswered -= 1;
      known = Math.max(known, seq);
    },
    failed() {
      unanswered -= 1;
    },
    accepts(seq: number): boolean {
      return seq >= known + unanswered;
    },
    /** Commands of others (a device change stops the deck) raise the number too. */
    seen(seq: number) {
      if (unanswered === 0) known = Math.max(known, seq);
    },
  };
}
