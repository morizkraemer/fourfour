export const SAVE_DELAY_MS = 400;

export interface Persister<T> {
  schedule(trackId: number, value: T): void;
  /**
   * Forget what is waiting for this track, unsaved (the track is gone, or its edits are taken back). A write already on
   * its way runs on, wait for it with `flush`; if it fails now, that is not reported.
   */
  drop(trackId: number): void;
  /** Whether an edit of this track is waiting or on its way. */
  isUnsaved(trackId: number): boolean;
  flush(): Promise<void>;
}

interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Saves the latest edited value once the edits pause. Only the newest value of a burst of edits is written,
 * writes never overlap, an edit of another track writes the waiting one first, and `flush` writes what is
 * waiting right away (before another track loads).
 */
export function createPersister<T>(
  save: (trackId: number, value: T) => Promise<void>,
  onError: (error: unknown) => void,
  delayMs = SAVE_DELAY_MS,
  timers: Timers = realTimers,
): Persister<T> {
  type Edit = { trackId: number; value: T; dropped: boolean };
  let waiting: Edit | null = null;
  let timer: unknown = null;
  let writes: Promise<void> = Promise.resolve();
  const writing = new Set<Edit>();

  async function run(edit: Edit) {
    try {
      if (!edit.dropped) await save(edit.trackId, edit.value);
    } catch (err) {
      if (!edit.dropped) onError(err);
    } finally {
      writing.delete(edit);
    }
  }

  const write = () => {
    timer = null;
    const edit = waiting;
    waiting = null;
    if (!edit) return writes;
    writing.add(edit);
    writes = writes.then(() => run(edit));
    return writes;
  };

  return {
    schedule(trackId, value) {
      if (waiting && waiting.trackId !== trackId) {
        if (timer !== null) timers.clear(timer);
        write();
      }
      waiting = { trackId, value, dropped: false };
      if (timer !== null) timers.clear(timer);
      timer = timers.set(write, delayMs);
    },
    drop(trackId) {
      for (const edit of writing) if (edit.trackId === trackId) edit.dropped = true;
      if (waiting?.trackId !== trackId) return;
      if (timer !== null) timers.clear(timer);
      timer = null;
      waiting = null;
    },
    isUnsaved: (trackId) => waiting?.trackId === trackId || [...writing].some((edit) => edit.trackId === trackId),
    flush() {
      if (timer !== null) timers.clear(timer);
      return write();
    },
  };
}
