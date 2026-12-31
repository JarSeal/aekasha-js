import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { CharacterObject } from '../../character/CharacterTypes';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { getBoneWorldMatrix } from '../AnimationPlayer';
import type { AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  getAimAngles,
  getAnimTilt,
  setAnimationFact,
  setAnimationGraphAsync,
  type AimAngles,
} from './AnimGraphApi';
import { DRIFT } from './AnimGraphSeam';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_ROLES,
} from './AnimGraphTestRig';

// p386 U16: `getAimAngles` on the test humanoid, and its angles through an `AIM_YAW`. p405 Phase 4:
// under a lean.

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'humanoid'));
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** Standing (the walk's first frame, held), the visual holding its yaw, the chest turned by an
 * `AIM_YAW` to the Fact `aimYaw` */
const aiming = defineAnimGraph({
  facts: { aimYaw: { type: 'NUMBER' } },
  drift: { maxYaw: 90 },
  layers: [
    {
      name: 'base',
      entry: 'stand',
      states: [{ name: 'stand', motion: { slot: 'walk' }, speed: 0, yaw: 'HOLD' }],
    },
  ],
  modifiers: [{ type: 'AIM_YAW', yaw: 'aimYaw' }],
});

const attach = async () =>
  setAnimationGraphAsync(entityId, aiming, { clips: { walk: 'walk' }, roles: HUMANOID_ROLES });

/** A frame of 0.25 s */
const frame = () => {
  root.updateMatrixWorld(true);
  animationSystem(world, 0.25);
};

/** The chest's place in the world */
const chestAt = () =>
  new THREE.Vector3().setFromMatrixPosition(
    getBoneWorldMatrix(entityId, HUMANOID.chest, new THREE.Matrix4(), world)!
  );

const degrees = (radians: number) => (radians * 180) / Math.PI;

describe('getAimAngles', () => {
  test("the yaw and the pitch from the chest, in the visual's frame", async () => {
    expect(await attach()).toBe(true);
    frame();
    const chest = chestAt();
    const out: AimAngles = { yaw: 9, pitch: 9 };
    // Straight ahead (the rig's +z)
    expect(getAimAngles(entityId, chest.clone().add(new THREE.Vector3(0, 0, 5)), out)).toBe(true);
    expect(out.yaw).toBeCloseTo(0, 6);
    expect(out.pitch).toBeCloseTo(0, 6);
    // 45° left (+x), 30° up
    const left = new THREE.Vector3(1, Math.tan(Math.PI / 6) * Math.SQRT2, 1);
    getAimAngles(entityId, chest.clone().add(left), out);
    expect(degrees(out.yaw)).toBeCloseTo(45, 4);
    expect(degrees(out.pitch)).toBeCloseTo(30, 4);
    // Behind, to the right
    getAimAngles(entityId, chest.clone().add(new THREE.Vector3(-1, 0, -1)), out);
    expect(degrees(out.yaw)).toBeCloseTo(-135, 4);
  });

  test('a moved, turned and scaled root: the angles against the visual', async () => {
    expect(await attach()).toBe(true);
    root.position.set(3, 1, -2);
    root.rotation.y = 1;
    root.scale.setScalar(2);
    frame();
    // The visual held its yaw as the root turned: put it back on the root
    data.graph!.needsSettle = true;
    frame();
    expect(data.graph!.drift[DRIFT.YAW]).toBeCloseTo(0, 6);
    const chest = chestAt();
    // 20° right of the root's +z, 10° down
    const turn = new THREE.Euler(0, 1 - (20 * Math.PI) / 180, 0);
    const ahead = new THREE.Vector3(0, -Math.tan(Math.PI / 18), 1).applyEuler(turn);
    const out: AimAngles = { yaw: 0, pitch: 0 };
    getAimAngles(entityId, chest.clone().add(ahead), out);
    expect(degrees(out.yaw)).toBeCloseTo(-20, 4);
    expect(degrees(out.pitch)).toBeCloseTo(-10, 4);
  });

  test("against the body's facing: the drift added back, and an AIM_YAW lands on the point", async () => {
    expect(await attach()).toBe(true);
    // A skinned instance's frame: its first skinned mesh, which the presentation turns by the
    // drift in the root (the test rig draws at its root)
    const frameObject = new THREE.Group();
    root.add(frameObject);
    (data as { skinFrame: THREE.Object3D }).skinFrame = frameObject;
    const present = () => {
      frame();
      frameObject.rotation.y = data.graph!.drift[DRIFT.YAW];
    };
    present();
    // The body turns 30° right; the visual holds, 30° left of it
    root.rotation.y = -Math.PI / 6;
    present();
    expect(data.graph!.drift[DRIFT.YAW]).toBeCloseTo(Math.PI / 6);
    const out: AimAngles = { yaw: 0, pitch: 0 };
    // Ahead of the visual is 30° left of the body
    getAimAngles(entityId, chestAt().add(new THREE.Vector3(0, 0, 50)), out);
    expect(degrees(out.yaw)).toBeCloseTo(30, 4);

    // A point far off, 60° right of the body: the chest turned onto it
    const target = new THREE.Vector3(0, 0, 100).applyEuler(new THREE.Euler(0, -Math.PI / 2, 0));
    for (let i = 0; i < 3; i++) {
      getAimAngles(entityId, target, out);
      setAnimationFact(entityId, 'aimYaw', out.yaw);
      present();
    }
    expect(degrees(out.yaw)).toBeCloseTo(-60, 0);
    const chest = getBoneWorldMatrix(entityId, HUMANOID.chest, new THREE.Matrix4(), world)!;
    // On the ground plane (the target's height is the pitch's, which this doesn't turn)
    const forward = new THREE.Vector3(0, 0, 1).transformDirection(chest).setY(0).normalize();
    const toTarget = target.clone().sub(chestAt()).setY(0).normalize();
    expect(degrees(forward.angleTo(toTarget))).toBeLessThan(0.05);

    // Drawn at its root, the frame is the body's: no drift added
    (data as { skinFrame: THREE.Object3D }).skinFrame = root;
    root.updateMatrixWorld(true);
    getAimAngles(entityId, chestAt().add(new THREE.Vector3(0, 0, 50)), out);
    expect(degrees(out.yaw)).toBeCloseTo(30, 4);
    getAimAngles(entityId, chestAt().add(new THREE.Vector3(-0.5, 0, Math.sqrt(3) / 2)), out);
    expect(degrees(out.yaw)).toBeCloseTo(0, 4);
  });

  // p405 Phase 4
  test("under a lean: the angles in the leaned frame, so the aim's pitch takes the roll out", async () => {
    // A body facing +x at 3 m/s turning left with its velocity at 3.5 rad/s (0.875 rad a 0.25 s
    // frame): rolled 10.5° to its left, at once
    const character = {
      id: 'hero',
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        tick: () => {},
        state: {
          relVelocity: { x: 3, y: 0, z: 0 },
          groundNormal: { x: 0, y: 1, z: 0 },
          charRotation: 0,
        },
        config: { values: { height: 1.6, radius: 0.5 } },
      },
    } as unknown as CharacterObject;
    const leaning = defineAnimGraph({
      facts: { aimYaw: { type: 'NUMBER' } },
      drift: { lean: { halfLife: 0 } },
      layers: [
        {
          name: 'base',
          entry: 'stand',
          states: [{ name: 'stand', motion: { slot: 'walk' }, speed: 0, tilt: 'LEAN' }],
        },
      ],
      modifiers: [{ type: 'AIM_YAW', yaw: 'aimYaw', maxAngle: 120 }],
    });
    // Its skin frame a mesh the presentation writes (the lean in it)
    const meshId = world.createEntity();
    const mesh = new THREE.Object3D();
    root.add(mesh);
    world.addComponent(meshId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    (data.meshEntityIds as number[]).push(meshId);
    (data as { skinFrame: THREE.Object3D }).skinFrame = mesh;
    root.position.set(0, 0.8, 0);
    expect(
      await setAnimationGraphAsync(entityId, leaning, {
        clips: { walk: 'walk' },
        roles: HUMANOID_ROLES,
        character,
      })
    ).toBe(true);
    // The settle: the velocity seen
    frame();
    const velocity = (
      character.controller!.state as { relVelocity: { x: number; y: number; z: number } }
    ).relVelocity;
    /** The velocity and the body turned on by a frame's 0.875 rad */
    const turn = () => {
      root.rotation.y += 0.875;
      const yaw = root.rotation.y;
      velocity.x = 3 * Math.cos(yaw);
      velocity.z = -3 * Math.sin(yaw);
      root.updateMatrixWorld(true);
    };
    turn();
    frame();
    expect(degrees(getAnimTilt(entityId)!)).toBeCloseTo(10.5, 6);
    // Far off to the body's left, at the chest's height
    const target = new THREE.Vector3();
    const out: AimAngles = { yaw: 0, pitch: 0 };
    for (let i = 0; i < 3; i++) {
      turn();
      const yaw = root.rotation.y;
      target
        .copy(chestAt())
        .add(new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)).multiplyScalar(100));
      getAimAngles(entityId, target, out);
      setAnimationFact(entityId, 'aimYaw', out.yaw);
      frame();
    }
    // A quarter left in the leaned frame, and the roll's tip as its pitch
    expect(degrees(out.yaw)).toBeCloseTo(90, 1);
    expect(degrees(out.pitch)).toBeCloseTo(10.5, 1);
    // The chest turned by the yaw lies in the leaned horizontal, the pitch under the target
    const chest = getBoneWorldMatrix(entityId, HUMANOID.chest, new THREE.Matrix4(), world)!;
    const forward = new THREE.Vector3(0, 0, 1).transformDirection(chest);
    const toTarget = target.clone().sub(chestAt()).normalize();
    expect(degrees(forward.angleTo(toTarget))).toBeCloseTo(10.5, 1);
    expect(forward.y).toBeLessThan(0);
    world.deleteEntity(meshId);
  });

  test('from a bone by name or index; false, the angles kept, without the bone', async () => {
    expect(await attach()).toBe(true);
    frame();
    const out: AimAngles = { yaw: 0, pitch: 0 };
    const above = new THREE.Vector3().setFromMatrixPosition(
      getBoneWorldMatrix(entityId, HUMANOID.hips, new THREE.Matrix4(), world)!
    );
    above.y += 3;
    above.z += 1;
    expect(getAimAngles(entityId, above, out, { bone: 'hips' })).toBe(true);
    const fromHips = out.pitch;
    expect(degrees(fromHips)).toBeCloseTo(degrees(Math.atan2(3, 1)), 4);
    expect(getAimAngles(entityId, above, out, { bone: HUMANOID.hips, role: 'SPINE_1' })).toBe(true);
    expect(out.pitch).toBe(fromHips);
    // The spine is above the hips: nearer the point's height
    expect(getAimAngles(entityId, above, out, { role: 'SPINE_1' })).toBe(true);
    expect(out.pitch).toBeLessThan(fromHips);

    out.yaw = 7;
    out.pitch = 7;
    expect(getAimAngles(entityId, above, out, { bone: 'tail' })).toBe(false);
    expect(getAimAngles(entityId, above, out, { bone: 99 })).toBe(false);
    expect(getAimAngles(entityId, above, out, { role: 'HEAD' })).toBe(false);
    expect(getAimAngles(entityId + 1, above, out)).toBe(false);
    expect(out).toEqual({ yaw: 7, pitch: 7 });
  });
});
