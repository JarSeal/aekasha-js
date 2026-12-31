import v8 from 'node:v8';
import vm from 'node:vm';
import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { CharacterObject } from '../../character/CharacterTypes';
import { facade } from '../../physics/PhysicsState';
import { RAY_BATCH_IN_STRIDE, RAY_BATCH_OUT_STRIDE } from '../../physics/types/PhysicsQueryTypes';
import type { WorldAPI } from '../../physics/types/PhysicsWorldTypes';
import { presentationTransform, writePresentationTransform } from '../AnimationEvaluate';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import {
  defineAnimGraph,
  defineClipSet,
  getAnimFootLock,
  getAnimTilt,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { PLAYBACK } from '../AnimationPlayer';
import { DRIFT, MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimFootIkDef, AnimFootLockDef, ClipContact } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_ROLES,
  HUMANOID_TOES,
  HUMANOID_TOES_ROLES,
} from './AnimGraphTestRig';
import { clearClipSetMetadata } from './ClipSets';
import { getFootCastStats, resetFootCasts } from './FootCasts';
import { IK_PLANE, LOCK } from './FootModifiers';

// p385 L33, L34: the foot modifiers on the test humanoid (its `walk` a held stride, its `sink` the
// same 0.2 m down), through the animation system as a game runs them; `FOOT_IK` on a stub
// character whose floor ray the tests set. p402: `FOOT_IK`'s casts on a stub physics world whose
// rays answer from a scripted ground.

const warn = vi.hoisted(() => vi.fn());
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: warn,
}));

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  clearClipSetMetadata();
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'humanoid'));
  warn.mockClear();
});

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** A bone's matrix in the root's space */
const matrixOf = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
const positionOf = (bone: number) => new THREE.Vector3().setFromMatrixPosition(matrixOf(bone));
const rotationOf = (bone: number) => new THREE.Quaternion().setFromRotationMatrix(matrixOf(bone));
const values = (m: number) => data.graph!.modifiers[m].values;
/** A bone's place in the world: the root's world matrix × the presentation × its own */
const worldOf = (bone: number) => {
  root.updateMatrixWorld();
  const p = data.presentation?.values;
  const presentation = p
    ? new THREE.Matrix4().compose(
        new THREE.Vector3(
          p[PRESENTATION.X] + p[PRESENTATION.DRIFT_X],
          p[PRESENTATION.Y] + p[PRESENTATION.DRIFT_Y],
          p[PRESENTATION.Z] + p[PRESENTATION.DRIFT_Z]
        ),
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          p[PRESENTATION.YAW] + p[PRESENTATION.DRIFT_YAW]
        ),
        new THREE.Vector3().setScalar(p[PRESENTATION.SCALE])
      )
    : new THREE.Matrix4();
  return positionOf(bone).applyMatrix4(presentation).applyMatrix4(root.matrixWorld);
};

describe('FOOT_LOCK', () => {
  const { FOOT_SHARE, FOOT_LOCK, FOOT_STRETCH, FOOT_SIDE, LOCK_DROP } = MODIFIER_VALUE;
  /** A foot's planted share, lock weight and stretch (0 the left, 1 the right) */
  const foot = (side: number) => {
    const v = values(0);
    const o = side * FOOT_SIDE;
    return { share: v[FOOT_SHARE + o], lock: v[FOOT_LOCK + o], stretch: v[FOOT_STRETCH + o] };
  };
  /** The left foot down for the clip's first half (by role), the right (by bone name) from 0.7 s
   * across the loop's end to 0.2 s */
  const CONTACTS: ClipContact[] = [
    { foot: 'LEFT_FOOT', start: 0, end: 0.5 },
    { foot: 'footR', start: 0.7, end: 0.2 },
  ];
  const locking = (lock: Partial<AnimFootLockDef> = {}, motion: 'walk' | 'blend' = 'walk') =>
    defineAnimGraph({
      facts: { warp: { type: 'NUMBER', default: 1 }, x: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [
            {
              name: 'walk',
              motion:
                motion === 'walk'
                  ? { slot: 'walk' }
                  : {
                      blend1D: {
                        x: 'x',
                        points: [
                          { slot: 'walk', at: 0 },
                          { slot: 'sidestep', at: 1 },
                        ],
                      },
                    },
            },
          ],
        },
      ],
      modifiers: [{ type: 'FOOT_LOCK', weight: 'warp', ...lock }],
    });
  const attachLock = async (
    graph = locking(),
    contacts: readonly ClipContact[] = CONTACTS,
    extra: { mount?: Parameters<typeof setAnimationGraphAsync>[2]['mount'] } = {}
  ) =>
    setAnimationGraphAsync(entityId, graph, {
      clipSets: {
        base: defineClipSet({
          clips: { walk: { clip: 'walk', contacts }, sidestep: 'sidestep' },
        }),
      },
      roles: HUMANOID_ROLES,
      ...extra,
    });
  /** A bone's place in the world: the root's world matrix × the presentation × its own */
  const worldOf = (bone: number) => {
    root.updateMatrixWorld();
    const p = data.presentation?.values;
    const presentation = p
      ? new THREE.Matrix4().compose(
          new THREE.Vector3(p[PRESENTATION.X], p[PRESENTATION.Y], p[PRESENTATION.Z]),
          new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0),
            p[PRESENTATION.YAW] + p[PRESENTATION.DRIFT_YAW]
          ),
          new THREE.Vector3().setScalar(p[PRESENTATION.SCALE])
        )
      : new THREE.Matrix4();
    return positionOf(bone).applyMatrix4(presentation).applyMatrix4(root.matrixWorld);
  };
  /** A frame of `dt` seconds, the root moved `dz` forward first */
  const frame = (dt: number, dz = 0) => {
    root.position.z += dz;
    animationSystem(world, dt);
  };

  beforeEach(() => {
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
  });

  test('holds a planted foot in the world while the root moves; lets go as the clip lifts it, blending back', async () => {
    expect(await attachLock(locking({ blendTime: 0.15 }))).toBe(true);
    frame(0);
    // At 0 s both feet are down: held where the pose had them
    expect(foot(0)).toEqual({ share: 1, lock: 1, stretch: 0 });
    expect(foot(1).lock).toBe(1);
    const footL = worldOf(HUMANOID.footL);
    const footR = worldOf(HUMANOID.footR);
    const footRotation = rotationOf(HUMANOID.footL);

    // The body 5 cm on: both feet stay, the legs bent to them, the feet's rotations kept
    frame(0.1, 0.05);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    expect(worldOf(HUMANOID.footR).distanceTo(footR)).toBeCloseTo(0, 4);
    expect(foot(0).stretch).toBeCloseTo(0.05, 4);
    expect(rotationOf(HUMANOID.footL).angleTo(footRotation)).toBeCloseTo(0, 3);

    // At 0.3 s the right foot's contact is over: it lets go, back on the pose over 0.15 s
    frame(0.2, 0.05);
    expect(foot(1).share).toBe(0);
    expect(foot(1).lock).toBe(0);
    // The entry's reader: each foot's lock weight
    expect(getAnimFootLock(entityId, 'LEFT')).toBe(1);
    expect(getAnimFootLock(entityId, 'RIGHT')).toBe(0);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    const poseR = footR.clone().setZ(footR.z + 0.1);
    expect(worldOf(HUMANOID.footR).distanceTo(poseR)).toBeCloseTo(0, 4);
    // At 0.55 s the left's is over: two thirds of the blend back in 0.1 s
    frame(0.15);
    expect(foot(0).lock).toBe(1);
    frame(0.1);
    expect(foot(0).share).toBe(0);
    expect(foot(0).lock).toBeCloseTo(1 / 3, 5);
    expect(getAnimFootLock(entityId, 'LEFT')).toBeCloseTo(1 / 3, 5);
  });

  test('lets go past maxDistance and waits for the clip to lift the foot before it locks again', async () => {
    expect(await attachLock(locking({ maxDistance: 0.3, blendTime: 0.15 }))).toBe(true);
    frame(0);
    const footL = worldOf(HUMANOID.footL);
    frame(0.1, 0.25);
    expect(foot(0).lock).toBe(1);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    // 35 cm from its lock: let go, a third of the way back after 0.05 s
    frame(0.05, 0.1);
    expect(foot(0).share).toBe(1);
    expect(foot(0).lock).toBeCloseTo(2 / 3, 5);
    expect(foot(0).stretch).toBe(0);
    // Still down in the clip, it doesn't lock again
    frame(0.2);
    expect(foot(0)).toEqual({ share: 1, lock: 0, stretch: 0 });
    // Lifted (0.5-1 s), then down again at the loop's start: locked where the pose has it
    frame(0.3);
    expect(foot(0).share).toBe(0);
    frame(0.4);
    expect(foot(0)).toEqual({ share: 1, lock: 1, stretch: 0 });
  });

  test('a held leg out of reach lowers the pelvis; the free leg keeps its foot', async () => {
    // The right foot down throughout, the left never
    const contacts = [{ foot: 'RIGHT_FOOT', start: 0, end: 1 }];
    expect(await attachLock(locking(), contacts)).toBe(true);
    frame(0);
    const footR = worldOf(HUMANOID.footR);
    frame(0.1, 0.1);
    // The right foot, behind, held 10 cm farther back: past the leg's reach
    expect(values(0)[LOCK_DROP]).toBeGreaterThan(0.03);
    expect(positionOf(HUMANOID.hips).y).toBeCloseTo(1 - values(0)[LOCK_DROP], 5);
    expect(worldOf(HUMANOID.footR).distanceTo(footR)).toBeCloseTo(0, 4);
    // The left foot where its pose has it, in the root's space
    const free = positionOf(HUMANOID.footL);
    expect(foot(0).lock).toBe(0);
    setAnimationFact(entityId, 'warp', 0);
    frame(0);
    expect(positionOf(HUMANOID.footL).distanceTo(free)).toBeCloseTo(0, 4);
  });

  test("works in the visual's world: the mount, a turned root; a teleport, a settle and weight 0 drop the locks", async () => {
    const mount = { offset: { x: 0, y: -0.5, z: 0.1 }, yaw: Math.PI / 2, scale: 0.9 };
    expect(await attachLock(locking(), CONTACTS, { mount })).toBe(true);
    root.position.set(3, 1, -2);
    frame(0);
    const footL = worldOf(HUMANOID.footL);
    // The root turned 20° and moved 5 cm: the foot stays in the world
    root.rotation.y = (20 * Math.PI) / 180;
    frame(0.05, 0.05);
    expect(worldOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    expect(foot(0).stretch).toBeGreaterThan(0.02);
    // A teleport (2 m): the locks start again where the pose has the feet
    frame(0.05, 2);
    expect(foot(0)).toEqual({ share: 1, lock: 1, stretch: 0 });
    // One spread by the interpolation over a 144 Hz page's frames: 0.35 m a frame, 50 m/s
    frame(0.05, 0.05);
    expect(foot(0).stretch).toBeCloseTo(0.05, 4);
    frame(1 / 144, 0.35);
    expect(foot(0)).toEqual({ share: 1, lock: 1, stretch: 0 });
    // Weight 0: dropped, and nothing done
    setAnimationFact(entityId, 'warp', 0);
    frame(0.05, 0.05);
    expect(foot(0)).toEqual({ share: 0, lock: 0, stretch: 0 });
    expect(data.graph!.modifiers[0].state!.every((value) => value === 0)).toBe(true);
    // Back at 1, then a settle: locked afresh
    setAnimationFact(entityId, 'warp', 1);
    frame(0.05, 0.05);
    frame(0.05, 0.05);
    expect(foot(0).stretch).toBeCloseTo(0.05, 4);
    data.graph!.needsSettle = true;
    frame(0.05, 0.05);
    expect(foot(0).stretch).toBe(0);
  });

  test("a blend's planted share is its clips' with contacts; under 0.5 nothing locks", async () => {
    expect(await attachLock(locking({}, 'blend'))).toBe(true);
    setAnimationFact(entityId, 'x', 0.6);
    frame(0);
    expect(foot(0).share).toBeCloseTo(0.4, 5);
    expect(foot(0).lock).toBe(0);
    setAnimationFact(entityId, 'x', 0.4);
    frame(0.05);
    expect(foot(0).share).toBeCloseTo(0.6, 5);
    expect(foot(0).lock).toBe(1);
  });

  test("a contact's foot is a bone or a role (else warned); a graph without a FOOT_LOCK reads none", async () => {
    expect(await attachLock(locking(), [...CONTACTS, { foot: 'TOES', start: 0, end: 1 }])).toBe(
      true
    );
    const playback = data.graph!.layers[0].playbacks[0][0];
    expect(playback.contacts!.bones).toEqual(Int16Array.of(HUMANOID.footL, HUMANOID.footR, -1));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('a contact of the foot "TOES"'));
    clearClipSetMetadata();
    const striding = defineAnimGraph({
      facts: {},
      layers: [
        { name: 'base', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
      ],
      modifiers: [{ type: 'STRIDE_WARP' }],
    });
    expect(
      await setAnimationGraphAsync(entityId, striding, {
        clipSets: {
          base: defineClipSet({ clips: { walk: { clip: 'walk', contacts: CONTACTS } } }),
        },
        roles: HUMANOID_ROLES,
      })
    ).toBe(true);
    expect(data.graph!.layers[0].playbacks[0][0].contacts).toBeNull();
    expect(getAnimFootLock(entityId, 'LEFT')).toBeUndefined();
  });
});

describe('FOOT_IK', () => {
  const { FOOT_SHARE, FOOT_LIFT, FOOT_TILT, FOOT_SIDE, IK_DROP } = MODIFIER_VALUE;
  /** The stub character's floor ray and state: the root at 0.8 m, its visual's ground at 0 */
  const floorRay = {
    resolvedAtStep: 0,
    isHit: true,
    distance: 0.8,
    maxDistance: 2,
    point: { x: 0, y: 0, z: 0 },
  };
  const state = {
    isGrounded: true,
    groundNormal: { x: 0, y: 1, z: 0 },
    relVelocity: { x: 0, y: 0, z: 0 },
    charRotation: 0,
  };
  /** The floor: through (0, `height`, 0), rising `degrees` along +x (the visual's forward) */
  const setFloor = (height: number, degrees = 0) => {
    const angle = (degrees * Math.PI) / 180;
    floorRay.point = { x: 0, y: height, z: 0 };
    floorRay.distance = 0.8 - height;
    state.groundNormal = { x: -Math.sin(angle), y: Math.cos(angle), z: 0 };
  };
  /** The floor's height under a point */
  const groundAt = (x: number, z: number) => {
    const { x: nx, y: ny, z: nz } = state.groundNormal;
    return floorRay.point.y - (nx * (x - floorRay.point.x) + nz * (z - floorRay.point.z)) / ny;
  };
  /** `walk` or `sink` by the Fact `sink`, the left foot down throughout, at the Fact `ik`'s weight */
  const graph = (ik: Partial<AnimFootIkDef> = {}) =>
    defineAnimGraph({
      facts: { ik: { type: 'NUMBER', default: 1 }, sink: { type: 'BOOL' } },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [
            { name: 'walk', motion: { slot: 'walk' } },
            { name: 'sink', motion: { slot: 'sink' } },
          ],
          transitions: [
            { from: 'walk', to: 'sink', when: 'sink', duration: 0 },
            { from: 'sink', to: 'walk', when: '!sink', duration: 0 },
          ],
        },
      ],
      modifiers: [{ type: 'FOOT_IK', weight: 'ik', ...ik }],
    });
  const attachIk = async (ik: Partial<AnimFootIkDef> = {}) => {
    const character = {
      id: 'hero',
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        tick: () => {},
        state,
        probes: { floorRay },
        config: { values: { height: 1.6, radius: 0.5 } },
      },
    } as unknown as CharacterObject;
    const contacts = [{ foot: 'LEFT_FOOT', start: 0, end: 1 }];
    return setAnimationGraphAsync(entityId, graph(ik), {
      clipSets: {
        base: defineClipSet({ clips: { walk: { clip: 'walk', contacts }, sink: 'sink' } }),
      },
      roles: HUMANOID_ROLES,
      character,
    });
  };
  /** A settled frame (the drop at once) */
  const settle = () => {
    data.graph!.needsSettle = true;
    animationSystem(world, 0.05);
  };
  const foot = (side: number) => {
    const v = values(0);
    const o = side * FOOT_SIDE;
    return { share: v[FOOT_SHARE + o], lift: v[FOOT_LIFT + o], tilt: v[FOOT_TILT + o] };
  };

  beforeEach(() => {
    root.position.set(0, 0.8, 0);
    floorRay.isHit = true;
    setFloor(0);
  });

  test("on the visual's ground the feet stay; a floor 10 cm up lifts them, their x and z kept", async () => {
    expect(await attachIk()).toBe(true);
    settle();
    expect(foot(0).lift).toBeCloseTo(0, 6);
    expect(foot(1).lift).toBeCloseTo(0, 6);
    expect(values(0)[IK_DROP]).toBe(0);
    const before = [worldOf(HUMANOID.footL), worldOf(HUMANOID.footR)];
    setFloor(0.1);
    settle();
    [HUMANOID.footL, HUMANOID.footR].forEach((bone, side) => {
      const after = worldOf(bone);
      expect(after.y - before[side].y).toBeCloseTo(0.1, 4);
      expect(after.x).toBeCloseTo(before[side].x, 4);
      expect(after.z).toBeCloseTo(before[side].z, 4);
    });
  });

  test('on a 25° slope: each foot over the floor under it, the pelvis lowered, the planted foot tilted', async () => {
    expect(await attachIk()).toBe(true);
    settle();
    // The pose's feet over the visual's ground, and their rotations
    const heights = [positionOf(HUMANOID.footL).y, positionOf(HUMANOID.footR).y];
    const rotations = [rotationOf(HUMANOID.footL), rotationOf(HUMANOID.footR)];
    setFloor(0, 25);
    settle();
    [HUMANOID.footL, HUMANOID.footR].forEach((bone, side) => {
      const at = worldOf(bone);
      expect(at.y).toBeCloseTo(groundAt(at.x, at.z) + heights[side], 3);
    });
    // The rear foot (the right, behind) needs the pelvis lower: within maxDrop
    const drop = values(0)[IK_DROP];
    expect(drop).toBeGreaterThan(0.05);
    expect(drop).toBeLessThanOrEqual(0.25);
    expect(positionOf(HUMANOID.hips).y).toBeCloseTo(1 - drop, 5);
    // The left foot (planted) turned 25° toward the floor, the right (in the air) not
    expect(foot(0).share).toBe(1);
    expect((foot(0).tilt * 180) / Math.PI).toBeCloseTo(25, 3);
    expect((rotationOf(HUMANOID.footL).angleTo(rotations[0]) * 180) / Math.PI).toBeCloseTo(25, 2);
    expect(foot(1).tilt).toBe(0);
    expect(rotationOf(HUMANOID.footR).angleTo(rotations[1])).toBeCloseTo(0, 3);
  });

  // p405 Phase 4
  test('under a lean: each foot on the floor, the planted one flat, the hips in toward the turn', async () => {
    const character = {
      id: 'hero',
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        tick: () => {},
        state: { ...state, relVelocity: { x: 3, y: 0, z: 0 } },
        probes: { floorRay },
        config: { values: { height: 1.6, radius: 0.5 } },
      },
    } as unknown as CharacterObject;
    const velocity = (
      character.controller!.state as unknown as { relVelocity: { x: number; y: number; z: number } }
    ).relVelocity;
    const leaning = defineAnimGraph({
      facts: {},
      drift: { lean: { halfLife: 0 } },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [{ name: 'walk', motion: { slot: 'walk' }, tilt: 'LEAN' }],
        },
      ],
      modifiers: [{ type: 'FOOT_IK' }],
    });
    const contacts = [{ foot: 'LEFT_FOOT', start: 0, end: 1 }];
    expect(
      await setAnimationGraphAsync(entityId, leaning, {
        clipSets: { base: defineClipSet({ clips: { walk: { clip: 'walk', contacts } } }) },
        roles: HUMANOID_ROLES,
        character,
      })
    ).toBe(true);
    /** A bone's matrix in the root's space (the body turns with its velocity; the floor is flat
     * and level, so a height in it is the world's less the root's): the presentation's (its tilt
     * in it) × its own */
    const shownOf = (bone: number) => {
      writePresentationTransform(data.presentation!.values);
      const t = presentationTransform;
      const m = new THREE.Matrix4()
        .compose(
          new THREE.Vector3(t[0], t[1], t[2]),
          new THREE.Quaternion(t[3], t[4], t[5], t[6]),
          new THREE.Vector3().setScalar(t[7])
        )
        .multiply(matrixOf(bone));
      const position = new THREE.Vector3();
      const rotation = new THREE.Quaternion();
      m.decompose(position, rotation, new THREE.Vector3());
      return { position, rotation };
    };
    settle();
    // Upright on the flat floor, each foot at its pose height
    const upright = [shownOf(HUMANOID.footL), shownOf(HUMANOID.footR), shownOf(HUMANOID.hips)];
    // The body and its velocity turning 3.5 rad/s at 3 m/s: 10.5° to the body's left, at once (its
    // half-life 0), the legs' drop eased in over the frames
    for (let i = 0; i < 10; i++) {
      root.rotation.y += 3.5 * 0.05;
      velocity.x = 3 * Math.cos(root.rotation.y);
      velocity.z = -3 * Math.sin(root.rotation.y);
      root.updateMatrixWorld(true);
      animationSystem(world, 0.05);
    }
    expect((getAnimTilt(entityId)! * 180) / Math.PI).toBeCloseTo(10.5, 6);
    const feet = [shownOf(HUMANOID.footL), shownOf(HUMANOID.footR)];
    feet.forEach(({ position }, side) =>
      expect(position.y).toBeCloseTo(upright[side].position.y, 3)
    );
    // The planted left foot turned back to the floor's normal: as it was upright
    expect(foot(0).share).toBe(1);
    expect((feet[0].rotation.angleTo(upright[0].rotation) * 180) / Math.PI).toBeCloseTo(0, 2);
    // The free right foot leans with the body
    expect((feet[1].rotation.angleTo(upright[1].rotation) * 180) / Math.PI).toBeCloseTo(10.5, 1);
    // The hips about the feet's line: toward the turn by their height × sin 10.5°
    const hips = shownOf(HUMANOID.hips).position;
    expect(upright[2].position.z - hips.z).toBeGreaterThan(0.15);
  });

  test('never under the floor: a pose sinking the feet has them lifted to their rest height', async () => {
    expect(await attachIk()).toBe(true);
    setAnimationFact(entityId, 'sink', true);
    settle();
    // The test humanoid's feet rest 5 cm over its ground
    expect(worldOf(HUMANOID.footL).y).toBeCloseTo(0.05, 4);
    expect(worldOf(HUMANOID.footR).y).toBeCloseTo(0.05, 4);
    expect(foot(0).lift).toBeGreaterThan(0.14);
    // At half the weight, half the lift
    const lift = foot(0).lift;
    setAnimationFact(entityId, 'ik', 0.5);
    settle();
    expect(foot(0).lift).toBeCloseTo(lift / 2, 5);
  });

  test('the drop eases to where the legs need it; no floor, no lift; weight 0, nothing', async () => {
    expect(await attachIk({ dropHalfLife: 0.08 })).toBe(true);
    setFloor(0, 25);
    settle();
    const drop = values(0)[IK_DROP];
    setFloor(0);
    settle();
    expect(values(0)[IK_DROP]).toBe(0);
    // An edge: half the way in its half-life
    setFloor(0, 25);
    animationSystem(world, 0.08);
    expect(values(0)[IK_DROP]).toBeCloseTo(drop / 2, 4);
    // The ray misses: the feet the pose's, the drop easing back
    floorRay.isHit = false;
    animationSystem(world, 0.08);
    expect(foot(0).lift).toBeNaN();
    expect(values(0)[IK_DROP]).toBeCloseTo(drop / 4, 4);
    const footL = positionOf(HUMANOID.footL);
    settle();
    expect(values(0)[IK_DROP]).toBe(0);
    expect(positionOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);
    // Weight 0: skipped
    floorRay.isHit = true;
    setAnimationFact(entityId, 'ik', 0);
    settle();
    expect(values(0)[MODIFIER_VALUE.WEIGHT]).toBe(0);
    expect(positionOf(HUMANOID.hips).y).toBeCloseTo(1, 6);
  });
});

describe("FOOT_IK with floor: 'CASTS'", () => {
  const { FOOT_LIFT, FOOT_TILT, FOOT_SIDE, IK_DROP } = MODIFIER_VALUE;
  /** The ground under a point: its height and normal, null for a hole */
  type Ground = { y: number; n?: [number, number, number] } | null;
  const FLAT: Ground = { y: 0 };
  let ground: (x: number, z: number) => Ground = () => FLAT;
  /** The ground by a ray's place in the batch, in place of `ground` (the no-allocation test's: a
   * double argument to a call V8 doesn't inline is boxed) */
  let groundOf: ((rays: Float32Array, r: number) => Ground) | null = null;
  /** Each batch's ray count, as the stub world got them (while recording) */
  let batches: number[] = [];
  let isRecording = true;
  const UP = [0, 1, 0] as const;
  /** The rays' hits from `ground`: a ray straight down hits it within its reach */
  const answer = (rays: Float32Array, count: number, out: Float32Array) => {
    for (let i = 0; i < count; i++) {
      const r = i * RAY_BATCH_IN_STRIDE;
      const o = i * RAY_BATCH_OUT_STRIDE;
      const hit = groundOf ? groundOf(rays, r) : ground(rays[r], rays[r + 2]);
      const toi = hit ? rays[r + 1] - hit.y : -1;
      if (!hit || toi < 0 || toi > rays[r + 6]) {
        out[o] = -1;
        out[o + 4] = -1;
        continue;
      }
      const n = hit.n ?? UP;
      out[o] = toi;
      out[o + 1] = n[0];
      out[o + 2] = n[1];
      out[o + 3] = n[2];
      out[o + 4] = 1;
    }
  };
  const stubWorld = {
    castRayBatchSync: (rays: Float32Array, count: number, out: Float32Array) => {
      if (isRecording) batches.push(count);
      answer(rays, count, out);
    },
    castRayBatch: (rays: Float32Array, count: number) => {
      batches.push(count);
      const out = new Float32Array(count * RAY_BATCH_OUT_STRIDE);
      answer(rays, count, out);
      return Promise.resolve(out);
    },
  } as unknown as WorldAPI;
  const saved = { world: facade.world, isEnabled: facade.worldEnabled, state: facade.state };

  /** The stub character's floor ray (flat at 0 under the root at 0.8 m) and state */
  const floorRay = {
    resolvedAtStep: 0,
    isHit: true,
    distance: 0.8,
    maxDistance: 2,
    point: { x: 0, y: 0, z: 0 },
  };
  const state = {
    isGrounded: true,
    groundNormal: { x: 0, y: 1, z: 0 },
    relVelocity: { x: 0, y: 0, z: 0 },
    charRotation: 0,
  };
  /** `walk`, the left foot down throughout; the modifiers given, or a `FOOT_IK` on casts */
  const attachCasts = async (
    opts: {
      ik?: Partial<AnimFootIkDef>;
      withLock?: boolean;
      hasBody?: boolean;
      toes?: boolean;
      contacts?: ClipContact[];
      /** The walk's height `GROUND`, on this drift ground (its height's ease at once) */
      ground?: 'RAY' | 'FEET';
    } = {}
  ) => {
    if (opts.toes) {
      world.deleteEntity(entityId);
      getAnimationInstances(world).entityIds.length = 0;
      getAnimationInstances(world).data.length = 0;
      ({
        id: entityId,
        instance: data,
        root,
      } = createGraphTestInstance(world, undefined, 'humanoidToes'));
      root.position.set(0, 0.8, 0);
    }
    if (opts.hasBody !== false) {
      world.addComponent(entityId, ComponentType.TAG_IS_PHYSICS_OBJECT, true);
    }
    const character = {
      id: 'hero',
      entityId,
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        tick: () => {},
        state,
        probes: { floorRay },
        config: { values: { height: 1.6, radius: 0.5 } },
      },
    } as unknown as CharacterObject;
    const ik = { type: 'FOOT_IK', floor: 'CASTS', ...opts.ik } as const;
    const contacts = opts.contacts ?? [{ foot: 'LEFT_FOOT', start: 0, end: 1 }];
    return setAnimationGraphAsync(
      entityId,
      defineAnimGraph({
        facts: {},
        layers: [
          {
            name: 'base',
            entry: 'walk',
            states: [
              { name: 'walk', motion: { slot: 'walk' }, ...(opts.ground && { height: 'GROUND' }) },
            ],
          },
        ],
        ...(opts.ground && { drift: { ground: opts.ground, heightHalfLife: 0.001 } }),
        modifiers: opts.withLock ? [{ type: 'FOOT_LOCK' }, ik] : [ik],
      }),
      {
        clipSets: { base: defineClipSet({ clips: { walk: { clip: 'walk', contacts } } }) },
        roles: opts.toes ? HUMANOID_TOES_ROLES : HUMANOID_ROLES,
        character,
      }
    );
  };
  const settle = () => {
    data.graph!.needsSettle = true;
    animationSystem(world, 0.05);
  };
  /** The `FOOT_IK`'s (the last modifier's) values for a foot */
  const foot = (side: number) => {
    const v = data.graph!.modifiers.at(-1)!.values;
    const o = side * FOOT_SIDE;
    return { lift: v[FOOT_LIFT + o], tilt: v[FOOT_TILT + o] };
  };
  const ikValues = () => data.graph!.modifiers.at(-1)!.values;

  beforeEach(() => {
    root.position.set(0, 0.8, 0);
    root.rotation.set(0, 0, 0);
    floorRay.isHit = true;
    floorRay.point = { x: 0, y: 0, z: 0 };
    floorRay.distance = 0.8;
    ground = () => FLAT;
    groundOf = null;
    batches = [];
    isRecording = true;
    facade.world = stubWorld;
    facade.worldEnabled = true;
    facade.state = { ...saved.state, workerTarget: 'MAIN_THREAD' };
    resetFootCasts();
  });

  afterEach(() => {
    facade.world = saved.world;
    facade.worldEnabled = saved.isEnabled;
    facade.state = saved.state;
    resetFootCasts();
  });

  test('a step under one foot lifts that foot alone; a step down under the other lowers the pelvis for it', async () => {
    expect(await attachCasts()).toBe(true);
    settle();
    // Each instance's feet cast in its frame, one ray each (no toes: the ankle's)
    expect(batches).toEqual([2]);
    expect(foot(0).lift).toBeCloseTo(0, 6);
    expect(foot(1).lift).toBeCloseTo(0, 6);
    const before = [worldOf(HUMANOID.footL), worldOf(HUMANOID.footR)];
    // A 15 cm step under the left foot (the visual faces the character's facing, +x: its left is -z)
    ground = (_, z) => (z < 0 ? { y: 0.15 } : FLAT);
    settle();
    expect(foot(0).lift).toBeCloseTo(0.15, 5);
    expect(foot(1).lift).toBeCloseTo(0, 6);
    expect(worldOf(HUMANOID.footL).y - before[0].y).toBeCloseTo(0.15, 4);
    expect(worldOf(HUMANOID.footL).x).toBeCloseTo(before[0].x, 4);
    expect(worldOf(HUMANOID.footR).distanceTo(before[1])).toBeCloseTo(0, 4);
    expect(ikValues()[IK_DROP]).toBe(0);
    // A 15 cm step down under the right foot: its leg can't reach, the pelvis lowers for it
    ground = (_, z) => (z < 0 ? FLAT : { y: -0.15 });
    settle();
    expect(foot(1).lift).toBeCloseTo(-0.15, 5);
    expect(worldOf(HUMANOID.footR).y - before[1].y).toBeCloseTo(-0.15, 3);
    expect(worldOf(HUMANOID.footL).distanceTo(before[0])).toBeCloseTo(0, 3);
    expect(ikValues()[IK_DROP]).toBeGreaterThan(0.05);
    expect(positionOf(HUMANOID.hips).y).toBeCloseTo(1 - ikValues()[IK_DROP], 5);
  });

  test("a slope's edge: each foot on the floor under it, turned to its own normal", async () => {
    expect(await attachCasts()).toBe(true);
    settle();
    const before = [worldOf(HUMANOID.footL), worldOf(HUMANOID.footR)];
    // The left foot ahead (+x, the facing), the right behind: a 25° slope rising from x = 0
    expect(before[0].x).toBeGreaterThan(0.1);
    expect(before[1].x).toBeLessThan(-0.1);
    const angle = (25 * Math.PI) / 180;
    ground = (x) =>
      x > 0 ? { y: x * Math.tan(angle), n: [-Math.sin(angle), Math.cos(angle), 0] } : FLAT;
    settle();
    const left = worldOf(HUMANOID.footL);
    expect(left.y - before[0].y).toBeCloseTo(left.x * Math.tan(angle), 3);
    expect((foot(0).tilt * 180) / Math.PI).toBeCloseTo(25, 3);
    // The right on the level: where it was, not turned (and not planted)
    expect(foot(1).lift).toBeCloseTo(0, 6);
    expect(worldOf(HUMANOID.footR).distanceTo(before[1])).toBeCloseTo(0, 4);
    expect(foot(1).tilt).toBe(0);
  });

  test("a hole under a foot: the floor ray's plane, then no lift; no body, no casts", async () => {
    expect(await attachCasts()).toBe(true);
    settle();
    // On the level the feet are the pose's
    const footL = positionOf(HUMANOID.footL);
    ground = (_, z) => (z < 0 ? null : FLAT);
    floorRay.point = { x: 0, y: 0.05, z: 0 };
    floorRay.distance = 0.75;
    settle();
    // The left foot's rays miss: the floor ray's plane, 5 cm up; the right on its cast's, at 0
    expect(foot(0).lift).toBeCloseTo(0.05, 5);
    expect(foot(1).lift).toBeCloseTo(0, 6);
    const state = data.graph!.modifiers[0].state!;
    expect(state[IK_PLANE.LEFT + IK_PLANE.Y]).toBeCloseTo(0.05, 6);
    // The floor ray misses too: the left foot stays where the pose has it
    floorRay.isHit = false;
    settle();
    expect(foot(0).lift).toBeNaN();
    expect(foot(1).lift).toBeCloseTo(0, 6);
    expect(state[IK_PLANE.LEFT + IK_PLANE.HAS]).toBe(0);
    settle();
    expect(positionOf(HUMANOID.footL).distanceTo(footL)).toBeCloseTo(0, 4);

    // A character without a physics body (the animation editor's stub): nothing cast
    world.removeComponent(entityId, ComponentType.TAG_IS_PHYSICS_OBJECT);
    floorRay.isHit = true;
    batches = [];
    ground = (_, z) => (z < 0 ? { y: 0.15 } : FLAT);
    settle();
    expect(batches).toEqual([]);
    expect(foot(0).lift).toBeCloseTo(0.05, 5);
  });

  test("a foot's floor eases to a step's edge over floorHalfLife", async () => {
    expect(await attachCasts({ ik: { floorHalfLife: 0.05 } })).toBe(true);
    settle();
    ground = (_, z) => (z < 0 ? { y: 0.2 } : FLAT);
    animationSystem(world, 0.05);
    expect(foot(0).lift).toBeCloseTo(0.1, 4);
    animationSystem(world, 0.05);
    expect(foot(0).lift).toBeCloseTo(0.15, 4);
    // The right foot's floor never changed
    expect(foot(1).lift).toBeCloseTo(0, 6);
  });

  test("the heel's, the ball's and the toe tip's rays: a step under the tip alone lifts the foot onto it", async () => {
    expect(await attachCasts({ toes: true })).toBe(true);
    settle();
    expect(batches).toEqual([6]);
    const cast = data.graph!.modifiers[0].casts![0];
    expect(cast.pointCount).toBe(3);
    const ankle = worldOf(HUMANOID_TOES.footL);
    const ball = worldOf(HUMANOID_TOES.toesL);
    // The rays' points: the heel behind the ankle, the ball, the tip past it
    const heel = ankle.clone().lerp(ball, -0.35);
    const tip = ankle.clone().lerp(ball, 1.6);
    expect(cast.points[0]).toBeCloseTo(heel.x, 5);
    expect(cast.points[2]).toBeCloseTo(heel.z, 5);
    expect(cast.points[4]).toBeCloseTo(ball.y, 5);
    expect(cast.points[6]).toBeCloseTo(tip.x, 5);
    const lift = foot(0).lift;
    // A 12 cm step's edge between the ball and the tip (the foot along +x)
    const edge = (ball.x + tip.x) / 2;
    ground = (x, z) => (z < 0 && x > edge ? { y: 0.12 } : FLAT);
    settle();
    expect(cast.point.y).toBeCloseTo(0.12, 5);
    expect(foot(0).lift - lift).toBeCloseTo(0.12, 5);
  });

  test('a foot a FOOT_LOCK holds is cast at its lock', async () => {
    expect(await attachCasts({ withLock: true })).toBe(true);
    settle();
    const lock = data.graph!.modifiers[0].state!;
    const cast = data.graph!.modifiers[1].casts![0];
    expect(lock[LOCK.HELD]).toBe(1);
    // The body moves on 5 cm: the left foot's ray stays at the lock
    root.position.z += 0.05;
    animationSystem(world, 0.05);
    expect(lock[LOCK.HELD]).toBe(1);
    expect(cast.points[0]).toBeCloseTo(lock[LOCK.X], 4);
    expect(cast.points[2]).toBeCloseTo(lock[LOCK.Z], 4);
    // And the held foot takes its cast's height: a step under it lifts it in place
    ground = (_, z) => (z < 0 ? { y: 0.1 } : FLAT);
    settle();
    root.position.z += 0.05;
    animationSystem(world, 0.05);
    expect(foot(0).lift).toBeCloseTo(0.1, 4);
    const footL = worldOf(HUMANOID.footL);
    expect(footL.x).toBeCloseTo(lock[LOCK.X], 4);
    expect(footL.z).toBeCloseTo(lock[LOCK.Z], 4);
  });

  test('a foot in the air nearing its next contact casts where it lands: up a step it comes down onto it, down one it keeps the step it leaves', async () => {
    // The left foot down throughout; the right down from 0.6 to 0.9 s, so in the air from 0.9
    // across the loop's end to 0.6, its swing's last half from 0.25 s
    const contacts: ClipContact[] = [
      { foot: 'LEFT_FOOT', start: 0, end: 1 },
      { foot: 'RIGHT_FOOT', start: 0.6, end: 0.9 },
    ];
    expect(await attachCasts({ ik: { floorHalfLife: 0.001 }, contacts })).toBe(true);
    const playback = data.graph!.layers[0].playbacks[0][0];
    const castR = data.graph!.modifiers[0].casts![1];
    /** The clip's time on to `time` */
    const advanceTo = (time: number) =>
      animationSystem(world, time - playback.values[PLAYBACK.TIME]);
    settle();
    const footR = worldOf(HUMANOID.footR);
    // A 15 cm step from 0.3 m behind the root (+x the facing; the right foot at z > 0, 0.44 m
    // behind): the clip's root goes 1 m/s forward, so the right foot lands 0.3 m on from 0.3 s
    expect(footR.x).toBeLessThan(-0.35);
    ground = (x, z) => (z > 0 && x > -0.3 ? { y: 0.15 } : FLAT);
    advanceTo(0.1);
    // Early in its swing: cast where it is
    expect(castR.pointCount).toBe(1);
    expect(foot(1).lift).toBeCloseTo(0, 5);
    advanceTo(0.3);
    expect(castR.pointCount).toBe(2);
    expect(castR.points[3]).toBeCloseTo(castR.points[0] + 0.3, 4);
    expect(castR.points[5]).toBeCloseTo(castR.points[2], 4);
    expect(playback.contacts!.lands).not.toBeNull();
    expect(foot(1).lift).toBeCloseTo(0.15, 4);
    // The left foot, down, isn't predicted
    expect(data.graph!.modifiers[0].casts![0].pointCount).toBe(1);
    // Down a step: the higher of where it is and where it lands, so it drops only past the edge
    ground = (x, z) => (z > 0 && x < -0.3 ? { y: 0.15 } : FLAT);
    advanceTo(0.35);
    expect(castR.pointCount).toBe(2);
    expect(foot(1).lift).toBeCloseTo(0.15, 4);
  });

  test("drift.ground FEET: a GROUND AnimState's visual stands on the lower foot's floor, not the floor ray's", async () => {
    // The floor ray sees a 15 cm step under the body; the left foot is on it, the right below
    floorRay.point = { x: 0, y: 0.15, z: 0 };
    floorRay.distance = 0.65;
    ground = (_, z) => (z < 0 ? { y: 0.15 } : FLAT);
    const height = () => data.graph!.drift[DRIFT.HEIGHT];
    /** Frames on: the drift's height reads the feet's floors the frame before left */
    const frames = () => {
      for (let i = 0; i < 3; i++) animationSystem(world, 0.05);
    };
    expect(await attachCasts({ ik: { floorHalfLife: 0.001 }, ground: 'RAY' })).toBe(true);
    settle();
    frames();
    expect(height()).toBeCloseTo(0.15, 3);
    expect(foot(1).lift).toBeCloseTo(-0.15, 3);
    expect(await attachCasts({ ik: { floorHalfLife: 0.001 }, ground: 'FEET' })).toBe(true);
    settle();
    frames();
    expect(height()).toBeCloseTo(0, 3);
    expect(foot(0).lift).toBeCloseTo(0.15, 3);
    expect(foot(1).lift).toBeCloseTo(0, 3);
    // Both feet up the step: the visual too
    ground = () => ({ y: 0.15 });
    frames();
    expect(height()).toBeCloseTo(0.15, 3);
    // Both feet's rays miss: they take the floor ray's plane, and the visual with them
    floorRay.point = { x: 0, y: 0.1, z: 0 };
    floorRay.distance = 0.7;
    ground = () => null;
    frames();
    expect(height()).toBeCloseTo(0.1, 3);
  });

  test('WORKER_THREAD: one batch a frame after the last instance, its supports read a frame late', async () => {
    facade.state = { ...saved.state, workerTarget: 'WORKER_THREAD' };
    expect(await attachCasts()).toBe(true);
    ground = (_, z) => (z < 0 ? { y: 0.15 } : FLAT);
    settle();
    // Sent at the frame's end, both feet in one request; nothing back yet: the floor ray's plane
    expect(batches).toEqual([2]);
    expect(getFootCastStats().inFlight).toBe(1);
    expect(foot(0).lift).toBeCloseTo(0, 6);
    await Promise.resolve();
    expect(getFootCastStats().applied).toBe(1);
    settle();
    expect(batches).toEqual([2, 2]);
    expect(foot(0).lift).toBeCloseTo(0.15, 5);
    expect(foot(1).lift).toBeCloseTo(0, 6);
  });

  test('MAIN_THREAD: the casts add nothing to a frame against the floor ray', async () => {
    const FRAMES = 10_000;
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    /** The heap's growth over `FRAMES` frames after as many to warm up */
    const measure = () => {
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      gc();
      const before = process.memoryUsage().heapUsed;
      for (let i = 0; i < FRAMES; i++) animationSystem(world, 1 / 60);
      return process.memoryUsage().heapUsed - before;
    };
    isRecording = false;
    // A step under the left foot, a slope under the right
    const STEP = { y: 0.1 };
    const SLOPE = { y: 0, n: [-0.3, 0.95, 0] as [number, number, number] };
    groundOf = (rays, r) => (rays[r + 2] < 0 ? STEP : SLOPE);
    // Each on an entity of its own (a second graph on one entity costs its frames on its own)
    // The right foot in the air for 0.7 s of each second: its landing predicted for half of it
    const contacts: ClipContact[] = [
      { foot: 'LEFT_FOOT', start: 0, end: 1 },
      { foot: 'RIGHT_FOOT', start: 0.6, end: 0.9 },
    ];
    expect(await attachCasts({ ik: { floor: 'RAY' }, toes: true, contacts })).toBe(true);
    const ray = measure();
    expect(await attachCasts({ toes: true, contacts })).toBe(true);
    const casts = measure();
    expect(data.graph!.modifiers[0].casts![0].isHit).toBe(true);
    expect(data.graph!.layers[0].playbacks[0][0].contacts!.lands).not.toBeNull();
    // A boxed double a frame would be 10 000 × 16 B: 160 KB
    expect(casts - ray).toBeLessThan(64 * 1024);
  });
});
