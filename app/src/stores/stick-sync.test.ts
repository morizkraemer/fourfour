import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsbSyncPlan } from '../services/tauri.svelte.ts';

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

const STICK = '/Volumes/SanDisk 64GB';

function plan(overrides: Partial<UsbSyncPlan> = {}): UsbSyncPlan {
  return {
    volume: 'SanDisk 64GB',
    stick_id: 'abc',
    playlist_count: 1,
    add: [{ track_id: 1, title: 'Hyperion', artist: 'Solomun', size_bytes: 1000 }],
    remove: [],
    update_count: 0,
    unchanged_count: 0,
    skipped_unanalyzed: [],
    foreign_kept_count: 0,
    bytes_to_add: 1000,
    bytes_to_free: 0,
    bytes_needed: 2000,
    free_bytes: 10_000,
    fits: true,
    ...overrides,
  };
}

const doneReport = {
  volume: 'SanDisk 64GB',
  path: STICK,
  status: 'done',
  report: { tracks_added: 1, tracks_updated: 0, tracks_replaced: 0, tracks_removed: 0, tracks_unchanged: 0 },
  error: null,
  skipped_unanalyzed: 0,
  elapsed_ms: 5,
};

let nextPlan: UsbSyncPlan;
let calls: { command: string; args: any }[];

beforeEach(() => {
  nextPlan = plan();
  calls = [];
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command: string, args: any) => {
    calls.push({ command, args });
    switch (command) {
      case 'get_stick':
        return { stick_id: 'abc', track_ids: [7, 8], playlist_ids: [2] };
      case 'plan_usb_sync':
        return nextPlan;
      case 'sync_usb_many':
        return [doneReport];
      case 'get_volume_capacity':
        return { total_bytes: 64e9, free_bytes: 22.8e9 };
      default:
        return undefined;
    }
  });
});

const COLD_IMPORT_TIMEOUT_MS = 60_000;

beforeAll(async () => {
  await import('./sticks.svelte.ts');
  await import('./stick-sync.svelte.ts');
}, COLD_IMPORT_TIMEOUT_MS);

async function fresh(auto = false) {
  vi.resetModules();
  const asks = await import('./stick-asks.svelte.ts');
  asks.startPrefs('abc', auto, []);
  const sticks = await import('./sticks.svelte.ts');
  const sync = await import('./stick-sync.svelte.ts');
  await sticks.loadStick(STICK);
  return { ...sticks, ...sync, asks };
}

describe('sync target', () => {
  it('is exactly the stick All tracks and the playlists put on it', async () => {
    const { stickSyncTarget } = await fresh();
    expect(stickSyncTarget(STICK)).toEqual({
      volume: STICK,
      selection: { kind: 'playlists', playlist_ids: [2], track_ids: [7, 8], kept: [] },
    });
  });

  it("writes a kept playlist from the stick's own list after an edit on the stick", async () => {
    const { stickSyncTarget, setStickPlaylistTracks, stickPlaylistTrackIds, keptAsIsSince } = await fresh();
    invokeMock.mockImplementationOnce(async () => [
      1,
      { stick_id: 'abc', track_ids: [7, 8], playlist_ids: [2], kept_as_is: [{ playlist_id: 2, as_of: '2026-11-22T10:00:00Z', track_ids: [5, 3] }] },
    ]);
    expect(stickPlaylistTrackIds(STICK, 2, [3, 4, 5])).toEqual([3, 4, 5]);
    await setStickPlaylistTracks(STICK, 2, [5, 3]);
    expect(invokeMock).toHaveBeenLastCalledWith('stick_set_playlist_tracks', { path: STICK, playlistId: 2, trackIds: [5, 3] });
    expect(stickPlaylistTrackIds(STICK, 2, [3, 4, 5])).toEqual([5, 3]);
    expect(keptAsIsSince(STICK, 2)).toBe('2026-11-22T10:00:00Z');
    expect(stickSyncTarget(STICK).selection).toEqual({
      kind: 'playlists',
      playlist_ids: [2],
      track_ids: [7, 8],
      kept: [{ playlist_id: 2, track_ids: [5, 3] }],
    });
  });
});

describe('changes waiting', () => {
  it('counts what a dry run would change and clears after the write', async () => {
    const { watchStick, checkStickPending, statusOfStick, syncStick, unwatchSticksExcept, stickPending } = await fresh();
    vi.useFakeTimers();
    watchStick(STICK, 'a');
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(statusOfStick(STICK)).toEqual({ kind: 'pending', tone: 'waiting', label: '1 change waiting' });

    nextPlan = plan({ fits: false });
    await checkStickPending(STICK);
    expect(statusOfStick(STICK).kind).toBe('wont-fit');

    nextPlan = plan({ add: [], unchanged_count: 1 });
    await syncStick(STICK);
    expect(statusOfStick(STICK)).toEqual({ kind: 'idle', tone: 'none', label: 'Safe to eject' });

    unwatchSticksExcept([]);
    expect(stickPending.byPath[STICK]).toBeUndefined();
  });

  it('does not plan again for an unchanged stick', async () => {
    const { watchStick } = await fresh();
    vi.useFakeTimers();
    watchStick(STICK, 'a');
    watchStick(STICK, 'a');
    await vi.runAllTimersAsync();
    watchStick(STICK, 'a');
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(calls.filter((c) => c.command === 'plan_usb_sync')).toHaveLength(1);
  });
});

describe('when to ask', () => {
  it('asks only for removals, won’t fit, unanalysed or foreign tracks', async () => {
    const { planNeedsConfirm } = await fresh();
    const track = { track_id: 3, title: 'x', artist: 'y', size_bytes: 1 };
    expect(planNeedsConfirm(plan())).toBe(false);
    expect(planNeedsConfirm(plan({ remove: [track] }))).toBe(true);
    expect(planNeedsConfirm(plan({ fits: false }))).toBe(true);
    expect(planNeedsConfirm(plan({ skipped_unanalyzed: [track] }))).toBe(true);
    expect(planNeedsConfirm(plan({ foreign_kept_count: 2 }))).toBe(true);
    expect(planNeedsConfirm(plan({ fits: null }))).toBe(false);
  });
});

describe('sync flow', () => {
  it('writes straight away when nothing needs an answer', async () => {
    const { syncStick, stickSync, syncStatusLine } = await fresh();
    await syncStick(STICK);
    const syncCall = calls.find((c) => c.command === 'sync_usb_many');
    expect(syncCall?.args.targets[0].selection).toEqual({ kind: 'playlists', playlist_ids: [2], track_ids: [7, 8], kept: [] });
    expect(stickSync.stage).toBe('done');
    expect(syncStatusLine()).toBe('Synced · 1 added · Safe to eject');
  });

  it('stops at the confirm when files would be removed, then writes on confirm', async () => {
    nextPlan = plan({ remove: [{ track_id: 3, title: 'Drift', artist: 'Bicep', size_bytes: 1 }] });
    const { syncStick, confirmStickSync, stickSync } = await fresh();
    await syncStick(STICK);
    expect(stickSync.stage).toBe('confirm');
    expect(calls.some((c) => c.command === 'sync_usb_many')).toBe(false);
    await confirmStickSync();
    expect(stickSync.stage).toBe('done');
    expect(calls.some((c) => c.command === 'sync_usb_many')).toBe(true);
  });

  it('never writes when it will not fit', async () => {
    nextPlan = plan({ fits: false, free_bytes: 10 });
    const { syncStick, confirmStickSync, stickSync } = await fresh();
    await syncStick(STICK);
    expect(stickSync.stage).toBe('confirm');
    await confirmStickSync();
    expect(stickSync.stage).toBe('confirm');
    expect(calls.some((c) => c.command === 'sync_usb_many')).toBe(false);
  });

  it('cancel leaves the stick untouched', async () => {
    nextPlan = plan({ skipped_unanalyzed: [{ track_id: 9, title: 'Raw', artist: 'A', size_bytes: 1 }] });
    const { syncStick, cancelStickSync, stickSync } = await fresh();
    await syncStick(STICK);
    cancelStickSync();
    expect(stickSync.stage).toBe('idle');
    expect(calls.some((c) => c.command === 'sync_usb_many')).toBe(false);
  });

  it('shows the engine error when the write fails', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_stick') return { stick_id: 'abc', track_ids: [7], playlist_ids: [] };
      if (command === 'plan_usb_sync') return plan();
      if (command === 'sync_usb_many')
        return [{ ...doneReport, status: 'failed', report: null, error: 'Not enough space on SanDisk 64GB' }];
      return undefined;
    });
    const { syncStick, stickSync, syncStatusLine } = await fresh();
    await syncStick(STICK);
    expect(stickSync.stage).toBe('failed');
    expect(syncStatusLine()).toBe('Not enough space on SanDisk 64GB');
  });
});

describe('capacity label', () => {
  it('reads used of total', async () => {
    const { capacityLabel } = await fresh();
    expect(capacityLabel({ total_bytes: 64e9, free_bytes: 22.8e9 })).toBe('41.2 of 64 GB');
    expect(capacityLabel({ total_bytes: 8e9, free_bytes: 1e8 })).toBe('7.9 of 8.0 GB');
    expect(capacityLabel(null)).toBeNull();
  });
});


const bigAdd = Array.from({ length: 51 }, (_, i) => ({ track_id: i + 1, title: `T${i}`, artist: 'A', size_bytes: 1000 }));
const writes = () => calls.filter((c) => c.command === 'sync_usb_many').length;

describe('auto sync', () => {
  async function plugIn(auto: boolean) {
    vi.useFakeTimers();
    const stick = await fresh(auto);
    stick.watchStick(STICK, 'sig');
    await vi.advanceTimersByTimeAsync(800);
    return stick;
  }

  it('writes a small plan by itself on a known stick', async () => {
    await plugIn(true);
    expect(writes()).toBe(1);
    vi.useRealTimers();
  });

  it('leaves the stick alone when automatic updates are off', async () => {
    const { stickPending } = await plugIn(false);
    expect(writes()).toBe(0);
    expect(stickPending.byPath[STICK].changes).toBe(1);
    vi.useRealTimers();
  });

  it('counts down a big plan, then writes; Cancel stops it', async () => {
    nextPlan = plan({ add: bigAdd, bytes_to_add: 51_000 });
    const { asks, statusOfStick, cancelCountdown } = await plugIn(true);
    expect(asks.stickCountdown.byPath[STICK].label).toBe('Syncing 51 tracks');
    expect(statusOfStick(STICK).label).toBe('Syncing 51 tracks');
    expect(writes()).toBe(0);
    cancelCountdown(STICK);
    await vi.advanceTimersByTimeAsync(6000);
    expect(writes()).toBe(0);
    vi.useRealTimers();
  });

  it('writes a big plan after the countdown', async () => {
    nextPlan = plan({ add: [bigAdd[0]], bytes_to_add: 1_500_000_000 });
    await plugIn(true);
    expect(writes()).toBe(0);
    await vi.advanceTimersByTimeAsync(5200);
    expect(writes()).toBe(1);
    vi.useRealTimers();
  });

  it('always asks for removals instead of writing', async () => {
    nextPlan = plan({ remove: [{ track_id: 4, title: 'Old', artist: 'A', size_bytes: 1 }] });
    const { stickSync } = await plugIn(true);
    expect(stickSync.stage).toBe('confirm');
    expect(writes()).toBe(0);
    vi.useRealTimers();
  });

  it('shows a direct add as waiting with an undo until it is written', async () => {
    vi.useFakeTimers();
    const stick = await fresh(true);
    stick.noteDirectAdd(STICK, [2], [{ id: 2, name: 'Late', parent_id: 0, is_folder: false, track_ids: [] }]);
    stick.watchStick(STICK, 'sig');
    await vi.advanceTimersByTimeAsync(800);
    expect(stick.asks.stickCountdown.byPath[STICK].label).toBe('Waiting to sync');
    expect(writes()).toBe(0);
    await stick.undoDirectAdd(STICK);
    expect(calls.some((c) => c.command === 'stick_remove_playlists')).toBe(true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(writes()).toBe(0);
    vi.useRealTimers();
  });

  it('keeps held playlists out of the target until they are added', async () => {
    const stick = await fresh(true);
    stick.asks.setStickHeld(STICK, { ids: [9], names: ['Late'], excluded: [9] });
    expect(stick.stickSyncTarget(STICK).selection).toMatchObject({ excluded: [9] });
    stick.asks.stickPrefs.byId.abc.acknowledged = [];
    await stick.answerHeldAsk(STICK, true);
    expect(stick.asks.acknowledgedIds('abc')).toEqual([9]);
    expect(stick.asks.stickHeld.byPath[STICK]).toBeUndefined();
  });

  it('keeps a declined playlist out of the target right after Not now', async () => {
    const stick = await fresh(true);
    stick.asks.setStickHeld(STICK, { ids: [9], names: ['Late'], excluded: [9] });
    await stick.answerHeldAsk(STICK, false);
    expect(stick.stickSyncTarget(STICK).selection).toMatchObject({ excluded: [9] });
    const planCall = calls.filter((c) => c.command === 'plan_usb_sync').at(-1);
    expect(planCall?.args.target.selection.excluded).toEqual([9]);
  });
});

describe('fresh stick setup', () => {
  async function blankStick() {
    invokeMock.mockImplementation(async (command: string, args: any) => {
      calls.push({ command, args });
      if (command === 'get_stick') return { stick_id: null, track_ids: [], playlist_ids: [], kept_as_is: [] };
      if (command === 'stick_add_playlists')
        return [args.playlistIds.length, { stick_id: 'new', track_ids: [], playlist_ids: args.playlistIds, kept_as_is: [] }];
      if (command === 'plan_usb_sync') return nextPlan;
      if (command === 'sync_usb_many') return [doneReport];
      return undefined;
    });
    vi.resetModules();
    const asks = await import('./stick-asks.svelte.ts');
    const sticks = await import('./sticks.svelte.ts');
    const sync = await import('./stick-sync.svelte.ts');
    await sticks.loadStick(STICK);
    return { asks, ...sticks, ...sync };
  }

  it('never syncs or adds on its own, it asks for setup', async () => {
    const { syncStick, addPlaylistsToStick, asks, statusOfStick } = await blankStick();
    expect(statusOfStick(STICK).kind).toBe('setup');
    await syncStick(STICK);
    expect(asks.setupAsk.volumePath).toBe(STICK);
    asks.closeStickSetup();
    expect(await addPlaylistsToStick(STICK, [3])).toBe(0);
    expect(asks.setupAsk.preselected).toEqual([3]);
    expect(calls.some((c) => c.command === 'stick_add_playlists' || c.command === 'sync_usb_many')).toBe(false);
  });

  it('writes after the user confirms and remembers the choice', async () => {
    const { asks, confirmStickSetup } = await blankStick();
    const playlists = [{ id: 3, name: 'Closing', parent_id: 0, is_folder: false, track_ids: [1] }];
    await confirmStickSetup(STICK, [3], false, playlists);
    expect(calls.some((c) => c.command === 'stick_add_playlists')).toBe(true);
    expect(writes()).toBe(1);
    expect(asks.autoSyncOn('new')).toBe(false);
    expect(asks.acknowledgedIds('new')).toEqual([3]);
  });

  it('cancel leaves the stick untouched', async () => {
    const { asks } = await blankStick();
    asks.requestStickSetup(STICK, [1]);
    asks.closeStickSetup();
    expect(calls.some((c) => c.command === 'stick_add_playlists')).toBe(false);
    expect(writes()).toBe(0);
  });
});
