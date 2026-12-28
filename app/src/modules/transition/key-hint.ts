import { shortcuts } from '../../shortcuts/index.ts';
import { formatBinding } from '../../shortcuts/keybinding.ts';

/** A tooltip with the action's key behind it, as it is bound now: "Play deck A (S)". */
export function withKey(text: string, actionId: string): string {
  const binding = shortcuts.bindingOf(actionId);
  return binding ? `${text} (${formatBinding(binding)})` : text;
}
