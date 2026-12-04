import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initEnvironment } from '../config/Config';
import { lwarn } from '../../utils/Logger';
import { createActionMap } from './Actions';
import type { ActionBinding, ActionBindingOf } from './ActionTypes';
import {
  applyBindingOverrides,
  getBindingOverrides,
  type BindingOverrides,
} from './BindingOverrides';

// The devices' DOM: the maps' key source listens on window
vi.hoisted(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', { getElementById: () => null, documentElement: new EventTarget() });
  vi.stubGlobal('navigator', { getGamepads: () => [] });
});

vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));

type ButtonBinding = ActionBindingOf<'BUTTON'>;

const SPACE: ButtonBinding = { device: 'KEYBOARD', keys: [' '] };
const PAD_SOUTH: ButtonBinding = { device: 'GAMEPAD', button: 'SOUTH' };
const WASD: ActionBinding = {
  device: 'KEYBOARD',
  up: ['w'],
  down: ['s'],
  left: ['a'],
  right: ['d'],
};

/** The map a scene's load makes from its JSON, with its defaults */
const makeMap = (jump: readonly ButtonBinding[] = [SPACE, PAD_SOUTH]) =>
  createActionMap({
    id: 'player',
    listed: false,
    actions: {
      move: { type: 'AXIS_2D', name: 'Move' },
      jump: { type: 'BUTTON', name: 'Jump' },
      use: { type: 'BUTTON', name: 'Use' },
    },
    bindings: { move: [WASD], jump },
  });

beforeAll(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
});
afterAll(() => initEnvironment({ search: '', env: {} }));
beforeEach(() => vi.mocked(lwarn).mockClear());

describe('binding overrides (p771 D6)', () => {
  it('keeps each action’s bindings at creation as its defaults', () => {
    const map = makeMap();
    map.setBindings('jump', [{ device: 'KEYBOARD', keys: ['f'] }]);
    expect(map.getDefaultBindings('jump')).toEqual([SPACE, PAD_SOUTH]);
    // An action given no bindings has none
    expect(map.getDefaultBindings('use')).toEqual([]);
    map.delete();
  });

  it('lists the rebound actions, each with its whole list', () => {
    const map = makeMap();
    expect(getBindingOverrides(map)).toEqual({});
    const jump: ButtonBinding[] = [{ device: 'KEYBOARD', keys: ['f'] }, PAD_SOUTH];
    map.setBindings('jump', jump);
    map.setBindings('use', [{ device: 'KEYBOARD', keys: ['e'] }]);
    const overrides = getBindingOverrides(map);
    expect(overrides).toEqual({ jump, use: [{ device: 'KEYBOARD', keys: ['e'] }] });
    // A copy, JSON as it is
    expect(overrides.jump).not.toBe(jump);
    expect(JSON.parse(JSON.stringify(overrides))).toEqual(overrides);
    // The same data in other objects, another key order or an undefined field: no override
    map.setBindings('jump', [
      { keys: [' '], device: 'KEYBOARD', ignoreModifiers: undefined },
      { button: 'SOUTH', device: 'GAMEPAD' },
    ]);
    map.setBindings('use', []);
    expect(getBindingOverrides(map)).toEqual({});
    map.delete();
  });

  it('applies them over the defaults, putting every other action’s back', () => {
    const map = makeMap();
    map.setBindings('move', []);
    const setBindings = vi.spyOn(map, 'setBindings');
    applyBindingOverrides(map, { jump: [{ device: 'KEYBOARD', keys: ['f'] }] });
    expect(map.getBindings('jump')).toEqual([{ device: 'KEYBOARD', keys: ['f'] }]);
    expect(map.getBindings('move')).toEqual([WASD]);
    // Only the actions that changed are set
    expect(setBindings.mock.calls.map(([actionId]) => actionId)).toEqual(['move', 'jump']);
    setBindings.mockClear();
    applyBindingOverrides(map, getBindingOverrides(map));
    expect(setBindings).not.toHaveBeenCalled();
    // None: the defaults
    applyBindingOverrides(map, null);
    expect(getBindingOverrides(map)).toEqual({});
    map.delete();
  });

  it('lets a new default reach a player who didn’t rebind that action', () => {
    const before = makeMap();
    before.setBindings('use', [{ device: 'KEYBOARD', keys: ['e'] }]);
    const saved = JSON.stringify(getBindingOverrides(before));
    before.delete();
    // The app's update moved jump to the gamepad's EAST: the saved overrides don't name it
    const after = makeMap([SPACE, { device: 'GAMEPAD', button: 'EAST' }]);
    applyBindingOverrides(after, JSON.parse(saved) as BindingOverrides);
    expect(after.getBindings('jump')).toEqual([SPACE, { device: 'GAMEPAD', button: 'EAST' }]);
    expect(after.getBindings('use')).toEqual([{ device: 'KEYBOARD', keys: ['e'] }]);
    after.delete();
  });

  it('skips what storage got wrong, warning in the debug environment', () => {
    const map = makeMap();
    applyBindingOverrides(map, {
      fly: [SPACE],
      jump: 'f',
      use: [{ device: 'KEYBOARD', keys: ['e'] }],
    } as unknown as BindingOverrides);
    expect(vi.mocked(lwarn).mock.calls.map(([text]) => text)).toEqual([
      'applyBindingOverrides: the action map "player" has no action "fly" (skipped).',
      'applyBindingOverrides: the bindings of "jump" (the action map "player") aren\'t a list (its defaults kept).',
    ]);
    expect(map.getBindings('jump')).toEqual([SPACE, PAD_SOUTH]);
    expect(map.getBindings('use')).toEqual([{ device: 'KEYBOARD', keys: ['e'] }]);
    vi.mocked(lwarn).mockClear();
    applyBindingOverrides(map, [] as unknown as BindingOverrides);
    expect(lwarn).toHaveBeenCalledWith(
      'applyBindingOverrides: the overrides of the action map "player" aren\'t an object.'
    );
    expect(getBindingOverrides(map)).toEqual({});
    map.delete();
  });

  it('types the overrides by the map’s actions', () => {
    const check = (map: ReturnType<typeof makeMap>) => {
      applyBindingOverrides(map, { jump: [SPACE] });
      // @ts-expect-error: a key binding on the AXIS_2D action
      applyBindingOverrides(map, { move: [SPACE] });
      // @ts-expect-error: not one of its actions
      applyBindingOverrides(map, { fly: [SPACE] });
      const overrides: BindingOverrides<typeof map.actions> = getBindingOverrides(map);
      return overrides.move;
    };
    expect(check).toBeTypeOf('function');
  });
});
