import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateCondition } from '../../src/_engine/features/animation/graph/AnimCondition';
import {
  ANIM_DISTANCE,
  ANIM_YAW,
  compileAnimGraph,
} from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import type { AnimGraphDef } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import { resolveChoice } from '../../src/_engine/features/animation/graph/Phrases';
import { HUMANOID_LOCOMOTION_DIR } from './buildHumanoidLocomotion';

// p385 Phase 2 (L16, L21): the toolkit locomotion graph's starts, stops, pivots and turns in
// place, its compiled rows and its Phrase's choices run on chosen values (the runtime's own tests
// run the machine; this one checks the graph's data says what the plan decided)

const graph = compileAnimGraph(
  JSON.parse(
    fs.readFileSync(path.join(HUMANOID_LOCOMOTION_DIR, 'humanoidLocomotion.animGraph.json'), 'utf8')
  ) as AnimGraphDef
);
const base = graph.layers[0];
const stack = new Float64Array(graph.stackSize);

/** The values: the graph's initial ones with `set`'s over them (a BOOL as true / false) */
const valuesOf = (set: Record<string, number | boolean>) => {
  const values = graph.initialValues.slice();
  for (const [name, value] of Object.entries(set)) {
    const slot = graph.valueSlots.get(name);
    if (slot === undefined) throw new Error(`no value '${name}'`);
    values[slot] = typeof value === 'boolean' ? (value ? 1 : 0) : value;
  }
  return values;
};

/** An AnimState's name, a Phrase's part with its clip slot ("move start: jogStart90L") */
const nameOf = (state: number) => {
  const { name, part, slots } = base.states[state];
  if (!part) return name;
  return part === 'loop'
    ? `${name} loop`
    : `${name} ${part.split(':')[0]}: ${graph.slots[slots[0]]}`;
};

/** Where the first row that holds from `from` goes (a row timed by its phase alone skipped: its
 * AnimState hasn't ended), its choice resolved; null for none */
const fire = (from: string, set: Record<string, number | boolean>, marker = -1) => {
  const values = valuesOf(set);
  const index = base.states.findIndex((_, s) => nameOf(s) === from);
  if (index < 0) throw new Error(`no AnimState '${from}'`);
  for (const row of base.rows[index]) {
    if (row.exitPhase >= 0 && !row.condition) continue;
    if (row.condition && !evaluateCondition(row.condition, values, stack)) continue;
    if (row.choice < 0) return nameOf(row.to);
    const candidate = resolveChoice(base.choices[row.choice], values, stack, marker);
    if (candidate) return nameOf(candidate.to);
  }
  return null;
};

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
    const byName = (name: string) =>
      base.states[base.states.findIndex((_, s) => nameOf(s) === name)];
    expect(byName('idle').yaw).toBe(ANIM_YAW.HOLD);
    expect(byName('move start: jogStart90L')).toMatchObject({
      matchDistance: ANIM_DISTANCE.START,
      yaw: ANIM_YAW.CLIP,
    });
    expect(byName('move loop')).toMatchObject({
      matchDistance: ANIM_DISTANCE.NONE,
      yaw: ANIM_YAW.BODY,
    });
    expect(byName('move stop: jogStopL')).toMatchObject({
      matchDistance: ANIM_DISTANCE.STOP,
      yaw: ANIM_YAW.BODY,
    });
    expect(byName('pivotLeft')).toMatchObject({
      matchDistance: ANIM_DISTANCE.PIVOT,
      yaw: ANIM_YAW.CLIP,
    });
    expect(byName('turnLeft90').yaw).toBe(ANIM_YAW.CLIP);
  });
});
