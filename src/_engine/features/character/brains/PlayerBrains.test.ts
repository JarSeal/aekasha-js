import { afterEach, describe, expect, expectTypeOf, it, onTestFinished, vi } from 'vitest';
import { playActionRecording } from '../../../kernel/input/ActionRecording';
import { setInputScope } from '../../../kernel/input/InputState';
import {
  createActionMapFromData,
  getActionMap,
  getActionMaps,
  sampleActions,
} from '../../../kernel/input/Actions';
import type { ActionDefs, ActionFrame, ActionFrameState } from '../../../kernel/input/ActionTypes';
import { clearIntentSubStep, createIntent } from '../CharacterIntent';
import type { CharacterIntent } from '../CharacterTypes';
import type { ActorBrain } from '../ActorTypes';
import {
  createTankBrain,
  createWorldFixedBrain,
  DEFAULT_DIRECTIONAL_BRAIN_BINDINGS,
  DEFAULT_TANK_BRAIN_BINDINGS,
  getPlayerBrainActionMapId,
  type DirectionalBrainMoveActions,
  type PlayerBrainInputMapId,
  type TankBrainMoveActions,
  type WorldFixedBrainTurnParams,
} from './PlayerBrains';

// The brains are driven by a replayed recording of their action map (no bindings, so no device),
// with the controller's part played by clearing the intent's per-step fields after each think.

/** The test character's controller's config values (undefined: no character). */
let controllerValues: Record<string, boolean> | undefined;
vi.mock('../Character', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../Character')>()),
  getCharacterById: () =>
    controllerValues === undefined
      ? undefined
      : { controller: { config: { values: controllerValues } } },
}));

const DT = 1 / 60;
const NORTH = Math.PI / 2;
const EAST = 0;
const NORTH_EAST = Math.PI / 4;
const D = Math.SQRT1_2;

const UP: ActionFrameState = { isDown: true, value: 1, y: 1 };
const RIGHT: ActionFrameState = { isDown: true, value: 1, x: 1 };
const UP_RIGHT: ActionFrameState = { isDown: true, value: 1, x: D, y: D };

let brain: ActorBrain<CharacterIntent> | null = null;
afterEach(() => {
  brain?.dispose?.();
  brain = null;
  controllerValues = undefined;
});

/** Plays `moves` (step → the move action, idle when missing) through a WORLD_FIXED brain for
 * steps 0..lastStep, calling `beforeThink` first (code writing the intent), and returns the
 * intent's faceYaw after each step's think. */
const runBrain = (
  params: WorldFixedBrainTurnParams,
  moves: { [step: number]: ActionFrameState },
  lastStep: number,
  beforeThink?: (intent: CharacterIntent, step: number) => void
) => {
  brain = createWorldFixedBrain({ bindings: {}, ...params }, 'brainTest');
  const map = getActionMap(getPlayerBrainActionMapId('brainTest'))!;
  const frames: ActionFrame[] = Object.keys(moves).map((step) => ({
    step: Number(step),
    actions: { move: moves[Number(step)] },
  }));
  playActionRecording(map, { mapId: map.id, firstStep: 0, lastStep, frames });

  const intent = createIntent();
  const faceYaws: (number | null)[] = [];
  for (let step = 0; step <= lastStep; step++) {
    sampleActions(step);
    beforeThink?.(intent, step);
    brain.think(intent, step, DT);
    faceYaws.push(intent.faceYaw);
    clearIntentSubStep(intent);
  }
  return faceYaws;
};

/** The same move for steps from..to. */
const hold = (move: ActionFrameState, from: number, to: number) => {
  const moves: { [step: number]: ActionFrameState } = {};
  for (let step = from; step <= to; step++) moves[step] = move;
  return moves;
};

describe('sceneId', () => {
  it("scopes the brain's action map to the scene, or to none without it", () => {
    brain = createWorldFixedBrain({ bindings: {}, sceneId: 'brainScene' }, 'brainTest');
    expect(getActionMap(getPlayerBrainActionMapId('brainTest'))?.sceneId).toBe('brainScene');
    brain.dispose?.();
    brain = createWorldFixedBrain({ bindings: {} }, 'brainTest');
    expect(getActionMap(getPlayerBrainActionMapId('brainTest'))?.sceneId).toBeUndefined();
  });
});

describe('turnToLastMoveDirection', () => {
  it('is on by default', () => {
    expect(runBrain({}, hold(UP, 2, 2), 6)).toEqual([null, null, null, NORTH, NORTH, NORTH, NORTH]);
  });

  it('is off with false: no faceYaw', () => {
    expect(runBrain({ turnToLastMoveDirection: false }, hold(UP, 2, 2), 6)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("follows the controller's turnToMoveDirection: none while it's off", () => {
    controllerValues = { turnToMoveDirection: false, turnToLastMoveDirection: true };
    expect(runBrain({}, hold(UP, 2, 2), 6)).toEqual([null, null, null, null, null, null, null]);
    controllerValues = { turnToMoveDirection: true, turnToLastMoveDirection: true };
    expect(runBrain({}, hold(UP, 2, 2), 6)).toEqual([null, null, null, NORTH, NORTH, NORTH, NORTH]);
  });

  it("follows the controller's turnToLastMoveDirection over the param (the checkbox)", () => {
    controllerValues = { turnToMoveDirection: true, turnToLastMoveDirection: false };
    expect(runBrain({}, hold(UP, 2, 2), 6)).toEqual([null, null, null, null, null, null, null]);
    controllerValues = { turnToMoveDirection: true, turnToLastMoveDirection: true };
    expect(runBrain({ turnToLastMoveDirection: false }, hold(UP, 2, 2), 6)).toEqual([
      null,
      null,
      null,
      NORTH,
      NORTH,
      NORTH,
      NORTH,
    ]);
  });

  it("sets the controller's defaults from the params", () => {
    brain = createWorldFixedBrain({ bindings: {} }, 'brainTest');
    expect(brain.configDefaults).toEqual({
      turnToMoveDirection: true,
      turnToLastMoveDirection: true,
    });
    brain.dispose?.();
    brain = createWorldFixedBrain({ bindings: {}, turnToLastMoveDirection: false }, 'brainTest');
    expect(brain.configDefaults?.turnToLastMoveDirection).toBe(false);
  });

  it('turns all the way to a tap: faceYaw is the last move once it stops', () => {
    const faceYaws = runBrain({ turnToLastMoveDirection: true }, hold(UP, 2, 2), 6);
    // While moving the controller turns toward the move; from the release on, the heading stays
    expect(faceYaws).toEqual([null, null, null, NORTH, NORTH, NORTH, NORTH]);
  });

  it('keeps a diagonal let go of a step apart', () => {
    const moves = { ...hold(UP_RIGHT, 2, 10), ...hold(RIGHT, 11, 12) };
    const faceYaws = runBrain({ turnToLastMoveDirection: true }, moves, 15);
    expect(faceYaws[13]).toBeCloseTo(NORTH_EAST);
  });

  it('ends on the single direction held longer than releaseGraceMs', () => {
    // 80 ms: 4 steps at 60 Hz are inside it (66.7 ms), 5 aren't (83.3 ms)
    const inside = { ...hold(UP_RIGHT, 2, 10), ...hold(RIGHT, 11, 14) };
    expect(runBrain({ turnToLastMoveDirection: true }, inside, 16)[15]).toBeCloseTo(NORTH_EAST);
    const outside = { ...hold(UP_RIGHT, 2, 10), ...hold(RIGHT, 11, 15) };
    expect(runBrain({ turnToLastMoveDirection: true }, outside, 17)[16]).toBe(EAST);
  });

  it('ends on the last move with releaseGraceMs 0', () => {
    const moves = { ...hold(UP_RIGHT, 2, 10), ...hold(RIGHT, 11, 11) };
    const faceYaws = runBrain({ turnToLastMoveDirection: true, releaseGraceMs: 0 }, moves, 13);
    expect(faceYaws[12]).toBe(EAST);
  });

  it('gives way to turn input, which cancels the heading', () => {
    const faceYaws = runBrain({ turnToLastMoveDirection: true }, hold(UP, 2, 2), 8, (intent, s) => {
      if (s === 5) intent.turn = 1;
    });
    expect(faceYaws).toEqual([null, null, null, NORTH, NORTH, null, null, null, null]);
  });

  it('leaves a faceYaw written by code alone', () => {
    const faceYaws = runBrain({ turnToLastMoveDirection: true }, hold(UP, 4, 4), 6, (intent, s) => {
      if (s === 1) intent.faceYaw = 1;
    });
    // Neither the move nor its release replaces code's faceYaw
    expect(faceYaws).toEqual([null, 1, 1, 1, 1, 1, 1]);
  });
});

// p771
describe('inputMap', () => {
  /** An input map JSON's map, as the scene load creates it */
  const createDataMap = (actions: ActionDefs) =>
    createActionMapFromData({ id: 'walkMap', actions, sceneId: 'brainScene' });
  const WALK_ACTIONS = {
    move: { type: 'AXIS_2D', name: 'Move' },
    jump: { type: 'BUTTON', name: 'Jump' },
  } as const;
  // No input map is declared in the engine's tests (InputMapDefs is the app's)
  const WALK_MAP = 'walkMap' as never;

  afterEach(() => getActionMap('walkMap')?.delete());

  /** Plays `frames` through the map (when it exists), one think per step, and returns the intents' moves and jumps. */
  const think = (frames: ActionFrame[], lastStep: number) => {
    const map = getActionMap('walkMap');
    if (map) playActionRecording(map, { mapId: map.id, firstStep: 0, lastStep, frames });
    const intent = createIntent();
    const seen: [number, number, boolean][] = [];
    for (let step = 0; step <= lastStep; step++) {
      sampleActions(step);
      brain!.think(intent, step, DT);
      seen.push([intent.moveX, intent.moveZ, intent.jump]);
      clearIntentSubStep(intent);
    }
    return seen;
  };

  it('reads the input map, makes no map of its own and leaves it at its disposal', () => {
    createDataMap(WALK_ACTIONS);
    brain = createWorldFixedBrain({ inputMap: WALK_MAP }, 'brainTest');
    expect(getActionMap(getPlayerBrainActionMapId('brainTest'))).toBeUndefined();
    const frames = [{ step: 1, actions: { move: UP, jump: { isDown: true, pressedCount: 1 } } }];
    expect(think(frames, 2)).toEqual([
      [0, 0, false],
      [0, -1, true],
      [0, 0, false],
    ]);
    brain.dispose?.();
    brain = null;
    expect(getActionMap('walkMap')).toBeDefined();
  });

  it('reads the map the scene’s next load made, and nothing while there is none', () => {
    createDataMap(WALK_ACTIONS);
    brain = createWorldFixedBrain({ inputMap: WALK_MAP }, 'brainTest');
    getActionMap('walkMap')!.delete();
    expect(think([], 0)).toEqual([[0, 0, false]]);
    createDataMap(WALK_ACTIONS);
    expect(think([{ step: 0, actions: { move: RIGHT } }], 0)).toEqual([[1, 0, false]]);
  });

  it('reads an action the map hasn’t as idle (run, crouch)', () => {
    createDataMap(WALK_ACTIONS);
    brain = createWorldFixedBrain({ inputMap: WALK_MAP }, 'brainTest');
    expect(think([], 0)).toEqual([[0, 0, false]]);
  });

  it('throws for a map that isn’t created, a movement action missing or a wrong type', () => {
    const count = getActionMaps().length;
    expect(() => createWorldFixedBrain({ inputMap: WALK_MAP }, 'brainTest')).toThrow(
      'The WORLD_FIXED brain\'s input map "walkMap" isn\'t created'
    );
    createDataMap(WALK_ACTIONS);
    expect(() => createTankBrain({ inputMap: WALK_MAP }, 'brainTest')).toThrow(
      'has no "turn" action (AXIS_1D)'
    );
    createDataMap({ move: { type: 'AXIS_2D' }, run: { type: 'AXIS_1D' } });
    expect(() => createWorldFixedBrain({ inputMap: WALK_MAP }, 'brainTest')).toThrow(
      '"run" is AXIS_1D, where the brain reads BUTTON'
    );
    expect(getActionMaps()).toHaveLength(count + 1);
  });

  it('reads the engine’s default bindings for `bindings: "default"`', () => {
    // Real bindings: no device listeners in Node
    setInputScope('NONE');
    onTestFinished(() => setInputScope('WINDOW'));
    brain = createTankBrain({ bindings: 'default' }, 'brainTest');
    const tankMap = getActionMap(getPlayerBrainActionMapId('brainTest'))!;
    expect(tankMap.getBindings('turn')).toEqual(DEFAULT_TANK_BRAIN_BINDINGS.turn);
    expect(tankMap.getBindings('jump')).toEqual(DEFAULT_TANK_BRAIN_BINDINGS.jump);
    brain.dispose?.();
    brain = createWorldFixedBrain({ bindings: 'default' }, 'brainTest');
    const map = getActionMap(getPlayerBrainActionMapId('brainTest'))!;
    expect(map.getBindings('move')).toEqual(DEFAULT_DIRECTIONAL_BRAIN_BINDINGS.move);
    expect(map.getBindings('crouch')).toEqual(DEFAULT_DIRECTIONAL_BRAIN_BINDINGS.crouch);
  });

  it('types the ids of the maps that have the brain’s actions', () => {
    type Defs = {
      walk: { move: { type: 'AXIS_2D' }; jump: { type: 'BUTTON' } };
      drive: { turn: { type: 'AXIS_1D' }; forward: { type: 'AXIS_1D' } };
      badJump: { move: { type: 'AXIS_2D' }; jump: { type: 'AXIS_1D' } };
    };
    expectTypeOf<
      PlayerBrainInputMapId<DirectionalBrainMoveActions, Defs>
    >().toEqualTypeOf<'walk'>();
    expectTypeOf<PlayerBrainInputMapId<TankBrainMoveActions, Defs>>().toEqualTypeOf<'drive'>();
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- no map declared
    expectTypeOf<PlayerBrainInputMapId<TankBrainMoveActions, {}>>().toEqualTypeOf<never>();
  });
});
