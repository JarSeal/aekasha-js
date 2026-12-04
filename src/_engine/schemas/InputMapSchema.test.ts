import type z from 'zod';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { ActionBinding } from '../kernel/input/ActionTypes';
import type { InputGroupDef } from '../kernel/input/InputSharedTypes';
import type { InputGroupSchema } from './InputMapSchema';
import { ActionBindingSchema, getActionBindingType, InputMapAssetSchema } from './InputMapSchema';

const valid = {
  id: 'walk',
  name: 'Walking',
  groups: [{ id: 'move', title: 'Moving' }],
  actions: {
    move: { type: 'AXIS_2D', name: 'Move', groupId: 'move' },
    jump: { type: 'BUTTON', name: 'Jump' },
    zoom: { type: 'AXIS_1D', name: 'Zoom', listed: false },
    look: { type: 'DELTA_2D', name: 'Look' },
  },
  bindings: {
    move: [
      { device: 'KEYBOARD', up: ['w'], down: ['s'], left: ['a'], right: ['d'] },
      { device: 'GAMEPAD', stick: 'LEFT', deadzone: 0.2 },
    ],
    jump: [
      { device: 'KEYBOARD', keys: [' ', { key: 'j', shift: true }] },
      { device: 'GAMEPAD', button: 'SOUTH' },
      { device: 'MOUSE', button: 'LEFT' },
      { device: 'TOUCH', gesture: 'TAP' },
    ],
    zoom: [
      { device: 'KEYBOARD', negative: ['-'], positive: ['+'] },
      { device: 'GAMEPAD', axis: 'RIGHT_Y', invert: true },
    ],
    look: [
      { device: 'MOUSE', delta: 'MOVE', scale: 0.5 },
      { device: 'TOUCH', gesture: 'DRAG' },
    ],
  },
};

/** The issues' paths and messages of a value, or [] when it's valid */
const issues = (value: unknown) => {
  const result = InputMapAssetSchema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

describe('InputMapAssetSchema (p771 D1)', () => {
  it('takes every binding kind on its action type', () => {
    expect(issues(valid)).toEqual([]);
  });

  it('refuses a binding on another action type', () => {
    expect(
      issues({ ...valid, bindings: { jump: [{ device: 'GAMEPAD', stick: 'LEFT' }] } })
    ).toEqual(['bindings.jump.0: A AXIS_2D binding on the BUTTON action "jump".']);
    expect(issues({ ...valid, bindings: { look: [{ device: 'KEYBOARD', keys: ['x'] }] } })).toEqual(
      ['bindings.look.0: A BUTTON binding on the DELTA_2D action "look".']
    );
  });

  it("refuses bindings for an action the map doesn't have", () => {
    expect(issues({ ...valid, bindings: { fly: [] } })).toEqual([
      `bindings.fly: "fly" isn't one of the map's actions.`,
    ]);
  });

  it('refuses a group defined twice, a map without actions and an unknown field', () => {
    expect(issues({ ...valid, groups: [...valid.groups, { id: 'move', title: 'Again' }] })).toEqual(
      ['groups.1.id: The group "move" is defined twice.']
    );
    expect(issues({ ...valid, actions: {}, bindings: {} })).toEqual([
      'actions: An input map needs an action.',
    ]);
    // A binding's fields say its kind: a stray one is an error, not a silently dropped key
    expect(
      issues({
        ...valid,
        bindings: { jump: [{ device: 'KEYBOARD', keys: ['x'], axis: 'LEFT_X' }] },
      })
    ).not.toEqual([]);
    expect(
      issues({ ...valid, actions: { jump: { type: 'BUTTON', name: 'Jump', icons: ['<svg/>'] } } })
    ).not.toEqual([]);
  });

  it('requires an action name and a known type', () => {
    expect(issues({ ...valid, actions: { jump: { type: 'BUTTON' } }, bindings: {} })).toEqual([
      'actions.jump.name: Invalid input: expected string, received undefined',
    ]);
    expect(
      issues({ ...valid, actions: { jump: { type: 'PRESS', name: 'Jump' } }, bindings: {} })
    ).not.toEqual([]);
  });

  it('names the action type of each binding kind', () => {
    const typeOf = (binding: unknown) => getActionBindingType(ActionBindingSchema.parse(binding));
    expect(typeOf({ device: 'KEYBOARD', keys: ['x'] })).toBe('BUTTON');
    expect(typeOf({ device: 'MOUSE', button: 'RIGHT' })).toBe('BUTTON');
    expect(typeOf({ device: 'TOUCH', gesture: 'TAP' })).toBe('BUTTON');
    expect(typeOf({ device: 'GAMEPAD', button: 'RIGHT_TRIGGER' })).toBe('BUTTON');
    expect(typeOf({ device: 'KEYBOARD', negative: ['q'], positive: ['e'] })).toBe('AXIS_1D');
    expect(typeOf({ device: 'GAMEPAD', axis: 'LEFT_X' })).toBe('AXIS_1D');
    expect(typeOf({ device: 'KEYBOARD', up: ['w'], down: ['s'], left: ['a'], right: ['d'] })).toBe(
      'AXIS_2D'
    );
    expect(typeOf({ device: 'GAMEPAD', stick: 'DPAD' })).toBe('AXIS_2D');
    expect(typeOf({ device: 'MOUSE', delta: 'WHEEL' })).toBe('DELTA_2D');
    expect(typeOf({ device: 'TOUCH', gesture: 'DRAG' })).toBe('DELTA_2D');
  });

  it("types a binding and a group as the runtime's", () => {
    expectTypeOf<z.infer<typeof ActionBindingSchema>>().toExtend<ActionBinding>();
    expectTypeOf<z.infer<typeof InputGroupSchema>>().toExtend<InputGroupDef>();
  });
});
