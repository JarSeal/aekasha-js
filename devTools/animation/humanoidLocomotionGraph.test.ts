import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateAnimValue,
  evaluateCondition,
} from '../../src/_engine/features/animation/graph/AnimCondition';
import {
  ANIM_DISTANCE,
  ANIM_HEIGHT,
  ANIM_REFERENCE,
  ANIM_TILT,
  ANIM_TRANSITION_KIND,
  ANIM_YAW,
  compileAnimGraph,
} from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import { resolveChoice } from '../../src/_engine/features/animation/graph/Phrases';
import { FOOT_FLOOR, LIMB } from '../../src/_engine/features/animation/graph/PoseModifierCompile';
import { SRC_DIR } from '../paths';

// p385 Phase 2 (L16, L21): the toolkit locomotion graph's starts, stops, pivots and turns in
// place, Phase 3 (L22, L28): its air, landings, slide, tumble and get-ups, and Phase 4 (L30, L31,
// L37): its crouch and the ground ahead; p386 Phase 1 (U2, U4, U5): its upper layer, and Phase 2
// (U9, U10): the stances' machine and the one-hand carry's layer, Phase 3 (U13-U15): the aim
// layer and the AIM_YAW, Phase 4 (U17, U21-U24): the actions and the gesture layer, and Phase 5
// (U29-U32): the hits, the breath and the rifle's aim; p403 Phase 3: the AIM_IK and the LOOK_AT; p404 Phase 2: the HAND_IKs, and Phase 5: the rifle's; p406 Phase 4 (H7): the ragdoll's way in and out, and Phase 5 (T9): the death; its compiled rows and its Phrases' choices run on chosen values (the runtime's own tests run the machine; this one
// checks the graph's data says what the plan decided)

const HUMANOID_LOCOMOTION_DIR = path.join(SRC_DIR, 'toolkit/animations/humanoidLocomotion');

const definition = JSON.parse(
  fs.readFileSync(path.join(HUMANOID_LOCOMOTION_DIR, 'humanoidLocomotion.animGraph.json'), 'utf8')
) as AnimGraphDef;
const graph = compileAnimGraph(definition);
const base = graph.layers[0];
const layerOf = (name: string) => graph.layers[graph.layers.findIndex((l) => l.name === name)];
const impact = layerOf('impact');
const upper = layerOf('upper');
const oneHand = layerOf('upperOneHand');
const aim = layerOf('aim');
const gesture = layerOf('gesture');
const breath = layerOf('breath');
const hit = layerOf('hit');
const modifierOf = (type: string) => graph.modifiers.find(({ typeName }) => typeName === type)!;
const stack = new Float64Array(graph.stackSize);

type Values = Record<string, number | boolean | string>;

/** The values: the graph's initial ones with `set`'s over them (a BOOL as true / false, an ENUM
 * by its name) */
const valuesOf = (set: Values) => {
  const values = graph.initialValues.slice();
  for (const [name, value] of Object.entries(set)) {
    const slot = graph.valueSlots.get(name);
    if (slot === undefined) throw new Error(`no value '${name}'`);
    const fact = definition.facts?.[name];
    values[slot] =
      typeof value === 'boolean'
        ? Number(value)
        : typeof value === 'string' && fact?.type === 'ENUM'
          ? fact.names.indexOf(value)
          : Number(value);
  }
  return values;
};

/** An AnimState's name, a Phrase's part with its clip slot ("move start: jogStart90L") */
const nameOf = (state: number, layer = base) => {
  const { name, part, slots } = layer.states[state];
  if (!part) return name;
  return part === 'loop'
    ? `${name} loop`
    : `${name} ${part.split(':')[0]}: ${graph.slots[slots[0]]}`;
};

/** Where the first row that holds from `from` goes (a row timed by its phase skipped: its
 * AnimState hasn't ended), its choice resolved; null for none */
const fire = (from: string, set: Values, marker = -1, layer = base) => {
  const values = valuesOf(set);
  const index = layer.states.findIndex((_, s) => nameOf(s, layer) === from);
  if (index < 0) throw new Error(`no AnimState '${from}'`);
  for (const row of layer.rows[index]) {
    if (row.exitPhase >= 0) continue;
    if (row.condition && !evaluateCondition(row.condition, values, stack)) continue;
    if (row.choice < 0) return nameOf(row.to, layer);
    const candidate = resolveChoice(layer.choices[row.choice], values, stack, marker);
    if (candidate) return nameOf(candidate.to, layer);
  }
  return null;
};

/** Where `from`'s rows go at `phase` (its rows timed by `exitPhase` too), the time in it long; null
 * for none. Plain AnimStates only (the upper layers have no choices) */
const fireAt = (from: string, set: Values, phase: number, layer: typeof base) => {
  const values = valuesOf(set);
  values[graph.phaseSlot] = phase;
  values[graph.timeInStateSlot] = 10;
  const index = layer.states.findIndex(({ name }) => name === from);
  if (index < 0) throw new Error(`no AnimState '${from}'`);
  for (const row of layer.rows[index]) {
    if (row.exitPhase >= 0 && phase < row.exitPhase) continue;
    if (row.condition && !evaluateCondition(row.condition, values, stack)) continue;
    return layer.states[row.to].name;
  }
  return null;
};

/** A layer's weight expression's value */
const weightOf = (layer: typeof base, set: Values) => {
  const expression = graph.expressions.find(({ slot }) => slot === layer.weightSlot);
  evaluateAnimValue(expression!.program, valuesOf(set), stack);
  return stack[0];
};

/** The Var a layer's AnimState writes on its entry (null: none) */
const writesVar = (layer: typeof base, state: string, name: string) => {
  const { onEnterSlots, onEnterValues } = layer.states.find((s) => s.name === state)!;
  const k = Array.from(onEnterSlots).indexOf(graph.valueSlots.get(name)!);
  return k < 0 ? null : onEnterValues[k];
};

/** The rigs on the graph: each one's roles */
const RIG_ROLES = ['aekashaMannequin', 'ualMannequin', 'mpfbHuman'].map((rig) => {
  const { roles } = JSON.parse(
    fs.readFileSync(path.join(SRC_DIR, `toolkit/models/characters/${rig}/${rig}.rig.json`), 'utf8')
  ) as { roles: Record<string, string> };
  return [rig, roles] as const;
});

/** An AnimState of the base layer by its name (a Phrase's part as `nameOf` gives it) */
const stateOf = (name: string) => base.states[base.states.findIndex((_, s) => nameOf(s) === name)];

const marker = (name: string) => graph.markerNames.indexOf(name);
/** A body turning to its move, standing, the move asking for a jog */
const STANDING = { speed: 0, intentAmount: 1, targetSpeed: 3.7, turnsToMove: true };

describe('the humanoid locomotion graph', () => {
  it("starts by the move's angle to the visual, a walk or a jog by the speed asked", () => {
    expect(fire('idle', { ...STANDING, intentForward: 1 })).toBe('move start: jogStartFwd');
    expect(fire('idle', { ...STANDING, intentAngle: 1.57 })).toBe('move start: jogStart90L');
    expect(fire('idle', { ...STANDING, intentAngle: -1.57 })).toBe('move start: jogStart90R');
    expect(fire('idle', { ...STANDING, intentAngle: 3, targetSpeed: 1.5 })).toBe(
      'move start: walkStart180L'
    );
    expect(fire('idle', { ...STANDING, intentAngle: -3, targetSpeed: 1.5 })).toBe(
      'move start: walkStart180R'
    );
    // Against the visual, not the body: the visual lags 1 rad right, the move straight ahead
    expect(fire('idle', { ...STANDING, yawDrift: -1 })).toBe('move start: jogStart90L');
    // Wrapped the short way round: a move 3 rad left of the body, the visual 1 rad right of it, is
    // 2.28 rad right of the visual, not 4 rad left
    expect(fire('idle', { ...STANDING, intentAngle: 3, yawDrift: -1 })).toBe(
      'move start: jogStart90R'
    );
    // A body that doesn't turn to its move (a tank's backward move, a strafe): the loop
    expect(fire('idle', { ...STANDING, intentAngle: 3, turnsToMove: false })).toBe('move loop');
    expect(fire('idle', { ...STANDING, intentForward: 1, turnsToMove: false })).toBe(
      'move start: jogStartFwd'
    );
    // Already moving (a push, or back into move at speed): the loop
    expect(fire('idle', { ...STANDING, speed: 3 })).toBe('move loop');
    // From a turn in place too
    expect(fire('turnLeft90', { ...STANDING, intentAngle: 1.57 })).toBe('move start: jogStart90L');
  });

  it('stops by the planted foot and the speed, going forward', () => {
    const stopping = { speed: 1, velocityForward: 1, intentAmount: 0, targetSpeed: 0 };
    expect(fire('move loop', stopping, marker('footL'))).toBe('move stop: walkStopL');
    expect(fire('move loop', stopping, marker('footR'))).toBe('move stop: walkStopR');
    const jogging = { ...stopping, speed: 4, velocityForward: 4 };
    expect(fire('move loop', jogging, marker('footL'))).toBe('move stop: jogStopL');
    expect(fire('move loop', jogging, marker('footR'))).toBe('move stop: jogStopR');
    // From a start as well
    expect(fire('move start: jogStartFwd', stopping, marker('footR'))).toBe('move stop: walkStopR');
    // A slow move asked of a character with a high maxVelocity (1 m/s of 12: an intent of 0.08)
    // still moves: the line is the speed asked, not the intent's share of the top speed
    const creeping = { speed: 1, velocityForward: 1, intentAmount: 0.08, targetSpeed: 1 };
    expect(fire('move loop', creeping, marker('footL'))).toBeNull();
    expect(fire('idle', { ...creeping, speed: 0, intentForward: 1 })).toBe(
      'move start: walkStartFwd'
    );
  });

  it('ends a backward or sideways move in idle once under 0.5 m/s, with no stop clip', () => {
    const backing = { speed: 1, velocityForward: -1, targetSpeed: 0 };
    // Sliding back: the loop goes on, its blend following the velocity
    expect(fire('move loop', backing, marker('footL'))).toBeNull();
    expect(fire('move loop', { ...backing, speed: 0.4, velocityForward: -0.4 })).toBe('idle');
    expect(fire('move loop', { speed: 0.4, velocityLeft: 0.4, targetSpeed: 0 })).toBe('idle');
    // Stopped before the row saw it: a stop, at its settle
    expect(fire('move loop', { speed: 0.01, targetSpeed: 0 }, marker('footR'))).toBe(
      'move stop: walkStopR'
    );
    // A forward stop's settle isn't cut short as the body slows, nor once it's still
    const settling = { speed: 0.3, velocityForward: 0.3, targetSpeed: 0 };
    expect(fire('move stop: walkStopL', settling)).toBeNull();
    expect(fire('move stop: walkStopL', { targetSpeed: 0 })).toBeNull();
  });

  it('pivots on a move reversed above 2.5 m/s, its side from the move, the body turning to it', () => {
    const running = {
      speed: 5,
      velocityForward: 5,
      intentAmount: 1,
      targetSpeed: 5,
      turnsToMove: true,
    };
    expect(fire('move loop', { ...running, intentForward: -1, intentLeft: 0.1 })).toBe('pivotLeft');
    expect(fire('move loop', { ...running, intentForward: -1, intentLeft: -0.1 })).toBe(
      'pivotRight'
    );
    // At 120°: not reversed enough
    expect(fire('move loop', { ...running, intentForward: -0.5, intentLeft: 0.87 })).toBeNull();
    // Too slow, or a body that doesn't turn: no pivot
    expect(
      fire('move loop', { ...running, speed: 2, velocityForward: 2, intentForward: -1 })
    ).toBeNull();
    expect(fire('move loop', { ...running, intentForward: -1, turnsToMove: false })).toBeNull();
  });

  it('turns in place past 60° of drift, 180° past 135°, a move first', () => {
    expect(fire('idle', { yawDrift: -0.9 })).toBeNull();
    expect(fire('idle', { yawDrift: -1.2 })).toBe('turnLeft90');
    expect(fire('idle', { yawDrift: 1.2 })).toBe('turnRight90');
    expect(fire('idle', { yawDrift: -2.5 })).toBe('turnLeft180');
    expect(fire('idle', { yawDrift: 2.5 })).toBe('turnRight180');
    // The 90° turns wait for the body to stop turning; past 135° the 180° turn doesn't
    expect(fire('idle', { yawDrift: -1.2, yawRate: 3 })).toBeNull();
    expect(fire('idle', { yawDrift: 1.2, yawRate: -3 })).toBeNull();
    expect(fire('idle', { yawDrift: -2.5, yawRate: 3 })).toBe('turnLeft180');
    // A move first: straight ahead of the body, 2.5 rad left of the lagging visual
    expect(fire('idle', { ...STANDING, yawDrift: -2.5 })).toBe('move start: jogStart180L');
  });

  it('gives each part its match and yaw mode: starts and stops by distance, the loop by speed', () => {
    expect(stateOf('idle').yaw).toBe(ANIM_YAW.HOLD);
    expect(stateOf('move start: jogStart90L')).toMatchObject({
      matchDistance: ANIM_DISTANCE.START,
      yaw: ANIM_YAW.CLIP,
    });
    expect(stateOf('move loop')).toMatchObject({
      matchDistance: ANIM_DISTANCE.NONE,
      yaw: ANIM_YAW.BODY,
    });
    expect(stateOf('move stop: jogStopL')).toMatchObject({
      matchDistance: ANIM_DISTANCE.STOP,
      yaw: ANIM_YAW.BODY,
    });
    expect(stateOf('pivotLeft')).toMatchObject({
      matchDistance: ANIM_DISTANCE.PIVOT,
      yaw: ANIM_YAW.CLIP,
    });
    expect(stateOf('turnLeft90').yaw).toBe(ANIM_YAW.CLIP);
  });

  it('takes off from wherever the body jumps, a running jump over 2.5 m/s', () => {
    expect(fire('idle', { takeOff: true })).toBe('jumpStart');
    // Before the move's start that the same frame's intent would pick
    expect(fire('idle', { ...STANDING, intentForward: 1, takeOff: true })).toBe('jumpStart');
    const running = { speed: 5, velocityForward: 5, targetSpeed: 5 };
    expect(fire('move loop', { ...running, takeOff: true })).toBe('jumpStartRunning');
    expect(fire('move stop: walkStopL', { speed: 2, takeOff: true })).toBe('jumpStart');
    expect(fire('slide loop', { locomotionState: 'SLIDE', speed: 4, takeOff: true })).toBe(
      'jumpStartRunning'
    );
    // A take-off plays on into the air past the apex (FALL), to its end
    expect(fire('jumpStart', { locomotionState: 'FALL', locomotionStateTime: 0.5 })).toBeNull();
    expect(fire('jumpStartRunning', { locomotionState: 'FALL' })).toBeNull();
  });

  it('walks off into the air from the ground once the floor is past 0.8 m under it', () => {
    for (const from of [
      'idle',
      'move loop',
      'move start: jogStartFwd',
      'move stop: jogStopR',
      'turnLeft90',
      'pivotRight',
      'landHard',
      'roll',
      'slideExit',
      'getUpBack',
    ]) {
      expect(fire(from, { locomotionState: 'FALL', groundGap: 1 }), from).toBe('air');
      // A hop down a slope or off a step: on the ground, the visual on the floor
      expect(fire(from, { locomotionState: 'FALL', groundGap: 0.5 }), from).not.toBe('air');
    }
  });

  it("stands the ground's AnimStates on the floor (height GROUND), the air's and the lying's on the body", () => {
    const grounded = base.states.filter(({ height }) => height === ANIM_HEIGHT.GROUND);
    expect([...new Set(grounded.map(({ name }) => name))]).toEqual([
      'idle',
      'move',
      'turnLeft90',
      'turnRight90',
      'turnLeft180',
      'turnRight180',
      'pivotLeft',
      'pivotRight',
      'crouchEnter',
      'crouchIdle',
      'crouchMove',
      'crouchExit',
      'crouchTurnLeft90',
      'crouchTurnRight90',
      'crouchTurnLeft180',
      'crouchTurnRight180',
      'landHard',
      'roll',
      // p386 U22: the actions from idle, which stand
      'carryPickUp',
      'carryOneHandPickUp',
      'carryPutDown',
      'carryOneHandPutDown',
      'interactLow',
      'throw',
      'dance',
    ]);
    for (const name of [
      'air',
      'landReach',
      'tumbleBrace',
      'jumpStart',
      'tumble',
      'getUpBack',
      'ragdoll',
      'death',
      'slide loop',
      'slideExit',
    ]) {
      expect(stateOf(name).height, name).toBe(ANIM_HEIGHT.BODY);
    }
  });

  it('has the foot modifiers after the warps, FOOT_IK on the ground or hopping, not in a flight', () => {
    expect(graph.modifiers.map(({ typeName }) => typeName)).toEqual([
      'STRIDE_WARP',
      'ORIENTATION_WARP',
      'AIM_YAW',
      'FOOT_LOCK',
      'FOOT_IK',
      'AIM_IK',
      'LOOK_AT',
      ...Array<string>(12).fill('HAND_IK'),
      'LIMB_CLAMP',
    ]);
    // Each foot on its own floor: its rays at the heel, the ball and the toe's tip (p402 Phase 4),
    // at the defaults (0.5 m up, the leg's length down, a 0.05 s ease)
    expect(modifierOf('FOOT_IK')).toMatchObject({
      floor: FOOT_FLOOR.CASTS,
      castUp: 0.5,
      castDown: -1,
      floorHalfLife: 0.05,
    });
    const ik = graph.expressions.find(({ slot }) => slot === modifierOf('FOOT_IK').weightSlot)!;
    const weightOf = (set: Values) => {
      evaluateAnimValue(ik.program, valuesOf(set), stack);
      return stack[0];
    };
    expect(weightOf({ isGrounded: true, locomotionState: 'WALK' })).toBe(1);
    // A hop down a slope: not grounded, never in the air AnimStates, the floor within reach
    expect(weightOf({ locomotionState: 'FALL', groundGap: 0.4 })).toBe(1);
    // A flight near the ground: off until it lands (the landing's frame: grounded)
    expect(weightOf({ locomotionState: 'FALL', groundGap: 0.4, airborne: true })).toBe(0);
    expect(weightOf({ isGrounded: true, locomotionState: 'IDLE', airborne: true })).toBe(1);
    // A fall past the reach
    expect(weightOf({ locomotionState: 'FALL', groundGap: 1 })).toBe(0);
    for (const locomotionState of ['SLIDE', 'TUMBLE', 'GET_UP']) {
      expect(weightOf({ isGrounded: true, locomotionState }), locomotionState).toBe(0);
    }
    // A ragdoll: a VISUAL one's held capsule reads IDLE, grounded (p406 Phase 4), and a death's
    // clip on a held capsule (Phase 5)
    expect(weightOf({ isGrounded: true, locomotionState: 'IDLE', ragdoll: true })).toBe(0);
    expect(weightOf({ isGrounded: true, locomotionState: 'IDLE', dead: true })).toBe(0);
  });

  // p406 Phase 5 section 5: on a lying body the warp's turn about the up swung the trunk round the
  // pelvis (a get-up at a still-sliding capsule: 30° in a frame)
  it('has the ORIENTATION_WARP off while tumbling, getting up, in a ragdoll or dead, eased back', () => {
    const warp = modifierOf('ORIENTATION_WARP');
    expect(warp.weightRate).toBeCloseTo(1 / 0.2, 9);
    const expression = graph.expressions.find(({ slot }) => slot === warp.weightSlot)!;
    const weightOf = (set: Values) => {
      evaluateAnimValue(expression.program, valuesOf(set), stack);
      return stack[0];
    };
    expect(weightOf({ locomotionState: 'WALK' })).toBe(1);
    expect(weightOf({ locomotionState: 'SLIDE' })).toBe(1);
    for (const locomotionState of ['TUMBLE', 'GET_UP']) {
      expect(weightOf({ locomotionState }), locomotionState).toBe(0);
    }
    expect(weightOf({ locomotionState: 'IDLE', ragdoll: true })).toBe(0);
    expect(weightOf({ locomotionState: 'IDLE', dead: true })).toBe(0);
  });

  // p403 Phase 3
  it("closes the aim with an AIM_IK in the guns' idles alone, and looks with a LOOK_AT outside the full-body AnimStates", () => {
    expect(definition.targets).toEqual({
      lookAt: { type: 'POINT' },
      aim: { type: 'POINT' },
      barrel: { type: 'TRANSFORM' },
      holster: { type: 'TRANSFORM' },
      itemHandle: { type: 'TRANSFORM' },
      supportGrip: { type: 'TRANSFORM' },
      carryHandleL: { type: 'TRANSFORM' },
      carryHandleR: { type: 'TRANSFORM' },
      rifleSling: { type: 'TRANSFORM' },
      handguard: { type: 'TRANSFORM' },
    });
    const valueOf = (type: string, set: Values) => {
      const expression = graph.expressions.find(({ slot }) => slot === modifierOf(type).weightSlot);
      evaluateAnimValue(expression!.program, valuesOf(set), stack);
      return stack[0];
    };
    // AIM_IK: on the aim layer (its weight), the aim point onto the barrel, the default 10°
    const aimIk = modifierOf('AIM_IK');
    expect(aimIk.layer).toBe(graph.layers.indexOf(aim));
    expect(aimIk.target).toBe(graph.targetIndex.get('aim'));
    expect(aimIk.barrelTarget).toBe(graph.targetIndex.get('barrel'));
    expect(aimIk.maxAngle).toBeCloseTo((10 * Math.PI) / 180);
    expect(aimIk.weightRate).toBeCloseTo(10);
    // aimHold: the guns' idles alone, so a shot's kick and a reload's tip stay the clips'
    for (const state of upper.states) {
      const isIdle = state.name === 'pistolIdle' || state.name === 'rifleIdle';
      expect(writesVar(upper, state.name, 'aimHold'), state.name).toBe(isIdle ? 1 : 0);
    }
    expect(valueOf('AIM_IK', { aimHold: true })).toBe(1);
    expect(valueOf('AIM_IK', { aimHold: false })).toBe(0);
    expect(valueOf('AIM_IK', { aimHold: true, hitOn: true })).toBe(0);
    // LOOK_AT: its target unset until the app's, the chest kept by the aim layer's weight
    const look = modifierOf('LOOK_AT');
    expect(look.target).toBe(graph.targetIndex.get('lookAt'));
    expect(look.chestLayer).toBe(graph.layers.indexOf(aim));
    expect(look.layer).toBe(0);
    expect(look.weightRate).toBeCloseTo(5);
    expect(look.hasEyes).toBe(true);
    expect(valueOf('LOOK_AT', {})).toBe(1);
    expect(valueOf('LOOK_AT', { aimOn: true, upperOn: true })).toBe(1);
    for (const off of ['fullBody', 'gestureOn', 'hitOn']) {
      expect(valueOf('LOOK_AT', { [off]: true }), off).toBe(0);
    }
    // After the feet (whose pelvis drop moves the muzzle and the head), before the clamp
    const order = graph.modifiers.map(({ typeName }) => typeName);
    expect(order.indexOf('AIM_IK')).toBeGreaterThan(order.indexOf('FOOT_IK'));
    expect(order.indexOf('AIM_IK')).toBeGreaterThan(order.indexOf('AIM_YAW'));
    expect(order.indexOf('LOOK_AT')).toBe(order.indexOf('AIM_IK') + 1);
  });

  // p404 Phases 2-3
  it("puts the hands on the holster, the items' handles, the pistol's support grip and the rifle, after the look and before the clamp", () => {
    // The holds: the hands with a target (the walls' after them, p404 Phase 4)
    const hands = graph.modifiers.filter(({ typeName, wall }) => typeName === 'HAND_IK' && !wall);
    const order = graph.modifiers.map(({ typeName }) => typeName);
    expect(order.indexOf('HAND_IK')).toBe(order.indexOf('LOOK_AT') + 1);
    expect(order.indexOf('LIMB_CLAMP')).toBe(order.lastIndexOf('HAND_IK') + 1);
    expect(graph.ikCurves).toEqual(['grip', 'support', 'hold']);
    /** A modifier's AnimStates by name, from its mask over its layer's */
    const statesOf = ({ layer, stateMask }: (typeof hands)[number]) =>
      graph.layers[layer].states.filter((_, s) => stateMask?.[s]).map(({ name }) => name);
    const arm = (side: 'LEFT' | 'RIGHT') => [
      `${side}_UPPER_ARM`,
      `${side}_LOWER_ARM`,
      `${side}_HAND`,
    ];
    expect(
      hands.map((hand) => ({
        layer: graph.layers[hand.layer].name,
        target: graph.targets[hand.target].name,
        tip: hand.tipSocket,
        states: statesOf(hand),
        curve: hand.curve < 0 ? null : graph.ikCurves[hand.curve],
        bones: hand.boneNames,
      }))
    ).toEqual([
      // The right hand onto the holster and the floor's items around the grips (Phase 2)
      {
        layer: 'upper',
        target: 'holster',
        tip: 'weaponR',
        states: ['pistolEquip', 'pistolUnequip'],
        curve: 'grip',
        bones: arm('RIGHT'),
      },
      {
        layer: 'base',
        target: 'itemHandle',
        tip: 'carrySideR',
        states: ['carryPickUp', 'carryPutDown'],
        curve: 'grip',
        bones: arm('RIGHT'),
      },
      {
        layer: 'base',
        target: 'itemHandle',
        tip: 'carryR',
        states: ['carryOneHandPickUp', 'carryOneHandPutDown'],
        curve: 'grip',
        bones: arm('RIGHT'),
      },
      // The off hand on the pistol in its idle and shots (Phase 3)
      {
        layer: 'upper',
        target: 'supportGrip',
        tip: 'weaponL',
        states: ['pistolIdle', 'pistolFire'],
        curve: null,
        bones: arm('LEFT'),
      },
      // The rifle (Phase 5): the right hand off the back and onto it around the grips, the left
      // palm on the handguard in its idle and shots, and where its ways and reload have it there
      {
        layer: 'upper',
        target: 'rifleSling',
        tip: 'weaponR',
        states: ['rifleEquip', 'rifleUnequip'],
        curve: 'grip',
        bones: arm('RIGHT'),
      },
      {
        layer: 'upper',
        target: 'handguard',
        tip: 'palmL',
        states: ['rifleIdle', 'rifleFire'],
        curve: null,
        bones: arm('LEFT'),
      },
      {
        layer: 'upper',
        target: 'handguard',
        tip: 'palmL',
        states: ['rifleEquip', 'rifleUnequip', 'rifleReload'],
        curve: 'support',
        bones: arm('LEFT'),
      },
      // The crate's handles: the left hand through the pick-up and the put-down (after the right
      // hand's, which the crate rides), both in the idle
      {
        layer: 'base',
        target: 'carryHandleL',
        tip: 'carrySideL',
        states: ['carryPickUp', 'carryPutDown'],
        curve: 'hold',
        bones: arm('LEFT'),
      },
      {
        layer: 'upper',
        target: 'carryHandleL',
        tip: 'carrySideL',
        states: ['carryIdle'],
        curve: null,
        bones: arm('LEFT'),
      },
      {
        layer: 'upper',
        target: 'carryHandleR',
        tip: 'carrySideR',
        states: ['carryIdle'],
        curve: null,
        bones: arm('RIGHT'),
      },
    ]);
    for (const [h, hand] of hands.entries()) {
      // Its weight its AnimStates' and their clips' curves alone, the hand turned with the item,
      // the elbow where the pose bends it; Phase 3's eased over 0.15 s (their switches are
      // INERTIALIZE: the share would jump), Phase 2's and the rifle's grips at once (their curves
      // are 0 there)
      expect(hand).toMatchObject({ weight: 1, weightSlot: -1, matchRotation: true });
      expect(hand.softReach).toBe(0);
      expect(hand.weightRate).toBeCloseTo(h < 3 || h === 4 ? Infinity : 1 / 0.15);
    }
  });

  // p404 Phase 4
  it("leans a hand on a wall in idle and move at a walk's end, unarmed, each hand on its own casts", () => {
    const walls = graph.modifiers.filter(({ typeName, wall }) => typeName === 'HAND_IK' && wall);
    const order = graph.modifiers.map(({ typeName }) => typeName);
    // After the holds, before the clamp
    expect(order.indexOf('LIMB_CLAMP')).toBe(graph.modifiers.indexOf(walls[1]) + 1);
    expect(graph.modifiers.indexOf(walls[0])).toBe(graph.modifiers.indexOf(walls[1]) - 1);
    expect(definition.facts?.leanOnWalls).toEqual({ type: 'BOOL', default: true });
    for (const [h, side] of (['LEFT', 'RIGHT'] as const).entries()) {
      const hand = walls[h];
      expect(hand).toMatchObject({
        layer: 0,
        target: -1,
        tipSocket: side === 'LEFT' ? 'palmL' : 'palmR',
        matchRotation: true,
        curve: -1,
        boneNames: [`${side}_UPPER_ARM`, `${side}_LOWER_ARM`, `${side}_HAND`],
        wall: { reach: 0.9, minReach: 0.35, drop: 0.1, along: 0.1, side: h === 0 ? 1 : -1 },
      });
      expect(hand.weightRate).toBeCloseTo(1 / 0.3);
      // In idle and every part of move (its starts, loop and stops)
      const states = base.states.filter((_, k) => hand.stateMask![k] === 1).map(({ name }) => name);
      expect(new Set(states)).toEqual(new Set(['idle', 'move']));
      expect(states.filter((name) => name === 'move').length).toBeGreaterThan(3);
      const expression = graph.expressions.find(({ slot }) => slot === hand.weightSlot)!;
      const weightOf = (set: Values) => {
        evaluateAnimValue(expression.program, valuesOf(set), stack);
        return stack[0];
      };
      // Standing or at a walk's end, unarmed: on; leanOnWalls false, faster, a stance, a gesture or
      // a base action: off
      expect(weightOf({})).toBe(1);
      expect(weightOf({ speed: 0.7 })).toBe(1);
      expect(weightOf({ leanOnWalls: false })).toBe(0);
      expect(weightOf({ speed: 0.8 })).toBe(0);
      for (const name of ['upperOn', 'oneHandOn', 'gestureOn', 'bodyAction']) {
        expect(weightOf({ [name]: true }), name).toBe(0);
      }
    }
  });

  it('clamps every end over the floor in the full-body AnimStates alone, each end casting', () => {
    const clamp = modifierOf('LIMB_CLAMP');
    // Its weight the AnimStates' own: 1, × their share of the base's blend
    expect(clamp.weightSlot).toBe(-1);
    expect(clamp.weight).toBe(1);
    expect(clamp.layer).toBe(0);
    expect(clamp).toMatchObject({ floor: FOOT_FLOOR.CASTS, castUp: 0.5, castDown: 1 });
    // The head, both hands and both feet at the default margins
    expect(clamp.limbs).toBe(
      (1 << LIMB.HEAD) |
        (1 << LIMB.LEFT_HAND) |
        (1 << LIMB.RIGHT_HAND) |
        (1 << LIMB.LEFT_FOOT) |
        (1 << LIMB.RIGHT_FOOT)
    );
    const clamped = base.states
      .filter((_, k) => clamp.stateMask![k] === 1)
      .map(({ name }) => name)
      .sort();
    expect(clamped).toEqual(
      ['getUpBack', 'getUpFront', 'landHard', 'roll', 'tumble', 'tumbleBrace'].sort()
    );
  });

  it("has FOOT_LOCK on the ground or hopping, not from a take-off to the landing's frame", () => {
    const lock = graph.expressions.find(({ slot }) => slot === modifierOf('FOOT_LOCK').weightSlot)!;
    const weightOf = (set: Values) => {
      evaluateAnimValue(lock.program, valuesOf(set), stack);
      return stack[0];
    };
    expect(weightOf({ isGrounded: true, locomotionState: 'WALK' })).toBe(1);
    expect(weightOf({ locomotionState: 'FALL', groundGap: 0.4 })).toBe(1);
    // A take-off's steps still grounded: the clips' feet leave with the body
    expect(weightOf({ isGrounded: true, locomotionState: 'JUMP', airborne: true })).toBe(0);
    expect(weightOf({ locomotionState: 'FALL', groundGap: 1 })).toBe(0);
    // The visual moved for the state (the slide's slope, the get-up's tilt and path)
    for (const locomotionState of ['SLIDE', 'TUMBLE', 'GET_UP']) {
      expect(weightOf({ isGrounded: true, locomotionState }), locomotionState).toBe(0);
    }
    expect(weightOf({ isGrounded: true, locomotionState: 'IDLE', ragdoll: true })).toBe(0);
    expect(weightOf({ isGrounded: true, locomotionState: 'IDLE', dead: true })).toBe(0);
  });

  it('lands back on the ground under 6.5 m/s, hard or rolling past it; the tumble wins', () => {
    for (const from of ['air', 'jumpStart', 'jumpStartRunning']) {
      expect(fire(from, { land: true, landSpeed: 4.95 }), from).toBe('idle');
      expect(fire(from, { land: true, landSpeed: 7 }), from).toBe('landHard');
      expect(fire(from, { land: true, landSpeed: 7, speed: 5 }), from).toBe('roll');
    }
    const running = { speed: 5, velocityForward: 5, targetSpeed: 5 };
    expect(fire('air', { ...running, land: true, landSpeed: 5 })).toBe('move loop');
    // Standing, the move asked: a start
    expect(fire('air', { ...STANDING, intentForward: 1, land: true, landSpeed: 5 })).toBe(
      'move start: jogStartFwd'
    );
    // A landing that tumbles: the tumble's row first
    expect(fire('air', { ...running, land: true, landSpeed: 10, locomotionState: 'TUMBLE' })).toBe(
      'tumble'
    );
    // On the ground without the trigger (the graph hidden at the landing): idle after 0.2 s
    expect(fire('air', { locomotionStateTime: 0.1 })).toBeNull();
    expect(fire('air', { locomotionStateTime: 0.3 })).toBe('idle');
    expect(fire('air', { locomotionState: 'FALL', locomotionStateTime: 3 })).toBeNull();
    // Out of the hard landing and the roll
    expect(fire('landHard', { targetSpeed: 3 })).toBe('move start: jogStartFwd');
  });

  it("dips on the impact layer under the hard line, weighted by the landing's speed", () => {
    const dip = (from: string, set: Values) => fire(from, set, -1, impact);
    expect(dip('rest', { land: true, landSpeed: 4.95, airborne: true })).toBe('dip');
    expect(dip('rest', { land: true, landSpeed: 6.5, airborne: true })).toBeNull();
    expect(dip('rest', { landSpeed: 4.95, airborne: true })).toBeNull();
    // A hop's landing (never in the air AnimStates) doesn't dip
    expect(dip('rest', { land: true, landSpeed: 4.95 })).toBeNull();
    // A landing during a dip dips again
    expect(dip('dip', { land: true, landSpeed: 3, airborne: true })).toBe('dip');
    // The air AnimStates set airborne, the dip and the full-body landings and the tumble clear it
    const airborne = graph.valueSlots.get('airborne')!;
    const setsAirborne = (state: (typeof base.states)[number]) => {
      const k = Array.from(state.onEnterSlots).indexOf(airborne);
      return k < 0 ? null : state.onEnterValues[k];
    };
    for (const name of ['air', 'jumpStart', 'jumpStartRunning']) {
      expect(setsAirborne(stateOf(name)), name).toBe(1);
    }
    for (const name of ['landHard', 'roll', 'tumble', 'ragdoll', 'death']) {
      expect(setsAirborne(stateOf(name)), name).toBe(0);
    }
    expect(setsAirborne(impact.states[1])).toBe(0);
    expect(impact.states[1]).toMatchObject({ startPhase: 0.053 });

    const expression = graph.expressions.find(({ slot }) => slot === impact.weightSlot);
    const weightOf = (set: Values) => {
      evaluateAnimValue(expression!.program, valuesOf(set), stack);
      return stack[0];
    };
    // A flat jump's landing under 0.5 (its notifies untold), a 2 m drop's near 1, a hop's none
    expect(weightOf({ landSpeed: 4.95, sinceLand: 0.2 })).toBeCloseTo(0.483, 3);
    expect(weightOf({ landSpeed: 6.21, sinceLand: 0.2 })).toBeCloseTo(0.903, 3);
    expect(weightOf({ landSpeed: 3, sinceLand: 0.2 })).toBe(0);
    // Off (not sampled) once the dip has played
    expect(weightOf({ landSpeed: 6.21, sinceLand: 1.1 })).toBeCloseTo(0.903 * 0.8, 3);
    expect(weightOf({ landSpeed: 6.21, sinceLand: 1.3 })).toBe(0);
  });

  it('plays the stance on the upper layers in MESH, eased, off holstered and in the full-body AnimStates', () => {
    // The impact under the upper layers (p386 Phase 3): a stance's chest and arms keep their pose in
    // the model's space through a landing's dip, so a held pistol stays on its aim
    expect(graph.layers.map(({ name }) => name)).toEqual([
      'base',
      'impact',
      'upper',
      'upperOneHand',
      'aim',
      'gesture',
      'breath',
      'hit',
    ]);
    expect(upper).toMatchObject({ maskName: 'upperBody', isMeshSpace: true, isAdditive: false });
    expect(oneHand).toMatchObject({
      maskName: 'upperOneHand',
      isMeshSpace: true,
      isAdditive: false,
    });
    expect(upper.weightRate).toBe(4);
    expect(oneHand.weightRate).toBe(4);
    const spine = [
      { role: 'SPINE_1', weight: 0.3 },
      { role: 'SPINE_2', weight: 0.6 },
      { role: 'SPINE_3', weight: 1 },
    ];
    expect(upper.mask).toEqual(spine);
    // The one-hand carry leaves the left arm to the base (U9): its shoulder's subtree at 0
    expect(oneHand.mask).toEqual([...spine, { role: 'LEFT_SHOULDER', weight: 0 }]);
    // Every rig on the graph maps the masks' roles (the MPFB human's spine03, between its SPINE_1
    // and SPINE_2, takes SPINE_1's 0.3 through its subtree)
    for (const [rig, roles] of RIG_ROLES) {
      for (const { role } of oneHand.mask!) expect(roles[role!], `${rig} ${role}`).toBeTruthy();
    }

    // The weights are the Vars the layers' AnimStates write, the full-body gate over them
    expect(weightOf(upper, {})).toBe(0);
    expect(weightOf(upper, { stance: 'PISTOL' })).toBe(0);
    expect(weightOf(upper, { upperOn: true })).toBe(1);
    expect(weightOf(upper, { upperOn: true, fullBody: true })).toBe(0);
    expect(weightOf(oneHand, { upperOn: true })).toBe(0);
    expect(weightOf(oneHand, { oneHandOn: true })).toBe(1);
    expect(weightOf(oneHand, { oneHandOn: true, fullBody: true })).toBe(0);
    for (const state of upper.states) {
      expect(writesVar(upper, state.name, 'upperOn'), state.name).toBe(
        state.name === 'holstered' ? 0 : 1
      );
    }
    for (const state of oneHand.states) {
      expect(writesVar(oneHand, state.name, 'oneHandOn'), state.name).toBe(
        state.name === 'holstered' ? 0 : 1
      );
    }

    // Every base AnimState writes fullBody (a Phrase's stops after its loop, which writes it)
    const fullBody = graph.valueSlots.get('fullBody')!;
    const written = base.states.map((state, s) => {
      const k = Array.from(state.onEnterSlots).indexOf(fullBody);
      return [nameOf(s), k < 0 ? null : state.onEnterValues[k]] as const;
    });
    expect(written.filter(([name, value]) => value === null && !name.includes(' stop: '))).toEqual(
      []
    );
    expect(written.filter(([, value]) => value === 1).map(([name]) => name.split(' ')[0])).toEqual([
      'tumbleBrace',
      'landHard',
      'roll',
      'slide',
      'slide',
      'slideExit',
      'tumble',
      'getUpFront',
      'getUpBack',
      'ragdoll',
      // p406 Phase 5 (T9)
      'death',
      // p386 U22: the full-body actions (the carries' ways in and out aren't: U23)
      'interactLow',
      'throw',
      'dance',
    ]);
  });

  describe("the stances' machine", () => {
    const at = (from: string, stance: string, phase = 0.5) =>
      fireAt(from, { stance }, phase, upper);

    it('starts holstered, every stance slot its own', () => {
      expect(upper.states[upper.entry].name).toBe('holstered');
      expect(oneHand.states[oneHand.entry].name).toBe('holstered');
      const slotsOf = (layer: typeof base) =>
        layer.states.map(({ name, slots }) => [name, graph.slots[slots[0]]]);
      expect(slotsOf(upper)).toEqual([
        ['holstered', 'unarmedIdle'],
        ['pistolEquip', 'pistolEquip'],
        ['pistolIdle', 'pistolIdle'],
        ['pistolUnequip', 'pistolUnequip'],
        ['pistolFire', 'pistolFire'],
        ['pistolReload', 'pistolReload'],
        ['rifleEquip', 'rifleEquip'],
        ['rifleIdle', 'rifleIdle'],
        ['rifleUnequip', 'rifleUnequip'],
        ['rifleFire', 'rifleFire'],
        ['rifleReload', 'rifleReload'],
        ['carryIdle', 'carryIdle'],
        ['carryEquip', 'carryEquip'],
        ['carryUnequip', 'carryUnequip'],
      ]);
      expect(slotsOf(oneHand)).toEqual([
        ['holstered', 'unarmedIdle'],
        ['carryOneHandIdle', 'carryOneHandIdle'],
        ['carryOneHandEquip', 'carryOneHandEquip'],
        ['carryOneHandUnequip', 'carryOneHandUnequip'],
      ]);
      for (const name of [
        'pistolEquip',
        'pistolUnequip',
        'pistolFire',
        'pistolReload',
        'rifleEquip',
        'rifleUnequip',
        'rifleFire',
        'rifleReload',
        'carryEquip',
        'carryUnequip',
      ]) {
        expect(upper.states.find((state) => state.name === name)!.loop, name).toBe('ONCE');
      }
    });

    it('draws into the idle, and holsters back at weight 1 once the stance is UNARMED', () => {
      for (const [s, stance] of [
        ['pistol', 'PISTOL'],
        ['rifle', 'RIFLE'],
      ]) {
        expect(at('holstered', 'UNARMED')).toBeNull();
        expect(at('holstered', stance)).toBe(`${s}Equip`);
        // The draw plays to its end
        expect(at(`${s}Equip`, stance)).toBeNull();
        expect(at(`${s}Equip`, stance, 1)).toBe(`${s}Idle`);
        expect(at(`${s}Idle`, stance)).toBeNull();
        expect(at(`${s}Idle`, 'UNARMED')).toBe(`${s}Unequip`);
        // The holster plays to its end whatever the stance, the layer on (upperOn) until holstered
        expect(at(`${s}Unequip`, 'UNARMED')).toBeNull();
        expect(at(`${s}Unequip`, stance)).toBeNull();
        expect(at(`${s}Unequip`, 'UNARMED', 1)).toBe('holstered');
        expect(writesVar(upper, `${s}Unequip`, 'upperOn')).toBe(1);
        // A draw let go of holsters what the hand holds
        expect(at(`${s}Equip`, 'UNARMED', 0.6)).toBe(`${s}Unequip`);
      }
      // ...the pistol's, before the hand takes it (its grip at 0.333), straight back
      expect(at('pistolEquip', 'UNARMED', 0.3)).toBe('holstered');
      expect(at('pistolEquip', 'UNARMED', 0.32)).toBe(`pistolUnequip`);
    });

    it('carries with two hands without a draw, its fade the layer weight', () => {
      expect(at('holstered', 'CARRY')).toBe('carryIdle');
      expect(at('carryIdle', 'CARRY')).toBeNull();
      expect(at('carryIdle', 'UNARMED')).toBe('holstered');
      expect(at('holstered', 'CARRY_ONE_HAND')).toBeNull();
    });

    it('switches between two stances by the holster, then the draw', () => {
      expect(at('pistolIdle', 'RIFLE')).toBe('pistolUnequip');
      expect(at('pistolUnequip', 'RIFLE', 1)).toBe('holstered');
      expect(at('holstered', 'RIFLE')).toBe('rifleEquip');
      expect(at('pistolIdle', 'CARRY')).toBe('pistolUnequip');
      expect(at('holstered', 'CARRY')).toBe('carryIdle');
      expect(at('carryIdle', 'PISTOL')).toBe('holstered');
      expect(at('holstered', 'PISTOL')).toBe('pistolEquip');
      // Into the one-hand carry: the upper layer holsters, the one-hand layer takes it
      expect(at('pistolIdle', 'CARRY_ONE_HAND')).toBe('pistolUnequip');
      const one = (from: string, stance: string) => fireAt(from, { stance }, 0.5, oneHand);
      expect(one('holstered', 'PISTOL')).toBeNull();
      expect(one('holstered', 'CARRY_ONE_HAND')).toBe('carryOneHandIdle');
      expect(one('carryOneHandIdle', 'CARRY_ONE_HAND')).toBeNull();
      expect(one('carryOneHandIdle', 'CARRY')).toBe('holstered');
    });
  });

  // p386 U13-U15
  describe('the aim', () => {
    it("adds the pistol's pitch poses on the upper body in MESH, against the neutral", () => {
      expect(aim).toMatchObject({
        maskName: 'upperBody',
        isMeshSpace: true,
        isAdditive: true,
        weightRate: 4,
      });
      expect(graph.slots[aim.referenceSlot]).toBe('pistolAimNeutral');
      expect(aim.referenceTime).toBe(0);
      expect(aim.states[aim.entry].name).toBe('off');
      const [off, pistolAim] = aim.states;
      // Off plays its reference: it adds nothing
      expect(graph.slots[off.slots[0]]).toBe('pistolAimNeutral');
      expect(pistolAim.xSlot).toBe(graph.valueSlots.get('aimPitch'));
      expect(Array.from(pistolAim.slots, (slot) => graph.slots[slot])).toEqual([
        'pistolAimDown',
        'pistolAimNeutral',
        'pistolAimUp',
      ]);
      // At the barrel's pitch in each pose (-81.1°, 4.7°, 83.4°), the ends moved out so the blend's
      // barrel follows the Fact (section 3's measure: 6.8 % steeper above the neutral, 2 % below)
      expect(Array.from(pistolAim.blend1D!.ats)).toEqual([-1.445, 0.082, 1.549]);
      // Both held at their first frame: a set without the poses (the base's idles) adds nothing
      expect([off.speed, pistolAim.speed]).toEqual([0, 0]);
      expect(fireAt('off', { stance: 'PISTOL' }, 0.5, aim)).toBe('pistolAim');
      expect(fireAt('pistolAim', { stance: 'PISTOL' }, 0.5, aim)).toBeNull();
      expect(fireAt('pistolAim', { stance: 'CARRY' }, 0.5, aim)).toBe('off');
    });

    it("blends the rifle's poses against their own neutral at their barrels' pitch (U32, p404 Phase 5)", () => {
      const rifleAim = aim.states.find(({ name }) => name === 'rifleAim')!;
      expect(Array.from(rifleAim.slots, (slot) => graph.slots[slot])).toEqual([
        'rifleAimDown',
        'rifleAimNeutral',
        'rifleAimUp',
      ]);
      expect(Array.from(rifleAim.blend1D!.ats)).toEqual([-1.396, 0, 1.396]);
      expect(rifleAim).toMatchObject({
        speed: 0,
        reference: ANIM_REFERENCE.SLOT,
        referenceTime: 0,
        turn: 0,
        turnSlot: -1,
      });
      expect(graph.slots[rifleAim.referenceSlot]).toBe('rifleAimNeutral');
      expect(fireAt('off', { stance: 'RIFLE' }, 0.5, aim)).toBe('rifleAim');
      expect(fireAt('rifleAim', { stance: 'RIFLE' }, 0.5, aim)).toBeNull();
      expect(fireAt('rifleAim', { stance: 'UNARMED' }, 0.5, aim)).toBe('off');
    });

    it('is on in a stance’s idle (aimOn), off in its draw and holster and the full-body AnimStates', () => {
      expect(weightOf(aim, {})).toBe(0);
      expect(weightOf(aim, { aimOn: true, upperOn: true })).toBe(1);
      expect(weightOf(aim, { aimOn: true, fullBody: true })).toBe(0);
      // A shot and a reload keep it on (U24): they start and end on the idle's first frame
      const aiming = ['pistolIdle', 'pistolFire', 'pistolReload', 'rifleIdle', 'rifleFire'];
      for (const state of upper.states) {
        expect(writesVar(upper, state.name, 'aimOn'), state.name).toBe(
          [...aiming, 'rifleReload'].includes(state.name) ? 1 : 0
        );
      }
      // The one-hand layer leaves it alone: only the upper layer's AnimStates write it
      for (const state of oneHand.states) {
        expect(state.onEnterSlots).not.toContain(graph.valueSlots.get('aimOn'));
      }
    });

    it("turns the chest to aimYaw by the aim layer's weight, less the gun idle's own yaw", () => {
      const turn = modifierOf('AIM_YAW');
      expect(graph.modifiers.indexOf(turn)).toBe(
        graph.modifiers.indexOf(modifierOf('ORIENTATION_WARP')) + 1
      );
      expect(graph.layers[turn.layer]).toBe(aim);
      expect(turn.maxAngle).toBeCloseTo(Math.PI / 2);
      const yaw = graph.expressions.find(({ slot }) => slot === turn.yawSlot)!;
      const yawAt = (set: Values) => {
        evaluateAnimValue(yaw.program, valuesOf(set), stack);
        return stack[0];
      };
      expect(yawAt({ aimYaw: 0.5 })).toBeCloseTo(0.5);
      // The pistol idle's barrel runs 6.6° left of the visual's forward, the rifle's straight
      const offsetOf = (state: string) => writesVar(upper, state, 'aimYawOffset')!;
      expect(offsetOf('pistolIdle')).toBeCloseTo((6.6 * Math.PI) / 180, 3);
      expect(yawAt({ aimYaw: 0.5, aimYawOffset: offsetOf('pistolIdle') })).toBeCloseTo(0.385);
      expect(yawAt({ aimYaw: 0.5, aimYawOffset: offsetOf('rifleIdle') })).toBeCloseTo(0.5);
      // Written where aimOn is turned on, a gun's value each, and nowhere else: a holster keeps it
      // while the aim layer fades out
      const offsets: Record<string, number> = {
        pistolIdle: 0.115,
        pistolFire: 0.115,
        pistolReload: 0.115,
        rifleIdle: 0,
        rifleFire: 0,
        rifleReload: 0,
      };
      for (const layer of graph.layers) {
        for (const state of layer.states) {
          const name = layer === upper ? state.name : `${layer.name} ${state.name}`;
          const written = writesVar(layer, state.name, 'aimYawOffset');
          if (offsets[name] === undefined) expect(written, name).toBeNull();
          else expect(written, name).toBeCloseTo(offsets[name], 6);
        }
      }
      // Every rig on the graph maps its spine
      for (const [rig, roles] of RIG_ROLES) {
        for (const role of ['SPINE_1', 'SPINE_2', 'SPINE_3']) {
          expect(roles[role], `${rig} ${role}`).toBeTruthy();
        }
      }
    });
  });

  // p386 U17, U21-U24
  describe('the actions', () => {
    /** Each action's AnimStates, `<layer> <AnimState>` */
    const playedBy = (action: string) =>
      graph.layers.flatMap(({ name, states }) =>
        states
          .filter((state) => state.action >= 0 && graph.actions[state.action] === action)
          .map((state) => `${name} ${state.name}`)
      );
    const BODY_ACTIONS = [
      'carryPickUp',
      'carryOneHandPickUp',
      'carryPutDown',
      'carryOneHandPutDown',
      'interactLow',
      'throw',
      'dance',
    ];

    it('names each trigger on one layer: the guns on upper, the gestures, the rest the base', () => {
      expect(Object.fromEntries(graph.actions.map((action) => [action, playedBy(action)]))).toEqual(
        {
          fire: ['upper pistolFire', 'upper rifleFire'],
          reload: ['upper pistolReload', 'upper rifleReload'],
          interact: ['gesture interact'],
          take: ['gesture take'],
          yes: ['gesture yes'],
          no: ['gesture no'],
          interactLow: ['base interactLow'],
          throw: ['base throw'],
          dance: ['base dance'],
          // Played on two layers, named on the base's (U17, U23): it starts and ends once
          pickUpCarry: ['base carryPickUp'],
          putDownCarry: ['base carryPutDown'],
          pickUpCarryOneHand: ['base carryOneHandPickUp'],
          putDownCarryOneHand: ['base carryOneHandPutDown'],
          hit: [
            'hit hitHead',
            'hit hitStomach',
            'hit hitShoulderLeft',
            'hit hitShoulderRight',
            'hit hitChest',
          ],
        }
      );
      expect(definition.facts!.stopAction).toEqual({ type: 'TRIGGER' });
      for (const name of BODY_ACTIONS) {
        expect(stateOf(name), name).toMatchObject({
          loop: name === 'dance' ? 'LOOP' : 'ONCE',
          yaw: ANIM_YAW.HOLD,
          height: ANIM_HEIGHT.GROUND,
        });
      }
    });

    it('plays a gesture on the neck and the left arm in MESH, eased, off in the full-body AnimStates', () => {
      expect(gesture).toMatchObject({ maskName: 'gesture', isMeshSpace: true, isAdditive: false });
      expect(gesture.weightRate).toBe(5);
      expect(gesture.mask).toEqual([
        { role: 'NECK', weight: 1 },
        { role: 'LEFT_SHOULDER', weight: 1 },
      ]);
      for (const [rig, roles] of RIG_ROLES) {
        for (const { role } of gesture.mask!) expect(roles[role!], `${rig} ${role}`).toBeTruthy();
      }
      expect(gesture.states[gesture.entry].name).toBe('off');
      expect(weightOf(gesture, {})).toBe(0);
      expect(weightOf(gesture, { gestureOn: true })).toBe(1);
      expect(weightOf(gesture, { gestureOn: true, fullBody: true })).toBe(0);
      for (const state of gesture.states) {
        expect(writesVar(gesture, state.name, 'gestureOn'), state.name).toBe(
          state.name === 'off' ? 0 : 1
        );
        if (state.name !== 'off') expect(state.loop, state.name).toBe('ONCE');
      }
    });

    it('gestures over any stance but the two-hand carry, not over a body action', () => {
      const on = (set: Values) => fire('off', set, -1, gesture);
      for (const name of ['interact', 'take', 'yes', 'no']) {
        expect(on({ [name]: true }), name).toBe(name);
        for (const stance of ['PISTOL', 'CARRY_ONE_HAND', 'RIFLE']) {
          expect(on({ [name]: true, stance }), `${name} ${stance}`).toBe(name);
        }
        // Moving: the gesture's arm and head over the legs' gait
        expect(on({ [name]: true, speed: 4, targetSpeed: 4 }), name).toBe(name);
        expect(on({ [name]: true, stance: 'CARRY' }), name).toBeNull();
        expect(on({ [name]: true, fullBody: true }), name).toBeNull();
        expect(on({ [name]: true, bodyAction: true }), name).toBeNull();
        // Back at its end, or cut by stopAction; not entered again until then
        expect(fireAt(name, {}, 0.5, gesture), name).toBeNull();
        expect(fireAt(name, { interact: true, yes: true }, 0.5, gesture), name).toBeNull();
        expect(fireAt(name, {}, 1, gesture), name).toBe('off');
        expect(fireAt(name, { stopAction: true }, 0.5, gesture), name).toBe('off');
      }
    });

    it('fires and reloads from the idle, a shot during a shot restarting it, the holster cutting either', () => {
      const at = (from: string, set: Values, phase = 0.5) =>
        fireAt(from, { stance: 'PISTOL', ...set }, phase, upper);
      for (const s of ['pistol', 'rifle']) {
        const stance = s === 'pistol' ? 'PISTOL' : 'RIFLE';
        const gun = (from: string, set: Values, phase?: number) =>
          at(from, { stance, ...set }, phase);
        expect(gun(`${s}Idle`, { fire: true })).toBe(`${s}Fire`);
        expect(gun(`${s}Idle`, { reload: true })).toBe(`${s}Reload`);
        expect(gun(`${s}Fire`, {})).toBeNull();
        expect(gun(`${s}Fire`, { fire: true })).toBe(`${s}Fire`);
        expect(gun(`${s}Fire`, { reload: true })).toBe(`${s}Reload`);
        expect(gun(`${s}Fire`, {}, 1)).toBe(`${s}Idle`);
        // A shot held at the end of a shot: the next shot
        expect(gun(`${s}Fire`, { fire: true }, 1)).toBe(`${s}Fire`);
        // No shot mid-reload: a request's wait takes it once the reload has ended
        expect(gun(`${s}Reload`, { fire: true })).toBeNull();
        expect(gun(`${s}Reload`, {}, 1)).toBe(`${s}Idle`);
        // The holster mid-shot or mid-reload, over a shot asked in the same frame
        for (const from of [`${s}Fire`, `${s}Reload`]) {
          expect(gun(from, { stance: 'UNARMED', fire: true }), from).toBe(`${s}Unequip`);
        }
        // Not from the draw: a request waits for its end
        expect(gun(`${s}Equip`, { fire: true })).toBeNull();
      }
      // The aim stays on through both, in the pistol's stance
      expect(fireAt('pistolAim', { stance: 'PISTOL', fire: true }, 0.5, aim)).toBeNull();
    });

    it('enters the full-body actions from idle alone, unarmed, no gesture playing', () => {
      for (const name of ['interactLow', 'throw', 'dance']) {
        expect(fire('idle', { [name]: true }), name).toBe(name);
        expect(fire('idle', { [name]: true, upperOn: true }), name).toBeNull();
        expect(fire('idle', { [name]: true, oneHandOn: true }), name).toBeNull();
        expect(fire('idle', { [name]: true, gestureOn: true }), name).toBeNull();
        // Standing only: a move asked wins
        expect(fire('idle', { ...STANDING, intentForward: 1, [name]: true }), name).toBe(
          'move start: jogStartFwd'
        );
        for (const from of ['move loop', 'crouchIdle', 'turnLeft90', 'landHard']) {
          expect(
            fire(from, { [name]: true, crouchBlend: 1, wantsCrouch: from === 'crouchIdle' }),
            `${from} ${name}`
          ).not.toBe(name);
        }
      }
    });

    it("ends the base's actions in idle, or cuts them by a move, a crouch, a fall or stopAction", () => {
      for (const name of BODY_ACTIONS) {
        expect(fire(name, {}), name).toBeNull();
        expect(fireAt(name, {}, 1, base), name).toBe(name === 'dance' ? null : 'idle');
        expect(fire(name, { ...STANDING, intentForward: 1 }), name).toBe('move start: jogStartFwd');
        expect(fire(name, { speed: 3, velocityForward: 3, targetSpeed: 3 }), name).toBe(
          'move loop'
        );
        expect(fire(name, { wantsCrouch: true }), name).toBe('crouchEnter');
        expect(fire(name, { ...STANDING, intentForward: 1, wantsCrouch: true }), name).toBe(
          'crouchMove'
        );
        expect(fire(name, { locomotionState: 'FALL', groundGap: 1 }), name).toBe('air');
        expect(fire(name, { stopAction: true }), name).toBe('idle');
        // The any-state rows as anywhere
        expect(fire(name, { takeOff: true }), name).toBe('jumpStart');
        expect(fire(name, { locomotionState: 'TUMBLE' }), name).toBe('tumble');
      }
    });

    it('writes bodyAction in every base AnimState, true in the actions', () => {
      const bodyAction = graph.valueSlots.get('bodyAction')!;
      const written = base.states.map((state, s) => {
        const k = Array.from(state.onEnterSlots).indexOf(bodyAction);
        return [nameOf(s), k < 0 ? null : state.onEnterValues[k]] as const;
      });
      expect(
        written.filter(([name, value]) => value === null && !name.includes(' stop: '))
      ).toEqual([]);
      // A death (p406 T9): the hits still land on the dying
      expect(written.filter(([, value]) => value === 1).map(([name]) => name)).toEqual([
        'death',
        ...BODY_ACTIONS,
      ]);
      // The carries' halves in the upper layers aren't full body (U23)
      for (const name of ['carryPickUp', 'carryPutDown']) {
        expect(writesVar(base, name, 'fullBody'), name).toBe(0);
      }
      // carryOn: the two-hand carry's idle alone, which a put-down starts from
      for (const state of upper.states) {
        expect(writesVar(upper, state.name, 'carryOn'), state.name).toBe(
          state.name === 'carryIdle' ? 1 : 0
        );
      }
    });

    describe("the carries' ways in and out", () => {
      const up = (from: string, set: Values, phase = 0.5) => fireAt(from, set, phase, upper);
      const one = (from: string, set: Values, phase = 0.5) => fireAt(from, set, phase, oneHand);

      it('picks up on both layers in one frame: the base first, its bodyAction the stance layer’s cue', () => {
        expect(fire('idle', { pickUpCarry: true })).toBe('carryPickUp');
        expect(fire('idle', { pickUpCarryOneHand: true })).toBe('carryOneHandPickUp');
        // Both asked: the two-hand one, which the one-hand layer's guard then refuses
        expect(fire('idle', { pickUpCarry: true, pickUpCarryOneHand: true })).toBe('carryPickUp');
        expect(fire('idle', { pickUpCarry: true, upperOn: true })).toBeNull();
        expect(fire('idle', { pickUpCarry: true, oneHandOn: true })).toBeNull();
        // The same frame, after the base's row wrote bodyAction
        expect(up('holstered', { pickUpCarry: true, bodyAction: true })).toBe('carryEquip');
        expect(one('holstered', { pickUpCarryOneHand: true, bodyAction: true })).toBe(
          'carryOneHandEquip'
        );
        // A request waiting through another body action doesn't start the stance layer's half:
        // a throw (full body), the other carry's put-down (its layer on)
        expect(up('holstered', { pickUpCarry: true })).toBeNull();
        expect(up('holstered', { pickUpCarry: true, bodyAction: true, fullBody: true })).toBeNull();
        expect(
          up('holstered', { pickUpCarry: true, bodyAction: true, oneHandOn: true })
        ).toBeNull();
        expect(
          one('holstered', { pickUpCarryOneHand: true, bodyAction: true, upperOn: true })
        ).toBeNull();
        // Over the draw a stance would start in the same frame
        expect(up('holstered', { pickUpCarry: true, bodyAction: true, stance: 'PISTOL' })).toBe(
          'carryEquip'
        );
      });

      it("goes on into the carry's idle when the stance is set by its end, else holstered", () => {
        const carrying = { stance: 'CARRY', bodyAction: true };
        expect(up('carryEquip', carrying)).toBeNull();
        // The base's row to idle wrote bodyAction false first: the end's row wins over the cut
        expect(up('carryEquip', { stance: 'CARRY' }, 1)).toBe('carryIdle');
        expect(up('carryEquip', {}, 1)).toBe('holstered');
        expect(one('carryOneHandEquip', { stance: 'CARRY_ONE_HAND' }, 1)).toBe('carryOneHandIdle');
        expect(one('carryOneHandEquip', {}, 1)).toBe('holstered');
        // The base: back to idle at its end
        expect(fireAt('carryPickUp', {}, 1, base)).toBe('idle');
      });

      it('is cut on both layers by a move, by the stance after the grip', () => {
        expect(fire('carryPickUp', { ...STANDING, intentForward: 1 })).toBe(
          'move start: jogStartFwd'
        );
        // Before the grip (the stance not set yet): holstered; after it, the carry's idle
        expect(up('carryEquip', {})).toBe('holstered');
        expect(up('carryEquip', { stance: 'CARRY' })).toBe('carryIdle');
        expect(one('carryOneHandEquip', {})).toBe('holstered');
        expect(one('carryOneHandEquip', { stance: 'CARRY_ONE_HAND' })).toBe('carryOneHandIdle');
      });

      it("puts down from the carry's idle, cut before the release back into it", () => {
        const holding = { stance: 'CARRY', carryOn: true, upperOn: true };
        expect(fire('idle', { ...holding, putDownCarry: true })).toBe('carryPutDown');
        // A pistol still holstering after a switch to CARRY (upperOn, not carryOn): no put-down
        expect(fire('idle', { stance: 'CARRY', upperOn: true, putDownCarry: true })).toBeNull();
        expect(fire('idle', { ...holding, putDownCarry: true, stance: 'UNARMED' })).toBeNull();
        expect(
          fire('idle', { stance: 'CARRY_ONE_HAND', oneHandOn: true, putDownCarryOneHand: true })
        ).toBe('carryOneHandPutDown');
        expect(up('carryIdle', { stance: 'CARRY', putDownCarry: true, bodyAction: true })).toBe(
          'carryUnequip'
        );
        expect(up('carryIdle', { stance: 'CARRY', putDownCarry: true })).toBeNull();
        expect(
          one('carryOneHandIdle', {
            stance: 'CARRY_ONE_HAND',
            putDownCarryOneHand: true,
            bodyAction: true,
          })
        ).toBe('carryOneHandUnequip');
        // Playing, whatever the stance; at its end holstered
        expect(up('carryUnequip', { stance: 'UNARMED', bodyAction: true })).toBeNull();
        expect(up('carryUnequip', { stance: 'UNARMED' }, 1)).toBe('holstered');
        expect(one('carryOneHandUnequip', {}, 1)).toBe('holstered');
        // Cut before the release (the item still held, the stance the carry's), or after it
        expect(up('carryUnequip', { stance: 'CARRY' })).toBe('carryIdle');
        expect(up('carryUnequip', { stance: 'UNARMED' })).toBe('holstered');
        expect(one('carryOneHandUnequip', { stance: 'CARRY_ONE_HAND' })).toBe('carryOneHandIdle');
      });

      it('takes a carry by the stance alone (an item got on the move), not during a body action', () => {
        expect(up('holstered', { stance: 'CARRY' })).toBe('carryIdle');
        expect(up('holstered', { stance: 'CARRY', bodyAction: true })).toBeNull();
        expect(one('holstered', { stance: 'CARRY_ONE_HAND' })).toBe('carryOneHandIdle');
        expect(one('holstered', { stance: 'CARRY_ONE_HAND', bodyAction: true })).toBeNull();
      });
    });
  });

  // p386 U29-U31
  describe('the hits and the breath', () => {
    const HITS = ['hitHead', 'hitStomach', 'hitShoulderLeft', 'hitShoulderRight', 'hitChest'];
    const DEGREES = Math.PI / 180;
    /** Where a hit from `degrees` (positive left) at an area goes from an AnimState */
    const from = (state: string, hitArea: string, degrees: number, set: Values = {}) =>
      fireAt(state, { hit: true, hitArea, hitYaw: degrees * DEGREES, ...set }, 0.5, hit);

    it('go over everything in MESH, on the spine, the neck and the head alone', () => {
      for (const layer of [breath, hit]) {
        expect(layer).toMatchObject({ maskName: 'torso', isMeshSpace: true, isAdditive: true });
        expect(layer.mask).toEqual([
          { role: 'SPINE_1', weight: 1 },
          { role: 'LEFT_SHOULDER', weight: 0 },
          { role: 'RIGHT_SHOULDER', weight: 0 },
        ]);
      }
      for (const [rig, roles] of RIG_ROLES) {
        for (const { role } of hit.mask!) expect(roles[role!], `${rig} ${role}`).toBeTruthy();
      }
    });

    it('are off by default: nothing hit, no exertion', () => {
      expect(weightOf(hit, {})).toBe(0);
      expect(weightOf(breath, {})).toBe(0);
      expect(hit.states[hit.entry].name).toBe('none');
      expect(definition.facts!.hitStrength).toEqual({ type: 'NUMBER', default: 1 });
    });

    it('breathes by the exertion, less while a gun aims, not in the full-body AnimStates', () => {
      expect(weightOf(breath, { exertion: 0.5 })).toBeCloseTo(0.35);
      expect(weightOf(breath, { exertion: 1, aimOn: true })).toBeCloseTo(0.28);
      expect(weightOf(breath, { exertion: 1, fullBody: true })).toBe(0);
      expect(breath.weightRate).toBe(2);
      // About the middle of its swing, not its first frame
      expect(graph.slots[breath.referenceSlot]).toBe('breathHeavy');
      expect(breath.referenceTime).toBe(0.95);
      const speed = graph.expressions.find(({ slot }) => slot === breath.states[0].speedSlot)!;
      evaluateAnimValue(speed.program, valuesOf({ exertion: 1 }), stack);
      expect(stack[0]).toBeCloseTo(1.4);
    });

    it("plays each hit once from its own clip's end, the action hit, eased in", () => {
      expect(hit.weightRate).toBeCloseTo(1 / 0.06);
      expect(hit.states.map(({ name }) => name)).toEqual(['none', ...HITS]);
      for (const name of HITS) {
        const state = hit.states.find((s) => s.name === name)!;
        expect(state, name).toMatchObject({ loop: 'ONCE', reference: ANIM_REFERENCE.END });
        expect(graph.slots[state.slots[0]]).toBe(name);
        expect(writesVar(hit, name, 'hitOn'), name).toBe(1);
        expect(fireAt(name, {}, 0.99, hit), name).toBeNull();
        expect(fireAt(name, {}, 1, hit), name).toBe('none');
      }
      expect(writesVar(hit, 'none', 'hitOn')).toBe(0);
      // Held at its own reference: it adds nothing while the weight eases out after a hit
      expect(hit.states[0]).toMatchObject({ speed: 0, reference: ANIM_REFERENCE.START });
      expect(fireAt('none', {}, 1, hit)).toBeNull();
    });

    it('picks the clip by the area and the direction, from any AnimState and from itself', () => {
      for (const state of ['none', ...HITS]) {
        for (const degrees of [0, 90, -90, 180]) {
          expect(from(state, 'CHEST', degrees)).toBe('hitChest');
          expect(from(state, 'HEAD', degrees)).toBe('hitHead');
        }
        // A stomach's bend is for a hit from ahead
        expect(from(state, 'STOMACH', 50)).toBe('hitStomach');
        for (const degrees of [70, 180]) expect(from(state, 'STOMACH', degrees)).toBe('hitChest');
        // A left shoulder pushed from behind turns the chest as the right one from ahead
        expect(from(state, 'LEFT_SHOULDER', -50)).toBe('hitShoulderLeft');
        expect(from(state, 'LEFT_SHOULDER', 90)).toBe('hitChest');
        expect(from(state, 'LEFT_SHOULDER', 170)).toBe('hitShoulderRight');
        expect(from(state, 'RIGHT_SHOULDER', 50)).toBe('hitShoulderRight');
        expect(from(state, 'RIGHT_SHOULDER', -90)).toBe('hitChest');
        expect(from(state, 'RIGHT_SHOULDER', -170)).toBe('hitShoulderLeft');
      }
      // Against the visual: it lags the body by 90°, so a hit ahead of the body is at its right
      expect(from('none', 'STOMACH', 0, { yawDrift: 90 * DEGREES })).toBe('hitChest');
      expect(from('none', 'STOMACH', 90, { yawDrift: 90 * DEGREES })).toBe('hitStomach');
    });

    it('takes a hit in a body action, not in a tumble, a roll, a hard landing or a slide', () => {
      expect(from('none', 'CHEST', 0, { fullBody: true })).toBeNull();
      expect(from('none', 'CHEST', 0, { fullBody: true, bodyAction: true })).toBe('hitChest');
      expect(weightOf(hit, { hitOn: true })).toBe(1);
      expect(weightOf(hit, { hitOn: true, hitStrength: 0.3 })).toBeCloseTo(0.3);
      expect(weightOf(hit, { hitOn: true, fullBody: true })).toBe(0);
      expect(weightOf(hit, { hitOn: true, fullBody: true, bodyAction: true })).toBe(1);
      expect(fireAt('none', { hitArea: 'HEAD' }, 0.5, hit)).toBeNull();
    });

    it("turns to the hit's direction, less the visual's lag and the aim's turn", () => {
      const turnOf = (set: Values) => {
        const slots = hit.states.slice(1).map(({ turnSlot }) => turnSlot);
        const results = slots.map((slot) => {
          const { program } = graph.expressions.find((e) => e.slot === slot)!;
          evaluateAnimValue(program, valuesOf(set), stack);
          return stack[0];
        });
        expect(new Set(results).size).toBe(1);
        return results[0];
      };
      expect(turnOf({ hitYaw: 1 })).toBeCloseTo(1);
      expect(turnOf({ hitYaw: 1, yawDrift: 0.4 })).toBeCloseTo(0.6);
      // An aim at 60° with its gun out: AIM_YAW turns the chest, the hit's lean with it
      const aimYaw = 60 * DEGREES;
      expect(turnOf({ hitYaw: 1, aimYaw })).toBeCloseTo(1);
      const pistol = { aimOn: true, aimYawOffset: 0.115 };
      expect(turnOf({ hitYaw: 1, aimYaw, ...pistol })).toBeCloseTo(1 - (aimYaw - 0.115));
      // The rifle's idle points straight ahead
      expect(turnOf({ hitYaw: 1, aimYaw, aimOn: true })).toBeCloseTo(1 - aimYaw);
      // The lag is in both: it cancels
      expect(turnOf({ hitYaw: 1, aimYaw, ...pistol, yawDrift: 0.4 })).toBeCloseTo(
        1 - (aimYaw - 0.115)
      );
      // Clamped as the AIM_YAW is
      expect(turnOf({ hitYaw: 0, aimYaw: 3, aimOn: true })).toBeCloseTo(-Math.PI / 2, 3);
      expect(modifierOf('AIM_YAW').maxAngle).toBeCloseTo(Math.PI / 2);
    });
  });

  it("slides past 0.05 s of SLIDE, riding out the body's short falls and steps", () => {
    const moving = { speed: 4, velocityForward: 4, targetSpeed: 4 };
    expect(fire('move loop', { ...moving, locomotionState: 'SLIDE' })).toBeNull();
    // A steep face's SLIDE lasts 6-9 steps between its hops (the showcase's row)
    expect(
      fire('move loop', { ...moving, locomotionState: 'SLIDE', locomotionStateTime: 0.07 })
    ).toBe('slide start: slideStart');
    expect(
      fire('move loop', { ...moving, locomotionState: 'SLIDE', locomotionStateTime: 0.2 })
    ).toBe('slide start: slideStart');
    expect(fire('air', { locomotionState: 'SLIDE', locomotionStateTime: 0.2 })).toBe(
      'slide start: slideStart'
    );
    // The ramp's bounces: falls of 17 steps, the ground for 6
    expect(fire('slide loop', { locomotionState: 'FALL', locomotionStateTime: 0.3 })).toBeNull();
    expect(fire('slide loop', { locomotionState: 'IDLE', locomotionStateTime: 0.1 })).toBeNull();
    // Off the slope: the exit; off a drop: the air
    expect(fire('slide loop', { locomotionState: 'IDLE', locomotionStateTime: 0.4 })).toBe(
      'slideExit'
    );
    expect(fire('slide loop', { locomotionState: 'FALL', locomotionStateTime: 0.5 })).toBe('air');
    // The exit isn't restarted by the body's next state (a move asked), only by a slide again
    expect(fire('slideExit', { ...moving, locomotionState: 'WALK' })).toBeNull();
    expect(fire('slideExit', { locomotionState: 'SLIDE', locomotionStateTime: 0.2 })).toBe(
      'slide start: slideStart'
    );
  });

  it('tumbles with the body, then gets up by the side it lies on, a move cutting it', () => {
    expect(fire('tumble', { locomotionState: 'TUMBLE', locomotionStateTime: 2 })).toBeNull();
    // The four tumblers' sides (AirMotionRapier.test.ts): back, front, either side
    expect(fire('tumble', { locomotionState: 'GET_UP', faceUp: 0.94 })).toBe('getUpBack');
    expect(fire('tumble', { locomotionState: 'GET_UP', faceUp: -0.83 })).toBe('getUpFront');
    expect(fire('tumble', { locomotionState: 'GET_UP', faceUp: -0.3 })).toBe('getUpFront');
    expect(fire('tumble', { locomotionState: 'GET_UP', faceUp: 0.22 })).toBe('getUpBack');
    expect(fire('move loop', { speed: 5, locomotionState: 'TUMBLE' })).toBe('tumble');
    // Once the body is up
    expect(fire('getUpFront', { ...STANDING, locomotionState: 'GET_UP' })).toBeNull();
    expect(fire('getUpBack', { ...STANDING, intentForward: 1 })).toBe('move start: jogStartFwd');
    expect(fire('getUpBack', {})).toBeNull();
  });

  // p406 Phase 4 (H7)
  it('hands the base to a ragdoll from anywhere, and back into the get-up of the side it chose', () => {
    // The Facts as the ragdoll's runtime needs them
    expect(definition.facts?.ragdoll).toEqual({ type: 'BOOL' });
    expect(graph.valueSlots.get('ragdoll')).toBeLessThan(graph.factCount);
    expect(graph.valueSlots.get('ragdollGetUp')).toBeLessThan(graph.factCount);
    expect(definition.facts?.ragdollGetUp).toEqual({
      type: 'ENUM',
      names: ['NONE', 'FRONT', 'BACK'],
    });
    // The tumble's loop: the pose the ragdoll blends from; full body, not in the air, no action
    const ragdoll = stateOf('ragdoll');
    expect(Array.from(ragdoll.slots, (slot) => graph.slots[slot])).toEqual(['tumbleLoop']);
    // The visual keeps its yaw as it lies (a get-up at the capsule hands over the ragdoll's heading)
    expect(ragdoll.yaw).toBe(ANIM_YAW.HOLD);
    expect(writesVar(base, 'ragdoll', 'fullBody')).toBe(1);
    expect(writesVar(base, 'ragdoll', 'bodyAction')).toBe(0);
    expect(writesVar(base, 'ragdoll', 'airborne')).toBe(0);

    // In from anywhere, over the tumble and a take-off, at once (the ragdoll's blend is the way in)
    for (const from of [
      'idle',
      'move loop',
      'move start: jogStartFwd',
      'crouchMove',
      'air',
      'landHard',
      'slide loop',
      'tumble',
      'getUpFront',
      'getUpBack',
      'dance',
    ]) {
      expect(fire(from, { ragdoll: true }), from).toBe('ragdoll');
      expect(fire(from, { ragdoll: true, locomotionState: 'TUMBLE' }), from).toBe('ragdoll');
      expect(fire(from, { ragdoll: true, takeOff: true }), from).toBe('ragdoll');
    }
    const into = base.rows[base.states.indexOf(stateOf('idle'))].find(
      (row) => row.to === base.states.indexOf(ragdoll)
    )!;
    expect(into).toMatchObject({ isAny: true, priority: 3, duration: 0 });

    // Nothing leaves it on the capsule's state: a VISUAL one's held capsule (IDLE), a SIMULATED
    // one's detached one (TUMBLE), or whatever the body does meanwhile
    const held: Values[] = [
      {},
      { locomotionState: 'IDLE', isGrounded: true },
      { locomotionState: 'TUMBLE', locomotionStateTime: 3 },
      { locomotionState: 'GET_UP' },
      { locomotionState: 'SLIDE', locomotionStateTime: 1 },
      { locomotionState: 'FALL', groundGap: 2 },
      { takeOff: true },
      { land: true, landSpeed: 8 },
      { ...STANDING, intentForward: 1 },
      { wantsCrouch: true },
      { stopAction: true },
      // A stop's side written before the hand-over's false (it never is: both at once)
      { ragdollGetUp: 'FRONT' },
    ];
    for (const set of held) {
      expect(fire('ragdoll', { ...set, ragdoll: true }), JSON.stringify(set)).toBeNull();
    }

    // Out at the hand-over, by its side, the controller getting up at the capsule's place
    const handBack = { ragdoll: false, locomotionState: 'GET_UP' };
    expect(fire('ragdoll', { ...handBack, ragdollGetUp: 'FRONT' })).toBe('getUpFront');
    expect(fire('ragdoll', { ...handBack, ragdollGetUp: 'BACK', faceUp: -1 })).toBe('getUpBack');
    expect(fire('ragdoll', { ...handBack, ragdollGetUp: 'NONE' })).toBe('idle');
    // Without a get-up (getUp: false): idle, over the tumble's row while a detached capsule still
    // reads TUMBLE (its tick takes the place at the next step)
    expect(fire('ragdoll', { ragdoll: false, locomotionState: 'TUMBLE' })).toBe('idle');
    expect(
      fire('ragdoll', { ragdoll: false, ragdollGetUp: 'BACK', locomotionState: 'TUMBLE' })
    ).toBe('getUpBack');
    const rows = base.rows[base.states.indexOf(ragdoll)];
    for (const getUp of ['getUpFront', 'getUpBack']) {
      expect(
        rows.find((row) => row.to === base.states.indexOf(stateOf(getUp))),
        getUp
      ).toMatchObject({ priority: 3, duration: 0.4, kind: ANIM_TRANSITION_KIND.INERTIALIZE });
    }
    // The get-ups go on as a tumble's do
    expect(fire('getUpBack', { ...STANDING, intentForward: 1 })).toBe('move start: jogStartFwd');
    expect(fireAt('getUpFront', {}, 1, base)).toBe('idle');

    // Every other any-state row waits for the ragdoll's end; the hits' are the full body's
    const anyRows = base.rows[base.states.indexOf(stateOf('idle'))].filter(({ isAny }) => isAny);
    expect(anyRows.length).toBe(6);
    for (const row of anyRows) {
      if (row === into) continue;
      const set = { ragdoll: true, takeOff: true, speed: 3, locomotionStateTime: 1 };
      for (const locomotionState of ['TUMBLE', 'SLIDE']) {
        expect(
          evaluateCondition(row.condition!, valuesOf({ ...set, locomotionState }), stack)
        ).toBe(false);
      }
    }
    expect(fire('none', { hit: true, fullBody: true }, -1, hit)).toBeNull();
  });

  // p406 Phase 5 (T9)
  it('plays the death clip from anywhere while dead, until its ragdoll takes over', () => {
    expect(definition.facts?.dead).toEqual({ type: 'BOOL' });
    expect(graph.valueSlots.get('dead')).toBeLessThan(graph.factCount);
    const death = stateOf('death');
    expect(Array.from(death.slots, (slot) => graph.slots[slot])).toEqual(['death']);
    expect(death).toMatchObject({
      loop: 'ONCE',
      yaw: ANIM_YAW.BODY,
      tilt: ANIM_TILT.BODY,
      height: ANIM_HEIGHT.BODY,
    });
    expect(writesVar(base, 'death', 'fullBody')).toBe(1);
    expect(writesVar(base, 'death', 'bodyAction')).toBe(1);
    expect(writesVar(base, 'death', 'airborne')).toBe(0);

    // In from anywhere, over the tumble, a take-off and a slide, the ragdoll's row over it
    const froms = [
      'idle',
      'move loop',
      'move start: jogStartFwd',
      'crouchMove',
      'air',
      'landHard',
      'slide loop',
      'tumble',
      'getUpFront',
      'dance',
      'carryPickUp',
    ];
    for (const from of froms) {
      expect(fire(from, { dead: true }), from).toBe('death');
      expect(fire(from, { dead: true, locomotionState: 'TUMBLE' }), from).toBe('death');
      expect(fire(from, { dead: true, takeOff: true, speed: 3 }), from).toBe('death');
      expect(
        fire(from, { dead: true, locomotionState: 'SLIDE', locomotionStateTime: 1 }),
        from
      ).toBe('death');
      expect(fire(from, { dead: true, ragdoll: true }), from).toBe('ragdoll');
    }
    const into = base.rows[base.states.indexOf(stateOf('idle'))].find(
      (row) => row.to === base.states.indexOf(death)
    )!;
    expect(into).toMatchObject({
      isAny: true,
      priority: 4,
      duration: 0.2,
      kind: ANIM_TRANSITION_KIND.INERTIALIZE,
    });
    // A dead ragdoll stays in ragdoll: nothing takes it back into the clip
    expect(fire('ragdoll', { dead: true, ragdoll: true })).toBeNull();

    // Out only by the ragdoll's start, or by a cancel (dead false) into idle: not by the held
    // capsule's state, a take-off, a land, a move, a crouch or an action
    const held: Values[] = [
      {},
      { locomotionState: 'IDLE', isGrounded: true },
      { locomotionState: 'TUMBLE', locomotionStateTime: 3 },
      { locomotionState: 'SLIDE', locomotionStateTime: 1 },
      { locomotionState: 'FALL', groundGap: 2 },
      { takeOff: true, speed: 3 },
      { land: true, landSpeed: 8 },
      { ...STANDING, intentForward: 1 },
      { wantsCrouch: true },
      { stopAction: true },
    ];
    for (const set of held) {
      expect(fire('death', { ...set, dead: true }), JSON.stringify(set)).toBeNull();
    }
    expect(fireAt('death', { dead: true }, 1, base)).toBeNull();
    expect(fire('death', { dead: true, ragdoll: true })).toBe('ragdoll');
    expect(fire('death', {})).toBe('idle');
    expect(fire('death', { locomotionState: 'TUMBLE' })).toBe('idle');
    const out = base.rows[base.states.indexOf(death)].filter(({ isAny }) => !isAny);
    expect(out.map((row) => nameOf(row.to))).toEqual(['idle']);
    expect(out[0]).toMatchObject({
      priority: 3,
      duration: 0.3,
      kind: ANIM_TRANSITION_KIND.INERTIALIZE,
    });

    // While dead no other any-state row fires: the tumble, the take-offs and the slide
    const anyRows = base.rows[base.states.indexOf(stateOf('idle'))].filter(({ isAny }) => isAny);
    for (const row of anyRows) {
      if (row === into) continue;
      const set = { dead: true, takeOff: true, speed: 3, locomotionStateTime: 1 };
      for (const locomotionState of ['TUMBLE', 'SLIDE']) {
        expect(
          evaluateCondition(row.condition!, valuesOf({ ...set, locomotionState }), stack),
          `${anyRows.indexOf(row)} ${locomotionState}`
        ).toBe(false);
      }
    }
    // The upper layers are off (fullBody); the hits' layer takes a hit (bodyAction)
    expect(weightOf(upper, { upperOn: true, fullBody: true })).toBe(0);
    expect(weightOf(hit, { hitOn: true, fullBody: true, bodyAction: true })).toBe(1);
  });

  describe('the ground ahead', () => {
    /** A fall 0.1 s from the floor at 9 m/s down, which lands under the tumble's speed */
    const near = { fallSpeed: 9, timeToGround: 0.1, impactSpeed: 8, tumbleSpeed: 9 };

    it('reaches for the ground under 0.15 s from it, or braces past the tumble speed', () => {
      expect(fire('air', near)).toBe('landReach');
      expect(fire('air', { ...near, timeToGround: 0.2 })).toBeNull();
      // The Fact's default (no character yet): no reach
      expect(fire('air', { fallSpeed: 9 })).toBeNull();
      expect(fire('air', { ...near, impactSpeed: 10.5 })).toBe('tumbleBrace');
      // From a take-off playing on into the fall
      for (const from of ['jumpStart', 'jumpStartRunning']) {
        expect(fire(from, { ...near, impactSpeed: 10.5 }), from).toBe('tumbleBrace');
        expect(fire(from, near), from).toBeNull();
      }
      // A landing in the same frame is the landing
      expect(fire('air', { ...near, land: true, landSpeed: 5 })).toBe('idle');
    });

    it("reaches by Jump_Land's phase up to its contact, held there once down", () => {
      const reach = stateOf('landReach');
      const phase = graph.expressions.find(({ slot }) => slot === reach.phaseSlot)!;
      const phaseOf = (set: Values) => {
        evaluateAnimValue(phase.program, valuesOf(set), stack);
        return stack[0];
      };
      expect(phaseOf({ timeToGround: 0.15 })).toBe(0);
      expect(phaseOf({ timeToGround: 0.075 })).toBeCloseTo(0.053 / 2);
      expect(phaseOf({ timeToGround: 0 })).toBeCloseTo(0.053);
      // Down before the landing's trigger: the fall's time gone (Infinity), the contact held
      expect(phaseOf({ timeToGround: Infinity, isGrounded: true })).toBeCloseTo(0.053);
      expect(stateOf('tumbleBrace').startPhase).toBe(0);
    });

    it("lands from the reach and the brace as from the air; the tumble's row wins", () => {
      for (const from of ['landReach', 'tumbleBrace']) {
        expect(fire(from, { land: true, landSpeed: 4.95 }), from).toBe('idle');
        expect(fire(from, { land: true, landSpeed: 7 }), from).toBe('landHard');
        expect(fire(from, { land: true, landSpeed: 7, speed: 5 }), from).toBe('roll');
        expect(fire(from, { land: true, landSpeed: 5, speed: 5, targetSpeed: 5 }), from).toBe(
          'move loop'
        );
        expect(fire(from, { land: true, landSpeed: 10.5, locomotionState: 'TUMBLE' }), from).toBe(
          'tumble'
        );
        expect(fire(from, { locomotionState: 'TUMBLE' }), from).toBe('tumble');
        // Down without the trigger (hidden at the landing): idle after 0.2 s
        expect(fire(from, { locomotionStateTime: 0.3 }), from).toBe('idle');
        // Past an edge the floor's gone: back to the air, but not once the body is down
        expect(
          fire(from, { fallSpeed: 9, timeToGround: Infinity, locomotionState: 'FALL' }),
          from
        ).toBe('air');
        expect(fire(from, { timeToGround: Infinity, locomotionState: 'FALL' }), from).toBeNull();
        expect(fire(from, { ...near, locomotionState: 'FALL' }), from).toBeNull();
      }
    });
  });

  it("gives the air's and the ground's AnimStates their start phases, yaw and tilt", () => {
    expect(stateOf('jumpStart').startPhase).toBeCloseTo(0.1 / 1.333, 2);
    expect(stateOf('jumpStartRunning').startPhase).toBeCloseTo(0.633 / 1.233, 2);
    expect(stateOf('landHard').startPhase).toBeCloseTo(0.067 / 1.267, 2);
    expect(stateOf('roll')).toMatchObject({
      matchDistance: ANIM_DISTANCE.START,
      yaw: ANIM_YAW.TRAVEL,
    });
    for (const part of ['slide start: slideStart', 'slide loop', 'slideExit']) {
      expect(stateOf(part), part).toMatchObject({ yaw: ANIM_YAW.TRAVEL, tilt: ANIM_TILT.GROUND });
    }
    // The get-ups face as the body lay while it rights itself: HOLD, the drift unclamped
    for (const getUp of ['getUpFront', 'getUpBack']) {
      expect(stateOf(getUp), getUp).toMatchObject({
        speed: 1.5,
        yaw: ANIM_YAW.HOLD,
        tilt: ANIM_TILT.UPRIGHT,
      });
    }
    expect(graph.driftMaxYaw).toBeCloseTo(Math.PI, 12);
    expect(stateOf('tumble')).toMatchObject({ yaw: ANIM_YAW.BODY, tilt: ANIM_TILT.BODY });
  });

  describe('the crouch', () => {
    const MOVING = { speed: 0.7, velocityForward: 0.7, targetSpeed: 1, intentForward: 1 };
    /** A phase-matched AnimState's phase at `set`'s values */
    const phaseOf = (name: string, set: Values) => {
      const { phaseSlot } = stateOf(name);
      const values = valuesOf(set);
      const expression = graph.expressions.find(({ slot }) => slot === phaseSlot);
      if (!expression) return values[phaseSlot];
      evaluateAnimValue(expression.program, values, stack);
      return stack[0];
    };

    it('enters standing still by the enter clip at the blend, moving by the crouch move', () => {
      expect(fire('idle', { wantsCrouch: true, crouchBlend: 0.07 })).toBe('crouchEnter');
      expect(fire('idle', { ...MOVING, wantsCrouch: true })).toBe('crouchMove');
      // Over a move asked: the crouch's rows come first
      expect(fire('idle', { ...STANDING, wantsCrouch: true })).toBe('crouchMove');
      expect(fire('turnLeft90', { wantsCrouch: true })).toBe('crouchEnter');
      // Over the move Phrase's stop
      expect(fire('move loop', { speed: 1, velocityForward: 1, wantsCrouch: true })).toBe(
        'crouchMove'
      );
      expect(fire('move start: walkStartFwd', { ...MOVING, wantsCrouch: true })).toBe('crouchMove');
    });

    it('plays the enter and the exit at the blend, either way, to the end they reach', () => {
      expect(phaseOf('crouchEnter', { crouchBlend: 0.4 })).toBe(0.4);
      expect(phaseOf('crouchExit', { crouchBlend: 0.4 })).toBeCloseTo(0.6, 9);
      for (const name of ['crouchEnter', 'crouchExit']) {
        expect(stateOf(name), name).toMatchObject({ loop: 'ONCE', yaw: ANIM_YAW.HOLD });
      }
      // Mid-blend, whichever way it goes: no row
      expect(fire('crouchEnter', { wantsCrouch: true, crouchBlend: 0.5 })).toBeNull();
      expect(fire('crouchEnter', { wantsCrouch: false, crouchBlend: 0.5 })).toBeNull();
      expect(fire('crouchEnter', { wantsCrouch: true, crouchBlend: 1 })).toBe('crouchIdle');
      expect(fire('crouchEnter', { wantsCrouch: false, crouchBlend: 0 })).toBe('idle');
      expect(fire('crouchEnter', { ...MOVING, wantsCrouch: true, crouchBlend: 0.5 })).toBe(
        'crouchMove'
      );
      expect(fire('crouchExit', { crouchBlend: 0.5 })).toBeNull();
      expect(fire('crouchExit', { crouchBlend: 0 })).toBe('idle');
      // Back down: a stand-up blocked, or the crouch asked again
      expect(fire('crouchExit', { wantsCrouch: true, crouchBlend: 1 })).toBe('crouchIdle');
      expect(fire('crouchExit', { ...MOVING, crouchBlend: 0.5 })).toBe('move start: walkStartFwd');
      expect(fire('crouchExit', { ...MOVING, wantsCrouch: true, crouchBlend: 0.5 })).toBe(
        'crouchMove'
      );
    });

    it('holds crouched, turning in place as idle does, standing up when let go', () => {
      const crouched = { wantsCrouch: true, crouchBlend: 1 };
      expect(fire('crouchIdle', crouched)).toBeNull();
      expect(fire('crouchIdle', { ...crouched, crouchBlend: 1, wantsCrouch: false })).toBe(
        'crouchExit'
      );
      expect(fire('crouchIdle', { ...crouched, ...MOVING })).toBe('crouchMove');
      expect(fire('crouchIdle', { ...crouched, yawDrift: -1.2 })).toBe('crouchTurnLeft90');
      expect(fire('crouchIdle', { ...crouched, yawDrift: 1.2, yawRate: 1 })).toBeNull();
      expect(fire('crouchIdle', { ...crouched, yawDrift: 2.5 })).toBe('crouchTurnRight180');
      expect(stateOf('crouchIdle').yaw).toBe(ANIM_YAW.HOLD);
      for (const turn of ['crouchTurnLeft90', 'crouchTurnRight180']) {
        expect(stateOf(turn).yaw, turn).toBe(ANIM_YAW.CLIP);
        expect(fire(turn, crouched), turn).toBeNull();
        expect(fire(turn, { crouchBlend: 1 }), turn).toBe('crouchExit');
        expect(fire(turn, { ...crouched, ...MOVING }), turn).toBe('crouchMove');
      }
    });

    it("moves crouched in a blend space at the crouch ring's velocities, the idle at its centre", () => {
      const move = stateOf('crouchMove');
      expect(move.slots.length).toBe(9);
      expect(graph.slots[move.slots[0]]).toBe('crouchIdle');
      expect(move.syncGroup).toBe(graph.syncGroups.findIndex((g) => g.name === 'feet'));
      expect(move.matchSlot).toBe(graph.valueSlots.get('speed'));
      expect(fire('crouchMove', { ...MOVING, wantsCrouch: true })).toBeNull();
      expect(fire('crouchMove', { wantsCrouch: true, speed: 0.1 })).toBe('crouchIdle');
      // Standing up while moving: the move Phrase (a start under 1 m/s, its loop over it)
      expect(fire('crouchMove', { ...MOVING, wantsCrouch: false })).toBe(
        'move start: walkStartFwd'
      );
      expect(fire('crouchMove', { ...MOVING, speed: 3, velocityForward: 3 })).toBe('move loop');
      // A stand-up blocked a step or more late (the worker targets' check): the crouch let go, the
      // blend a step down and no block yet, it stays crouched
      expect(fire('crouchMove', { ...MOVING, wantsCrouch: false, crouchBlend: 0.93 })).toBeNull();
    });

    it('walks off a ledge crouched into the air', () => {
      for (const name of ['crouchEnter', 'crouchIdle', 'crouchMove', 'crouchExit']) {
        expect(fire(name, { wantsCrouch: true, locomotionState: 'FALL', groundGap: 1 }), name).toBe(
          'air'
        );
      }
    });
  });
});
