import { COUNTDOWN_SECONDS, countdownLabel } from '../lib/stickAsks.ts';

const PREFS_KEY = 'fourfour.sticks.asks';

export interface StickPrefs {
  auto: boolean;
  acknowledged: number[];
  declined: number[];
}

function loadPrefs(): Record<string, StickPrefs> {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export const stickPrefs = $state({ byId: loadPrefs() });

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(stickPrefs.byId));
  } catch {
    return;
  }
}

export function hasStickPrefs(stickId: string): boolean {
  return stickId in stickPrefs.byId;
}

export function autoSyncOn(stickId: string | null | undefined): boolean {
  return !!stickId && (stickPrefs.byId[stickId]?.auto ?? true);
}

export function setAutoSync(stickId: string, auto: boolean) {
  const current = stickPrefs.byId[stickId] ?? { auto, acknowledged: [], declined: [] };
  stickPrefs.byId[stickId] = { ...current, auto };
  savePrefs();
}

export function startPrefs(stickId: string, auto: boolean, acknowledged: number[]) {
  stickPrefs.byId[stickId] = { auto, acknowledged, declined: [] };
  savePrefs();
}

export function acknowledgedIds(stickId: string): number[] {
  return stickPrefs.byId[stickId]?.acknowledged ?? [];
}

export function declinedIds(stickId: string): number[] {
  return stickPrefs.byId[stickId]?.declined ?? [];
}

export function acknowledge(stickId: string, ids: number[]) {
  const current = stickPrefs.byId[stickId];
  if (!current) return;
  stickPrefs.byId[stickId] = {
    ...current,
    acknowledged: [...new Set([...current.acknowledged, ...ids])],
    declined: current.declined.filter((id) => !ids.includes(id)),
  };
  savePrefs();
}

export function unacknowledge(stickId: string, ids: number[]) {
  const current = stickPrefs.byId[stickId];
  if (!current) return;
  stickPrefs.byId[stickId] = { ...current, acknowledged: current.acknowledged.filter((id) => !ids.includes(id)) };
  savePrefs();
}

export function decline(stickId: string, ids: number[]) {
  const current = stickPrefs.byId[stickId];
  if (!current) return;
  stickPrefs.byId[stickId] = { ...current, declined: [...new Set([...current.declined, ...ids])] };
  savePrefs();
}

export interface Held {
  ids: number[];
  names: string[];
  excluded: number[];
}

export const stickHeld = $state({ byPath: {} as Record<string, Held> });

export function setStickHeld(volumePath: string, held: Held) {
  const current = stickHeld.byPath[volumePath];
  if (held.excluded.length === 0) {
    if (current) delete stickHeld.byPath[volumePath];
    return;
  }
  if (current && current.ids.join() === held.ids.join() && current.excluded.join() === held.excluded.join()) return;
  stickHeld.byPath[volumePath] = held;
}

export function excludedPlaylistIds(volumePath: string): number[] {
  return stickHeld.byPath[volumePath]?.excluded ?? [];
}

export const setupAsk = $state({ volumePath: null as string | null, preselected: [] as number[] });

const offered = new Set<string>();

export function requestStickSetup(volumePath: string, preselected: number[] = []) {
  setupAsk.volumePath = volumePath;
  setupAsk.preselected = preselected;
}

export function offerStickSetup(volumePath: string, preselected: number[]) {
  if (offered.has(volumePath)) return;
  offered.add(volumePath);
  if (setupAsk.volumePath === null) requestStickSetup(volumePath, preselected);
}

export function forgetOffered(volumePaths: string[]) {
  for (const path of [...offered]) if (!volumePaths.includes(path)) offered.delete(path);
}

export function closeStickSetup() {
  setupAsk.volumePath = null;
  setupAsk.preselected = [];
}

export interface DirectAdd {
  playlistIds: number[];
  undo: () => Promise<void> | void;
}

export const directAdds = new Map<string, DirectAdd>();

export interface Countdown {
  kind: 'added' | 'big';
  label: string;
  secondsLeft: number;
  tracks: number;
}

export const stickCountdown = $state({ byPath: {} as Record<string, Countdown> });

const timers = new Map<string, ReturnType<typeof setInterval>>();

export function startCountdown(volumePath: string, kind: 'added' | 'big', tracks: number, onFire: () => void) {
  stopCountdown(volumePath);
  stickCountdown.byPath[volumePath] = { kind, label: countdownLabel(kind, tracks), secondsLeft: COUNTDOWN_SECONDS, tracks };
  timers.set(
    volumePath,
    setInterval(() => {
      const entry = stickCountdown.byPath[volumePath];
      if (!entry) return stopCountdown(volumePath);
      entry.secondsLeft -= 1;
      if (entry.secondsLeft > 0) return;
      stopCountdown(volumePath);
      onFire();
    }, 1000)
  );
}

export function stopCountdown(volumePath: string) {
  clearInterval(timers.get(volumePath));
  timers.delete(volumePath);
  delete stickCountdown.byPath[volumePath];
}

export function countdownActive(volumePath: string): boolean {
  return volumePath in stickCountdown.byPath;
}
