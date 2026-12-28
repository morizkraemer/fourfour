/** The keys that move the track list's cursor. */
const CURSOR_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End']);

type SelectionEvent = Pick<MouseEvent, 'type' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'> & { button?: number; key?: string };

/** True when `event` picks one row and nothing else: a left click or a cursor key, without modifiers. */
export function isPlainSelection(event: SelectionEvent): boolean {
  if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
  return event.type === 'keydown' ? CURSOR_KEYS.has(event.key ?? '') : event.type === 'click' && event.button === 0;
}
