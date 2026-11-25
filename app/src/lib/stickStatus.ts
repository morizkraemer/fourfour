export type StickStatusKind = 'idle' | 'syncing' | 'pending' | 'unanalysed' | 'wont-fit' | 'error' | 'setup' | 'ask';
export type StickTone = 'none' | 'busy' | 'waiting' | 'problem';

export interface StickSyncSnapshot {
  stage: 'idle' | 'planning' | 'confirm' | 'writing' | 'done' | 'failed';
  volumePath: string | null;
  progress: { done: number; total: number } | null;
}

export interface StickPending {
  changes: number;
  fits: boolean | null;
  edited?: boolean;
  unanalysed?: number;
}

export interface StickStatus {
  kind: StickStatusKind;
  tone: StickTone;
  label: string;
}

const TONE: Record<StickStatusKind, StickTone> = {
  idle: 'none',
  syncing: 'busy',
  pending: 'waiting',
  unanalysed: 'problem',
  'wont-fit': 'problem',
  error: 'problem',
  setup: 'waiting',
  ask: 'waiting',
};

function status(kind: StickStatusKind, label: string): StickStatus {
  return { kind, tone: TONE[kind], label };
}

export function changesLabel(changes: number): string {
  return `${changes} ${changes === 1 ? 'change' : 'changes'} waiting`;
}

export function planChanges(plan: { add: unknown[]; remove: unknown[]; update_count: number }): number {
  return plan.add.length + plan.remove.length + plan.update_count;
}

export function stickStatus(volumePath: string, sync: StickSyncSnapshot, pending: StickPending | null | undefined): StickStatus {
  if (sync.volumePath === volumePath) {
    if (sync.stage === 'planning') return status('syncing', 'Checking');
    if (sync.stage === 'writing') {
      const { progress } = sync;
      return status('syncing', progress && progress.total > 0 ? `Syncing ${progress.done}/${progress.total}` : 'Syncing');
    }
    if (sync.stage === 'failed') return status('error', 'Sync failed');
  }
  if (pending?.fits === false) return status('wont-fit', 'Too much');
  if (pending?.unanalysed) return status('unanalysed', `${pending.unanalysed} not analyzed`);
  if (pending && pending.changes > 0) return status('pending', changesLabel(pending.changes));
  if (pending?.edited) return status('pending', 'Changes waiting');
  return status('idle', 'In sync');
}

const URGENCY: StickStatusKind[] = ['error', 'wont-fit', 'syncing', 'unanalysed', 'setup', 'ask', 'pending'];

export interface TopbarStick {
  volume: string;
  name: string;
  status: StickStatus;
  progress: string | null;
  others: number;
}

export function syncProgressText(sync: StickSyncSnapshot, volume: string): string | null {
  if (sync.volumePath !== volume || sync.stage !== 'writing' || !sync.progress || sync.progress.total <= 0) return null;
  return `${sync.progress.done}/${sync.progress.total}`;
}

export function stickLabel(volume: string): string {
  return volume.replace(/\\/g, '/').split('/').pop() || volume;
}

export function topbarStick(sticks: { volume: string; status: StickStatus }[], sync?: StickSyncSnapshot): TopbarStick | null {
  const attention = sticks.filter((s) => s.status.kind !== 'idle');
  if (attention.length === 0) return null;
  const first = [...attention].sort((a, b) => URGENCY.indexOf(a.status.kind) - URGENCY.indexOf(b.status.kind))[0];
  return {
    volume: first.volume,
    name: stickLabel(first.volume),
    status: first.status,
    progress: sync ? syncProgressText(sync, first.volume) : null,
    others: attention.length - 1,
  };
}
