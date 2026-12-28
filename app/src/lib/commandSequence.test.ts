import { describe, expect, it } from 'vitest';
import { createCommandSequence } from './commandSequence.ts';

describe('which ticks count', () => {
  it('ignores ticks from before a command, answered or not', () => {
    const sequence = createCommandSequence();
    sequence.sent();
    expect(sequence.accepts(0)).toBe(false);
    expect(sequence.accepts(1)).toBe(true);
    sequence.answered(1);
    expect(sequence.accepts(0)).toBe(false);
    expect(sequence.accepts(1)).toBe(true);
  });

  it('waits for the last of several commands', () => {
    const sequence = createCommandSequence();
    sequence.sent();
    sequence.sent();
    expect(sequence.accepts(1)).toBe(false);
    expect(sequence.accepts(2)).toBe(true);
  });

  it('goes back to the last known number when a command fails', () => {
    const sequence = createCommandSequence();
    sequence.sent();
    sequence.answered(4);
    sequence.sent();
    sequence.failed();
    expect(sequence.accepts(4)).toBe(true);
    expect(sequence.accepts(3)).toBe(false);
  });

  it('learns numbers raised by others, so they do not pass for its own next command', () => {
    const sequence = createCommandSequence();
    sequence.seen(7);
    sequence.sent();
    expect(sequence.accepts(7)).toBe(false);
    expect(sequence.accepts(8)).toBe(true);
  });
});
