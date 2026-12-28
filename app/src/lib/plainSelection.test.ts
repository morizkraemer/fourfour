import { describe, expect, it } from 'vitest';
import { isPlainSelection } from './plainSelection.ts';

const BARE = { shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };
const click = (over = {}) => ({ ...BARE, type: 'click', button: 0, ...over });
const key = (name: string, over = {}) => ({ ...BARE, type: 'keydown', key: name, ...over });
const MODIFIERS = ['shiftKey', 'ctrlKey', 'metaKey', 'altKey'];

describe('isPlainSelection', () => {
  it('takes a left click', () => {
    expect(isPlainSelection(click())).toBe(true);
  });
  it.each(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])('takes %s', (name) => {
    expect(isPlainSelection(key(name))).toBe(true);
  });
  it.each(MODIFIERS)('leaves out a click and an arrow with %s', (modifier) => {
    expect(isPlainSelection(click({ [modifier]: true }))).toBe(false);
    expect(isPlainSelection(key('ArrowDown', { [modifier]: true }))).toBe(false);
  });
  it('leaves out the right button and other keys', () => {
    expect(isPlainSelection(click({ button: 2 }))).toBe(false);
    expect(isPlainSelection({ ...BARE, type: 'contextmenu', button: 2 })).toBe(false);
    expect(isPlainSelection(key('ContextMenu'))).toBe(false);
    expect(isPlainSelection(key('a'))).toBe(false);
  });
});
