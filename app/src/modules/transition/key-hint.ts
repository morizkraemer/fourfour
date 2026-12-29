import { shortcuts } from '../../shortcuts/index.ts';
import { formatBinding } from '../../shortcuts/keybinding.ts';
import { mixer, type DeckId } from '../../stores/decks.svelte.ts';

/** A tooltip with the keys of its actions behind it, as they are bound now: "Play deck A (S, Space)". */
export function withKey(text: string, ...actionIds: string[]): string {
  const keys = actionIds.map((id) => shortcuts.bindingOf(id)).filter((binding) => binding !== null);
  return keys.length ? `${text} (${keys.map((binding) => formatBinding(binding)).join(', ')})` : text;
}

/** The action whose key reaches this deck: the Master's, or its partner with Shift for the other deck. */
export const deckAction = (deck: DeckId, master: string, other: string): string => (mixer.master === deck ? master : other);
