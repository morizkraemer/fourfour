import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVE_DELAY_MS, createPersister } from './persister.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A save that stays on its way until the test ends it. */
function heldSave() {
  const running: Array<{ trackId: number; resolve: () => void; reject: (err: Error) => void }> = [];
  const save = vi.fn((trackId: number, _value: string) => new Promise<void>((resolve, reject) => running.push({ trackId, resolve, reject })));
  return { save, running };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('dropping what is not saved yet', () => {
  it('forgets the waiting edit of that track, for the timer and for a flush', async () => {
    const save = vi.fn(async () => {});
    const persister = createPersister<string>(save, vi.fn());
    persister.schedule(1, 'a');
    expect(persister.isUnsaved(1)).toBe(true);
    persister.drop(1);
    expect(persister.isUnsaved(1)).toBe(false);
    await persister.flush();
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
    expect(save).not.toHaveBeenCalled();
  });

  it('leaves the edit of another track waiting', async () => {
    const save = vi.fn(async () => {});
    const persister = createPersister<string>(save, vi.fn());
    persister.schedule(2, 'b');
    persister.drop(1);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(save.mock.calls).toEqual([[2, 'b']]);
  });

  it('lets a write on its way finish, which a flush waits for, and keeps its failure to itself', async () => {
    const { save, running } = heldSave();
    const onError = vi.fn();
    const persister = createPersister<string>(save, onError);
    persister.schedule(1, 'a');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(persister.isUnsaved(1)).toBe(true);
    persister.drop(1);
    const flushed = vi.fn();
    void persister.flush().then(flushed);
    await settle();
    expect(flushed).not.toHaveBeenCalled();
    running[0].reject(new Error('track is gone'));
    await settle();
    expect(flushed).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(persister.isUnsaved(1)).toBe(false);
  });

  it('never starts a write that was still behind another one', async () => {
    const { save, running } = heldSave();
    const persister = createPersister<string>(save, vi.fn());
    persister.schedule(1, 'a');
    void persister.flush();
    persister.schedule(2, 'b');
    void persister.flush();
    persister.drop(2);
    await settle();
    running[0].resolve();
    await persister.flush();
    expect(save.mock.calls.map(([trackId]) => trackId)).toEqual([1]);
  });

  it('saves an edit made after the drop', async () => {
    const save = vi.fn(async () => {});
    const persister = createPersister<string>(save, vi.fn());
    persister.schedule(1, 'a');
    persister.drop(1);
    persister.schedule(1, 'c');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(save.mock.calls).toEqual([[1, 'c']]);
  });
});
