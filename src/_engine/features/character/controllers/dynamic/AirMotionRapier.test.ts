import * as THREE from 'three/webgpu';
import { beforeAll, describe, expect, test } from 'vitest';
import { initEnvironment, loadConfig } from '../../../../kernel/config/Config';
import { ECSWorld } from '../../../../kernel/ecs/ECS';
import { createGroupEntity, getGroupByAppId } from '../../../../kernel/scene/Group';
import { createRootScene } from '../../../../kernel/scene/Scene';
import { createPhysicsEntity } from '../../../physics/PhysicsEntity';
import { flushPhysicsEvents } from '../../../physics/PhysicsMessaging';
import { facade, getPhysicsState } from '../../../physics/PhysicsState';
import { createPhysicsWorld, initPhysics } from '../../../physics/PhysicsWorld';
import { getCharacterStepEvent } from '../../CharacterStepEvents';
import type { LocomotionState } from '../../CharacterTypes';
import { createDynamicCharacter, type DynamicCharacter } from './DynamicCharacter';

// p385 Phase 3: the capsule in the air, tumbling and sliding on the gym's ground (friction 2) with
// the gym's character config: the figures the locomotion graph's air, landings, get-ups and
// slides are built against (the plan's Phase 3 "Measured"). Every character steps together, each
// far enough from the others not to meet them.

let world: ECSWorld;
let stepsRun = 0;
const characters: DynamicCharacter[] = [];

/** A character's visual group at x, its body's centre `height` m over the ground's top (its
 * bottom at `height` - 0.8) */
const createAt = async (id: string, x: number, height: number, z = 0) => {
  createGroupEntity({ appId: `${id}Visual`, position: { x, y: height, z } });
  const dc = await createDynamicCharacter({
    id,
    visual: getGroupByAppId(`${id}Visual`)!,
    config: { height: 1.6, radius: 0.5 },
  });
  characters.push(dc);
  return dc;
};

/** The ramp's slope, degrees: steeper than `maxWalkableAngle` (45°) */
const RAMP_ANGLE = 50;
const RAMP_X = 100;

let jumper: DynamicCharacter;
let drops: { height: number; dc: DynamicCharacter }[];
let tumblers: DynamicCharacter[];
let slider: DynamicCharacter;

beforeAll(async () => {
  world = new ECSWorld();
  createRootScene();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  loadConfig({
    physics: { enabled: true, workerTarget: 'MAIN_THREAD', gravity: { x: 0, y: -9.81, z: 0 } },
  });
  await initPhysics(true);
  await createPhysicsWorld();
  // The gym's ground: a box, friction 2, its top at y = 0
  await createPhysicsEntity(
    {
      colliders: { type: 'BOX', hx: 200, hy: 0.5, hz: 50, friction: 2 },
      body: { rigidType: 'FIXED', translation: { x: 0, y: -0.5, z: 0 } },
    },
    { world }
  );
  // A ramp rising towards -x at RAMP_ANGLE from the ground at x = RAMP_X, 6 m high
  const angle = THREE.MathUtils.degToRad(RAMP_ANGLE);
  const length = 6 / Math.sin(angle);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -angle);
  const centre = new THREE.Vector3(-length / 2, 0, 0)
    .applyQuaternion(q)
    .add(new THREE.Vector3(RAMP_X, 0, 0));
  const down = new THREE.Vector3(0, -0.5, 0).applyQuaternion(q);
  await createPhysicsEntity(
    {
      colliders: {
        type: 'BOX',
        hx: length / 2,
        hy: 0.5,
        hz: 3,
        friction: 2,
        rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
      },
      body: {
        rigidType: 'FIXED',
        translation: { x: centre.x + down.x, y: centre.y + down.y, z: 0 },
      },
    },
    { world }
  );
  jumper = await createAt('jumper', 0, 0.82);
  drops = [];
  for (const [i, height] of [1, 2, 3, 4].entries()) {
    drops.push({ height, dc: await createAt(`drop${height}`, 20 + i * 5, height + 0.82) });
  }
  // Each tumbles its own way (its own random stream)
  tumblers = [];
  for (let i = 0; i < 4; i++) tumblers.push(await createAt(`tumbler${i}`, 50 + i * 8, 5.5 + 0.82));
  // Over the ramp's middle, 0.5 m above its face
  const middle = RAMP_X - (length / 2) * Math.cos(angle);
  slider = await createAt('slider', middle, 3 + 0.82 / Math.cos(angle) + 0.5);
});

/** A step's length, seconds */
const dt = () => getPhysicsState().timestepRatio;

/** One step as the MAIN_THREAD driver runs it: the events, every tick, the step */
const step = () => {
  const dt = getPhysicsState().timestepRatio;
  flushPhysicsEvents();
  for (const dc of characters) dc.controller.tick(dt, dc.intent, stepsRun);
  stepsRun++;
  facade.engAPI!.step();
};

/** A character's step events from `from` on */
const readEvents = (dc: DynamicCharacter, from: number) => {
  const { events } = dc.controller.state;
  const read: { name: string; step: number; verticalSpeed: number }[] = [];
  for (let seq = from; seq < events.written; seq++) {
    const e = getCharacterStepEvent(events, seq)!;
    read.push({
      name: e.type === 'STATE_ENTERED' ? `STATE_ENTERED:${e.state}` : e.type,
      step: e.step,
      verticalSpeed: e.verticalSpeed,
    });
  }
  return read;
};

const pose = new Float64Array(7);
const quat = new THREE.Quaternion();
const up = new THREE.Vector3();
const righting = new THREE.Quaternion();
const forward = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** The body's rotation as the step left it */
const readRotation = (dc: DynamicCharacter) => {
  world.getRigidBody(dc.character.entityId)!.readPoseInto(pose);
  return quat.set(pose[3], pose[4], pose[5], pose[6]);
};

/** The body's tilt (radians from upright), its forward's up component (`faceUp`), and the yaw it
 * faces once righted the shortest way (the get-up's prediction), from its rotation */
const readLie = (dc: DynamicCharacter) => {
  const q = readRotation(dc);
  up.set(0, 1, 0).applyQuaternion(q);
  const tilt = Math.acos(Math.min(Math.max(up.y, -1), 1));
  const faceUp = forward.set(1, 0, 0).applyQuaternion(q).y;
  righting.setFromUnitVectors(up, WORLD_UP).multiply(q);
  forward.set(1, 0, 0).applyQuaternion(righting);
  return { tilt, faceUp, rightedYaw: Math.atan2(-forward.z, forward.x) };
};

/** The shortest difference of two angles */
const angleDiff = (a: number, b: number) => {
  const d = a - b;
  return d - 2 * Math.PI * Math.floor((d + Math.PI) / (2 * Math.PI));
};

/** A run of one locomotion state: its first step, its steps and its fastest ground speed */
type StateRun = { state: LocomotionState; from: number; steps: number; topSpeed: number };

/** Steps `count` times, recording each character's locomotion states with their first steps */
const runRecording = (count: number) => {
  const runs = new Map<DynamicCharacter, StateRun[]>(characters.map((dc) => [dc, []]));
  const lies = new Map<DynamicCharacter, ReturnType<typeof readLie>[]>();
  for (let i = 0; i < count; i++) {
    step();
    for (const dc of characters) {
      const list = runs.get(dc)!;
      const { locomotionState, velocity } = dc.controller.state;
      const speed = Math.hypot(velocity.x, velocity.z);
      const last = list[list.length - 1];
      if (last?.state === locomotionState) {
        last.steps++;
        last.topSpeed = Math.max(last.topSpeed, speed);
      } else {
        list.push({ state: locomotionState, from: stepsRun - 1, steps: 1, topSpeed: speed });
        // The lie as GET_UP starts, and the facing it ends with
        if (locomotionState === 'GET_UP' || last?.state === 'GET_UP') {
          if (!lies.has(dc)) lies.set(dc, []);
          lies.get(dc)!.push(readLie(dc));
        }
      }
    }
  }
  return { runs, lies };
};

describe('drops, tumbles and the slide (gym config)', () => {
  let recording: ReturnType<typeof runRecording>;
  const landSpeeds = new Map<DynamicCharacter, number>();

  beforeAll(() => {
    const froms = new Map(characters.map((dc) => [dc, dc.controller.state.events.written]));
    recording = runRecording(60 * 12);
    for (const dc of characters) {
      const land = readEvents(dc, froms.get(dc)!).find((e) => e.name === 'LAND');
      if (land) landSpeeds.set(dc, -land.verticalSpeed);
    }
  });

  test('drops from 1-4 m: the landing speed by height, under 9 m/s no tumble', () => {
    const table = drops.map(({ height, dc }) => ({
      height,
      landSpeed: landSpeeds.get(dc),
      states: recording.runs
        .get(dc)!
        .map((r) => `${r.state}×${r.steps}`)
        .join(' '),
    }));
    // Measured 2026-12-13: 4.25, 6.21, 7.68, 8.83 m/s (the 4.5 m drop's 10.46 tumbles)
    expect(table.map((row) => row.landSpeed!.toFixed(2))).toEqual(['4.25', '6.21', '7.68', '8.83']);
    for (const { height, dc } of drops) {
      // Free fall from the bottom's height (less the sensor's reach): √(2gh)
      expect(landSpeeds.get(dc)!).toBeLessThan(Math.sqrt(2 * 9.81 * height) + 0.2);
      const tumbles = recording.runs.get(dc)!.some((r) => r.state === 'TUMBLE');
      expect(tumbles).toBe(landSpeeds.get(dc)! >= 9);
    }
  });

  test('tumbles from 5.5 m: TUMBLE, GET_UP for 1 s, the yaw it ends with the shortest righting', () => {
    const table = tumblers.map((dc) => {
      const runs = recording.runs.get(dc)!;
      const lies = recording.lies.get(dc) ?? [];
      const tumble = runs.find((r) => r.state === 'TUMBLE');
      const getUp = runs.find((r) => r.state === 'GET_UP');
      const [atStart, atEnd] = lies;
      const endYaw = dc.controller.state.charRotation;
      return {
        landSpeed: landSpeeds.get(dc),
        tumbleSeconds: tumble ? tumble.steps * dt() : 0,
        getUpSeconds: getUp ? getUp.steps * dt() : 0,
        tiltAtGetUp: atStart ? THREE.MathUtils.radToDeg(atStart.tilt) : NaN,
        faceUp: atStart?.faceUp,
        predictedYawErrorDeg: atStart
          ? THREE.MathUtils.radToDeg(angleDiff(endYaw, atStart.rightedYaw))
          : NaN,
        endTilt: atEnd ? THREE.MathUtils.radToDeg(atEnd.tilt) : NaN,
        states: runs.map((r) => `${r.state}×${r.steps}`).join(' '),
      };
    });
    // Measured 2026-12-13: tumbling 2.25-2.33 s, lying 86-91° tilted (faceUp 0.94, -0.83, -0.30,
    // 0.22: on its back, front and either side), GET_UP 60 steps, the yaw within 0.42°
    for (const row of table) {
      expect(row.tumbleSeconds).toBeGreaterThanOrEqual(2.2);
      expect(row.tumbleSeconds).toBeLessThan(2.5);
      expect(row.tiltAtGetUp).toBeGreaterThan(80);
      expect(row.getUpSeconds).toBeCloseTo(1, 5);
      expect(Math.abs(row.predictedYawErrorDeg)).toBeLessThan(1);
      expect(row.endTilt).toBe(0);
    }
    expect(table.some((row) => row.faceUp! > 0.5)).toBe(true);
    expect(table.some((row) => row.faceUp! < -0.5)).toBe(true);
  });

  test(`the slide down a ${RAMP_ANGLE}° ramp: SLIDE, broken by bounces, then IDLE`, () => {
    const runs = recording.runs.get(slider)!;
    // Measured 2026-12-13: FALL×17 SLIDE×9 IDLE×6 FALL×5 SLIDE×17 IDLE×1 SLIDE×3 IDLE, at up to
    // 5.7 m/s: the body bounces down the face, so SLIDE comes and goes (the graph needs its time)
    const slides = runs.filter((r) => r.state === 'SLIDE');
    expect(slides.length).toBeGreaterThan(1);
    expect(runs.findIndex((r) => r.state === 'SLIDE')).toBeLessThan(runs.length - 1);
    expect(Math.max(...slides.map((r) => r.topSpeed))).toBeGreaterThan(5);
    expect(runs[runs.length - 1].state).toBe('IDLE');
  });
});

describe('the capsule in the air on the gym ground (gym config)', () => {
  test('a standing jump: TAKE_OFF in the step it is read, the apex, LAND at the speed it left', () => {
    for (let i = 0; i < 60; i++) step();
    const { state } = jumper.controller;
    const from = state.events.written;
    const jumpStep = stepsRun;
    jumper.intent.jump = true;
    let apexY = state.position.y;
    const y0 = state.position.y;
    for (let i = 0; i < 120; i++) {
      step();
      apexY = Math.max(apexY, state.position.y);
    }
    const events = readEvents(jumper, from);
    const names = events.map((e) => e.name);
    expect(names).toEqual([
      'TAKE_OFF',
      'STATE_ENTERED:JUMP',
      'STATE_ENTERED:FALL',
      'LAND',
      'STATE_ENTERED:IDLE',
    ]);
    const [takeOff, , apex, land, idle] = events;
    const measured = {
      takeOffSpeed: takeOff.verticalSpeed,
      takeOffStep: takeOff.step - jumpStep,
      apexSeconds: (apex.step - takeOff.step) * dt(),
      airSeconds: (land.step - takeOff.step) * dt(),
      height: apexY - y0,
      landSpeed: -land.verticalSpeed,
      landToIdleSteps: idle.step - land.step,
    };
    // Measured 2026-12-13: 5.03 m/s up, the apex 31 steps on (0.52 s), 1.28 m, landing 62 steps
    // on (1.03 s) at 4.95 m/s, IDLE in its step
    expect(measured.takeOffStep).toBe(0);
    expect(measured.takeOffSpeed).toBeCloseTo(5.03, 2);
    expect(measured.apexSeconds).toBeCloseTo(0.517, 2);
    expect(measured.airSeconds).toBeCloseTo(1.033, 2);
    expect(measured.height).toBeCloseTo(1.28, 1);
    expect(measured.landSpeed).toBeCloseTo(4.95, 1);
    expect(measured.landToIdleSteps).toBe(0);
  });

  test('a running jump: the same air, carried at the run', () => {
    const { state } = jumper.controller;
    jumper.intent.run = true;
    for (let i = 0; i < 60; i++) {
      jumper.intent.moveForward = 1;
      step();
    }
    const from = state.events.written;
    const x0 = state.position.x;
    jumper.intent.jump = true;
    let speedAtLand = 0;
    for (let i = 0; i < 90; i++) {
      jumper.intent.moveForward = 1;
      step();
      const e = readEvents(jumper, from);
      if (e.some((x) => x.name === 'LAND') && speedAtLand === 0) {
        speedAtLand = Math.hypot(state.velocity.x, state.velocity.z);
      }
    }
    const events = readEvents(jumper, from);
    const takeOff = events.find((e) => e.name === 'TAKE_OFF')!;
    const land = events.find((e) => e.name === 'LAND')!;
    const measured = {
      takeOffSpeed: takeOff.verticalSpeed,
      airSeconds: (land.step - takeOff.step) * dt(),
      landSpeed: -land.verticalSpeed,
      horizontalAtLand: speedAtLand,
      after: events.map((e) => e.name).slice(-1)[0],
      distance: state.position.x - x0,
    };
    // Measured 2026-12-13: the standing jump's air at the run's 5.55 m/s, 8.3 m on, into RUN
    expect(measured.airSeconds).toBeCloseTo(1.033, 2);
    expect(measured.landSpeed).toBeCloseTo(4.95, 1);
    expect(measured.horizontalAtLand).toBeCloseTo(5.55, 2);
    expect(measured.after).toBe('STATE_ENTERED:RUN');
    jumper.intent.run = false;
    for (let i = 0; i < 60; i++) step();
  });
});
