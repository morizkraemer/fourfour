import { bindingFromEvent, firesWhileTyping, formatBinding, type Binding, type KeyEventLike } from './keybinding.ts';

export interface ShortcutAction {
  id: string;
  label: string;
  group: string;
  defaultBinding: Binding | null;
  run: () => void;
  when?: () => boolean;
  inInput?: boolean;
  palette?: boolean;
  keywords?: string[];
  /**
   * Where the action lives, e.g. only in the big player. Scopes are never active together, so actions of two different
   * scopes may share a binding; an action without a scope is active everywhere and shares with none.
   */
  scope?: string;
}

/** Whether each scope is active right now. */
export type ScopeChecks = Record<string, () => boolean>;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type RebindResult =
  | { ok: true }
  | { ok: false; conflict: ShortcutAction; conflicts: ShortcutAction[]; message: string };

/** Two actions can be active at the same time, so one binding cannot serve both. */
function overlap(a: ShortcutAction, b: ShortcutAction): boolean {
  return !a.scope || !b.scope || a.scope === b.scope;
}

export const SHORTCUT_STORAGE_KEY = 'fourfour.shortcuts.v1';

type Overrides = Record<string, Binding | null>;

function loadOverrides(storage: StorageLike | null, knownIds: Set<string>): Overrides {
  if (!storage) return {};
  try {
    const raw = storage.getItem(SHORTCUT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Overrides = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (knownIds.has(id) && (value === null || typeof value === 'string')) result[id] = value as Binding | null;
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * A saved binding wins over a default that came later: an action still on its default gives the key up when a rebound
 * action it can meet has it.
 */
function yieldDefaults(actions: ShortcutAction[], overrides: Overrides): Overrides {
  const result = { ...overrides };
  for (const [id, binding] of Object.entries(overrides)) {
    const owner = actions.find((a) => a.id === id);
    if (!owner || binding === null) continue;
    for (const other of actions) {
      if (other.id !== id && !(other.id in overrides) && other.defaultBinding === binding && overlap(owner, other)) result[other.id] = null;
    }
  }
  return result;
}

export function createShortcutRegistry(actions: ShortcutAction[], storage: StorageLike | null, scopes: ScopeChecks = {}) {
  const ids = new Set(actions.map((a) => a.id));
  const state = $state({ overrides: yieldDefaults(actions, loadOverrides(storage, ids)) as Overrides });

  const inScope = (action: ShortcutAction) => !action.scope || (scopes[action.scope]?.() ?? false);
  /** The action can run now: its scope is active and its own condition holds. */
  const available = (action: ShortcutAction) => inScope(action) && (!action.when || action.when());

  function persist() {
    try {
      storage?.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(state.overrides));
    } catch {
      /* storage unavailable */
    }
  }

  function bindingOf(id: string): Binding | null {
    if (id in state.overrides) return state.overrides[id];
    return actions.find((a) => a.id === id)?.defaultBinding ?? null;
  }

  /** Every action that has this binding and can be active together with `id`. */
  function conflictsFor(id: string, binding: Binding): ShortcutAction[] {
    const self = actions.find((a) => a.id === id);
    return actions.filter((a) => a.id !== id && (!self || overlap(self, a)) && bindingOf(a.id) === binding);
  }

  function conflictFor(id: string, binding: Binding): ShortcutAction | null {
    return conflictsFor(id, binding)[0] ?? null;
  }

  function setOverride(id: string, binding: Binding | null) {
    const action = actions.find((a) => a.id === id);
    if (!action) return;
    if (binding === action.defaultBinding) delete state.overrides[id];
    else state.overrides[id] = binding;
    persist();
  }

  function rebind(id: string, binding: Binding, options: { replace?: boolean } = {}): RebindResult {
    const conflicts = conflictsFor(id, binding);
    if (conflicts.length && !options.replace) {
      return {
        ok: false,
        conflict: conflicts[0],
        conflicts,
        message: `${formatBinding(binding)} is already used by ${conflicts.map((c) => `“${c.label}”`).join(' and ')}.`,
      };
    }
    for (const conflict of conflicts) setOverride(conflict.id, null);
    setOverride(id, binding);
    return { ok: true };
  }

  function unbind(id: string) {
    setOverride(id, null);
  }

  function reset(id: string) {
    delete state.overrides[id];
    persist();
  }

  function resetAll() {
    for (const id of Object.keys(state.overrides)) delete state.overrides[id];
    persist();
  }

  function isCustom(id: string): boolean {
    return id in state.overrides;
  }

  function hasCustom(): boolean {
    return Object.keys(state.overrides).length > 0;
  }

  function groups(): { group: string; actions: ShortcutAction[] }[] {
    const order: string[] = [];
    const by = new Map<string, ShortcutAction[]>();
    for (const a of actions) {
      if (!by.has(a.group)) {
        by.set(a.group, []);
        order.push(a.group);
      }
      by.get(a.group)!.push(a);
    }
    return order.map((group) => ({ group, actions: by.get(group)! }));
  }

  /** Runs the first action bound to this key event. Returns whether one ran. */
  function dispatch(e: KeyEventLike & { preventDefault(): void }, env: { typing: boolean }): boolean {
    const binding = bindingFromEvent(e);
    if (!binding) return false;
    for (const action of actions) {
      if (bindingOf(action.id) !== binding) continue;
      if (env.typing && !(action.inInput ?? firesWhileTyping(binding))) continue;
      if (!available(action)) continue;
      e.preventDefault();
      if (!e.repeat) action.run();
      return true;
    }
    return false;
  }

  return {
    actions,
    byId: (id: string) => actions.find((a) => a.id === id),
    bindingOf,
    available,
    conflictFor,
    rebind,
    unbind,
    reset,
    resetAll,
    isCustom,
    hasCustom,
    groups,
    dispatch,
  };
}

export type ShortcutRegistry = ReturnType<typeof createShortcutRegistry>;
