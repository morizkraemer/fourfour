import { describe, expect, it } from 'vitest';
import { SCOPE, buildAppActions } from './app-actions.ts';
import { bindingFromEvent } from './keybinding.ts';

const actions = buildAppActions();
const cueActions = actions.filter((a) => a.group === 'Cues');

describe('cue shortcuts', () => {
  it('binds Shift+1 to Shift+8 to hot cues A to H beside the small player', () => {
    for (let slot = 1; slot <= 8; slot++) {
      const action = actions.find((a) => a.id === `cues.hot${slot}`);
      expect(action?.defaultBinding).toBe(`Shift+${slot}`);
      expect(action?.scope).toBe(SCOPE.small);
      expect(action?.label).toContain(`Hot cue ${String.fromCharCode(64 + slot)}`);
    }
  });

  it('binds Alt+Shift+1 to Alt+Shift+8 to deleting them', () => {
    for (let slot = 1; slot <= 8; slot++) {
      expect(actions.find((a) => a.id === `cues.hot${slot}.delete`)?.defaultBinding).toBe(`Alt+Shift+${slot}`);
    }
  });

  it('has CUE on C and a memory cue on M', () => {
    expect(actions.find((a) => a.id === 'cues.cue')?.defaultBinding).toBe('C');
    expect(actions.find((a) => a.id === 'cues.memory.add')?.defaultBinding).toBe('M');
  });

  it('adds a hot cue in the next free pad on N', () => {
    expect(actions.find((a) => a.id === 'cues.hot.add')?.defaultBinding).toBe('N');
  });

  it('in the big player a plain key is the Master deck and Shift the other deck', () => {
    const big = (id: string) => {
      const action = actions.find((a) => a.id === id);
      expect(action?.scope, id).toBe(SCOPE.big);
      return action?.defaultBinding;
    };
    expect(actions.find((a) => a.id === 'playback.toggle')?.defaultBinding).toBe('Space');
    expect(big('deck.other.play')).toBe('Shift+Space');
    expect(big('deck.other.cue')).toBe('Shift+C');
    expect(big('deck.other.memory.add')).toBe('Shift+M');
    expect(big('deck.other.hot.add')).toBe('Shift+N');
    for (let slot = 1; slot <= 8; slot++) {
      expect(big(`deck.master.hot${slot}`)).toBe(String(slot));
      expect(big(`deck.other.hot${slot}`)).toBe(`Shift+${slot}`);
      expect(big(`deck.master.hot${slot}.delete`)).toBe(`Alt+${slot}`);
      expect(big(`deck.other.hot${slot}.delete`)).toBe(`Alt+Shift+${slot}`);
    }
    expect(bindingFromEvent({ key: ' ', code: 'Space', shiftKey: true })).toBe('Shift+Space');
  });

  it('binds nothing to Alt+Space, which launchers take', () => {
    expect(actions.some((a) => a.defaultBinding === 'Alt+Space')).toBe(false);
  });

  it('offers set, jump and delete for every pad in the palette', () => {
    for (let slot = 1; slot <= 8; slot++) {
      const letter = String.fromCharCode(64 + slot);
      for (const [suffix, label] of [
        ['.set', `Set hot cue ${letter} at playhead`],
        ['.jump', `Jump to hot cue ${letter}`],
        ['.delete', `Delete hot cue ${letter}`],
      ]) {
        const action = actions.find((a) => a.id === `cues.hot${slot}${suffix}`);
        expect(action?.label).toBe(label);
        expect(action?.palette).not.toBe(false);
      }
    }
    for (const id of ['cues.hot.add', 'cues.memory.add', 'cues.clearAll']) {
      expect(actions.find((a) => a.id === id)?.palette).not.toBe(false);
    }
  });

  it('offers the player and grid actions in the palette', () => {
    const ids = ['wave.zoomIn', 'wave.zoomOut', 'wave.zoomFit', 'grid.setDownbeat', 'grid.nudgeLeft', 'grid.nudgeRight', 'tempo.masterTempo', 'tempo.keyUp', 'tempo.keyDown', 'library.loadSelected', 'library.revealSelected'];
    for (const id of ids) {
      const action = actions.find((a) => a.id === id);
      expect(action, id).toBeDefined();
      expect(action?.palette).not.toBe(false);
    }
  });

  it('gives no two actions that can be active together the same binding', () => {
    for (const scope of Object.values(SCOPE)) {
      const bindings = actions.filter((a) => !a.scope || a.scope === scope).map((a) => a.defaultBinding).filter((b): b is string => b !== null);
      expect(new Set(bindings).size, scope).toBe(bindings.length);
    }
  });

  it('keeps the plain 1 to 9 keys for favourites beside the small player', () => {
    for (const action of cueActions) expect(action.defaultBinding ?? '').not.toMatch(/^\d$/);
    for (let slot = 1; slot <= 9; slot++) {
      const action = actions.find((a) => a.id === `favorites.toggle${slot}`);
      expect(action?.defaultBinding).toBe(String(slot));
      expect(action?.scope).toBe(SCOPE.small);
    }
  });

  it('matches a Shift+digit key press whatever character the layout types', () => {
    expect(bindingFromEvent({ key: '!', code: 'Digit1', shiftKey: true })).toBe('Shift+1');
    expect(bindingFromEvent({ key: '"', code: 'Digit2', shiftKey: true })).toBe('Shift+2');
    expect(bindingFromEvent({ key: '¡', code: 'Digit1', shiftKey: true, altKey: true })).toBe('Alt+Shift+1');
    // A German keyboard: Shift+3 types a paragraph sign, Shift+7 a slash, Alt+1 on macOS an inverted exclamation mark.
    expect(bindingFromEvent({ key: '§', code: 'Digit3', shiftKey: true })).toBe('Shift+3');
    expect(bindingFromEvent({ key: '/', code: 'Digit7', shiftKey: true })).toBe('Shift+7');
    expect(bindingFromEvent({ key: '¡', code: 'Digit1', altKey: true })).toBe('Alt+1');
  });

  it('is available only with a loaded track', () => {
    for (const action of cueActions) expect(action.when).toBeTypeOf('function');
    for (const action of cueActions) expect(action.when!()).toBe(false);
  });
});
